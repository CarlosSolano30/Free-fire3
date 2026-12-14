export interface CatalogProduct {
  id: string;
  nombre: string;
  diamantes: number;
  region: 'Colombia' | 'LATAM' | string;
  precio_venta_cop: number;
  activo: number;
  redemption_coins: number | null;
  image_key: 'diamonds' | 'booyah' | string;
  updated_at: string;
}

export interface RecentDelivery {
  ref: string;
  nick: string;
  producto: string;
  region: string;
  diamantes?: number;
  origen: string;
  fecha: string;
}

export interface OrderDetail {
  order_ref: string;
  player_id: string;
  nick_verificado: string;
  product_id: string;
  product_name: string;
  diamantes: number;
  region: string;
  monto_cop: number;
  metodo_pago: string;
  origen: 'compra' | 'canje' | string;
  estado:
    | 'pending_payment'
    | 'pending_verification'
    | 'paid'
    | 'delivering'
    | 'completed'
    | 'manual_review'
    | 'failed'
    | 'refunded'
    | string;
  payment_id: string | null;
  comprobante_url: string | null;
  fallback_doc_or_phone: string | null;
  provider_order_id: string | null;
  discount_pct: number;
  created_at: string;
  updated_at: string;
}

export interface GatewaySession {
  provider: 'wompi' | 'bold';
  paymentId: string;
  qrDataUrl: string;
  brebDeepLink: string;
  sandboxSignature: string;
  sandboxMode: boolean;
  expiresAt: string;
}

export interface DynamicsOverview {
  userId: string;
  walletBalance: number;
  activeDiscountPct: number;
  minRedeemCoins: number;
  budget: {
    periodo: string;
    ventasCop: number;
    fichasEmitidas: number;
    fichasCanjeadas: number;
    valorPremiosCop: number;
    topePctVentas: number;
    limiteCop: number;
    pausadoManual: boolean;
    pausadoPorPresupuesto: boolean;
    dinamicasActivas: boolean;
  };
  ledger: Array<{
    id: string;
    delta: number;
    motivo: string;
    referencia_id: string;
    saldo_resultante: number;
    fecha: string;
  }>;
  streak: {
    dias_consecutivos: number;
    ultimo_dia: string | null;
  };
  missions: Array<{
    id: string;
    titulo: string;
    descripcion: string;
    tipo: string;
    meta: number;
    recompensa_fichas: number;
    action_url?: string | null;
    progreso: number;
    completada: number;
  }>;
  linkVisits?: Record<string, { visitToken: string; openedAt: string }>;
  cooldowns: Record<string, string | null>;
  rouletteSegments: Array<{
    id: string;
    label: string;
    type: string;
    value: number;
    weight: number;
  }>;
  raffle: {
    id: string;
    titulo: string;
    premio_nombre: string;
    premio_diamantes: number;
    ticket_amount_cop: number;
    fecha_sorteo: string;
    estado: string;
    semilla_publica: string;
    ganador_user_id: string | null;
    userTickets: number;
    totalTickets: number;
    hasFreeEntry: boolean;
  } | null;
  ranking: Array<{
    rank: number;
    alias: string;
    fichas: number;
  }>;
}
