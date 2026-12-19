export type CatalogSortOption = 'recommended' | 'popular' | 'price_asc' | 'price_desc' | 'name_asc';
export type CatalogCardCategory = 'all' | 'gaming' | 'stores' | 'streaming' | 'prepaid';

export interface LatamCountryConfig {
  code: string;
  name: string;
  currency: string;
  symbol: string;
  locale: string;
  defaultRatePerUsd: number;
  fxRate?: number;
  roundingStep: number;
  decimals: number;
  supportsBreb: boolean;
}

export interface BinancePublicStatus {
  enabled: boolean;
  apiConfigured: boolean;
  manualConfigured: boolean;
  payId: string;
  accountName: string;
  usdtTrc20: string;
  usdtBep20: string;
}

export interface CardGatewayPublicStatus {
  enabled: boolean;
  preferred: 'auto' | 'stripe' | 'wompi' | 'mercadopago' | string;
  stripeConfigured: boolean;
  wompiConfigured: boolean;
  mercadopagoConfigured: boolean;
  mercadopagoInvalidReason?: string | null;
}

export interface PaymentMethodsStatus {
  breb: boolean;
  binance: BinancePublicStatus;
  card: CardGatewayPublicStatus;
}

export interface CurrenciesResponse {
  countries: LatamCountryConfig[];
  rates: Record<string, number>;
  updatedAt: string | null;
  paymentMethods: PaymentMethodsStatus;
}

export interface EmailConfigStatus {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'none' | string;
  from: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  hasResendKey: boolean;
  hasSmtpPass: boolean;
}

export interface CatalogProduct {
  id: string;
  nombre: string;
  diamantes: number;
  region: 'Colombia' | 'LATAM' | string;
  precio_venta_cop: number;
  previous_price_cop?: number | null;
  precio_local?: number;
  precio_usdt?: number;
  currency?: string;
  activo: number;
  redemption_coins: number | null;
  image_key: 'diamonds' | 'booyah' | 'giftcard' | 'game' | string;
  provider_name?: 'centralone' | string;
  product_type?: 'game_topup' | 'gift_card' | string;
  requires_target?: number;
  brand?: string;
  target_fields?: string[];
  sales_count?: number;
  card_category?: CatalogCardCategory | null;
  updated_at: string;
}

export interface CatalogFacetBrand {
  brand: string;
  product_type: string;
  count: number;
}

export interface CatalogFacetRegion {
  region: string;
  count: number;
}

export interface CatalogFacets {
  counts: {
    all: number;
    game_topup: number;
    gift_card: number;
  };
  cardTypes?: {
    all: number;
    gaming: number;
    stores: number;
    streaming: number;
    prepaid: number;
  };
  brands: CatalogFacetBrand[];
  regions: CatalogFacetRegion[];
}

export interface CatalogResponse {
  products: CatalogProduct[];
  total: number;
  limit: number;
  offset: number;
  sort?: CatalogSortOption;
  facets?: CatalogFacets;
  config?: {
    paymentGateway: string;
    brebKey: string;
    currency: string;
    countryCode?: string;
    countryName?: string;
    fxRate?: number;
    supportsBreb?: boolean;
    paymentMethods?: PaymentMethodsStatus;
    autoDeliveryEnabled?: boolean;
    testMode: boolean;
  };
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

export interface RechargeRankingItem {
  rank: number;
  nick: string;
  playerIdMasked: string;
  brand?: string;
  totalRecargas: number;
  totalDiamantes: number;
  ultimaRecarga: string;
}

export interface RechargeRankingResponse {
  ranking: RechargeRankingItem[];
  stats: {
    totalOrders: number;
    totalDiamonds: number;
    uniquePlayers: number;
  };
  updatedAt: string;
}

export interface AdminNotificationItem {
  id: string;
  tipo: 'new_order' | 'proof_uploaded' | 'redeem_order' | string;
  titulo: string;
  mensaje: string;
  order_ref: string | null;
  monto_cop: number;
  leida: number;
  created_at: string;
}

export interface NotificationConfig {
  telegramConfigured: boolean;
  telegramChatId: string;
  telegramTokenMasked: string;
  webhookUrl: string;
}

export interface ProofAnalysisResult {
  analyzed: boolean;
  aiAvailable: boolean;
  isValidReceipt: boolean;
  matched: boolean;
  amountMatched: boolean;
  destinationMatched?: boolean;
  messageMatched?: boolean;
  detectedAmountCop: number | null;
  detectedAmountUsdt?: number | null;
  detectedTxId?: string | null;
  detectedMessage: string | null;
  detectedDestination: string | null;
  detectedStatus: string | null;
  confidence: number;
  reason: string;
  analyzedAt: string;
}

export interface BinanceSessionPayload {
  mode: 'merchant_api' | 'direct_transfer' | 'unconfigured';
  configured: boolean;
  amountUsdt: number;
  payId: string;
  accountName: string;
  usdtTrc20: string;
  usdtBep20: string;
  checkoutUrl: string | null;
  qrDataUrl: string | null;
  prepayId: string | null;
  expiresAt?: string;
}

export interface CardCheckoutPayload {
  configured: boolean;
  provider: 'stripe' | 'wompi' | 'mercadopago' | 'none';
  checkoutUrl: string | null;
  sessionId: string | null;
  currencyCharged: string;
  amountCharged: number;
  message?: string;
  expiresAt?: string;
}

export interface OrderDetail {
  order_ref: string;
  player_id: string;
  nick_verificado: string;
  product_id: string;
  product_name: string;
  diamantes: number;
  region: string;
  product_type?: 'game_topup' | 'gift_card' | string;
  brand?: string;
  requires_target?: number;
  delivered_codes?: string[] | null;
  monto_cop: number;
  currency?: string;
  monto_local?: number | null;
  monto_usdt?: number | null;
  country_code?: string | null;
  customer_email?: string | null;
  email_status?: string | null;
  external_checkout_url?: string | null;
  metodo_pago: string;
  coupon_code?: string | null;
  coupon_discount_cop?: number | null;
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
  verification_message?: string | null;
  proof_analysis?: ProofAnalysisResult | null;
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

export interface VipSummaryLite {
  tierId: VipTierId;
  tierName: string;
  vipPoints: number;
  totalDiamonds?: number;
  vipRouletteUnlocked?: boolean;
  accumulatedUnlocked?: boolean;
  accumulatedClaimed?: boolean;
  purchaseDiscountPct: number;
  redeemDiscountPct: number;
  purchaseCoinsMultiplier: number;
  activityBonusPct: number;
  claimableCount: number;
}

export type VipTierId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';
export type VipWheelType = 'weekly' | 'elite';

export interface VipRouletteSegment {
  id: string;
  label: string;
  type: 'coins' | 'diamonds';
  value: number;
  productId?: string;
  weight: number;
}

export interface VipDiamondRewardItem {
  id: string;
  source: string;
  diamonds: number;
  productId: string;
  playerId: string | null;
  orderRef: string | null;
  status: string;
  createdAt: string;
}

export interface VipTierConfig {
  id: VipTierId;
  rank: number;
  name: string;
  tagline: string;
  minPoints: number;
  purchaseDiscountPct: number;
  redeemDiscountPct: number;
  purchaseCoinsMultiplier: number;
  activityBonusPct: number;
  extraDailyGameCap: number;
  milestoneCoins: number;
  milestoneTickets: number;
  monthlyCoins: number;
  monthlyTickets: number;
  bonusTicketsPerPurchase: number;
  perks: string[];
}

export interface VipOverview {
  userId: string;
  walletBalance: number;
  vipPoints: number;
  suggestedPlayerId: string;
  stats: {
    completedOrders: number;
    totalSpentCop: number;
    totalDiamonds: number;
    streakDays: number;
  };
  currentTier: VipTierConfig;
  nextTier: VipTierConfig | null;
  pointsToNextTier: number;
  progressPct: number;
  tiers: VipTierConfig[];
  milestones: Array<{
    tierId: VipTierId;
    name: string;
    minPoints: number;
    coins: number;
    tickets: number;
    unlocked: boolean;
    claimed: boolean;
    claimable: boolean;
  }>;
  monthlyReward: {
    period: string;
    eligible: boolean;
    claimed: boolean;
    coins: number;
    tickets: number;
  };
  accumulatedRecharge: {
    targetDiamonds: number;
    rewardDiamonds: number;
    currentDiamonds: number;
    remainingDiamonds: number;
    progressPct: number;
    unlocked: boolean;
    claimed: boolean;
    orderRef: string | null;
    rewardStatus: string | null;
    claimedAt: string | null;
  };
  vipRoulettes: {
    minDiamondsRequired: number;
    currentDiamonds: number;
    remainingDiamondsToUnlock: number;
    unlocked: boolean;
    eliteSpinCostCoins: number;
    weeklyCooldownUntil: string | null;
    eliteCooldownUntil: string | null;
    weeklySegments: VipRouletteSegment[];
    eliteSegments: VipRouletteSegment[];
  };
  diamondRewards: VipDiamondRewardItem[];
  recentClaims: Array<{
    claimKey: string;
    tierId: string;
    coinsAwarded: number;
    ticketsAwarded: number;
    createdAt: string;
  }>;
}

export interface DynamicsOverview {
  userId: string;
  walletBalance: number;
  activeDiscountPct: number;
  vipDiscountPct?: number;
  vipSummary?: VipSummaryLite;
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

export interface CouponValidationResult {
  valid: boolean;
  code?: string;
  description?: string;
  discountType?: 'pct' | 'fixed';
  discountValue?: number;
  discountCop?: number;
  finalAmountCop?: number;
  minOrderCop?: number;
  summary?: string;
  error?: string;
}

export interface AdminCouponRecord {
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

