import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { ulid } from 'ulid';
import { registerCentralOneKeyProvider } from '../lib/centralone.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'booyahdrop.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

export function checkpointDatabase(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): void {
  try {
    db.exec(`PRAGMA wal_checkpoint(${mode});`);
  } catch (err) {
    console.warn('Error ejecutando checkpoint SQLite:', err);
  }
}

export function roundCopToThousands(value: number): number {
  return Math.max(1000, Math.round(value / 1000) * 1000);
}

export function calculateSellingPriceCop(costCop: number, marginPct: number): number {
  const safeCost = Math.max(500, costCop);
  const rawPrice = safeCost * (1 + marginPct / 100);
  return Math.max(1000, Math.ceil(rawPrice / 100) * 100);
}

export function computeActualMarginPct(costCop: number, sellCop: number): number {
  if (costCop <= 0) return 0;
  return Number((((sellCop - costCop) / costCop) * 100).toFixed(2));
}

export function getUsdCopRate(): number {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'usd_cop_rate'`).get() as
    | { value: string }
    | undefined;
  const envVal = Number(process.env.USD_COP_RATE || 3500);
  return row ? Number(row.value) || envVal : envVal;
}

export function getDefaultMarginPct(): number {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'default_margin_pct'`).get() as
    | { value: string }
    | undefined;
  const envVal = Number(process.env.DEFAULT_MARGIN_PCT || 16);
  return row ? Number(row.value) || envVal : envVal;
}

export function recalculateCatalogPrices(
  rate: number,
  marginPct: number,
  options?: { curatedOverrides?: Record<string, number> }
): { updated: number } {
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, costo_proveedor_usdt, precio_venta_cop, custom_price_locked, activo FROM products`
    )
    .all() as Array<{
    id: string;
    costo_proveedor_usdt: number;
    precio_venta_cop: number;
    custom_price_locked: number;
    activo: number;
  }>;

  const updateStmt = db.prepare(
    `UPDATE products
     SET costo_proveedor_cop = ?, precio_venta_cop = ?, margen_pct = ?, activo = ?, custom_price_locked = ?, updated_at = ?
     WHERE id = ?`
  );

  let updated = 0;
  const tx = db.prepare('BEGIN IMMEDIATE');
  tx.run();
  try {
    for (const p of rows) {
      if (p.costo_proveedor_usdt <= 0) continue;
      const newCostCop = Math.max(100, Math.round(p.costo_proveedor_usdt * rate));
      const overridePrice = options?.curatedOverrides?.[p.id];
      const isLocked = overridePrice !== undefined ? 1 : p.custom_price_locked === 1 ? 1 : 0;
      const nextSellCop =
        overridePrice !== undefined
          ? overridePrice
          : p.custom_price_locked === 1
          ? p.precio_venta_cop
          : calculateSellingPriceCop(newCostCop, marginPct);
      const nextMargin = computeActualMarginPct(newCostCop, nextSellCop);
      const nextActive = nextMargin >= 12 ? 1 : 0;

      updateStmt.run(newCostCop, nextSellCop, nextMargin, nextActive, isLocked, now, p.id);
      updated++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { updated };
}

export function getAutoApproveSettings(): { enabled: boolean; maxCop: number } {
  const enabledRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'auto_approve_breb'`)
    .get() as { value: string } | undefined;
  const maxRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'auto_approve_max_cop'`)
    .get() as { value: string } | undefined;
  const enabled = enabledRow ? enabledRow.value !== '0' : true;
  const parsedMax = Number(maxRow?.value || 250000);
  const maxCop = Number.isFinite(parsedMax) && parsedMax >= 1000 ? parsedMax : 250000;
  return { enabled, maxCop };
}

export function getCentralOneApiKey(): string | null {
  const envKey = process.env.CENTRALONE_API_KEY?.trim();
  if (envKey) return envKey;
  try {
    const row = db
      .prepare(`SELECT value FROM app_settings WHERE key = 'centralone_api_key'`)
      .get() as { value: string } | undefined;
    const trimmed = row?.value?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function getCentralOneMaskedKey(): string {
  const key = getCentralOneApiKey();
  if (!key) return '';
  if (key.length <= 12) return `${key.slice(0, 4)}...`;
  return `${key.slice(0, 8)}...${key.slice(-4)}`;
}

export function saveCentralOneApiKey(rawKey: string): void {
  const trimmed = rawKey.trim();
  const now = new Date().toISOString();
  if (!trimmed) {
    db.prepare(`DELETE FROM app_settings WHERE key = 'centralone_api_key'`).run();
    return;
  }
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('centralone_api_key', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(trimmed, now);
}

registerCentralOneKeyProvider(getCentralOneApiKey);

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      nombre TEXT NOT NULL,
      diamantes INTEGER NOT NULL DEFAULT 0,
      region TEXT NOT NULL,
      costo_proveedor_usdt REAL NOT NULL DEFAULT 0,
      costo_proveedor_cop INTEGER NOT NULL,
      precio_venta_cop INTEGER NOT NULL,
      margen_pct REAL NOT NULL,
      activo INTEGER NOT NULL DEFAULT 1,
      sku_proveedor TEXT NOT NULL UNIQUE,
      provider_product_id TEXT NOT NULL,
      redemption_coins INTEGER,
      image_key TEXT NOT NULL DEFAULT 'diamonds',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_ref TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      player_id TEXT NOT NULL,
      nick_verificado TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      monto_cop INTEGER NOT NULL,
      metodo_pago TEXT NOT NULL,
      origen TEXT NOT NULL,
      estado TEXT NOT NULL,
      payment_id TEXT,
      comprobante_url TEXT,
      fallback_doc_or_phone TEXT,
      customer_email TEXT,
      customer_whatsapp TEXT,
      client_ip TEXT,
      provider_order_id TEXT,
      discount_pct INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS price_history (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id),
      costo_anterior INTEGER NOT NULL,
      costo_nuevo INTEGER NOT NULL,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_calls (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      request TEXT NOT NULL,
      response TEXT NOT NULL,
      http_status INTEGER NOT NULL,
      intento INTEGER NOT NULL DEFAULT 1,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wallets (
      user_id TEXT PRIMARY KEY,
      saldo INTEGER NOT NULL DEFAULT 0 CHECK (saldo >= 0),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coins_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES wallets(user_id),
      delta INTEGER NOT NULL CHECK (delta != 0),
      motivo TEXT NOT NULL,
      referencia_id TEXT NOT NULL,
      saldo_resultante INTEGER NOT NULL CHECK (saldo_resultante >= 0),
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      juego TEXT NOT NULL,
      nonce TEXT NOT NULL UNIQUE,
      semilla TEXT NOT NULL,
      resultado TEXT NOT NULL,
      premio INTEGER NOT NULL DEFAULT 0,
      claimed INTEGER NOT NULL DEFAULT 0,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS game_cooldowns (
      user_id TEXT NOT NULL,
      juego TEXT NOT NULL,
      disponible_desde TEXT NOT NULL,
      PRIMARY KEY (user_id, juego)
    );

    CREATE TABLE IF NOT EXISTS raffles (
      id TEXT PRIMARY KEY,
      titulo TEXT NOT NULL,
      premio_product_id TEXT NOT NULL REFERENCES products(id),
      ticket_amount_cop INTEGER NOT NULL DEFAULT 10000,
      fecha_sorteo TEXT NOT NULL,
      estado TEXT NOT NULL,
      semilla_publica TEXT NOT NULL,
      ganador_user_id TEXT
    );

    CREATE TABLE IF NOT EXISTS raffle_tickets (
      id TEXT PRIMARY KEY,
      raffle_id TEXT NOT NULL REFERENCES raffles(id),
      user_id TEXT NOT NULL,
      order_id TEXT,
      source TEXT NOT NULL DEFAULT 'compra',
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS missions (
      id TEXT PRIMARY KEY,
      titulo TEXT NOT NULL,
      descripcion TEXT NOT NULL,
      tipo TEXT NOT NULL,
      meta INTEGER NOT NULL,
      recompensa_fichas INTEGER NOT NULL,
      action_url TEXT,
      activa INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS mission_progress (
      user_id TEXT NOT NULL,
      mission_id TEXT NOT NULL REFERENCES missions(id),
      progreso INTEGER NOT NULL DEFAULT 0,
      completada INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, mission_id)
    );

    CREATE TABLE IF NOT EXISTS social_claims (
      mission_id TEXT NOT NULL,
      proof_key TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (mission_id, proof_key)
    );

    CREATE TABLE IF NOT EXISTS mission_link_visits (
      user_id TEXT NOT NULL,
      mission_id TEXT NOT NULL,
      visit_token TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      PRIMARY KEY (user_id, mission_id)
    );

    CREATE TABLE IF NOT EXISTS streaks (
      user_id TEXT PRIMARY KEY,
      dias_consecutivos INTEGER NOT NULL DEFAULT 0,
      ultimo_dia TEXT
    );

    CREATE TABLE IF NOT EXISTS prize_budget (
      periodo TEXT PRIMARY KEY,
      fichas_emitidas INTEGER NOT NULL DEFAULT 0,
      fichas_canjeadas INTEGER NOT NULL DEFAULT 0,
      tope_pct_ventas REAL NOT NULL DEFAULT 10.0,
      pausado_manual INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      accion TEXT NOT NULL,
      entidad TEXT NOT NULL,
      detalle TEXT NOT NULL,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_discounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      pct INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guest_migrations (
      guest_user_id TEXT PRIMARY KEY,
      target_user_id TEXT NOT NULL UNIQUE,
      merged_fichas INTEGER NOT NULL DEFAULT 0,
      merged_orders INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      favorite_player_id TEXT NOT NULL DEFAULT '',
      favorite_nick TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_notifications (
      id TEXT PRIMARY KEY,
      tipo TEXT NOT NULL,
      titulo TEXT NOT NULL,
      mensaje TEXT NOT NULL,
      order_ref TEXT,
      monto_cop INTEGER NOT NULL DEFAULT 0,
      leida INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vip_claims (
      user_id TEXT NOT NULL,
      claim_key TEXT NOT NULL,
      tier_id TEXT NOT NULL,
      coins_awarded INTEGER NOT NULL DEFAULT 0,
      tickets_awarded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, claim_key)
    );

    CREATE TABLE IF NOT EXISTS vip_diamond_rewards (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      source TEXT NOT NULL,
      source_ref TEXT NOT NULL UNIQUE,
      diamonds INTEGER NOT NULL,
      product_id TEXT NOT NULL,
      player_id TEXT,
      nick_verificado TEXT,
      order_ref TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_vip_diamond_rewards_user ON vip_diamond_rewards(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS player_nick_cache (
      cache_key TEXT PRIMARY KEY,
      brand TEXT NOT NULL,
      player_id TEXT NOT NULL,
      zone_id TEXT NOT NULL DEFAULT '',
      nickname TEXT NOT NULL,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_notifications (
      id TEXT PRIMARY KEY,
      order_ref TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      status TEXT NOT NULL,
      provider TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_email_notifications_order ON email_notifications(order_ref, created_at DESC);

    CREATE TABLE IF NOT EXISTS google_profiles (
      user_id TEXT PRIMARY KEY,
      firebase_uid TEXT NOT NULL,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      favorite_player_id TEXT NOT NULL DEFAULT '',
      favorite_nick TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_preferences (
      user_id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      marketing_opt_in INTEGER NOT NULL DEFAULT 1,
      discounts_opt_in INTEGER NOT NULL DEFAULT 1,
      news_opt_in INTEGER NOT NULL DEFAULT 1,
      welcome_opt_in INTEGER NOT NULL DEFAULT 1,
      unsubscribe_token TEXT NOT NULL UNIQUE,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_email_preferences_email ON email_preferences(LOWER(email));

    CREATE TABLE IF NOT EXISTS email_campaigns (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      cta_label TEXT,
      cta_url TEXT,
      discount_code TEXT,
      discount_pct INTEGER,
      recipients_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_email_campaigns_created ON email_campaigns(created_at DESC);
  `);

  const now = new Date().toISOString();

  // Default settings
  const defaultSettings: Array<[string, string]> = [
    ['usd_cop_rate', String(process.env.USD_COP_RATE || 3500)],
    ['default_margin_pct', String(process.env.DEFAULT_MARGIN_PCT || 16)],
    ['payment_gateway', String(process.env.PAYMENT_GATEWAY_PROVIDER || 'wompi')],
    ['card_gateway_provider', String(process.env.CARD_GATEWAY_PROVIDER || 'auto')],
    ['breb_key', String(process.env.BREB_KEY || '@CSO881')],
    ['binance_pay_id', String(process.env.BINANCE_PAY_ID || '')],
    ['binance_account_name', String(process.env.BINANCE_ACCOUNT_NAME || 'BooyahDrop')],
    ['binance_usdt_trc20', String(process.env.BINANCE_USDT_TRC20 || '')],
    ['binance_usdt_bep20', String(process.env.BINANCE_USDT_BEP20 || '')],
    ['email_from', String(process.env.EMAIL_FROM || 'BooyahDrop <soporte@booyahdrop.com>')],
    ['smtp_host', String(process.env.SMTP_HOST || '')],
    ['smtp_port', String(process.env.SMTP_PORT || '587')],
    ['smtp_user', String(process.env.SMTP_USER || '')],
    ['dynamics_paused', '0'],
    ['coin_value_cop', '2'], // 1 Ficha ≈ 2 COP de presupuesto de premios
    ['min_redeem_coins', '1500'], // Mínimo de canje en Fichas (evita canje fácil con solo misiones)
    ['auto_approve_breb', '1'], // Auto-acreditación inmediata tras subir comprobante Bre-B
    ['auto_approve_max_cop', '250000'], // Tope por orden para acreditación automática sin espera
  ];
  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`
  );
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v, now);
  }

  try {
    db.exec(`ALTER TABLE products ADD COLUMN custom_price_locked INTEGER NOT NULL DEFAULT 0;`);
  } catch {
    // Columna ya existente
  }

  try {
    db.exec(`ALTER TABLE missions ADD COLUMN action_url TEXT;`);
  } catch {
    // Columna ya existente
  }

  try {
    db.exec(`ALTER TABLE admin_credentials ADD COLUMN admin_username TEXT;`);
  } catch {
    // Columna ya existente
  }

  try {
    db.exec(`ALTER TABLE user_accounts ADD COLUMN player_id TEXT;`);
  } catch {
    // Columna ya existente
  }

  try {
    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_user_accounts_player_id ON user_accounts(player_id) WHERE player_id IS NOT NULL AND player_id != '';`
    );
  } catch {
    // Índice ya existente
  }

  for (const ddl of [
    `ALTER TABLE products ADD COLUMN provider_name TEXT NOT NULL DEFAULT 'centralone';`,
    `ALTER TABLE products ADD COLUMN product_type TEXT NOT NULL DEFAULT 'game_topup';`,
    `ALTER TABLE products ADD COLUMN requires_target INTEGER NOT NULL DEFAULT 1;`,
    `ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT 'Free Fire';`,
    `ALTER TABLE products ADD COLUMN target_fields TEXT;`,
    `ALTER TABLE products ADD COLUMN target_schema TEXT;`,
    `ALTER TABLE products ADD COLUMN previous_price_cop INTEGER;`,
    `ALTER TABLE orders ADD COLUMN delivered_codes TEXT;`,
    `ALTER TABLE orders ADD COLUMN target_payload TEXT;`,
    `ALTER TABLE orders ADD COLUMN proof_hash TEXT;`,
    `ALTER TABLE orders ADD COLUMN verification_message TEXT;`,
    `ALTER TABLE orders ADD COLUMN proof_analysis TEXT;`,
    `ALTER TABLE orders ADD COLUMN currency TEXT NOT NULL DEFAULT 'COP';`,
    `ALTER TABLE orders ADD COLUMN monto_local REAL NOT NULL DEFAULT 0;`,
    `ALTER TABLE orders ADD COLUMN monto_usdt REAL NOT NULL DEFAULT 0;`,
    `ALTER TABLE orders ADD COLUMN fx_rate REAL NOT NULL DEFAULT 1;`,
    `ALTER TABLE orders ADD COLUMN country_code TEXT NOT NULL DEFAULT 'CO';`,
    `ALTER TABLE orders ADD COLUMN external_checkout_url TEXT;`,
    `ALTER TABLE orders ADD COLUMN coupon_code TEXT;`,
    `ALTER TABLE orders ADD COLUMN coupon_discount_cop INTEGER NOT NULL DEFAULT 0;`,
  ]) {
    try {
      db.exec(ddl);
    } catch {
      // Columna ya existente
    }
  }

  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS coupons (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        discount_type TEXT NOT NULL CHECK (discount_type IN ('pct', 'fixed')),
        discount_value INTEGER NOT NULL CHECK (discount_value > 0),
        min_order_cop INTEGER NOT NULL DEFAULT 0,
        max_uses INTEGER,
        used_count INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL DEFAULT 'admin',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_coupons_code ON coupons(code);
    `);
  } catch {
    // Tabla ya existente
  }

  try {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_products_active_type_brand ON products(activo, product_type, brand);
      CREATE INDEX IF NOT EXISTS idx_products_region ON products(region);
      CREATE INDEX IF NOT EXISTS idx_products_provider_pid ON products(provider_product_id);
      CREATE INDEX IF NOT EXISTS idx_orders_proof_hash ON orders(proof_hash);
    `);
  } catch {
    // Índices ya existentes
  }

  // Asegurar que productos de Free Fire con diamantes en su nombre tengan el conteo numérico en `diamantes`
  const ffZeroRows = db
    .prepare(
      `SELECT id, nombre FROM products WHERE LOWER(COALESCE(brand, '')) = 'free fire' AND diamantes = 0`
    )
    .all() as Array<{ id: string; nombre: string }>;
  const updateFfDiamonds = db.prepare(`UPDATE products SET diamantes = ? WHERE id = ?`);
  for (const r of ffZeroRows) {
    const match = r.nombre.match(/(\d[\d.,]*)\s*(?:diamonds?|diamantes?)/i);
    if (match) {
      const parsed = Number.parseInt(match[1].replace(/[.,]/g, ''), 10);
      if (Number.isFinite(parsed) && parsed > 0 && parsed <= 100000) {
        updateFfDiamonds.run(parsed, r.id);
      }
    }
  }

  // Catálogo actualizado con los precios solicitados en COP y Membresía Semanal Lite
  const rate = getUsdCopRate();
  const margin = getDefaultMarginPct();
  const catalogV2Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'catalog_v2_applied'`)
    .get() as { value: string } | undefined;

  if (!catalogV2Applied) {
    const targetCatalog: Array<{
      id: string;
      nombre: string;
      diamantes: number;
      region: string;
      usdt: number;
      sku: string;
      providerProductId: string;
      redeemCoins: number | null;
      imageKey: string;
      targetCop: number | null;
    }> = [
      {
        id: 'ff-semanal-lite-co',
        nombre: 'Membresía Semanal Lite',
        diamantes: 100,
        region: 'Colombia',
        usdt: 0.3623,
        sku: 'C1-7ZDQKS93',
        providerProductId: '47bba141-8980-47f7-b4bd-2e264c2d9930',
        redeemCoins: 1500,
        imageKey: 'booyah',
        targetCop: 2000,
      },
      {
        id: 'ff-110-co',
        nombre: '110 Diamantes Free Fire',
        diamantes: 110,
        region: 'Colombia',
        usdt: 0.7088,
        sku: 'C1-1VV8KDEM',
        providerProductId: 'e7d8be5d-de17-4731-a3a0-9c6554c5ca78',
        redeemCoins: 2400,
        imageKey: 'diamonds',
        targetCop: 3000,
      },
      {
        id: 'ff-semanal-co',
        nombre: 'Membresía Semanal',
        diamantes: 450,
        region: 'Colombia',
        usdt: 1.5152,
        sku: 'C1-P0EEEKPC',
        providerProductId: 'e30be2a9-6490-4a21-a160-780aa679804c',
        redeemCoins: 4200,
        imageKey: 'booyah',
        targetCop: 5500,
      },
      {
        id: 'ff-341-co',
        nombre: '341 Diamantes Free Fire',
        diamantes: 341,
        region: 'Colombia',
        usdt: 2.134,
        sku: 'C1-XRYZEHKP',
        providerProductId: 'bb0a8212-916e-4c9a-ad22-170fa9732734',
        redeemCoins: 7000,
        imageKey: 'diamonds',
        targetCop: 9000,
      },
      {
        id: 'ff-booyah-co',
        nombre: 'Pase Booyah',
        diamantes: 0,
        region: 'Colombia',
        usdt: 2.3861,
        sku: 'C1-C0X3WDE6',
        providerProductId: '7eed3f72-b3fb-45e6-b8e5-9503e4aafcfa',
        redeemCoins: 5200,
        imageKey: 'booyah',
        targetCop: null,
      },
      {
        id: 'ff-572-co',
        nombre: '572 Diamantes Free Fire',
        diamantes: 572,
        region: 'Colombia',
        usdt: 3.5062,
        sku: 'C1-VV2BJ3S8',
        providerProductId: '0cbc02a5-2e65-41d3-899e-917abd1a2dd1',
        redeemCoins: 11000,
        imageKey: 'diamonds',
        targetCop: 14000,
      },
      {
        id: 'ff-1166-co',
        nombre: '1.166 Diamantes Free Fire',
        diamantes: 1166,
        region: 'Colombia',
        usdt: 6.7081,
        sku: 'C1-6K7C1XZG',
        providerProductId: 'afad588d-54f9-4227-9c0b-9889a9135370',
        redeemCoins: 22000,
        imageKey: 'diamonds',
        targetCop: 30000,
      },
      {
        id: 'ff-mensual-latam',
        nombre: 'Membresía Mensual',
        diamantes: 2600,
        region: 'LATAM',
        usdt: 7.0709,
        sku: 'C1-8W9JVE0Z',
        providerProductId: '6f98867c-a84e-418e-ab54-83f1da1fdee2',
        redeemCoins: 24000,
        imageKey: 'booyah',
        targetCop: 32000,
      },
      {
        id: 'ff-2398-latam',
        nombre: '2.398 Diamantes Free Fire',
        diamantes: 2398,
        region: 'LATAM',
        usdt: 13.2637,
        sku: 'C1-1Y48D5A7',
        providerProductId: '72b92180-b858-41fc-8e9d-bc402c16db80',
        redeemCoins: 44000,
        imageKey: 'diamonds',
        targetCop: 59000,
      },
      {
        id: 'ff-6160-latam',
        nombre: '6.160 Diamantes Free Fire',
        diamantes: 6160,
        region: 'LATAM',
        usdt: 33.7689,
        sku: 'C1-NRND5B5N',
        providerProductId: 'e839259e-79e5-474e-b6e8-0c83f876ac6a',
        redeemCoins: null,
        imageKey: 'diamonds',
        targetCop: 130000,
      },
    ];

    // Desactivar SKU anterior si existía para evitar duplicado con Membresía Semanal Lite
    db.prepare(`UPDATE products SET activo = 0 WHERE id = 'ff2-semanal-basica-latam'`).run();

    const upsertProduct = db.prepare(`
      INSERT INTO products (
        id, nombre, diamantes, region, costo_proveedor_usdt, costo_proveedor_cop,
        precio_venta_cop, margen_pct, activo, sku_proveedor, provider_product_id,
        redemption_coins, image_key, custom_price_locked, provider_name, product_type,
        requires_target, brand, target_fields, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'centralone', 'game_topup', 1, 'Free Fire', '["player_id"]', ?)
      ON CONFLICT(id) DO UPDATE SET
        nombre = excluded.nombre,
        diamantes = excluded.diamantes,
        region = excluded.region,
        costo_proveedor_usdt = excluded.costo_proveedor_usdt,
        costo_proveedor_cop = excluded.costo_proveedor_cop,
        precio_venta_cop = excluded.precio_venta_cop,
        margen_pct = excluded.margen_pct,
        activo = excluded.activo,
        sku_proveedor = excluded.sku_proveedor,
        provider_product_id = excluded.provider_product_id,
        redemption_coins = excluded.redemption_coins,
        image_key = excluded.image_key,
        custom_price_locked = excluded.custom_price_locked,
        provider_name = excluded.provider_name,
        product_type = excluded.product_type,
        requires_target = excluded.requires_target,
        brand = excluded.brand,
        target_fields = excluded.target_fields,
        updated_at = excluded.updated_at
    `);

    for (const p of targetCatalog) {
      const costoCop = Math.round(p.usdt * rate);
      const precioVentaCop = p.targetCop ?? calculateSellingPriceCop(costoCop, margin);
      const actualMargin = computeActualMarginPct(costoCop, precioVentaCop);
      const isCustom = p.targetCop !== null ? 1 : 0;
      const activo = isCustom === 1 ? 1 : actualMargin >= 12 ? 1 : 0;

      upsertProduct.run(
        p.id,
        p.nombre,
        p.diamantes,
        p.region,
        p.usdt,
        costoCop,
        precioVentaCop,
        actualMargin,
        activo,
        p.sku,
        p.providerProductId,
        p.redeemCoins,
        p.imageKey,
        isCustom,
        now
      );
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('catalog_v2_applied', '1', ?)`
    ).run(now);
  }

  // Migración v3: Tarjetas de Regalo y Pines Digitales vía Central One Global API
  const catalogV3CentralOneApplied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'catalog_v3_centralone_applied'`)
    .get() as { value: string } | undefined;

  if (!catalogV3CentralOneApplied) {
    const giftCardCatalog: Array<{
      id: string;
      nombre: string;
      diamantes: number;
      region: string;
      usdt: number;
      sku: string;
      providerProductId: string;
      brand: string;
      imageKey: string;
    }> = [
      {
        id: 'c1-ff-pin-110-latam',
        nombre: 'Tarjeta PIN 110 Diamantes Free Fire',
        diamantes: 110,
        region: 'LATAM',
        usdt: 0.6891,
        sku: 'C1-S8E46XDB',
        providerProductId: '761db66e-9d2c-4eb3-8fde-acedea51b0e7',
        brand: 'Free Fire',
        imageKey: 'giftcard',
      },
      {
        id: 'c1-steam-20500-co',
        nombre: 'Tarjeta Steam Wallet 20.500 COP',
        diamantes: 0,
        region: 'Colombia',
        usdt: 5.9485,
        sku: 'C1-9ZSPR1HV',
        providerProductId: '76f10488-09ff-4624-9af8-311e1d24f585',
        brand: 'Steam',
        imageKey: 'giftcard',
      },
      {
        id: 'c1-gplay-10-us',
        nombre: 'Tarjeta Google Play 10 USD (US)',
        diamantes: 0,
        region: 'LATAM',
        usdt: 7.2427,
        sku: 'C1-DD90NX6F',
        providerProductId: '8f044e63-11e7-4b3f-90c4-0bb1500ae0f6',
        brand: 'Google Play',
        imageKey: 'giftcard',
      },
      {
        id: 'c1-xbox-10-us',
        nombre: 'Tarjeta Xbox Gift Card 10 USD (US)',
        diamantes: 0,
        region: 'LATAM',
        usdt: 8.7478,
        sku: 'C1-3B1CWEDN',
        providerProductId: '44bfddeb-e545-46ca-91ec-74eb58943cc7',
        brand: 'Xbox',
        imageKey: 'giftcard',
      },
      {
        id: 'c1-roblox-800-global',
        nombre: 'Tarjeta Roblox 800 Robux (Global)',
        diamantes: 0,
        region: 'LATAM',
        usdt: 8.9713,
        sku: 'C1-F0MFH78E',
        providerProductId: '1418ad82-0ca5-47a3-bd1b-38de2f2b6e0b',
        brand: 'Roblox',
        imageKey: 'giftcard',
      },
      {
        id: 'c1-psn-10-us',
        nombre: 'Tarjeta PlayStation Store 10 USD (US)',
        diamantes: 0,
        region: 'LATAM',
        usdt: 9.3616,
        sku: 'C1-H53A6E95',
        providerProductId: 'c30917c6-b1f2-49b1-926a-2a3eaa374e7c',
        brand: 'PlayStation',
        imageKey: 'giftcard',
      },
      {
        id: 'c1-steam-41000-co',
        nombre: 'Tarjeta Steam Wallet 41.000 COP',
        diamantes: 0,
        region: 'Colombia',
        usdt: 12.0076,
        sku: 'C1-YWZV67C4',
        providerProductId: '1b5f204a-f45c-4297-836b-72567ca261b2',
        brand: 'Steam',
        imageKey: 'giftcard',
      },
      {
        id: 'c1-netflix-15-us',
        nombre: 'Tarjeta de Regalo Netflix 15 USD (US)',
        diamantes: 0,
        region: 'LATAM',
        usdt: 14.7478,
        sku: 'C1-NMV27GKQ',
        providerProductId: '676095be-084e-483b-a1c4-9354d5e8c1cf',
        brand: 'Netflix',
        imageKey: 'giftcard',
      },
    ];

    const upsertGiftCard = db.prepare(`
      INSERT INTO products (
        id, nombre, diamantes, region, costo_proveedor_usdt, costo_proveedor_cop,
        precio_venta_cop, margen_pct, activo, sku_proveedor, provider_product_id,
        redemption_coins, image_key, custom_price_locked, provider_name, product_type,
        requires_target, brand, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, 'centralone', 'gift_card', 0, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        nombre = excluded.nombre,
        diamantes = excluded.diamantes,
        region = excluded.region,
        costo_proveedor_usdt = excluded.costo_proveedor_usdt,
        costo_proveedor_cop = excluded.costo_proveedor_cop,
        precio_venta_cop = excluded.precio_venta_cop,
        margen_pct = excluded.margen_pct,
        activo = excluded.activo,
        sku_proveedor = excluded.sku_proveedor,
        provider_product_id = excluded.provider_product_id,
        image_key = excluded.image_key,
        provider_name = excluded.provider_name,
        product_type = excluded.product_type,
        requires_target = excluded.requires_target,
        brand = excluded.brand,
        updated_at = excluded.updated_at
    `);

    for (const g of giftCardCatalog) {
      const costoCop = Math.round(g.usdt * rate);
      const precioVentaCop = calculateSellingPriceCop(costoCop, margin);
      const actualMargin = computeActualMarginPct(costoCop, precioVentaCop);
      const activo = actualMargin >= 12 ? 1 : 0;

      upsertGiftCard.run(
        g.id,
        g.nombre,
        g.diamantes,
        g.region,
        g.usdt,
        costoCop,
        precioVentaCop,
        actualMargin,
        activo,
        g.sku,
        g.providerProductId,
        g.imageKey,
        g.brand,
        now
      );
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('catalog_v3_centralone_applied', '1', ?)`
    ).run(now);
  }

  // Migración v4: Migrar todos los paquetes Free Fire a Central One Global y retirar completamente Recargazo
  const catalogV4CentralOneOnlyApplied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'catalog_v4_centralone_only_applied'`)
    .get() as { value: string } | undefined;

  if (!catalogV4CentralOneOnlyApplied) {
    const centralOnePresets: Array<{
      id: string;
      usdt: number;
      sku: string;
      providerProductId: string;
    }> = [
      {
        id: 'ff-semanal-lite-co',
        usdt: 0.3623,
        sku: 'C1-7ZDQKS93',
        providerProductId: '47bba141-8980-47f7-b4bd-2e264c2d9930',
      },
      {
        id: 'ff-110-co',
        usdt: 0.7088,
        sku: 'C1-1VV8KDEM',
        providerProductId: 'e7d8be5d-de17-4731-a3a0-9c6554c5ca78',
      },
      {
        id: 'ff-semanal-co',
        usdt: 1.5152,
        sku: 'C1-P0EEEKPC',
        providerProductId: 'e30be2a9-6490-4a21-a160-780aa679804c',
      },
      {
        id: 'ff-341-co',
        usdt: 2.134,
        sku: 'C1-XRYZEHKP',
        providerProductId: 'bb0a8212-916e-4c9a-ad22-170fa9732734',
      },
      {
        id: 'ff-booyah-co',
        usdt: 2.3861,
        sku: 'C1-C0X3WDE6',
        providerProductId: '7eed3f72-b3fb-45e6-b8e5-9503e4aafcfa',
      },
      {
        id: 'ff-572-co',
        usdt: 3.5062,
        sku: 'C1-VV2BJ3S8',
        providerProductId: '0cbc02a5-2e65-41d3-899e-917abd1a2dd1',
      },
      {
        id: 'ff-1166-co',
        usdt: 6.7081,
        sku: 'C1-6K7C1XZG',
        providerProductId: 'afad588d-54f9-4227-9c0b-9889a9135370',
      },
      {
        id: 'ff-mensual-latam',
        usdt: 7.0709,
        sku: 'C1-8W9JVE0Z',
        providerProductId: '6f98867c-a84e-418e-ab54-83f1da1fdee2',
      },
      {
        id: 'ff-2398-latam',
        usdt: 13.2637,
        sku: 'C1-1Y48D5A7',
        providerProductId: '72b92180-b858-41fc-8e9d-bc402c16db80',
      },
      {
        id: 'ff-6160-latam',
        usdt: 33.7689,
        sku: 'C1-NRND5B5N',
        providerProductId: 'e839259e-79e5-474e-b6e8-0c83f876ac6a',
      },
    ];

    const txV4 = db.prepare('BEGIN IMMEDIATE');
    txV4.run();
    try {
      for (const preset of centralOnePresets) {
        const dupRows = db
          .prepare(
            `SELECT id FROM products WHERE id != ? AND (sku_proveedor = ? OR provider_product_id = ?)`
          )
          .all(preset.id, preset.sku, preset.providerProductId) as Array<{ id: string }>;

        for (const dup of dupRows) {
          db.prepare(`UPDATE orders SET product_id = ? WHERE product_id = ?`).run(preset.id, dup.id);
          db.prepare(`UPDATE price_history SET product_id = ? WHERE product_id = ?`).run(
            preset.id,
            dup.id
          );
          db.prepare(`UPDATE raffles SET premio_product_id = ? WHERE premio_product_id = ?`).run(
            preset.id,
            dup.id
          );
          db.prepare(`UPDATE vip_diamond_rewards SET product_id = ? WHERE product_id = ?`).run(
            preset.id,
            dup.id
          );
          db.prepare(`DELETE FROM products WHERE id = ?`).run(dup.id);
        }

        const existingPreset = db
          .prepare(`SELECT id, precio_venta_cop, custom_price_locked FROM products WHERE id = ?`)
          .get(preset.id) as
          | { id: string; precio_venta_cop: number; custom_price_locked: number }
          | undefined;

        if (existingPreset) {
          const newCostCop = Math.round(preset.usdt * rate);
          const nextSellCop =
            existingPreset.custom_price_locked === 1
              ? existingPreset.precio_venta_cop
              : calculateSellingPriceCop(newCostCop, margin);
          const actualMargin = computeActualMarginPct(newCostCop, nextSellCop);
          const activo = existingPreset.custom_price_locked === 1 || actualMargin >= 12 ? 1 : 0;

          db.prepare(
            `UPDATE products
             SET provider_name = 'centralone',
                 sku_proveedor = ?,
                 provider_product_id = ?,
                 costo_proveedor_usdt = ?,
                 costo_proveedor_cop = ?,
                 precio_venta_cop = ?,
                 margen_pct = ?,
                 activo = ?,
                 product_type = 'game_topup',
                 requires_target = 1,
                 brand = 'Free Fire',
                 target_fields = '["player_id"]',
                 updated_at = ?
             WHERE id = ?`
          ).run(
            preset.sku,
            preset.providerProductId,
            preset.usdt,
            newCostCop,
            nextSellCop,
            actualMargin,
            activo,
            now,
            preset.id
          );
        }
      }

      // Convertir o desactivar cualquier fila residual de recargazo
      db.prepare(
        `UPDATE products SET provider_name = 'centralone', activo = 0, updated_at = ? WHERE provider_name = 'recargazo'`
      ).run(now);

      db.prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('catalog_v4_centralone_only_applied', '1', ?)`
      ).run(now);

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Error en migración catalog_v4_centralone_only_applied:', err);
    }
  }

  // Migración v5: Dólar a 3.500 COP, margen base saludable (25%) y ajuste rentable en todo el catálogo
  const pricingV5Usd3500Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'pricing_v5_usd3500_applied'`)
    .get() as { value: string } | undefined;

  if (!pricingV5Usd3500Applied) {
    const newRate = 3500;
    const newMargin = 25;
    const curatedOverrides: Record<string, number> = {
      'ff-semanal-lite-co': 2000,
      'ff-110-co': 3500,
      'c1-ff-pin-110-latam': 3500,
      'ff-semanal-co': 7000,
      'ff-341-co': 9500,
      'ff-booyah-co': 10500,
      'ff-572-co': 15500,
      'ff-1166-co': 30000,
      'ff-mensual-latam': 31500,
      'ff-2398-latam': 59000,
      'ff-6160-latam': 149000,
    };

    try {
      db.prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('usd_cop_rate', ?, ?)`
      ).run(String(newRate), now);
      db.prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('default_margin_pct', ?, ?)`
      ).run(String(newMargin), now);

      recalculateCatalogPrices(newRate, newMargin, { curatedOverrides });

      db.prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('pricing_v5_usd3500_applied', '1', ?)`
      ).run(now);
    } catch (err) {
      console.error('Error en migración pricing_v5_usd3500_applied:', err);
    }
  }

  // Migración v6: Precios competitivos con ganancia segura (~16% base y 100D a 3.200 COP, dólar a 3.500 COP)
  const pricingV6CompetitiveApplied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'pricing_v6_competitive_applied'`)
    .get() as { value: string } | undefined;

  if (!pricingV6CompetitiveApplied) {
    const newRate = 3500;
    const newMargin = 16;
    const curatedOverrides: Record<string, number> = {
      'ff-semanal-lite-co': 2000,
      'ff-110-co': 3200,
      'c1-ff-pin-110-latam': 3200,
      'c1_7c69c7d5-9f20-4f48-8547-88e4de9989d5': 3200,
      'ff-semanal-co': 6400,
      'ff-341-co': 8900,
      'c1_7de15d87-e816-4968-877b-b79b0a5310e3': 8900,
      'ff-booyah-co': 9800,
      'ff-572-co': 14300,
      'c1_ed14777e-bbc6-40eb-bd42-3dbfc3417b23': 14300,
      'ff-1166-co': 27500,
      'c1_a2c30a7f-a7d7-4c26-b08b-06c386a66748': 27500,
      'ff-mensual-latam': 29000,
      'ff-2398-latam': 54500,
      'c1_396cc5ca-aa99-4ea4-9c44-4a53d9c5f088': 54500,
      'ff-6160-latam': 138000,
      'c1_1f26eb0c-a596-4f96-b840-f112708f239d': 138000,
    };

    try {
      db.prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('usd_cop_rate', ?, ?)`
      ).run(String(newRate), now);
      db.prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('default_margin_pct', ?, ?)`
      ).run(String(newMargin), now);

      recalculateCatalogPrices(newRate, newMargin, { curatedOverrides });

      db.prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('pricing_v6_competitive_applied', '1', ?)`
      ).run(now);
    } catch (err) {
      console.error('Error en migración pricing_v6_competitive_applied:', err);
    }
  }

  // Seed & Migrate Missions (TikTok + retos avanzados)
  const missionsV2Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'missions_v2_applied'`)
    .get() as { value: string } | undefined;

  if (!missionsV2Applied) {
    const tiktokUrl = 'https://www.tiktok.com/@free.fire.diamon7?_r=1&_t=ZS-9CDS3eEoxwi';
    // Desactivar antigua misión de Instagram
    db.prepare(`UPDATE missions SET activa = 0 WHERE id = 'm-follow-ig'`).run();

    const upsertMission = db.prepare(`
      INSERT INTO missions (id, titulo, descripcion, tipo, meta, recompensa_fichas, action_url, activa)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET
        titulo = excluded.titulo,
        descripcion = excluded.descripcion,
        tipo = excluded.tipo,
        meta = excluded.meta,
        recompensa_fichas = excluded.recompensa_fichas,
        action_url = excluded.action_url,
        activa = 1
    `);

    const missionCatalog: Array<[string, string, string, string, number, number, string | null]> = [
      [
        'm-follow-tiktok',
        'Seguir en TikTok (@free.fire.diamon7)',
        'Abre el enlace oficial, sigue a @free.fire.diamon7 y verifica tu @usuario o enlace de perfil TikTok.',
        'follow_tiktok',
        1,
        80,
        tiktokUrl,
      ],
      [
        'm-tiktok-engage',
        'Comenta tu ID en TikTok',
        'Abre el perfil oficial, dale me gusta y comenta tu ID de Free Fire en el último video de @free.fire.diamon7.',
        'tiktok_engage',
        1,
        100,
        tiktokUrl,
      ],
      [
        'm-invite-friend',
        'Invita a un Amigo Jugador',
        'Registra el ID de Free Fire de tu amigo referido (7 a 14 dígitos, único por campaña).',
        'invite_friend',
        1,
        45,
        null,
      ],
      [
        'm-raffle-entry',
        'Participa en el Sorteo Semanal',
        'Registra al menos 1 ticket (gratis o por compra) en el sorteo semanal activo.',
        'raffle_entry',
        1,
        25,
        null,
      ],
      [
        'm-streak-5',
        'Racha de 5 Días Seguidos',
        'Reclama tu racha diaria durante 5 días consecutivos sin interrupciones.',
        'streak_5',
        5,
        75,
        null,
      ],
      [
        'm-trivia-master',
        'Maestro de Trivia (3 Rondas)',
        'Completa 3 rondas perfectas (3/3 respuestas correctas a tiempo) en Trivia Free Fire.',
        'trivia_wins',
        3,
        65,
        null,
      ],
      [
        'm-memory-pro',
        'Mente Táctica (3 Tableros)',
        'Supera 3 veces Memoria Táctica (16 cartas) en 14 movimientos o menos antes del límite.',
        'memory_wins',
        3,
        70,
        null,
      ],
      [
        'm-first-buy',
        'Primera Recarga Verificada',
        'Completa tu primera compra entregada de diamantes o membresía.',
        'first_purchase',
        1,
        50,
        null,
      ],
      [
        'm-three-buys',
        'Escuadra Activa (3 Recargas)',
        'Acumula 3 recargas entregadas con éxito en la plataforma.',
        'three_purchases',
        3,
        150,
        null,
      ],
      [
        'm-five-buys',
        'Veterano Heroico (5 Recargas)',
        'Alcanza 5 recargas entregadas para desbloquear el bono mayor de Fichas.',
        'five_purchases',
        5,
        280,
        null,
      ],
    ];

    for (const row of missionCatalog) {
      upsertMission.run(...row);
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('missions_v2_applied', '1', ?)`
    ).run(now);
  }

  // Migración v3: mayor recompensa en Fichas y verificación de enlace oficial para TikTok (@free.fire.diamon7)
  const missionsV3Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'missions_v3_applied'`)
    .get() as { value: string } | undefined;

  if (!missionsV3Applied) {
    const tiktokUrl = 'https://www.tiktok.com/@free.fire.diamon7?_r=1&_t=ZS-9CDS3eEoxwi';
    db.prepare(
      `UPDATE missions SET
        titulo = 'Seguir en TikTok (@free.fire.diamon7)',
        descripcion = 'Abre el enlace oficial, sigue a @free.fire.diamon7 y verifica tu @usuario o enlace de perfil TikTok.',
        recompensa_fichas = 80,
        action_url = ?,
        activa = 1
       WHERE id = 'm-follow-tiktok'`
    ).run(tiktokUrl);

    db.prepare(
      `UPDATE missions SET
        titulo = 'Comenta tu ID en TikTok',
        descripcion = 'Abre el perfil oficial, dale me gusta y comenta tu ID de Free Fire en el último video de @free.fire.diamon7.',
        recompensa_fichas = 100,
        action_url = ?,
        activa = 1
       WHERE id = 'm-tiktok-engage'`
    ).run(tiktokUrl);

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('missions_v3_applied', '1', ?)`
    ).run(now);
  }

  // Migración v4: subir costo de canje (mín. 1.500 Fichas) y equilibrar recompensas para evitar farm gratuito
  const economyV4Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'economy_v4_applied'`)
    .get() as { value: string } | undefined;

  if (!economyV4Applied) {
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('min_redeem_coins', '1500', ?)`).run(now);
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('coin_value_cop', '2', ?)`).run(now);

    const redeemUpdates: Array<[string, number]> = [
      ['ff-semanal-lite-co', 1500],
      ['ff-110-co', 2400],
      ['ff-semanal-co', 4200],
      ['ff-booyah-co', 5200],
      ['ff-341-co', 7000],
      ['ff-572-co', 11000],
      ['ff-1166-co', 22000],
      ['ff-mensual-latam', 24000],
      ['ff-2398-latam', 44000],
    ];
    const updateRedeem = db.prepare(`UPDATE products SET redemption_coins = ?, updated_at = ? WHERE id = ?`);
    for (const [id, coins] of redeemUpdates) {
      updateRedeem.run(coins, now, id);
    }

    const missionRebalance: Array<[string, string, number]> = [
      ['m-follow-tiktok', 'Abre el enlace oficial, sigue a @free.fire.diamon7 y verifica tu @usuario o enlace de perfil TikTok.', 60],
      ['m-tiktok-engage', 'Abre el perfil oficial, dale me gusta y comenta tu ID de Free Fire en el último video de @free.fire.diamon7.', 80],
      ['m-invite-friend', 'Registra el ID de Free Fire de tu amigo referido (7 a 14 dígitos, único por campaña).', 35],
      ['m-raffle-entry', 'Registra al menos 1 ticket (gratis o por compra) en el sorteo semanal activo.', 15],
      ['m-streak-5', 'Reclama tu racha diaria durante 5 días consecutivos sin interrupciones.', 50],
      ['m-trivia-master', 'Completa 3 rondas perfectas (5/5 respuestas correctas en 22s) en Trivia Experta.', 60],
      ['m-memory-pro', 'Supera 3 veces Memoria 5x4 (20 cartas) en 16 movimientos o menos dentro de 38s.', 65],
      ['m-first-buy', 'Completa tu primera compra entregada de diamantes o membresía.', 100],
      ['m-three-buys', 'Acumula 3 recargas entregadas con éxito en la plataforma.', 300],
      ['m-five-buys', 'Alcanza 5 recargas entregadas para desbloquear el bono mayor de Fichas.', 600],
    ];
    const updateMission = db.prepare(`UPDATE missions SET descripcion = ?, recompensa_fichas = ? WHERE id = ?`);
    for (const [id, desc, reward] of missionRebalance) {
      updateMission.run(desc, reward, id);
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('economy_v4_applied', '1', ?)`
    ).run(now);
  }

  // Seed Active Weekly Raffle
  const existingRaffles = (db.prepare(`SELECT COUNT(*) as cnt FROM raffles`).get() as { cnt: number }).cnt;
  if (existingRaffles === 0) {
    const drawDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const publicSeed = `BD-SEED-${ulid().slice(0, 12)}`;
    db.prepare(`
      INSERT INTO raffles (id, titulo, premio_product_id, ticket_amount_cop, fecha_sorteo, estado, semilla_publica, ganador_user_id)
      VALUES (?, ?, ?, ?, ?, 'activo', ?, NULL)
    `).run('raffle-weekly-01', 'Gran Sorteo Semanal Colombia — 1.166 Diamantes', 'ff-1166-co', 10000, drawDate, publicSeed);
  }

  // Seed current month Prize Budget
  const periodo = currentPeriodKey();
  db.prepare(`
    INSERT OR IGNORE INTO prize_budget (periodo, fichas_emitidas, fichas_canjeadas, tope_pct_ventas, pausado_manual)
    VALUES (?, 0, 0, 10.0, 0)
  `).run(periodo);
}

export function currentPeriodKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function ensureWallet(userId: string): { user_id: string; saldo: number } {
  const now = new Date().toISOString();
  db.prepare(`INSERT OR IGNORE INTO wallets (user_id, saldo, updated_at) VALUES (?, 0, ?)`).run(userId, now);
  return db.prepare(`SELECT user_id, saldo FROM wallets WHERE user_id = ?`).get(userId) as {
    user_id: string;
    saldo: number;
  };
}

/**
 * Doble entrada obligatoria para Fichas. Nunca edita saldo manualmente fuera del ledger.
 */
export function appendCoinsLedger(params: {
  userId: string;
  delta: number;
  motivo: string;
  referenciaId: string;
}): { ok: boolean; saldoResultante: number; duplicate?: boolean; error?: string } {
  if (params.delta === 0) {
    const w = ensureWallet(params.userId);
    return { ok: true, saldoResultante: w.saldo };
  }

  const now = new Date().toISOString();
  const tx = db.prepare('BEGIN IMMEDIATE');
  tx.run();
  try {
    db.prepare(`INSERT OR IGNORE INTO wallets (user_id, saldo, updated_at) VALUES (?, 0, ?)`).run(
      params.userId,
      now
    );

    const existing = db
      .prepare(
        `SELECT id, saldo_resultante FROM coins_ledger WHERE user_id = ? AND motivo = ? AND referencia_id = ?`
      )
      .get(params.userId, params.motivo, params.referenciaId) as
      | { id: string; saldo_resultante: number }
      | undefined;

    if (existing) {
      db.exec('COMMIT');
      return { ok: true, saldoResultante: existing.saldo_resultante, duplicate: true };
    }

    const wallet = db.prepare(`SELECT saldo FROM wallets WHERE user_id = ?`).get(params.userId) as {
      saldo: number;
    };
    const nextBalance = wallet.saldo + params.delta;
    if (nextBalance < 0) {
      db.exec('ROLLBACK');
      return { ok: false, saldoResultante: wallet.saldo, error: 'Saldo de fichas insuficiente' };
    }

    db.prepare(`UPDATE wallets SET saldo = ?, updated_at = ? WHERE user_id = ?`).run(
      nextBalance,
      now,
      params.userId
    );
    db.prepare(
      `INSERT INTO coins_ledger (id, user_id, delta, motivo, referencia_id, saldo_resultante, fecha) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(ulid(), params.userId, params.delta, params.motivo, params.referenciaId, nextBalance, now);

    // Actualizar presupuesto del periodo
    const periodo = currentPeriodKey();
    db.prepare(
      `INSERT OR IGNORE INTO prize_budget (periodo, fichas_emitidas, fichas_canjeadas, tope_pct_ventas, pausado_manual) VALUES (?, 0, 0, 10.0, 0)`
    ).run(periodo);
    if (params.delta > 0) {
      db.prepare(`UPDATE prize_budget SET fichas_emitidas = fichas_emitidas + ? WHERE periodo = ?`).run(
        params.delta,
        periodo
      );
    } else {
      db.prepare(`UPDATE prize_budget SET fichas_canjeadas = fichas_canjeadas + ? WHERE periodo = ?`).run(
        Math.abs(params.delta),
        periodo
      );
    }

    db.exec('COMMIT');
    return { ok: true, saldoResultante: nextBalance };
  } catch (err) {
    db.exec('ROLLBACK');
    return {
      ok: false,
      saldoResultante: 0,
      error: err instanceof Error ? err.message : 'Error de ledger',
    };
  }
}

export function recordAuditLog(actor: string, accion: string, entidad: string, detalle: unknown) {
  db.prepare(
    `INSERT INTO audit_log (id, actor, accion, entidad, detalle, fecha) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(ulid(), actor, accion, entidad, JSON.stringify(detalle), new Date().toISOString());
}

/**
 * Migra de forma atómica e idempotente (máximo 1 vez por cuenta Google y 1 vez por invitado)
 * el saldo de Fichas, órdenes, racha, misiones, descuentos, boletas de sorteo y cooldowns.
 */
export function mergeGuestAccountToFirebaseUser(
  guestUserId: string,
  targetUserId: string
): { ok: boolean; alreadyMerged: boolean; mergedFichas: number; mergedOrders: number } {
  if (
    !/^usr_[a-zA-Z0-9_-]{4,60}$/.test(guestUserId) ||
    (!targetUserId.startsWith('fb_') && !targetUserId.startsWith('acct_'))
  ) {
    return { ok: false, alreadyMerged: false, mergedFichas: 0, mergedOrders: 0 };
  }

  const now = new Date().toISOString();
  const tx = db.prepare('BEGIN IMMEDIATE');
  tx.run();

  try {
    const priorGuest = db
      .prepare(`SELECT guest_user_id FROM guest_migrations WHERE guest_user_id = ? OR target_user_id = ?`)
      .get(guestUserId, targetUserId) as { guest_user_id: string } | undefined;

    if (priorGuest) {
      db.exec('COMMIT');
      return { ok: true, alreadyMerged: true, mergedFichas: 0, mergedOrders: 0 };
    }

    // Asegurar ambas billeteras
    db.prepare(`INSERT OR IGNORE INTO wallets (user_id, saldo, updated_at) VALUES (?, 0, ?)`).run(
      targetUserId,
      now
    );

    const guestWallet = db
      .prepare(`SELECT saldo FROM wallets WHERE user_id = ?`)
      .get(guestUserId) as { saldo: number } | undefined;
    const guestSaldo = Math.max(0, guestWallet?.saldo || 0);

    // 1. Transferir órdenes del invitado y asociar el correo de cuenta si la orden no tenía correo
    const ordersUpdate = db
      .prepare(`UPDATE orders SET user_id = ?, updated_at = ? WHERE user_id = ?`)
      .run(targetUserId, now, guestUserId);
    const mergedOrders = Number(ordersUpdate.changes || 0);

    const targetAccountEmail = getUserNotificationEmail(targetUserId);
    if (targetAccountEmail) {
      db.prepare(
        `UPDATE orders SET customer_email = ?, updated_at = ?
         WHERE user_id = ? AND (customer_email IS NULL OR TRIM(customer_email) = '')`
      ).run(targetAccountEmail, now, targetUserId);
    }

    // 2. Transferir descuentos sin usar
    db.prepare(`UPDATE user_discounts SET user_id = ? WHERE user_id = ?`).run(targetUserId, guestUserId);

    // 3. Transferir boletas de sorteo (evitando duplicar ticket gratis por sorteo)
    const guestTickets = db
      .prepare(`SELECT id, raffle_id, source FROM raffle_tickets WHERE user_id = ?`)
      .all(guestUserId) as Array<{ id: string; raffle_id: string; source: string }>;

    for (const t of guestTickets) {
      if (t.source === 'gratis') {
        const hasTargetFree = db
          .prepare(`SELECT id FROM raffle_tickets WHERE raffle_id = ? AND user_id = ? AND source = 'gratis'`)
          .get(t.raffle_id, targetUserId);
        if (hasTargetFree) {
          db.prepare(`DELETE FROM raffle_tickets WHERE id = ?`).run(t.id);
          continue;
        }
      }
      db.prepare(`UPDATE raffle_tickets SET user_id = ? WHERE id = ?`).run(targetUserId, t.id);
    }

    // 4. Combinar racha diaria (conservar racha máxima / fecha más reciente)
    const guestStreak = db
      .prepare(`SELECT dias_consecutivos, ultimo_dia FROM streaks WHERE user_id = ?`)
      .get(guestUserId) as { dias_consecutivos: number; ultimo_dia: string | null } | undefined;
    const targetStreak = db
      .prepare(`SELECT dias_consecutivos, ultimo_dia FROM streaks WHERE user_id = ?`)
      .get(targetUserId) as { dias_consecutivos: number; ultimo_dia: string | null } | undefined;

    if (guestStreak) {
      const mergedDays = Math.max(guestStreak.dias_consecutivos, targetStreak?.dias_consecutivos || 0);
      const latestDay =
        !targetStreak?.ultimo_dia || (guestStreak.ultimo_dia && guestStreak.ultimo_dia > targetStreak.ultimo_dia)
          ? guestStreak.ultimo_dia
          : targetStreak.ultimo_dia;
      db.prepare(
        `INSERT INTO streaks (user_id, dias_consecutivos, ultimo_dia) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET dias_consecutivos = excluded.dias_consecutivos, ultimo_dia = excluded.ultimo_dia`
      ).run(targetUserId, mergedDays, latestDay);
      db.prepare(`DELETE FROM streaks WHERE user_id = ?`).run(guestUserId);
    }

    // 5. Combinar progreso de misiones y reclamos sociales
    const guestMissions = db
      .prepare(`SELECT mission_id, progreso, completada FROM mission_progress WHERE user_id = ?`)
      .all(guestUserId) as Array<{ mission_id: string; progreso: number; completada: number }>;

    for (const gm of guestMissions) {
      const tm = db
        .prepare(`SELECT progreso, completada FROM mission_progress WHERE user_id = ? AND mission_id = ?`)
        .get(targetUserId, gm.mission_id) as { progreso: number; completada: number } | undefined;
      const nextProg = Math.max(gm.progreso, tm?.progreso || 0);
      const nextDone = Math.max(gm.completada, tm?.completada || 0);
      db.prepare(
        `INSERT INTO mission_progress (user_id, mission_id, progreso, completada) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, mission_id) DO UPDATE SET progreso = excluded.progreso, completada = excluded.completada`
      ).run(targetUserId, gm.mission_id, nextProg, nextDone);
    }
    db.prepare(`DELETE FROM mission_progress WHERE user_id = ?`).run(guestUserId);
    db.prepare(`UPDATE social_claims SET user_id = ? WHERE user_id = ?`).run(targetUserId, guestUserId);

    const guestVisits = db
      .prepare(`SELECT mission_id, visit_token, opened_at FROM mission_link_visits WHERE user_id = ?`)
      .all(guestUserId) as Array<{ mission_id: string; visit_token: string; opened_at: string }>;
    for (const v of guestVisits) {
      db.prepare(
        `INSERT OR IGNORE INTO mission_link_visits (user_id, mission_id, visit_token, opened_at) VALUES (?, ?, ?, ?)`
      ).run(targetUserId, v.mission_id, v.visit_token, v.opened_at);
    }
    db.prepare(`DELETE FROM mission_link_visits WHERE user_id = ?`).run(guestUserId);

    // 6. Combinar cooldowns conservando el mayor tiempo de espera (evita saltar cooldown al vincular)
    const guestCooldowns = db
      .prepare(`SELECT juego, disponible_desde FROM game_cooldowns WHERE user_id = ?`)
      .all(guestUserId) as Array<{ juego: string; disponible_desde: string }>;
    for (const c of guestCooldowns) {
      const tc = db
        .prepare(`SELECT disponible_desde FROM game_cooldowns WHERE user_id = ? AND juego = ?`)
        .get(targetUserId, c.juego) as { disponible_desde: string } | undefined;
      const maxUntil =
        !tc || c.disponible_desde > tc.disponible_desde ? c.disponible_desde : tc.disponible_desde;
      db.prepare(
        `INSERT INTO game_cooldowns (user_id, juego, disponible_desde) VALUES (?, ?, ?)
         ON CONFLICT(user_id, juego) DO UPDATE SET disponible_desde = excluded.disponible_desde`
      ).run(targetUserId, c.juego, maxUntil);
    }
    db.prepare(`DELETE FROM game_cooldowns WHERE user_id = ?`).run(guestUserId);

    // 6b. Transferir reclamos VIP sin duplicar hitos ni cofres mensuales
    const guestVipClaims = db
      .prepare(
        `SELECT claim_key, tier_id, coins_awarded, tickets_awarded, created_at FROM vip_claims WHERE user_id = ?`
      )
      .all(guestUserId) as Array<{
      claim_key: string;
      tier_id: string;
      coins_awarded: number;
      tickets_awarded: number;
      created_at: string;
    }>;
    for (const vc of guestVipClaims) {
      db.prepare(
        `INSERT OR IGNORE INTO vip_claims (user_id, claim_key, tier_id, coins_awarded, tickets_awarded, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(targetUserId, vc.claim_key, vc.tier_id, vc.coins_awarded, vc.tickets_awarded, vc.created_at);
    }
    db.prepare(`DELETE FROM vip_claims WHERE user_id = ?`).run(guestUserId);
    db.prepare(`UPDATE vip_diamond_rewards SET user_id = ?, updated_at = ? WHERE user_id = ?`).run(
      targetUserId,
      now,
      guestUserId
    );

    // 7. Transferir saldo de Fichas mediante doble entrada sin alterar prize_budget
    if (guestSaldo > 0) {
      const targetWallet = db
        .prepare(`SELECT saldo FROM wallets WHERE user_id = ?`)
        .get(targetUserId) as { saldo: number };
      const nextTargetSaldo = targetWallet.saldo + guestSaldo;

      db.prepare(`UPDATE wallets SET saldo = 0, updated_at = ? WHERE user_id = ?`).run(now, guestUserId);
      db.prepare(`UPDATE wallets SET saldo = ?, updated_at = ? WHERE user_id = ?`).run(
        nextTargetSaldo,
        now,
        targetUserId
      );
      db.prepare(
        `INSERT INTO coins_ledger (id, user_id, delta, motivo, referencia_id, saldo_resultante, fecha)
         VALUES (?, ?, ?, 'guest_migration_out', ?, 0, ?)`
      ).run(ulid(), guestUserId, -guestSaldo, targetUserId, now);
      db.prepare(
        `INSERT INTO coins_ledger (id, user_id, delta, motivo, referencia_id, saldo_resultante, fecha)
         VALUES (?, ?, ?, 'guest_migration_in', ?, ?, ?)`
      ).run(ulid(), targetUserId, guestSaldo, guestUserId, nextTargetSaldo, now);
    }

    db.prepare(
      `INSERT INTO guest_migrations (guest_user_id, target_user_id, merged_fichas, merged_orders, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(guestUserId, targetUserId, guestSaldo, mergedOrders, now);

    db.exec('COMMIT');
    return { ok: true, alreadyMerged: false, mergedFichas: guestSaldo, mergedOrders };
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Error en mergeGuestAccountToFirebaseUser:', err);
    return { ok: false, alreadyMerged: false, mergedFichas: 0, mergedOrders: 0 };
  }
}

export function upsertGoogleProfile(params: {
  firebaseUid: string;
  email?: string | null;
  displayName?: string | null;
  favoritePlayerId?: string | null;
  favoriteNick?: string | null;
}): { isNew: boolean } {
  const cleanUid = String(params.firebaseUid || '').trim();
  if (!cleanUid) return { isNew: false };
  const userId = `fb_${cleanUid}`;
  const now = new Date().toISOString();
  const existing = db
    .prepare(
      `SELECT email, display_name, favorite_player_id, favorite_nick FROM google_profiles WHERE user_id = ?`
    )
    .get(userId) as
    | {
        email: string;
        display_name: string;
        favorite_player_id: string;
        favorite_nick: string;
      }
    | undefined;

  const isNew = !existing;
  const email = (params.email ?? existing?.email ?? '').trim().toLowerCase();
  const displayName = (params.displayName ?? existing?.display_name ?? email.split('@')[0] ?? 'Jugador')
    .trim()
    .slice(0, 120);
  const favPid =
    params.favoritePlayerId !== undefined && params.favoritePlayerId !== null
      ? params.favoritePlayerId.replace(/\D+/g, '').slice(0, 16)
      : existing?.favorite_player_id || '';
  const favNick =
    params.favoriteNick !== undefined && params.favoriteNick !== null
      ? params.favoriteNick.trim().slice(0, 64)
      : existing?.favorite_nick || '';

  db.prepare(
    `INSERT INTO google_profiles (
       user_id, firebase_uid, email, display_name, favorite_player_id, favorite_nick, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       email = CASE WHEN excluded.email != '' THEN excluded.email ELSE google_profiles.email END,
       display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE google_profiles.display_name END,
       favorite_player_id = CASE WHEN excluded.favorite_player_id != '' THEN excluded.favorite_player_id ELSE google_profiles.favorite_player_id END,
       favorite_nick = CASE WHEN excluded.favorite_nick != '' THEN excluded.favorite_nick ELSE google_profiles.favorite_nick END,
       updated_at = excluded.updated_at`
  ).run(userId, cleanUid, email, displayName, favPid, favNick, now);

  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && !email.endsWith('@booyahdrop.local')) {
    getOrCreateEmailPreferences(userId, email);
  }
  return { isNew };
}

export function getGoogleProfileByUserId(userId: string): {
  user_id: string;
  firebase_uid: string;
  email: string;
  display_name: string;
  favorite_player_id: string;
  favorite_nick: string;
} | null {
  try {
    const row = db
      .prepare(
        `SELECT user_id, firebase_uid, email, display_name, favorite_player_id, favorite_nick
         FROM google_profiles WHERE user_id = ?`
      )
      .get(userId) as
      | {
          user_id: string;
          firebase_uid: string;
          email: string;
          display_name: string;
          favorite_player_id: string;
          favorite_nick: string;
        }
      | undefined;
    return row || null;
  } catch {
    return null;
  }
}

export function getUserNotificationEmail(userId: string): string | null {
  const isValid = (val?: string | null) => {
    if (!val) return false;
    const trimmed = val.trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed) && !trimmed.endsWith('@booyahdrop.local');
  };

  if (userId.startsWith('fb_')) {
    const gp = getGoogleProfileByUserId(userId);
    if (gp && isValid(gp.email)) return gp.email.trim().toLowerCase();
  }
  if (userId.startsWith('acct_')) {
    try {
      const acct = db
        .prepare(`SELECT email FROM user_accounts WHERE id = ?`)
        .get(userId.slice(5)) as { email: string } | undefined;
      if (acct && isValid(acct.email)) return acct.email.trim().toLowerCase();
    } catch {
      return null;
    }
  }
  return null;
}

export interface EmailPreferencesRecord {
  user_id: string;
  email: string;
  marketing_opt_in: number;
  discounts_opt_in: number;
  news_opt_in: number;
  welcome_opt_in: number;
  unsubscribe_token: string;
  updated_at: string;
}

function isValidDeliverableEmailSimple(val?: string | null): val is string {
  if (!val) return false;
  const trimmed = val.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed) && !trimmed.endsWith('@booyahdrop.local');
}

export function getOrCreateEmailPreferences(
  userId: string,
  explicitEmail?: string | null
): EmailPreferencesRecord {
  const existing = db
    .prepare(`SELECT * FROM email_preferences WHERE user_id = ?`)
    .get(userId) as EmailPreferencesRecord | undefined;

  const resolvedEmail = isValidDeliverableEmailSimple(explicitEmail)
    ? explicitEmail.trim().toLowerCase()
    : getUserNotificationEmail(userId) || existing?.email || '';

  const now = new Date().toISOString();
  if (existing) {
    if (resolvedEmail && resolvedEmail !== existing.email) {
      db.prepare(`UPDATE email_preferences SET email = ?, updated_at = ? WHERE user_id = ?`).run(
        resolvedEmail,
        now,
        userId
      );
      return { ...existing, email: resolvedEmail, updated_at: now };
    }
    return existing;
  }

  const token = `${ulid().toLowerCase()}${Math.random().toString(36).slice(2, 10)}`;
  db.prepare(
    `INSERT OR IGNORE INTO email_preferences (
       user_id, email, marketing_opt_in, discounts_opt_in, news_opt_in, welcome_opt_in, unsubscribe_token, updated_at
     ) VALUES (?, ?, 1, 1, 1, 1, ?, ?)`
  ).run(userId, resolvedEmail, token, now);

  return (
    (db
      .prepare(`SELECT * FROM email_preferences WHERE user_id = ?`)
      .get(userId) as unknown as EmailPreferencesRecord | undefined) || {
      user_id: userId,
      email: resolvedEmail,
      marketing_opt_in: 1,
      discounts_opt_in: 1,
      news_opt_in: 1,
      welcome_opt_in: 1,
      unsubscribe_token: token,
      updated_at: now,
    }
  );
}

export function updateEmailPreferences(
  userId: string,
  patch: {
    email?: string | null;
    marketingOptIn?: boolean;
    discountsOptIn?: boolean;
    newsOptIn?: boolean;
    welcomeOptIn?: boolean;
  }
): EmailPreferencesRecord {
  const current = getOrCreateEmailPreferences(userId, patch.email);
  const nextEmail = isValidDeliverableEmailSimple(patch.email)
    ? patch.email.trim().toLowerCase()
    : current.email;
  const nextWelcome = patch.welcomeOptIn !== undefined ? (patch.welcomeOptIn ? 1 : 0) : current.welcome_opt_in;
  const nextDiscounts =
    patch.discountsOptIn !== undefined ? (patch.discountsOptIn ? 1 : 0) : current.discounts_opt_in;
  const nextNews = patch.newsOptIn !== undefined ? (patch.newsOptIn ? 1 : 0) : current.news_opt_in;
  const nextMarketing =
    patch.marketingOptIn !== undefined
      ? patch.marketingOptIn
        ? 1
        : 0
      : nextDiscounts === 1 || nextNews === 1
      ? 1
      : 0;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE email_preferences
     SET email = ?, marketing_opt_in = ?, discounts_opt_in = ?, news_opt_in = ?, welcome_opt_in = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(nextEmail, nextMarketing, nextDiscounts, nextNews, nextWelcome, now, userId);

  return {
    ...current,
    email: nextEmail,
    marketing_opt_in: nextMarketing,
    discounts_opt_in: nextDiscounts,
    news_opt_in: nextNews,
    welcome_opt_in: nextWelcome,
    updated_at: now,
  };
}

export function unsubscribeEmailByToken(
  token: string,
  category: 'all' | 'discounts' | 'news' | 'welcome' = 'all'
): { ok: boolean; email?: string; category: string } {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return { ok: false, category };
  const row = db
    .prepare(`SELECT * FROM email_preferences WHERE unsubscribe_token = ?`)
    .get(cleanToken) as EmailPreferencesRecord | undefined;
  if (!row) return { ok: false, category };

  const now = new Date().toISOString();
  if (category === 'discounts') {
    db.prepare(`UPDATE email_preferences SET discounts_opt_in = 0, updated_at = ? WHERE user_id = ?`).run(
      now,
      row.user_id
    );
  } else if (category === 'news') {
    db.prepare(`UPDATE email_preferences SET news_opt_in = 0, updated_at = ? WHERE user_id = ?`).run(
      now,
      row.user_id
    );
  } else if (category === 'welcome') {
    db.prepare(`UPDATE email_preferences SET welcome_opt_in = 0, updated_at = ? WHERE user_id = ?`).run(
      now,
      row.user_id
    );
  } else {
    db.prepare(
      `UPDATE email_preferences
       SET marketing_opt_in = 0, discounts_opt_in = 0, news_opt_in = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(now, row.user_id);
  }
  return { ok: true, email: row.email, category };
}

export interface CampaignRecipient {
  email: string;
  userId: string;
  displayName: string;
  unsubscribeToken: string;
}

export function listCampaignRecipients(category: 'discount' | 'news'): CampaignRecipient[] {
  const byEmail = new Map<string, { email: string; userId: string; displayName: string }>();

  const gpRows = db
    .prepare(`SELECT user_id, email, display_name FROM google_profiles WHERE TRIM(email) != ''`)
    .all() as Array<{ user_id: string; email: string; display_name: string }>;
  for (const r of gpRows) {
    if (isValidDeliverableEmailSimple(r.email)) {
      const key = r.email.trim().toLowerCase();
      byEmail.set(key, {
        email: key,
        userId: r.user_id,
        displayName: r.display_name || key.split('@')[0] || 'Jugador',
      });
    }
  }

  const acctRows = db
    .prepare(`SELECT id, email, display_name FROM user_accounts WHERE TRIM(email) != ''`)
    .all() as Array<{ id: string; email: string; display_name: string }>;
  for (const r of acctRows) {
    if (isValidDeliverableEmailSimple(r.email)) {
      const key = r.email.trim().toLowerCase();
      if (!byEmail.has(key)) {
        byEmail.set(key, {
          email: key,
          userId: `acct_${r.id}`,
          displayName: r.display_name || key.split('@')[0] || 'Jugador',
        });
      }
    }
  }

  const orderRows = db
    .prepare(
      `SELECT DISTINCT user_id, LOWER(TRIM(customer_email)) as email, nick_verificado
       FROM orders
       WHERE customer_email IS NOT NULL AND TRIM(customer_email) != ''
       ORDER BY created_at DESC`
    )
    .all() as Array<{ user_id: string; email: string; nick_verificado: string }>;
  for (const r of orderRows) {
    if (isValidDeliverableEmailSimple(r.email)) {
      const key = r.email.trim().toLowerCase();
      if (!byEmail.has(key)) {
        byEmail.set(key, {
          email: key,
          userId: r.user_id || `email_${key}`,
          displayName: r.nick_verificado && r.nick_verificado !== 'Tarjeta Digital'
            ? r.nick_verificado
            : key.split('@')[0] || 'Jugador',
        });
      }
    }
  }

  const prefRows = db
    .prepare(`SELECT * FROM email_preferences`)
    .all() as unknown as EmailPreferencesRecord[];
  const prefByEmail = new Map<string, EmailPreferencesRecord>();
  const prefByUser = new Map<string, EmailPreferencesRecord>();
  for (const p of prefRows) {
    if (isValidDeliverableEmailSimple(p.email)) {
      prefByEmail.set(p.email.trim().toLowerCase(), p);
    }
    prefByUser.set(p.user_id, p);
  }

  const recipients: CampaignRecipient[] = [];
  for (const entry of byEmail.values()) {
    const pref = prefByEmail.get(entry.email) || prefByUser.get(entry.userId);
    if (pref) {
      if (pref.marketing_opt_in === 0) continue;
      if (category === 'discount' && pref.discounts_opt_in === 0) continue;
      if (category === 'news' && pref.news_opt_in === 0) continue;
      recipients.push({
        email: entry.email,
        userId: pref.user_id,
        displayName: entry.displayName,
        unsubscribeToken: pref.unsubscribe_token,
      });
    } else {
      const created = getOrCreateEmailPreferences(entry.userId, entry.email);
      recipients.push({
        email: entry.email,
        userId: created.user_id,
        displayName: entry.displayName,
        unsubscribeToken: created.unsubscribe_token,
      });
    }
  }

  return recipients;
}

export function getEmailSubscriberCounts(): {
  totalUniqueEmails: number;
  discountSubscribers: number;
  newsSubscribers: number;
} {
  const discountList = listCampaignRecipients('discount');
  const newsList = listCampaignRecipients('news');
  const union = new Set<string>([
    ...discountList.map((r) => r.email),
    ...newsList.map((r) => r.email),
  ]);
  return {
    totalUniqueEmails: union.size,
    discountSubscribers: discountList.length,
    newsSubscribers: newsList.length,
  };
}

export interface EmailCampaignRow {
  id: string;
  category: string;
  title: string;
  subject: string;
  message: string;
  cta_label: string | null;
  cta_url: string | null;
  discount_code: string | null;
  discount_pct: number | null;
  recipients_count: number;
  sent_count: number;
  failed_count: number;
  created_by: string;
  created_at: string;
}

export function listRecentEmailCampaigns(limit = 20): EmailCampaignRow[] {
  try {
    return db
      .prepare(`SELECT * FROM email_campaigns ORDER BY created_at DESC LIMIT ?`)
      .all(limit) as unknown as EmailCampaignRow[];
  } catch {
    return [];
  }
}

export interface CouponRecord {
  id: string;
  code: string;
  description: string;
  discount_type: 'pct' | 'fixed';
  discount_value: number;
  min_order_cop: number;
  max_uses: number | null;
  used_count: number;
  expires_at: string | null;
  active: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export function normalizeCouponCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '')
    .slice(0, 32);
}

export function getCouponByCode(rawCode: string): CouponRecord | null {
  const code = normalizeCouponCode(rawCode);
  if (!code) return null;
  const row = db
    .prepare(`SELECT * FROM coupons WHERE UPPER(code) = ?`)
    .get(code) as unknown as CouponRecord | undefined;
  return row || null;
}

export function validateCouponForAmount(params: {
  code: string;
  amountCop: number;
}):
  | {
      valid: true;
      coupon: CouponRecord;
      discountCop: number;
      finalAmountCop: number;
      summary: string;
    }
  | {
      valid: false;
      error: string;
    } {
  const cleanCode = normalizeCouponCode(params.code);
  if (!cleanCode) {
    return { valid: false, error: 'Ingresa un código de cupón válido.' };
  }
  const coupon = getCouponByCode(cleanCode);
  if (!coupon) {
    return { valid: false, error: `El cupón "${cleanCode}" no existe.` };
  }
  if (coupon.active !== 1) {
    return { valid: false, error: `El cupón "${coupon.code}" está desactivado.` };
  }
  if (coupon.expires_at) {
    const expTime = new Date(coupon.expires_at).getTime();
    if (Number.isFinite(expTime) && Date.now() > expTime) {
      return { valid: false, error: `El cupón "${coupon.code}" ya venció.` };
    }
  }
  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) {
    return { valid: false, error: `El cupón "${coupon.code}" alcanzó su límite de usos.` };
  }
  const baseCop = Math.max(0, Math.round(Number(params.amountCop) || 0));
  if (coupon.min_order_cop > 0 && baseCop < coupon.min_order_cop) {
    return {
      valid: false,
      error: `Este cupón requiere una compra mínima de $${coupon.min_order_cop.toLocaleString('es-CO')} COP.`,
    };
  }

  let rawDiscount = 0;
  if (coupon.discount_type === 'pct') {
    const safePct = Math.min(50, Math.max(1, coupon.discount_value));
    rawDiscount = Math.round((baseCop * safePct) / 100 / 100) * 100;
  } else {
    rawDiscount = Math.max(100, Math.round(coupon.discount_value / 100) * 100);
  }

  // Asegurar que el total nunca sea menor a 1.000 COP ni se descuente más del 50% del total base
  const maxAllowedDiscount = Math.max(0, Math.min(baseCop - 1000, Math.round((baseCop * 0.5) / 100) * 100));
  const discountCop = Math.max(0, Math.min(rawDiscount, maxAllowedDiscount));
  const finalAmountCop = Math.max(1000, baseCop - discountCop);
  const summary =
    coupon.discount_type === 'pct'
      ? `${coupon.discount_value}% de descuento`
      : `$${coupon.discount_value.toLocaleString('es-CO')} COP de descuento`;

  return { valid: true, coupon, discountCop, finalAmountCop, summary };
}

export function consumeCouponAtomic(couponId: string): boolean {
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE coupons
       SET used_count = used_count + 1, updated_at = ?
       WHERE id = ? AND active = 1 AND (max_uses IS NULL OR used_count < max_uses)`
    )
    .run(now, couponId);
  return (result.changes ?? 0) > 0;
}

export function listAllCoupons(): CouponRecord[] {
  try {
    return db
      .prepare(`SELECT * FROM coupons ORDER BY created_at DESC`)
      .all() as unknown as CouponRecord[];
  } catch {
    return [];
  }
}

export function createCouponRecord(input: {
  code: string;
  description?: string;
  discountType: 'pct' | 'fixed';
  discountValue: number;
  minOrderCop?: number;
  maxUses?: number | null;
  expiresAt?: string | null;
  createdBy: string;
}): { ok: true; coupon: CouponRecord } | { ok: false; error: string } {
  const code = normalizeCouponCode(input.code);
  if (code.length < 3) {
    return { ok: false, error: 'El código debe tener al menos 3 caracteres (letras o números).' };
  }
  const existing = getCouponByCode(code);
  if (existing) {
    return { ok: false, error: `Ya existe un cupón con el código "${code}".` };
  }
  const discountType = input.discountType === 'fixed' ? 'fixed' : 'pct';
  const rawVal = Math.round(Number(input.discountValue) || 0);
  if (discountType === 'pct' && (rawVal < 1 || rawVal > 50)) {
    return { ok: false, error: 'El porcentaje debe estar entre 1% y 50%.' };
  }
  if (discountType === 'fixed' && (rawVal < 500 || rawVal > 200000)) {
    return { ok: false, error: 'El descuento fijo debe estar entre $500 y $200.000 COP.' };
  }
  const minOrderCop = Math.max(0, Math.round(Number(input.minOrderCop) || 0));
  const maxUses =
    input.maxUses !== undefined && input.maxUses !== null && Number.isFinite(Number(input.maxUses)) && Number(input.maxUses) > 0
      ? Math.round(Number(input.maxUses))
      : null;
  let expiresAt: string | null = null;
  if (input.expiresAt && input.expiresAt.trim()) {
    const parsed = new Date(input.expiresAt.trim());
    if (!Number.isFinite(parsed.getTime())) {
      return { ok: false, error: 'La fecha de vencimiento no es válida.' };
    }
    expiresAt = parsed.toISOString();
  }

  const id = ulid();
  const now = new Date().toISOString();
  const description = String(input.description || '').trim().slice(0, 140);
  db.prepare(
    `INSERT INTO coupons (
      id, code, description, discount_type, discount_value, min_order_cop,
      max_uses, used_count, expires_at, active, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?, ?)`
  ).run(
    id,
    code,
    description,
    discountType,
    rawVal,
    minOrderCop,
    maxUses,
    expiresAt,
    input.createdBy || 'admin',
    now,
    now
  );
  const created = db
    .prepare(`SELECT * FROM coupons WHERE id = ?`)
    .get(id) as unknown as CouponRecord;
  return { ok: true, coupon: created };
}

export function setCouponActive(id: string, active: boolean): boolean {
  const res = db
    .prepare(`UPDATE coupons SET active = ?, updated_at = ? WHERE id = ?`)
    .run(active ? 1 : 0, new Date().toISOString(), id);
  return (res.changes ?? 0) > 0;
}

export function deleteCouponRecord(id: string): boolean {
  const res = db.prepare(`DELETE FROM coupons WHERE id = ?`).run(id);
  return (res.changes ?? 0) > 0;
}

export interface AdminAnalyticsSummary {
  days: number;
  totals: {
    revenueCop: number;
    completedOrders: number;
    pendingOrders: number;
    avgTicketCop: number;
    couponDiscountCop: number;
    couponOrders: number;
  };
  daily: Array<{
    date: string;
    label: string;
    revenueCop: number;
    orders: number;
  }>;
  byMethod: Array<{
    method: string;
    label: string;
    revenueCop: number;
    orders: number;
  }>;
  topProducts: Array<{
    productName: string;
    orders: number;
    revenueCop: number;
  }>;
}

export function getAdminAnalytics(days = 14): AdminAnalyticsSummary {
  const safeDays = Math.min(30, Math.max(7, Math.round(days)));
  const startDate = new Date();
  startDate.setUTCHours(0, 0, 0, 0);
  startDate.setUTCDate(startDate.getUTCDate() - (safeDays - 1));
  const sinceIso = startDate.toISOString();

  const dailyBuckets = new Map<string, { date: string; label: string; revenueCop: number; orders: number }>();
  for (let i = 0; i < safeDays; i += 1) {
    const d = new Date(startDate.getTime());
    d.setUTCDate(startDate.getUTCDate() + i);
    const key = d.toISOString().slice(0, 10);
    const label = `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
    dailyBuckets.set(key, { date: key, label, revenueCop: 0, orders: 0 });
  }

  const allTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN estado IN ('completed', 'delivering', 'paid') THEN monto_cop ELSE 0 END), 0) AS revenue_cop,
        COALESCE(SUM(CASE WHEN estado IN ('completed', 'delivering', 'paid') THEN 1 ELSE 0 END), 0) AS completed_orders,
        COALESCE(SUM(CASE WHEN estado IN ('pending_payment', 'pending_verification') THEN 1 ELSE 0 END), 0) AS pending_orders,
        COALESCE(SUM(CASE WHEN coupon_code IS NOT NULL AND coupon_code != '' AND estado != 'cancelled' AND estado != 'rejected' THEN coupon_discount_cop ELSE 0 END), 0) AS coupon_discount_cop,
        COALESCE(SUM(CASE WHEN coupon_code IS NOT NULL AND coupon_code != '' AND estado != 'cancelled' AND estado != 'rejected' THEN 1 ELSE 0 END), 0) AS coupon_orders
       FROM orders
       WHERE origen = 'compra'`
    )
    .get() as unknown as {
      revenue_cop: number;
      completed_orders: number;
      pending_orders: number;
      coupon_discount_cop: number;
      coupon_orders: number;
    };

  const dailyRows = db
    .prepare(
      `SELECT SUBSTR(created_at, 1, 10) AS day_key,
              COUNT(*) AS orders,
              COALESCE(SUM(monto_cop), 0) AS revenue_cop
       FROM orders
       WHERE origen = 'compra'
         AND estado IN ('completed', 'delivering', 'paid')
         AND created_at >= ?
       GROUP BY day_key`
    )
    .all(sinceIso) as unknown as Array<{ day_key: string; orders: number; revenue_cop: number }>;

  for (const row of dailyRows) {
    const bucket = dailyBuckets.get(row.day_key);
    if (bucket) {
      bucket.orders = Number(row.orders) || 0;
      bucket.revenueCop = Number(row.revenue_cop) || 0;
    }
  }

  const methodRows = db
    .prepare(
      `SELECT metodo_pago,
              COUNT(*) AS orders,
              COALESCE(SUM(monto_cop), 0) AS revenue_cop
       FROM orders
       WHERE origen = 'compra'
         AND estado IN ('completed', 'delivering', 'paid')
       GROUP BY metodo_pago
       ORDER BY revenue_cop DESC`
    )
    .all() as unknown as Array<{ metodo_pago: string; orders: number; revenue_cop: number }>;

  const methodLabel = (m: string): string => {
    if (m === 'breb_manual') return 'Bre-B Colombia';
    if (m === 'binance_pay') return 'Binance / USDT';
    if (m === 'card_checkout') return 'Tarjeta';
    return m;
  };

  const topRows = db
    .prepare(
      `SELECT p.nombre AS product_name,
              COUNT(*) AS orders,
              COALESCE(SUM(o.monto_cop), 0) AS revenue_cop
       FROM orders o
       JOIN products p ON p.id = o.product_id
       WHERE o.origen = 'compra'
         AND o.estado IN ('completed', 'delivering', 'paid')
       GROUP BY o.product_id
       ORDER BY revenue_cop DESC, orders DESC
       LIMIT 5`
    )
    .all() as unknown as Array<{ product_name: string; orders: number; revenue_cop: number }>;

  const revenueCop = Number(allTotals?.revenue_cop) || 0;
  const completedOrders = Number(allTotals?.completed_orders) || 0;

  return {
    days: safeDays,
    totals: {
      revenueCop,
      completedOrders,
      pendingOrders: Number(allTotals?.pending_orders) || 0,
      avgTicketCop: completedOrders > 0 ? Math.round(revenueCop / completedOrders) : 0,
      couponDiscountCop: Number(allTotals?.coupon_discount_cop) || 0,
      couponOrders: Number(allTotals?.coupon_orders) || 0,
    },
    daily: Array.from(dailyBuckets.values()),
    byMethod: methodRows.map((m) => ({
      method: m.metodo_pago,
      label: methodLabel(m.metodo_pago),
      revenueCop: Number(m.revenue_cop) || 0,
      orders: Number(m.orders) || 0,
    })),
    topProducts: topRows.map((t) => ({
      productName: t.product_name,
      orders: Number(t.orders) || 0,
      revenueCop: Number(t.revenue_cop) || 0,
    })),
  };
}



