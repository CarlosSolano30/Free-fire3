-- BooyahDrop Colombia — Esquema Supabase PostgreSQL + RLS + Ledger Inmutable
-- Ejecutar en Supabase SQL Editor para despliegue en producción

create extension if not exists pgcrypto;

-- 1. Catálogo de productos (precios dinámicos en COP redondeados a miles)
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  diamantes integer not null default 0,
  region text not null check (region in ('Colombia', 'LATAM')),
  costo_proveedor_usdt numeric(12,4) not null default 0,
  costo_proveedor_cop integer not null,
  precio_venta_cop integer not null,
  margen_pct numeric(6,2) not null,
  activo boolean not null default true,
  sku_proveedor text not null unique,
  redemption_coins integer,
  updated_at timestamptz not null default now()
);

-- 2. Órdenes (compra y canje)
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_ref text not null unique,
  user_id uuid references auth.users(id),
  player_id text not null,
  nick_verificado text not null,
  product_id uuid not null references public.products(id),
  monto_cop integer not null,
  metodo_pago text not null check (metodo_pago in ('wompi_breb', 'bold_breb', 'breb_manual', 'fichas_canje')),
  origen text not null check (origen in ('compra', 'canje')),
  estado text not null check (estado in ('pending_payment', 'pending_verification', 'paid', 'delivering', 'completed', 'manual_review', 'failed', 'refunded')),
  payment_id text,
  comprobante_url text,
  fallback_doc_or_phone text,
  customer_email text,
  customer_whatsapp text,
  provider_order_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Historial de costos del proveedor
create table if not exists public.price_history (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  costo_anterior integer not null,
  costo_nuevo integer not null,
  fecha timestamptz not null default now()
);

-- 4. Auditoría de llamadas al proveedor Central One Global
create table if not exists public.provider_calls (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete set null,
  request jsonb not null,
  response jsonb,
  http_status integer not null,
  intento integer not null default 1,
  fecha timestamptz not null default now()
);

-- 5. Billeteras de Fichas (solo actualizable mediante coins_ledger)
create table if not exists public.wallets (
  user_id text primary key,
  saldo integer not null default 0 check (saldo >= 0),
  updated_at timestamptz not null default now()
);

-- 6. Libro mayor de doble entrada para Fichas
create table if not exists public.coins_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.wallets(user_id),
  delta integer not null check (delta <> 0),
  motivo text not null,
  referencia_id text not null,
  saldo_resultante integer not null check (saldo_resultante >= 0),
  fecha timestamptz not null default now(),
  unique (user_id, motivo, referencia_id)
);

-- 7. Sesiones de minijuegos con RNG firmado en servidor
create table if not exists public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  juego text not null,
  nonce text not null unique,
  semilla text not null,
  resultado jsonb not null,
  premio integer not null default 0,
  fecha timestamptz not null default now()
);

-- 8. Cooldowns por juego
create table if not exists public.game_cooldowns (
  user_id text not null,
  juego text not null,
  disponible_desde timestamptz not null,
  primary key (user_id, juego)
);

-- 9. Sorteos semanales
create table if not exists public.raffles (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  premio_product_id uuid references public.products(id),
  fecha_sorteo timestamptz not null,
  estado text not null check (estado in ('activo', 'cerrado', 'sorteado')),
  semilla_publica text not null,
  ganador_user_id text
);

-- 10. Tickets de sorteo
create table if not exists public.raffle_tickets (
  id uuid primary key default gen_random_uuid(),
  raffle_id uuid not null references public.raffles(id) on delete cascade,
  user_id text not null,
  order_id uuid references public.orders(id),
  fecha timestamptz not null default now()
);

-- 11. Misiones
create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  tipo text not null,
  meta integer not null default 1,
  recompensa_fichas integer not null,
  activa boolean not null default true
);

-- 12. Progreso de misiones
create table if not exists public.mission_progress (
  user_id text not null,
  mission_id uuid not null references public.missions(id) on delete cascade,
  progreso integer not null default 0,
  completada boolean not null default false,
  primary key (user_id, mission_id)
);

-- 13. Rachas diarias
create table if not exists public.streaks (
  user_id text primary key,
  dias_consecutivos integer not null default 0,
  ultimo_dia date
);

-- 14. Presupuesto de premios (tope 10% de ventas)
create table if not exists public.prize_budget (
  periodo text primary key,
  fichas_emitidas integer not null default 0,
  fichas_canjeadas integer not null default 0,
  tope_pct_ventas numeric(5,2) not null default 10.00
);

-- 15. Bitácora de auditoría
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor text not null,
  accion text not null,
  entidad text not null,
  detalle jsonb,
  fecha timestamptz not null default now()
);

-- Seguridad RLS (Row Level Security)
alter table public.orders enable row level security;
alter table public.wallets enable row level security;
alter table public.coins_ledger enable row level security;
alter table public.game_sessions enable row level security;
alter table public.raffle_tickets enable row level security;
alter table public.mission_progress enable row level security;
alter table public.streaks enable row level security;

-- Cada usuario ve únicamente sus propias órdenes; el rol admin (JWT claim role='admin') ve todo
create policy "orders_select_own_or_admin" on public.orders
  for select using (
    auth.uid() = user_id or (auth.jwt() ->> 'role') = 'admin'
  );

create policy "wallets_select_own_or_admin" on public.wallets
  for select using (
    auth.uid()::text = user_id or (auth.jwt() ->> 'role') = 'admin'
  );

create policy "ledger_select_own_or_admin" on public.coins_ledger
  for select using (
    auth.uid()::text = user_id or (auth.jwt() ->> 'role') = 'admin'
  );
