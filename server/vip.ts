import crypto from 'node:crypto';
import { ulid } from 'ulid';
import { getSessionSecret } from './auth.ts';
import {
  appendCoinsLedger,
  currentPeriodKey,
  db,
  ensureWallet,
  getUserNotificationEmail,
  recordAuditLog,
} from './db.ts';
import { createAdminNotification } from './notifications.ts';
import { deliverOrderToProvider } from './orchestrator.ts';
import { getCachedPlayerNickname } from './playerLookup.ts';

export type VipTierId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';
export type VipWheelType = 'weekly' | 'elite';

export const ACCUMULATED_RECHARGE_TARGET_DIAMONDS = 3000;
export const ACCUMULATED_RECHARGE_REWARD_DIAMONDS = 1000;
export const ACCUMULATED_RECHARGE_PRODUCT_ID = 'ff-1166-co';

export const VIP_ROULETTE_MIN_DIAMONDS = 6000; // Requiere más de 6.000 diamantes recargados (6.001+)
export const VIP_ROULETTE_ELITE_COST_COINS = 450;
export const VIP_ROULETTE_WEEKLY_COOLDOWN_MINUTES = 7 * 24 * 60;
export const VIP_ROULETTE_ELITE_COOLDOWN_MINUTES = 30;

export interface VipRouletteSegment {
  id: string;
  label: string;
  type: 'coins' | 'diamonds';
  value: number;
  productId?: string;
  weight: number;
}

export const VIP_WEEKLY_ROULETTE_SEGMENTS: VipRouletteSegment[] = [
  { id: 'vw-150f', label: '+150 Fichas', type: 'coins', value: 150, weight: 38 },
  { id: 'vw-110d', label: '110 Diamantes', type: 'diamonds', value: 110, productId: 'ff-110-co', weight: 22 },
  { id: 'vw-300f', label: '+300 Fichas', type: 'coins', value: 300, weight: 24 },
  { id: 'vw-341d', label: '341 Diamantes', type: 'diamonds', value: 341, productId: 'ff-341-co', weight: 9 },
  { id: 'vw-572d', label: '572 Diamantes', type: 'diamonds', value: 572, productId: 'ff-572-co', weight: 5 },
  { id: 'vw-1000d', label: '1.000 Diamantes', type: 'diamonds', value: 1000, productId: 'ff-1166-co', weight: 2 },
];

export const VIP_ELITE_ROULETTE_SEGMENTS: VipRouletteSegment[] = [
  { id: 've-200f', label: '+200 Fichas', type: 'coins', value: 200, weight: 34 },
  { id: 've-110d', label: '110 Diamantes', type: 'diamonds', value: 110, productId: 'ff-110-co', weight: 26 },
  { id: 've-500f', label: '+500 Fichas', type: 'coins', value: 500, weight: 19 },
  { id: 've-341d', label: '341 Diamantes', type: 'diamonds', value: 341, productId: 'ff-341-co', weight: 12 },
  { id: 've-572d', label: '572 Diamantes', type: 'diamonds', value: 572, productId: 'ff-572-co', weight: 6 },
  { id: 've-1000d', label: '1.000 Diamantes', type: 'diamonds', value: 1000, productId: 'ff-1166-co', weight: 3 },
];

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

export const VIP_TIERS: VipTierConfig[] = [
  {
    id: 'bronze',
    rank: 1,
    name: 'Bronce',
    tagline: 'Acceso inicial al club de recompensas BooyahDrop',
    minPoints: 0,
    purchaseDiscountPct: 0,
    redeemDiscountPct: 0,
    purchaseCoinsMultiplier: 1.0,
    activityBonusPct: 0,
    extraDailyGameCap: 0,
    milestoneCoins: 0,
    milestoneTickets: 0,
    monthlyCoins: 0,
    monthlyTickets: 0,
    bonusTicketsPerPurchase: 0,
    perks: [
      '2 Fichas base por cada $1.000 COP en compras completadas',
      'Acceso completo a ruleta diaria, racha y minijuegos',
      'Acumulación automática hacia la meta de 3.000 Diamantes (+1.000 D gratis)',
    ],
  },
  {
    id: 'silver',
    rank: 2,
    name: 'Plata',
    tagline: 'Primer escalón preferencial para jugadores frecuentes',
    minPoints: 50,
    purchaseDiscountPct: 2,
    redeemDiscountPct: 3,
    purchaseCoinsMultiplier: 1.25,
    activityBonusPct: 15,
    extraDailyGameCap: 15,
    milestoneCoins: 50,
    milestoneTickets: 1,
    monthlyCoins: 45,
    monthlyTickets: 1,
    bonusTicketsPerPurchase: 0,
    perks: [
      '2% de descuento VIP automático en diamantes y tarjetas',
      '3% de ahorro en Fichas al canjear paquetes en Tienda de Canje',
      '1.25x Fichas por compra + 15% extra en racha diaria y minijuegos',
      'Bono de ascenso (+50 Fichas) y cofre mensual (+45 Fichas + 1 ticket)',
    ],
  },
  {
    id: 'gold',
    rank: 3,
    name: 'Oro',
    tagline: 'Ahorro constante en recargas y mayor ritmo de Fichas',
    minPoints: 150,
    purchaseDiscountPct: 4,
    redeemDiscountPct: 6,
    purchaseCoinsMultiplier: 1.5,
    activityBonusPct: 25,
    extraDailyGameCap: 30,
    milestoneCoins: 120,
    milestoneTickets: 2,
    monthlyCoins: 90,
    monthlyTickets: 2,
    bonusTicketsPerPurchase: 1,
    perks: [
      '4% de descuento VIP automático en diamantes y tarjetas',
      '6% de ahorro en Fichas en Tienda de Canje',
      '1.5x Fichas por compra + 25% extra en racha diaria y minijuegos',
      '+1 ticket extra de sorteo en cada compra y tope diario ampliado (+30 Fichas)',
      'Bono de ascenso (+120 Fichas) y cofre mensual (+90 Fichas + 2 tickets)',
    ],
  },
  {
    id: 'platinum',
    rank: 4,
    name: 'Platino',
    tagline: 'Beneficios avanzados para recargadores y coleccionistas',
    minPoints: 350,
    purchaseDiscountPct: 6,
    redeemDiscountPct: 10,
    purchaseCoinsMultiplier: 1.75,
    activityBonusPct: 40,
    extraDailyGameCap: 50,
    milestoneCoins: 250,
    milestoneTickets: 3,
    monthlyCoins: 160,
    monthlyTickets: 3,
    bonusTicketsPerPurchase: 1,
    perks: [
      '6% de descuento VIP automático en diamantes y tarjetas',
      '10% de ahorro en Fichas en Tienda de Canje',
      '1.75x Fichas por compra + 40% extra en racha diaria y minijuegos',
      '+1 ticket extra de sorteo por compra y tope diario ampliado (+50 Fichas)',
      'Bono de ascenso (+250 Fichas) y cofre mensual (+160 Fichas + 3 tickets)',
    ],
  },
  {
    id: 'diamond',
    rank: 5,
    name: 'Diamante Elite',
    tagline: 'Máximo rango con doble Fichas, ruletas VIP y descuento top',
    minPoints: 700,
    purchaseDiscountPct: 8,
    redeemDiscountPct: 15,
    purchaseCoinsMultiplier: 2.0,
    activityBonusPct: 60,
    extraDailyGameCap: 70,
    milestoneCoins: 500,
    milestoneTickets: 5,
    monthlyCoins: 300,
    monthlyTickets: 5,
    bonusTicketsPerPurchase: 2,
    perks: [
      '8% de descuento VIP automático en diamantes y tarjetas',
      '15% de ahorro en Fichas al canjear paquetes de diamantes',
      '2.0x doble Fichas por compra + 60% extra en racha y minijuegos',
      'Acceso a Ruletas VIP (>6.000 diamantes) con premios de hasta 1.000 diamantes',
      'Bono de ascenso (+500 Fichas) y cofre mensual (+300 Fichas + 5 tickets)',
    ],
  },
];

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

export function computeDiscountedRedeemCoins(baseCoins: number, redeemDiscountPct: number): number {
  if (baseCoins <= 0 || redeemDiscountPct <= 0) return baseCoins;
  const discounted = Math.round(baseCoins * (1 - redeemDiscountPct / 100));
  return Math.max(100, discounted);
}

export function getTierForPoints(points: number): VipTierConfig {
  let matched = VIP_TIERS[0];
  for (const tier of VIP_TIERS) {
    if (points >= tier.minPoints) {
      matched = tier;
    }
  }
  return matched;
}

export function resolveUserPlayerTarget(
  userId: string,
  providedPlayerId?: string
): { playerId: string; nick: string } | null {
  const cleanedInput = String(providedPlayerId || '').replace(/\D+/g, '').trim();
  if (/^\d{5,16}$/.test(cleanedInput)) {
    const cached = getCachedPlayerNickname('Free Fire', cleanedInput);
    const orderNick = db
      .prepare(
        `SELECT nick_verificado FROM orders
         WHERE player_id = ? AND nick_verificado IS NOT NULL AND nick_verificado != ''
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(cleanedInput) as { nick_verificado: string } | undefined;
    return {
      playerId: cleanedInput,
      nick: cached?.nickname || orderNick?.nick_verificado || `Jugador ${cleanedInput.slice(-4)}`,
    };
  }

  if (userId.startsWith('fb_')) {
    const gp = db
      .prepare(
        `SELECT favorite_player_id, favorite_nick, display_name FROM google_profiles WHERE user_id = ?`
      )
      .get(userId) as
      | { favorite_player_id: string; favorite_nick: string; display_name: string }
      | undefined;
    const pid = String(gp?.favorite_player_id || '').replace(/\D+/g, '').trim();
    if (/^\d{5,16}$/.test(pid)) {
      return {
        playerId: pid,
        nick: gp?.favorite_nick || gp?.display_name || `Jugador ${pid.slice(-4)}`,
      };
    }
  }

  if (userId.startsWith('acct_')) {
    const acctId = userId.slice(5);
    const acct = db
      .prepare(
        `SELECT player_id, favorite_player_id, favorite_nick, display_name FROM user_accounts WHERE id = ?`
      )
      .get(acctId) as
      | {
          player_id: string | null;
          favorite_player_id: string;
          favorite_nick: string;
          display_name: string;
        }
      | undefined;
    const pid = String(acct?.player_id || acct?.favorite_player_id || '').replace(/\D+/g, '').trim();
    if (/^\d{5,16}$/.test(pid)) {
      return {
        playerId: pid,
        nick: acct?.favorite_nick || acct?.display_name || `Jugador ${pid.slice(-4)}`,
      };
    }
  }

  const recentOrder = db
    .prepare(
      `SELECT o.player_id, o.nick_verificado
       FROM orders o
       JOIN products p ON p.id = o.product_id
       WHERE o.user_id = ?
         AND o.estado = 'completed'
         AND LOWER(COALESCE(p.brand, 'Free Fire')) = 'free fire'
         AND o.player_id GLOB '[0-9]*'
       ORDER BY o.updated_at DESC
       LIMIT 1`
    )
    .get(userId) as { player_id: string; nick_verificado: string } | undefined;

  if (recentOrder && /^\d{5,16}$/.test(recentOrder.player_id)) {
    return {
      playerId: recentOrder.player_id,
      nick: recentOrder.nick_verificado || `Jugador ${recentOrder.player_id.slice(-4)}`,
    };
  }

  return null;
}

function getVipCooldownUntil(userId: string, juego: string): string | null {
  const row = db
    .prepare(`SELECT disponible_desde FROM game_cooldowns WHERE user_id = ? AND juego = ?`)
    .get(userId, juego) as { disponible_desde: string } | undefined;
  if (!row) return null;
  if (new Date(row.disponible_desde).getTime() > Date.now()) {
    return row.disponible_desde;
  }
  return null;
}

function setVipCooldown(userId: string, juego: string, minutes: number): string {
  const until = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO game_cooldowns (user_id, juego, disponible_desde) VALUES (?, ?, ?)
     ON CONFLICT(user_id, juego) DO UPDATE SET disponible_desde = excluded.disponible_desde`
  ).run(userId, juego, until);
  return until;
}

function signVipSeed(nonce: string, payload: unknown): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${nonce}:${JSON.stringify(payload)}`)
    .digest('hex');
}

export function getUserVipStats(userId: string) {
  const orderAgg = db
    .prepare(
      `SELECT
         COUNT(*) as completed_orders,
         COALESCE(SUM(o.monto_cop), 0) as total_spent_cop,
         COALESCE(SUM(p.diamantes), 0) as total_diamonds
       FROM orders o
       JOIN products p ON p.id = o.product_id
       WHERE o.user_id = ? AND o.origen = 'compra' AND o.estado = 'completed'`
    )
    .get(userId) as {
    completed_orders: number;
    total_spent_cop: number;
    total_diamonds: number;
  };

  const streakRow = db
    .prepare(`SELECT dias_consecutivos FROM streaks WHERE user_id = ?`)
    .get(userId) as { dias_consecutivos: number } | undefined;

  const completedOrders = Number(orderAgg?.completed_orders || 0);
  const totalSpentCop = Number(orderAgg?.total_spent_cop || 0);
  const totalDiamonds = Number(orderAgg?.total_diamonds || 0);
  const streakDays = Number(streakRow?.dias_consecutivos || 0);

  // Fórmula transparente y determinista: 1 pt por $1.000 COP + 15 pts por compra + 5 pts por día de racha
  const vipPoints = Math.floor(totalSpentCop / 1000) + completedOrders * 15 + streakDays * 5;
  const currentTier = getTierForPoints(vipPoints);

  return {
    completedOrders,
    totalSpentCop,
    totalDiamonds,
    streakDays,
    vipPoints,
    currentTier,
  };
}

export function getUserVipOverview(userId: string): VipOverview {
  const wallet = ensureWallet(userId);
  const stats = getUserVipStats(userId);
  const { currentTier, vipPoints, totalDiamonds } = stats;

  const currentIdx = VIP_TIERS.findIndex((t) => t.id === currentTier.id);
  const nextTier = currentIdx >= 0 && currentIdx + 1 < VIP_TIERS.length ? VIP_TIERS[currentIdx + 1] : null;
  const pointsToNextTier = nextTier ? Math.max(0, nextTier.minPoints - vipPoints) : 0;

  let progressPct = 100;
  if (nextTier) {
    const span = Math.max(1, nextTier.minPoints - currentTier.minPoints);
    progressPct = Math.max(
      0,
      Math.min(100, Math.round(((vipPoints - currentTier.minPoints) / span) * 100))
    );
  }

  const claimRows = db
    .prepare(
      `SELECT claim_key, tier_id, coins_awarded, tickets_awarded, created_at
       FROM vip_claims
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId) as Array<{
    claim_key: string;
    tier_id: string;
    coins_awarded: number;
    tickets_awarded: number;
    created_at: string;
  }>;

  const claimedKeys = new Set(claimRows.map((r) => r.claim_key));
  const period = currentPeriodKey();
  const monthlyKey = `monthly:${period}`;

  const milestones = VIP_TIERS.filter((t) => t.milestoneCoins > 0).map((t) => {
    const unlocked = vipPoints >= t.minPoints;
    const claimed = claimedKeys.has(`milestone:${t.id}`);
    return {
      tierId: t.id,
      name: t.name,
      minPoints: t.minPoints,
      coins: t.milestoneCoins,
      tickets: t.milestoneTickets,
      unlocked,
      claimed,
      claimable: unlocked && !claimed,
    };
  });

  const accClaimKey = 'accumulated_recharge:3000';
  const accClaimedRow = claimRows.find((r) => r.claim_key === accClaimKey);
  const accRewardRow = db
    .prepare(
      `SELECT id, order_ref, status, created_at
       FROM vip_diamond_rewards
       WHERE user_id = ? AND source = 'accumulated_3000'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(userId) as
    | { id: string; order_ref: string | null; status: string; created_at: string }
    | undefined;

  const accProgressPct = Math.max(
    0,
    Math.min(100, Math.round((totalDiamonds / ACCUMULATED_RECHARGE_TARGET_DIAMONDS) * 100))
  );
  const accRemaining = Math.max(0, ACCUMULATED_RECHARGE_TARGET_DIAMONDS - totalDiamonds);

  const rouletteUnlocked = totalDiamonds > VIP_ROULETTE_MIN_DIAMONDS;
  const rouletteRemaining = rouletteUnlocked ? 0 : VIP_ROULETTE_MIN_DIAMONDS + 1 - totalDiamonds;

  const diamondRewards = db
    .prepare(
      `SELECT id, source, diamonds, product_id, player_id, order_ref, status, created_at
       FROM vip_diamond_rewards
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 12`
    )
    .all(userId) as Array<{
    id: string;
    source: string;
    diamonds: number;
    product_id: string;
    player_id: string | null;
    order_ref: string | null;
    status: string;
    created_at: string;
  }>;

  const target = resolveUserPlayerTarget(userId);

  return {
    userId,
    walletBalance: wallet.saldo,
    vipPoints,
    suggestedPlayerId: target?.playerId || '',
    stats: {
      completedOrders: stats.completedOrders,
      totalSpentCop: stats.totalSpentCop,
      totalDiamonds: stats.totalDiamonds,
      streakDays: stats.streakDays,
    },
    currentTier,
    nextTier,
    pointsToNextTier,
    progressPct,
    tiers: VIP_TIERS,
    milestones,
    monthlyReward: {
      period,
      eligible: currentTier.monthlyCoins > 0,
      claimed: claimedKeys.has(monthlyKey),
      coins: currentTier.monthlyCoins,
      tickets: currentTier.monthlyTickets,
    },
    accumulatedRecharge: {
      targetDiamonds: ACCUMULATED_RECHARGE_TARGET_DIAMONDS,
      rewardDiamonds: ACCUMULATED_RECHARGE_REWARD_DIAMONDS,
      currentDiamonds: totalDiamonds,
      remainingDiamonds: accRemaining,
      progressPct: accProgressPct,
      unlocked: totalDiamonds >= ACCUMULATED_RECHARGE_TARGET_DIAMONDS,
      claimed: Boolean(accClaimedRow || accRewardRow),
      orderRef: accRewardRow?.order_ref || null,
      rewardStatus: accRewardRow?.status || null,
      claimedAt: accRewardRow?.created_at || accClaimedRow?.created_at || null,
    },
    vipRoulettes: {
      minDiamondsRequired: VIP_ROULETTE_MIN_DIAMONDS,
      currentDiamonds: totalDiamonds,
      remainingDiamondsToUnlock: rouletteRemaining,
      unlocked: rouletteUnlocked,
      eliteSpinCostCoins: VIP_ROULETTE_ELITE_COST_COINS,
      weeklyCooldownUntil: getVipCooldownUntil(userId, 'vip_roulette_weekly'),
      eliteCooldownUntil: getVipCooldownUntil(userId, 'vip_roulette_elite'),
      weeklySegments: VIP_WEEKLY_ROULETTE_SEGMENTS,
      eliteSegments: VIP_ELITE_ROULETTE_SEGMENTS,
    },
    diamondRewards: diamondRewards.map((r) => ({
      id: r.id,
      source: r.source,
      diamonds: r.diamonds,
      productId: r.product_id,
      playerId: r.player_id,
      orderRef: r.order_ref,
      status: r.status,
      createdAt: r.created_at,
    })),
    recentClaims: claimRows.slice(0, 12).map((r) => ({
      claimKey: r.claim_key,
      tierId: r.tier_id,
      coinsAwarded: r.coins_awarded,
      ticketsAwarded: r.tickets_awarded,
      createdAt: r.created_at,
    })),
  };
}

function awardRaffleTicketsIfActive(userId: string, count: number, source: string): number {
  if (count <= 0) return 0;
  const raffle = db.prepare(`SELECT id FROM raffles WHERE estado = 'activo' LIMIT 1`).get() as
    | { id: string }
    | undefined;
  if (!raffle) return 0;

  const now = new Date().toISOString();
  const insertTicket = db.prepare(
    `INSERT INTO raffle_tickets (id, raffle_id, user_id, order_id, source, fecha) VALUES (?, ?, ?, NULL, ?, ?)`
  );
  for (let i = 0; i < count; i++) {
    insertTicket.run(ulid(), raffle.id, userId, source, now);
  }
  return count;
}

async function dispatchVipDiamondOrder(params: {
  rewardId: string;
  userId: string;
  source: string;
  diamonds: number;
  productId: string;
  playerId: string;
  nickVerificado: string;
}): Promise<{ orderRef: string | null; status: string; error?: string }> {
  const prod = db.prepare(`SELECT id FROM products WHERE id = ?`).get(params.productId) as
    | { id: string }
    | undefined;
  const effectiveProductId = prod?.id || 'ff-110-co';

  const now = new Date().toISOString();
  const orderRef = `BD-VIP-${ulid()}`;

  const customerEmail: string | null = getUserNotificationEmail(params.userId);

  db.prepare(
    `INSERT INTO orders (
      id, order_ref, user_id, player_id, nick_verificado, product_id, monto_cop,
      metodo_pago, origen, estado, customer_email, discount_pct, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 'vip_premio', 'canje', 'paid', ?, 0, ?, ?)`
  ).run(
    ulid(),
    orderRef,
    params.userId,
    params.playerId,
    params.nickVerificado,
    effectiveProductId,
    customerEmail,
    now,
    now
  );

  const delivery = await deliverOrderToProvider(orderRef, `vip:${params.source}`);
  const nextStatus = delivery.ok ? 'delivered' : 'manual_review';

  db.prepare(
    `UPDATE vip_diamond_rewards
     SET player_id = ?, nick_verificado = ?, order_ref = ?, status = ?, updated_at = ?
     WHERE id = ?`
  ).run(params.playerId, params.nickVerificado, orderRef, nextStatus, new Date().toISOString(), params.rewardId);

  createAdminNotification({
    tipo: 'redeem_order',
    titulo: `Premio VIP +${params.diamonds.toLocaleString('es-CO')} Diamantes`,
    mensaje: `${params.nickVerificado} (ID ${params.playerId}) obtuvo +${params.diamonds} Diamantes vía ${params.source} (${delivery.estado}).`,
    orderRef,
    montoCop: 0,
  });

  return {
    orderRef,
    status: nextStatus,
    error: delivery.error,
  };
}

export async function claimAccumulatedRechargeReward(userId: string, providedPlayerId?: string) {
  const stats = getUserVipStats(userId);
  if (stats.totalDiamonds < ACCUMULATED_RECHARGE_TARGET_DIAMONDS) {
    const missing = ACCUMULATED_RECHARGE_TARGET_DIAMONDS - stats.totalDiamonds;
    return {
      ok: false,
      error: `Llevas ${stats.totalDiamonds.toLocaleString('es-CO')} de ${ACCUMULATED_RECHARGE_TARGET_DIAMONDS.toLocaleString('es-CO')} Diamantes acumulados. Te faltan ${missing.toLocaleString('es-CO')} Diamantes.`,
    };
  }

  const target = resolveUserPlayerTarget(userId, providedPlayerId);
  if (!target) {
    return {
      ok: false,
      requiresPlayerId: true,
      error: 'Ingresa tu ID de jugador Free Fire (5 a 16 dígitos) para acreditar tus +1.000 Diamantes.',
    };
  }

  const claimKey = 'accumulated_recharge:3000';
  const rewardId = ulid();
  const now = new Date().toISOString();

  const tx = db.prepare('BEGIN IMMEDIATE');
  tx.run();
  try {
    const existingClaim = db
      .prepare(`SELECT claim_key FROM vip_claims WHERE user_id = ? AND claim_key = ?`)
      .get(userId, claimKey);
    const existingReward = db
      .prepare(`SELECT id FROM vip_diamond_rewards WHERE user_id = ? AND source = 'accumulated_3000'`)
      .get(userId);
    if (existingClaim || existingReward) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        error: 'Ya reclamaste el premio de +1.000 Diamantes de la Recarga Acumulada de 3.000 Diamantes.',
      };
    }

    db.prepare(
      `INSERT INTO vip_claims (user_id, claim_key, tier_id, coins_awarded, tickets_awarded, created_at)
       VALUES (?, ?, ?, 0, 0, ?)`
    ).run(userId, claimKey, stats.currentTier.id, now);

    db.prepare(
      `INSERT INTO vip_diamond_rewards (
        id, user_id, source, source_ref, diamonds, product_id, player_id, nick_verificado, order_ref, status, created_at, updated_at
      ) VALUES (?, ?, 'accumulated_3000', ?, ?, ?, ?, ?, NULL, 'delivering', ?, ?)`
    ).run(
      rewardId,
      userId,
      `${userId}:${claimKey}`,
      ACCUMULATED_RECHARGE_REWARD_DIAMONDS,
      ACCUMULATED_RECHARGE_PRODUCT_ID,
      target.playerId,
      target.nick,
      now,
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo registrar el reclamo acumulado.',
    };
  }

  const dispatch = await dispatchVipDiamondOrder({
    rewardId,
    userId,
    source: 'accumulated_3000',
    diamonds: ACCUMULATED_RECHARGE_REWARD_DIAMONDS,
    productId: ACCUMULATED_RECHARGE_PRODUCT_ID,
    playerId: target.playerId,
    nickVerificado: target.nick,
  });

  recordAuditLog(userId, 'vip_accumulated_3000_claim', 'vip_diamond_rewards', {
    rewardId,
    playerId: target.playerId,
    diamonds: ACCUMULATED_RECHARGE_REWARD_DIAMONDS,
    orderRef: dispatch.orderRef,
    status: dispatch.status,
  });

  return {
    ok: true,
    diamondsAwarded: ACCUMULATED_RECHARGE_REWARD_DIAMONDS,
    playerId: target.playerId,
    orderRef: dispatch.orderRef,
    deliveryStatus: dispatch.status,
    overview: getUserVipOverview(userId),
  };
}

export async function spinVipRoulette(
  userId: string,
  wheelType: VipWheelType,
  providedPlayerId?: string
) {
  const stats = getUserVipStats(userId);
  if (stats.totalDiamonds <= VIP_ROULETTE_MIN_DIAMONDS) {
    const needed = VIP_ROULETTE_MIN_DIAMONDS + 1 - stats.totalDiamonds;
    return {
      ok: false,
      error: `Exclusivo para miembros VIP con más de 6.000 Diamantes recargados. Llevas ${stats.totalDiamonds.toLocaleString('es-CO')} (te faltan ${needed.toLocaleString('es-CO')}).`,
    };
  }

  const manualPauseRow = db
    .prepare(`SELECT pausado_manual FROM prize_budget WHERE periodo = ?`)
    .get(currentPeriodKey()) as { pausado_manual: number } | undefined;
  if (manualPauseRow?.pausado_manual === 1) {
    return {
      ok: false,
      error: 'Las dinámicas están pausadas manualmente por el administrador en este momento.',
    };
  }

  const cooldownKey = wheelType === 'elite' ? 'vip_roulette_elite' : 'vip_roulette_weekly';
  const cooldownMinutes =
    wheelType === 'elite' ? VIP_ROULETTE_ELITE_COOLDOWN_MINUTES : VIP_ROULETTE_WEEKLY_COOLDOWN_MINUTES;
  const existingCooldown = getVipCooldownUntil(userId, cooldownKey);
  if (existingCooldown) {
    return {
      ok: false,
      cooldownUntil: existingCooldown,
      error:
        wheelType === 'elite'
          ? 'Tu Ruleta VIP Elite está en espera (30 min entre giros).'
          : 'Ya usaste tu giro gratis semanal de la Ruleta VIP. Vuelve en 7 días.',
    };
  }

  // Bloqueo atómico de cooldown antes de cobrar Fichas o sortear premio
  const nowMs = Date.now();
  const nextUntil = new Date(nowMs + cooldownMinutes * 60 * 1000).toISOString();
  const lockTx = db.prepare('BEGIN IMMEDIATE');
  lockTx.run();
  try {
    const row = db
      .prepare(`SELECT disponible_desde FROM game_cooldowns WHERE user_id = ? AND juego = ?`)
      .get(userId, cooldownKey) as { disponible_desde: string } | undefined;
    if (row && new Date(row.disponible_desde).getTime() > nowMs) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        cooldownUntil: row.disponible_desde,
        error: 'Esta ruleta VIP ya está en cooldown.',
      };
    }
    db.prepare(
      `INSERT INTO game_cooldowns (user_id, juego, disponible_desde) VALUES (?, ?, ?)
       ON CONFLICT(user_id, juego) DO UPDATE SET disponible_desde = excluded.disponible_desde`
    ).run(userId, cooldownKey, nextUntil);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo iniciar el giro VIP.',
    };
  }

  const nonce = ulid();
  if (wheelType === 'elite') {
    const spend = appendCoinsLedger({
      userId,
      delta: -VIP_ROULETTE_ELITE_COST_COINS,
      motivo: 'vip_roulette_elite_spin',
      referenciaId: nonce,
    });
    if (!spend.ok) {
      // Revertir cooldown si no tenía Fichas suficientes
      db.prepare(`DELETE FROM game_cooldowns WHERE user_id = ? AND juego = ?`).run(userId, cooldownKey);
      return {
        ok: false,
        error: `Necesitas ${VIP_ROULETTE_ELITE_COST_COINS} Fichas para girar la Ruleta VIP Elite.`,
        walletBalance: spend.saldoResultante,
      };
    }
  }

  const segments =
    wheelType === 'elite' ? VIP_ELITE_ROULETTE_SEGMENTS : VIP_WEEKLY_ROULETTE_SEGMENTS;
  const totalWeight = segments.reduce((sum, s) => sum + s.weight, 0);
  const roll = crypto.randomInt(0, totalWeight);
  let acc = 0;
  let selectedIndex = 0;
  for (let i = 0; i < segments.length; i++) {
    acc += segments[i].weight;
    if (roll < acc) {
      selectedIndex = i;
      break;
    }
  }

  const prize = segments[selectedIndex];
  const semilla = signVipSeed(nonce, { userId, wheelType, prizeId: prize.id, roll });
  const now = new Date().toISOString();

  let coinsAwarded = 0;
  let diamondsAwarded = 0;
  let prizeOrderRef: string | null = null;
  let rewardStatus: string | null = null;
  let pendingRewardId: string | null = null;

  if (prize.type === 'coins') {
    coinsAwarded = prize.value;
    appendCoinsLedger({
      userId,
      delta: coinsAwarded,
      motivo: `vip_roulette_${wheelType}_coins`,
      referenciaId: nonce,
    });
  } else if (prize.type === 'diamonds') {
    diamondsAwarded = prize.value;
    const rewardId = ulid();
    const productId = prize.productId || 'ff-110-co';
    const target = resolveUserPlayerTarget(userId, providedPlayerId);

    if (target) {
      db.prepare(
        `INSERT INTO vip_diamond_rewards (
          id, user_id, source, source_ref, diamonds, product_id, player_id, nick_verificado, order_ref, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'delivering', ?, ?)`
      ).run(
        rewardId,
        userId,
        cooldownKey,
        nonce,
        diamondsAwarded,
        productId,
        target.playerId,
        target.nick,
        now,
        now
      );
      const dispatch = await dispatchVipDiamondOrder({
        rewardId,
        userId,
        source: cooldownKey,
        diamonds: diamondsAwarded,
        productId,
        playerId: target.playerId,
        nickVerificado: target.nick,
      });
      prizeOrderRef = dispatch.orderRef;
      rewardStatus = dispatch.status;
    } else {
      db.prepare(
        `INSERT INTO vip_diamond_rewards (
          id, user_id, source, source_ref, diamonds, product_id, player_id, nick_verificado, order_ref, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 'pending_player_id', ?, ?)`
      ).run(rewardId, userId, cooldownKey, nonce, diamondsAwarded, productId, now, now);
      pendingRewardId = rewardId;
      rewardStatus = 'pending_player_id';
    }
  }

  db.prepare(
    `INSERT INTO game_sessions (id, user_id, juego, nonce, semilla, resultado, premio, claimed, fecha)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    ulid(),
    userId,
    cooldownKey,
    nonce,
    semilla,
    JSON.stringify({ wheelType, selectedIndex, prize }),
    coinsAwarded || diamondsAwarded,
    now
  );

  recordAuditLog(userId, 'vip_roulette_spin', 'game_sessions', {
    wheelType,
    prize,
    coinsAwarded,
    diamondsAwarded,
    prizeOrderRef,
    rewardStatus,
  });

  // Asegurar que la respuesta mantenga cooldown consistente incluso si se ajustó
  const finalCooldown = setVipCooldown(userId, cooldownKey, cooldownMinutes);

  return {
    ok: true,
    wheelType,
    selectedIndex,
    prize,
    coinsAwarded,
    diamondsAwarded,
    prizeOrderRef,
    pendingRewardId,
    rewardStatus,
    nonce,
    semilla,
    cooldownUntil: finalCooldown,
    walletBalance: ensureWallet(userId).saldo,
    overview: getUserVipOverview(userId),
  };
}

export async function deliverPendingDiamondReward(
  userId: string,
  rewardId: string,
  providedPlayerId: string
) {
  const target = resolveUserPlayerTarget(userId, providedPlayerId);
  if (!target) {
    return {
      ok: false,
      error: 'Ingresa un ID numérico de Free Fire válido (5 a 16 dígitos).',
    };
  }

  let rewardRow:
    | {
        id: string;
        source: string;
        diamonds: number;
        product_id: string;
        status: string;
      }
    | undefined;

  const lockTx = db.prepare('BEGIN IMMEDIATE');
  lockTx.run();
  try {
    rewardRow = db
      .prepare(
        `SELECT id, source, diamonds, product_id, status
         FROM vip_diamond_rewards
         WHERE id = ? AND user_id = ?`
      )
      .get(rewardId, userId) as
      | {
          id: string;
          source: string;
          diamonds: number;
          product_id: string;
          status: string;
        }
      | undefined;

    if (!rewardRow) {
      db.exec('ROLLBACK');
      return { ok: false, error: 'Premio VIP no encontrado para esta cuenta.' };
    }
    if (rewardRow.status !== 'pending_player_id') {
      db.exec('ROLLBACK');
      return { ok: false, error: 'Este premio de diamantes ya fue procesado.' };
    }

    db.prepare(`UPDATE vip_diamond_rewards SET status = 'delivering', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      rewardRow.id
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo procesar el premio VIP.',
    };
  }

  const dispatch = await dispatchVipDiamondOrder({
    rewardId: rewardRow.id,
    userId,
    source: rewardRow.source,
    diamonds: rewardRow.diamonds,
    productId: rewardRow.product_id,
    playerId: target.playerId,
    nickVerificado: target.nick,
  });

  return {
    ok: true,
    diamondsAwarded: rewardRow.diamonds,
    playerId: target.playerId,
    orderRef: dispatch.orderRef,
    deliveryStatus: dispatch.status,
    overview: getUserVipOverview(userId),
  };
}

export function claimVipMilestone(userId: string, tierId: VipTierId) {
  const tier = VIP_TIERS.find((t) => t.id === tierId);
  if (!tier || tier.milestoneCoins <= 0) {
    return { ok: false, error: 'Nivel VIP no válido para bono de ascenso.' };
  }

  const stats = getUserVipStats(userId);
  if (stats.vipPoints < tier.minPoints) {
    return {
      ok: false,
      error: `Necesitas ${tier.minPoints} puntos VIP para desbloquear el nivel ${tier.name}.`,
    };
  }

  const claimKey = `milestone:${tier.id}`;
  const now = new Date().toISOString();

  const existing = db
    .prepare(`SELECT claim_key FROM vip_claims WHERE user_id = ? AND claim_key = ?`)
    .get(userId, claimKey);
  if (existing) {
    return { ok: false, error: `Ya reclamaste el bono de ascenso del nivel ${tier.name}.` };
  }

  const ticketsAwarded = awardRaffleTicketsIfActive(userId, tier.milestoneTickets, 'vip_ascenso');
  db.prepare(
    `INSERT INTO vip_claims (user_id, claim_key, tier_id, coins_awarded, tickets_awarded, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(userId, claimKey, tier.id, tier.milestoneCoins, ticketsAwarded, now);

  const ledger = appendCoinsLedger({
    userId,
    delta: tier.milestoneCoins,
    motivo: `vip_milestone_${tier.id}`,
    referenciaId: `${userId}_${claimKey}`,
  });

  recordAuditLog(userId, 'vip_milestone_claim', 'vip_claims', {
    tierId: tier.id,
    coinsAwarded: tier.milestoneCoins,
    ticketsAwarded,
  });

  return {
    ok: true,
    tierId: tier.id,
    tierName: tier.name,
    coinsAwarded: tier.milestoneCoins,
    ticketsAwarded,
    walletBalance: ledger.saldoResultante,
    overview: getUserVipOverview(userId),
  };
}

export function claimVipMonthlyReward(userId: string) {
  const stats = getUserVipStats(userId);
  const tier = stats.currentTier;
  if (tier.monthlyCoins <= 0) {
    return {
      ok: false,
      error: 'Alcanza al menos el nivel Plata (50 pts VIP) para desbloquear tu cofre mensual.',
    };
  }

  const period = currentPeriodKey();
  const claimKey = `monthly:${period}`;
  const existing = db
    .prepare(`SELECT claim_key FROM vip_claims WHERE user_id = ? AND claim_key = ?`)
    .get(userId, claimKey);
  if (existing) {
    return { ok: false, error: `Ya reclamaste tu cofre mensual VIP de ${period}.` };
  }

  const now = new Date().toISOString();
  const ticketsAwarded = awardRaffleTicketsIfActive(userId, tier.monthlyTickets, 'vip_mensual');

  db.prepare(
    `INSERT INTO vip_claims (user_id, claim_key, tier_id, coins_awarded, tickets_awarded, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(userId, claimKey, tier.id, tier.monthlyCoins, ticketsAwarded, now);

  const ledger = appendCoinsLedger({
    userId,
    delta: tier.monthlyCoins,
    motivo: `vip_monthly_${period}`,
    referenciaId: `${userId}_${claimKey}`,
  });

  recordAuditLog(userId, 'vip_monthly_claim', 'vip_claims', {
    period,
    tierId: tier.id,
    coinsAwarded: tier.monthlyCoins,
    ticketsAwarded,
  });

  return {
    ok: true,
    period,
    tierName: tier.name,
    coinsAwarded: tier.monthlyCoins,
    ticketsAwarded,
    walletBalance: ledger.saldoResultante,
    overview: getUserVipOverview(userId),
  };
}
