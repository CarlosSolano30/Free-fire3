import { ulid } from 'ulid';
import {
  createCentralOneOrder,
  extractCentralOneCodes,
  getCentralOneBalance,
  getCentralOneCatalog,
  getCentralOneOrder,
  isCentralOneConfigured,
} from '../lib/centralone.ts';
import {
  appendCoinsLedger,
  calculateSellingPriceCop,
  checkpointDatabase,
  computeActualMarginPct,
  db,
  getDefaultMarginPct,
  getUsdCopRate,
  recordAuditLog,
} from './db.ts';
import { broadcastLiveBoardUpdate } from './notifications.ts';
import { sendOrderDeliveredEmail } from './emailNotifier.ts';
import { getUserVipStats } from './vip.ts';

export interface ProductRow {
  id: string;
  nombre: string;
  diamantes: number;
  region: string;
  costo_proveedor_usdt: number;
  costo_proveedor_cop: number;
  precio_venta_cop: number;
  margen_pct: number;
  activo: number;
  sku_proveedor: string;
  provider_product_id: string;
  redemption_coins: number | null;
  image_key: string;
  custom_price_locked?: number;
  provider_name?: string;
  product_type?: string;
  requires_target?: number;
  brand?: string;
  target_fields?: string | null;
  target_schema?: string | null;
  previous_price_cop?: number | null;
  updated_at: string;
}

export interface OrderRow {
  id: string;
  order_ref: string;
  user_id: string;
  player_id: string;
  nick_verificado: string;
  product_id: string;
  monto_cop: number;
  metodo_pago: string;
  origen: string;
  estado: string;
  payment_id: string | null;
  comprobante_url: string | null;
  fallback_doc_or_phone: string | null;
  customer_email: string | null;
  customer_whatsapp: string | null;
  client_ip: string | null;
  provider_order_id: string | null;
  coupon_code?: string | null;
  coupon_discount_cop?: number;
  delivered_codes?: string | null;
  target_payload?: string | null;
  proof_hash?: string | null;
  verification_message?: string | null;
  proof_analysis?: string | null;
  currency?: string;
  monto_local?: number;
  monto_usdt?: number;
  fx_rate?: number;
  country_code?: string;
  external_checkout_url?: string | null;
  discount_pct: number;
  created_at: string;
  updated_at: string;
}

export const CENTRALONE_FF_DIAMOND_MAP: Record<
  string,
  { productId: string; sku: string; usdt: number }
> = {
  'ff-semanal-lite-co': {
    productId: '47bba141-8980-47f7-b4bd-2e264c2d9930',
    sku: 'C1-7ZDQKS93',
    usdt: 0.3623,
  },
  'ff-110-co': {
    productId: 'e7d8be5d-de17-4731-a3a0-9c6554c5ca78',
    sku: 'C1-1VV8KDEM',
    usdt: 0.7088,
  },
  'ff-semanal-co': {
    productId: 'e30be2a9-6490-4a21-a160-780aa679804c',
    sku: 'C1-P0EEEKPC',
    usdt: 1.5152,
  },
  'ff-341-co': {
    productId: 'bb0a8212-916e-4c9a-ad22-170fa9732734',
    sku: 'C1-XRYZEHKP',
    usdt: 2.134,
  },
  'ff-booyah-co': {
    productId: '7eed3f72-b3fb-45e6-b8e5-9503e4aafcfa',
    sku: 'C1-C0X3WDE6',
    usdt: 2.3861,
  },
  'ff-572-co': {
    productId: '0cbc02a5-2e65-41d3-899e-917abd1a2dd1',
    sku: 'C1-VV2BJ3S8',
    usdt: 3.5062,
  },
  'ff-1166-co': {
    productId: 'afad588d-54f9-4227-9c0b-9889a9135370',
    sku: 'C1-6K7C1XZG',
    usdt: 6.7081,
  },
  'ff-mensual-latam': {
    productId: '6f98867c-a84e-418e-ab54-83f1da1fdee2',
    sku: 'C1-8W9JVE0Z',
    usdt: 7.0709,
  },
  'ff-2398-latam': {
    productId: '72b92180-b858-41fc-8e9d-bc402c16db80',
    sku: 'C1-1Y48D5A7',
    usdt: 13.2637,
  },
  'ff-6160-latam': {
    productId: 'e839259e-79e5-474e-b6e8-0c83f876ac6a',
    sku: 'C1-NRND5B5N',
    usdt: 33.7689,
  },
};

function logProviderCall(params: {
  orderId: string | null;
  request: unknown;
  response: unknown;
  httpStatus: number;
  intento: number;
}) {
  db.prepare(
    `INSERT INTO provider_calls (id, order_id, request, response, http_status, intento, fecha) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    ulid(),
    params.orderId,
    JSON.stringify(params.request),
    JSON.stringify(params.response),
    params.httpStatus,
    params.intento,
    new Date().toISOString()
  );
}

/**
 * Ejecuta la entrega al proveedor Central One Global
 * con idempotencia estricta, verificación de saldo previo, reintento único y acreditación post-entrega.
 */
export async function deliverOrderToProvider(
  orderRef: string,
  actor = 'system'
): Promise<{
  ok: boolean;
  estado: string;
  providerOrderId?: string | null;
  deliveredCodes?: string[];
  alreadyDelivered?: boolean;
  emailStatus?: string | null;
  notifiedEmail?: string | null;
  error?: string;
}> {
  const now = new Date().toISOString();

  // Transacción de bloqueo idempotente para evitar entregas duplicadas por webhooks o clics concurrentes
  let order: OrderRow | undefined;
  let product: ProductRow | undefined;

  const lockTx = db.prepare('BEGIN IMMEDIATE');
  lockTx.run();
  try {
    order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(orderRef) as OrderRow | undefined;
    if (!order) {
      db.exec('ROLLBACK');
      return { ok: false, estado: 'not_found', error: 'Orden no encontrada' };
    }

    if (order.estado === 'completed' || order.provider_order_id) {
      db.exec('COMMIT');
      return {
        ok: true,
        estado: order.estado,
        providerOrderId: order.provider_order_id,
        alreadyDelivered: true,
      };
    }

    if (order.estado === 'delivering') {
      db.exec('COMMIT');
      return {
        ok: true,
        estado: 'delivering',
        alreadyDelivered: true,
      };
    }

    product = db.prepare(`SELECT * FROM products WHERE id = ?`).get(order.product_id) as
      | ProductRow
      | undefined;

    if (!product) {
      db.exec('ROLLBACK');
      return { ok: false, estado: 'failed', error: 'Producto no encontrado' };
    }

    db.prepare(`UPDATE orders SET estado = 'delivering', updated_at = ? WHERE id = ?`).run(now, order.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return {
      ok: false,
      estado: 'failed',
      error: err instanceof Error ? err.message : 'Error de bloqueo idempotente',
    };
  }

  const c1Preset = CENTRALONE_FF_DIAMOND_MAP[product.id];
  const c1TestMode = process.env.CENTRALONE_TEST_MODE === 'true';
  const c1Balance = await getCentralOneBalance();
  logProviderCall({
    orderId: order.id,
    request: { provider: 'centralone', endpoint: '/balance', method: 'GET' },
    response: c1Balance ?? { error: 'unavailable_or_missing_key' },
    httpStatus: c1Balance ? 200 : 0,
    intento: 1,
  });

  const requiredUsd = product.costo_proveedor_usdt || c1Preset?.usdt || 0;

  if (!c1TestMode && (!c1Balance || c1Balance.availableBalance < requiredUsd)) {
    db.prepare(`UPDATE orders SET estado = 'manual_review', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      order.id
    );
    recordAuditLog(actor, 'delivery_blocked_low_balance', 'orders', {
      provider: 'centralone',
      orderRef,
      requiredUsd,
      currentUsd: c1Balance?.availableBalance ?? null,
    });
    return {
      ok: false,
      estado: 'manual_review',
      error: !c1Balance
        ? 'Central One Global no está conectado aún (configura CENTRALONE_API_KEY en el panel Admin). Orden enviada a revisión manual.'
        : 'Saldo USD insuficiente en Central One Global para entrega automática. Orden enviada a revisión manual.',
    };
  }

  const catalogItemId = c1Preset ? c1Preset.productId : product.provider_product_id;
  const requiresTarget = (product.requires_target ?? 1) === 1;

  let parsedTargetPayload: Record<string, string> | null = null;
  if (order.target_payload) {
    try {
      const rawObj = JSON.parse(order.target_payload) as Record<string, unknown>;
      if (rawObj && typeof rawObj === 'object' && !Array.isArray(rawObj)) {
        const cleanObj: Record<string, string> = {};
        for (const [k, v] of Object.entries(rawObj)) {
          if (typeof v === 'string' && v.trim()) {
            cleanObj[k] = v.trim();
          } else if (typeof v === 'number') {
            cleanObj[k] = String(v);
          }
        }
        if (Object.keys(cleanObj).length > 0) {
          parsedTargetPayload = cleanObj;
        }
      }
    } catch {
      parsedTargetPayload = null;
    }
  }

  let finalC1 = await createCentralOneOrder({
    catalogItemId,
    quantity: 1,
    playerId: requiresTarget ? order.player_id : null,
    targetPayload: requiresTarget ? parsedTargetPayload : null,
    requiresTarget,
    idempotencyKey: order.order_ref,
  });
  logProviderCall({
    orderId: order.id,
    request: { provider: 'centralone', payload: finalC1.rawCall.requestPayload },
    response: finalC1.rawCall.responsePayload,
    httpStatus: finalC1.httpStatus,
    intento: 1,
  });

  if (!finalC1.ok || !finalC1.data) {
    finalC1 = await createCentralOneOrder({
      catalogItemId,
      quantity: 1,
      playerId: requiresTarget ? order.player_id : null,
      targetPayload: requiresTarget ? parsedTargetPayload : null,
      requiresTarget,
      idempotencyKey: order.order_ref,
    });
    logProviderCall({
      orderId: order.id,
      request: { provider: 'centralone', payload: finalC1.rawCall.requestPayload },
      response: finalC1.rawCall.responsePayload,
      httpStatus: finalC1.httpStatus,
      intento: 2,
    });
  }

  if (!finalC1.ok || !finalC1.data) {
    db.prepare(`UPDATE orders SET estado = 'manual_review', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      order.id
    );
    recordAuditLog(actor, 'delivery_failed_manual_review', 'orders', {
      provider: 'centralone',
      orderRef,
      error: finalC1.error,
      httpStatus: finalC1.httpStatus,
    });
    return {
      ok: false,
      estado: 'manual_review',
      error:
        finalC1.error?.message ||
        'Central One Global no pudo completar la entrega tras 2 intentos. Requiere revisión manual.',
    };
  }

  const providerOrderId = String(finalC1.data.id || finalC1.data.order_id || `C1-${order.order_ref}`);
  let deliveredCodes = extractCentralOneCodes(finalC1.data);

  // Para Gift Cards/PINs, si los códigos aún no vinieron en el POST inicial, consultar una vez GET /orders/{id}
  if (deliveredCodes.length === 0 && product.product_type === 'gift_card' && finalC1.data.id) {
    await new Promise((resolve) => setTimeout(resolve, 650));
    const polled = await getCentralOneOrder(String(finalC1.data.id));
    if (polled) {
      deliveredCodes = extractCentralOneCodes(polled);
      logProviderCall({
        orderId: order.id,
        request: { provider: 'centralone', endpoint: `/orders/${finalC1.data.id}`, method: 'GET' },
        response: polled,
        httpStatus: 200,
        intento: 1,
      });
    }
  }

  // 3. Entrega exitosa
  const completedAt = new Date().toISOString();
  const serializedCodes = deliveredCodes.length > 0 ? JSON.stringify(deliveredCodes) : null;
  db.prepare(
    `UPDATE orders SET estado = 'completed', provider_order_id = ?, delivered_codes = ?, updated_at = ? WHERE id = ?`
  ).run(providerOrderId, serializedCodes, completedAt, order.id);

  const emailRes = await applyPostDeliveryRewards(
    order,
    product,
    completedAt,
    actor,
    'centralone',
    providerOrderId,
    deliveredCodes.length,
    deliveredCodes
  );

  return {
    ok: true,
    estado: 'completed',
    providerOrderId,
    deliveredCodes,
    emailStatus: emailRes.emailStatus,
    notifiedEmail: emailRes.notifiedEmail,
  };
}

async function applyPostDeliveryRewards(
  order: OrderRow,
  product: ProductRow,
  completedAt: string,
  actor: string,
  providerLabel: string,
  providerOrderId: string,
  codesCount: number,
  deliveredCodes?: string[]
): Promise<{ emailStatus: string | null; notifiedEmail: string | null }> {
  // Si es compra en COP, acreditar Fichas (con multiplicador VIP), Tickets de Sorteo y Misiones
  if (order.origen === 'compra' && order.monto_cop > 0) {
    const vipTier = getUserVipStats(order.user_id).currentTier;
    const baseCoins = Math.max(10, Math.floor(order.monto_cop / 1000) * 2);
    const coinsEarned = Math.max(10, Math.round(baseCoins * vipTier.purchaseCoinsMultiplier));
    appendCoinsLedger({
      userId: order.user_id,
      delta: coinsEarned,
      motivo: vipTier.purchaseCoinsMultiplier > 1 ? `reward_purchase_vip_${vipTier.id}` : 'reward_purchase',
      referenciaId: order.order_ref,
    });

    const raffle = db.prepare(`SELECT * FROM raffles WHERE estado = 'activo' LIMIT 1`).get() as
      | { id: string; ticket_amount_cop: number }
      | undefined;
    if (raffle) {
      const baseTickets = Math.max(1, Math.floor(order.monto_cop / raffle.ticket_amount_cop));
      const ticketsCount = baseTickets + (vipTier.bonusTicketsPerPurchase || 0);
      const insertTicket = db.prepare(
        `INSERT INTO raffle_tickets (id, raffle_id, user_id, order_id, source, fecha) VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (let i = 0; i < ticketsCount; i++) {
        insertTicket.run(
          ulid(),
          raffle.id,
          order.user_id,
          order.id,
          i < baseTickets ? 'compra' : 'vip_bonus',
          completedAt
        );
      }
    }

    const totalCompletedBuys = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM orders WHERE user_id = ? AND origen = 'compra' AND estado = 'completed'`
        )
        .get(order.user_id) as { cnt: number }
    ).cnt;

    updateMissionProgress(order.user_id, 'm-first-buy', Math.min(1, totalCompletedBuys));
    updateMissionProgress(order.user_id, 'm-three-buys', Math.min(3, totalCompletedBuys));
    updateMissionProgress(order.user_id, 'm-five-buys', Math.min(5, totalCompletedBuys));
    if (raffle) {
      updateMissionProgress(order.user_id, 'm-raffle-entry', 1);
    }
  }

  recordAuditLog(actor, providerLabel === 'manual' ? 'order_completed_manually' : 'order_delivered', 'orders', {
    orderRef: order.order_ref,
    provider: providerLabel,
    providerOrderId,
    codesCount,
    origen: order.origen,
    playerId: order.player_id,
  });

  checkpointDatabase('PASSIVE');
  broadcastLiveBoardUpdate({
    orderRef: order.order_ref,
    playerId: order.player_id,
    diamantes: product.diamantes,
    origen: order.origen,
    completedAt,
  });

  let emailStatus: string | null = null;
  let notifiedEmail: string | null = null;

  try {
    const emailPromise = sendOrderDeliveredEmail({
      orderRef: order.order_ref,
      userId: order.user_id,
      customerEmail: order.customer_email,
      productName: product.nombre,
      diamantes: product.diamantes,
      playerId: order.player_id,
      nickVerificado: order.nick_verificado,
      montoCop: order.monto_cop,
      currency: order.currency,
      montoLocal: order.monto_local,
      metodoPago: order.metodo_pago,
      origen: order.origen,
      deliveredAt: completedAt,
      deliveredCodes,
    });
    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), 4500);
    });
    const result = await Promise.race([emailPromise, timeoutPromise]);
    if (result) {
      emailStatus = result.status;
      notifiedEmail = result.recipientEmail;
    } else {
      emailStatus = 'sending';
      void emailPromise.catch((err) => {
        console.warn('Error diferido enviando correo de entrega:', err);
      });
    }
  } catch (err) {
    console.warn('Error enviando correo de entrega:', err);
    emailStatus = 'failed';
  }

  return { emailStatus, notifiedEmail };
}

/**
 * Permite al administrador marcar como entregada manualmente una orden que quedó en
 * pending_verification / manual_review / failed, acreditando Fichas, tickets y actualizando la tabla en vivo.
 */
export async function completeOrderManually(
  orderRef: string,
  actor = 'admin',
  deliveredCodes?: string[]
): Promise<{
  ok: boolean;
  estado: string;
  providerOrderId?: string | null;
  alreadyDelivered?: boolean;
  emailStatus?: string | null;
  notifiedEmail?: string | null;
  error?: string;
}> {
  const completedAt = new Date().toISOString();
  const cleanCodes = Array.isArray(deliveredCodes)
    ? deliveredCodes.map((c) => String(c || '').trim()).filter(Boolean)
    : [];

  let order: OrderRow | undefined;
  let product: ProductRow | undefined;
  let providerOrderId = '';

  const tx = db.prepare('BEGIN IMMEDIATE');
  tx.run();
  try {
    order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(orderRef) as OrderRow | undefined;
    if (!order) {
      db.exec('ROLLBACK');
      return { ok: false, estado: 'not_found', error: 'Orden no encontrada.' };
    }
    if (order.estado === 'completed') {
      db.exec('COMMIT');
      return {
        ok: true,
        estado: 'completed',
        providerOrderId: order.provider_order_id,
        alreadyDelivered: true,
      };
    }
    if (order.estado === 'refunded') {
      db.exec('ROLLBACK');
      return { ok: false, estado: 'refunded', error: 'No se puede completar una orden reembolsada.' };
    }

    product = db.prepare(`SELECT * FROM products WHERE id = ?`).get(order.product_id) as
      | ProductRow
      | undefined;
    if (!product) {
      db.exec('ROLLBACK');
      return { ok: false, estado: 'failed', error: 'Producto no encontrado.' };
    }

    providerOrderId = order.provider_order_id || `MANUAL-${order.order_ref.slice(-8)}`;
    const serializedCodes = cleanCodes.length > 0 ? JSON.stringify(cleanCodes) : order.delivered_codes || null;

    db.prepare(
      `UPDATE orders SET estado = 'completed', provider_order_id = ?, delivered_codes = ?, updated_at = ? WHERE id = ?`
    ).run(providerOrderId, serializedCodes, completedAt, order.id);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return {
      ok: false,
      estado: 'failed',
      error: err instanceof Error ? err.message : 'No se pudo completar la orden manualmente.',
    };
  }

  const emailRes = await applyPostDeliveryRewards(
    order,
    product,
    completedAt,
    actor,
    'manual',
    providerOrderId,
    cleanCodes.length,
    cleanCodes
  );

  return {
    ok: true,
    estado: 'completed',
    providerOrderId,
    emailStatus: emailRes.emailStatus,
    notifiedEmail: emailRes.notifiedEmail,
  };
}

export function updateMissionProgress(userId: string, missionId: string, progressValue: number) {
  const mission = db.prepare(`SELECT * FROM missions WHERE id = ? AND activa = 1`).get(missionId) as
    | { id: string; meta: number; recompensa_fichas: number }
    | undefined;
  if (!mission) return;

  const existing = db
    .prepare(`SELECT progreso, completada FROM mission_progress WHERE user_id = ? AND mission_id = ?`)
    .get(userId, missionId) as { progreso: number; completada: number } | undefined;

  if (existing?.completada === 1) return;

  const nextProg = Math.min(mission.meta, progressValue);
  const completed = nextProg >= mission.meta ? 1 : 0;

  db.prepare(
    `INSERT INTO mission_progress (user_id, mission_id, progreso, completada)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, mission_id) DO UPDATE SET progreso = excluded.progreso, completada = excluded.completada`
  ).run(userId, missionId, nextProg, completed);

  if (completed === 1) {
    appendCoinsLedger({
      userId,
      delta: mission.recompensa_fichas,
      motivo: `mission_${missionId}`,
      referenciaId: `${userId}_${missionId}`,
    });
  }
}

export function incrementMissionProgress(userId: string, missionId: string, delta = 1) {
  const existing = db
    .prepare(`SELECT progreso, completada FROM mission_progress WHERE user_id = ? AND mission_id = ?`)
    .get(userId, missionId) as { progreso: number; completada: number } | undefined;
  if (existing?.completada === 1) return;
  const current = existing?.progreso ?? 0;
  updateMissionProgress(userId, missionId, current + delta);
}



function normalizeCentralOneRegion(region?: string, market?: string): string {
  const raw = String(region || market || '').trim();
  if (!raw) return 'Global';
  const upper = raw.toUpperCase();
  if (upper === 'CO' || upper === 'COL' || upper === 'COLOMBIA') return 'Colombia';
  if (upper === 'LATAM' || upper === 'LA' || upper === 'LAM' || upper === 'LATINOAMERICA') return 'LATAM';
  if (upper === 'GLOBAL' || upper === 'GLB' || upper === 'WW' || upper === 'WORLDWIDE') return 'Global';
  if (upper === 'US' || upper === 'USA' || upper === 'UNITED STATES') return 'USA';
  if (upper === 'BR' || upper === 'BRA' || upper === 'BRAZIL' || upper === 'BRASIL') return 'Brasil';
  if (upper === 'MX' || upper === 'MEX' || upper === 'MEXICO') return 'México';
  if (upper === 'EU' || upper === 'EUR' || upper === 'EUROPE' || upper === 'EUROPA') return 'Europa';
  return raw.length <= 3 ? upper : raw.slice(0, 48);
}

function normalizeCentralOneBrand(familyName?: string, itemName?: string): string {
  const rawFamily = String(familyName || '').trim();
  const candidate = rawFamily || String(itemName || '').trim();
  if (!candidate) return 'Otros';
  if (/free\s*fire/i.test(candidate)) return 'Free Fire';
  if (/mobile\s*legends/i.test(candidate)) return 'Mobile Legends';
  if (/pubg/i.test(candidate)) return 'PUBG Mobile';
  if (/call\s*of\s*duty|cod\s*mobile/i.test(candidate)) return 'Call of Duty';
  if (/valorant/i.test(candidate)) return 'Valorant';
  if (/genshin/i.test(candidate)) return 'Genshin Impact';
  if (/brawl\s*stars/i.test(candidate)) return 'Brawl Stars';
  if (/clash\s*royale/i.test(candidate)) return 'Clash Royale';
  if (/clash\s*of\s*clans/i.test(candidate)) return 'Clash of Clans';
  if (/honor\s*of\s*kings/i.test(candidate)) return 'Honor of Kings';
  if (/blood\s*strike/i.test(candidate)) return 'Blood Strike';
  if (/delta\s*force/i.test(candidate)) return 'Delta Force';
  if (/roblox/i.test(candidate)) return 'Roblox';
  if (/steam/i.test(candidate)) return 'Steam';
  if (/netflix/i.test(candidate)) return 'Netflix';
  if (/playstation|psn/i.test(candidate)) return 'PlayStation';
  if (/xbox/i.test(candidate)) return 'Xbox';
  if (/google\s*play/i.test(candidate)) return 'Google Play';
  if (/nintendo/i.test(candidate)) return 'Nintendo';
  if (/razer\s*gold/i.test(candidate)) return 'Razer Gold';
  if (/apple|itunes/i.test(candidate)) return 'Apple';
  if (/spotify/i.test(candidate)) return 'Spotify';
  if (/amazon/i.test(candidate)) return 'Amazon';
  if (/minecraft/i.test(candidate)) return 'Minecraft';
  if (/fortnite/i.test(candidate)) return 'Fortnite';
  if (/league\s*of\s*legends|\blol\b/i.test(candidate)) return 'League of Legends';
  if (rawFamily) return rawFamily.slice(0, 64);
  return candidate.split(/[-–|:]/)[0].trim().split(/\s+/).slice(0, 3).join(' ').slice(0, 64) || 'Otros';
}

function extractTargetFieldsJson(targetFields: unknown, targetSchema: unknown): string | null {
  const fields: string[] = [];
  if (Array.isArray(targetFields)) {
    for (const f of targetFields) {
      if (typeof f === 'string' && f.trim()) {
        fields.push(f.trim());
      } else if (f && typeof f === 'object') {
        const obj = f as Record<string, unknown>;
        const key = obj.name || obj.key || obj.field || obj.id;
        if (typeof key === 'string' && key.trim()) {
          fields.push(key.trim());
        }
      }
    }
  } else if (targetSchema && typeof targetSchema === 'object') {
    const schema = targetSchema as { properties?: Record<string, unknown> };
    if (schema.properties && typeof schema.properties === 'object') {
      for (const key of Object.keys(schema.properties)) {
        if (key.trim()) fields.push(key.trim());
      }
    }
  }
  return fields.length > 0 ? JSON.stringify(Array.from(new Set(fields))) : null;
}

function extractFreeFireDiamonds(name: string, brand: string, productType: string): number {
  if (brand !== 'Free Fire' || productType !== 'game_topup') return 0;
  const match = name.match(/(\d[\d.,]*)\s*(?:diamonds?|diamantes?)/i);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1].replace(/[.,]/g, ''), 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 100000 ? parsed : 0;
}

/**
 * Importa y sincroniza TODO el catálogo completo de Central One Global (todos los juegos y tarjetas de regalo).
 */
export async function syncCatalogFromCentralOne(actor = 'cron'): Promise<{
  ok: boolean;
  updated: number;
  inserted: number;
  inactivated: number;
  gamesCount: number;
  giftCardsCount: number;
  message: string;
}> {
  if (!isCentralOneConfigured()) {
    return {
      ok: false,
      updated: 0,
      inserted: 0,
      inactivated: 0,
      gamesCount: 0,
      giftCardsCount: 0,
      message: 'CENTRALONE_API_KEY no configurada en el servidor.',
    };
  }

  const catalogItems = await getCentralOneCatalog();
  if (!catalogItems) {
    return {
      ok: false,
      updated: 0,
      inserted: 0,
      inactivated: 0,
      gamesCount: 0,
      giftCardsCount: 0,
      message: 'No se pudo consultar el catálogo de Central One Global.',
    };
  }

  const rate = getUsdCopRate();
  const defaultMargin = getDefaultMarginPct();
  const now = new Date().toISOString();
  let updated = 0;
  let inserted = 0;
  let inactivated = 0;

  const existingAll = db.prepare(`SELECT * FROM products`).all() as unknown as ProductRow[];
  const existingById = new Map<string, ProductRow>();
  const existingBySku = new Map<string, ProductRow>();
  const existingByProviderPid = new Map<string, ProductRow>();

  for (const row of existingAll) {
    existingById.set(row.id, row);
    existingBySku.set(row.sku_proveedor, row);
    if (row.provider_name === 'centralone') {
      existingByProviderPid.set(row.provider_product_id, row);
    }
  }

  const insertStmt = db.prepare(`
    INSERT INTO products (
      id, nombre, diamantes, region, costo_proveedor_usdt, costo_proveedor_cop,
      precio_venta_cop, margen_pct, activo, sku_proveedor, provider_product_id,
      redemption_coins, image_key, custom_price_locked, provider_name, product_type,
      requires_target, brand, target_fields, target_schema, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, 'centralone', ?, ?, ?, ?, ?, ?)
  `);

  const updateStmt = db.prepare(`
    UPDATE products
    SET nombre = ?, diamantes = ?, region = ?, costo_proveedor_usdt = ?, costo_proveedor_cop = ?,
        precio_venta_cop = ?, margen_pct = ?, activo = ?, sku_proveedor = ?, provider_product_id = ?,
        image_key = ?, product_type = ?, requires_target = ?, brand = ?, target_fields = ?,
        target_schema = ?, updated_at = ?
    WHERE id = ?
  `);

  const priceHistoryStmt = db.prepare(
    `INSERT INTO price_history (id, product_id, costo_anterior, costo_nuevo, fecha) VALUES (?, ?, ?, ?, ?)`
  );

  const seenCentralOneProductIds = new Set<string>();
  const seenRemoteSkus = new Set<string>();

  const tx = db.prepare('BEGIN IMMEDIATE');
  tx.run();
  try {
    for (const remote of catalogItems) {
      if (!remote || !remote.product_id || !remote.sku) continue;
      if (seenRemoteSkus.has(remote.sku)) continue;
      seenRemoteSkus.add(remote.sku);
      seenCentralOneProductIds.add(remote.product_id);

      const usd = Number.parseFloat(remote.reseller_price) || 0;
      const typeStr = `${remote.product_type || ''} ${remote.category || ''}`.toLowerCase();
      const productType: 'gift_card' | 'game_topup' =
        remote.product_type === 'gift_card' ||
        remote.category === 'gift_card' ||
        /gift|voucher|pin/.test(typeStr)
          ? 'gift_card'
          : 'game_topup';

      const requiresTarget =
        typeof remote.requires_target === 'boolean'
          ? remote.requires_target
            ? 1
            : 0
          : productType === 'gift_card'
          ? 0
          : 1;

      const displayName = String(remote.display_name || remote.name || remote.sku).trim();
      const brand = normalizeCentralOneBrand(remote.product_family_name, displayName);
      const region = normalizeCentralOneRegion(remote.region, remote.market);
      const targetFieldsJson = extractTargetFieldsJson(remote.target_fields, remote.target_schema);
      const targetSchemaJson =
        remote.target_schema && typeof remote.target_schema === 'object'
          ? JSON.stringify(remote.target_schema)
          : null;

      const existing =
        existingBySku.get(remote.sku) ||
        existingByProviderPid.get(remote.product_id) ||
        existingById.get(`c1_${remote.product_id}`);

      if (existing && existing.provider_name !== 'centralone') {
        // Evitar colisionar si el SKU perteneciera a otro proveedor (no debería ocurrir)
        continue;
      }

      if (usd <= 0 || remote.status !== 'active') {
        if (existing && existing.activo === 1) {
          db.prepare(`UPDATE products SET activo = 0, updated_at = ? WHERE id = ?`).run(now, existing.id);
          inactivated++;
        }
        continue;
      }

      const newCostCop = Math.max(100, Math.round(usd * rate));
      const locked = existing?.custom_price_locked === 1;
      const rawSell = calculateSellingPriceCop(newCostCop, defaultMargin);
      const nextSellCop = locked ? existing!.precio_venta_cop : rawSell;
      const actualMargin = computeActualMarginPct(newCostCop, nextSellCop);
      const shouldBeActive =
        remote.status === 'active' && Boolean(remote.in_stock) && (locked || actualMargin >= 12) ? 1 : 0;
      if (shouldBeActive === 0) inactivated++;

      const isCuratedPreset = Boolean(
        existing && (existing.id.startsWith('ff-') || /^c1-[a-z]+-/i.test(existing.id))
      );

      if (existing) {
        if (existing.costo_proveedor_cop !== newCostCop && isCuratedPreset) {
          priceHistoryStmt.run(ulid(), existing.id, existing.costo_proveedor_cop, newCostCop, now);
        }

        const nextName = isCuratedPreset ? existing.nombre : displayName;
        const nextDiamonds = isCuratedPreset
          ? existing.diamantes
          : extractFreeFireDiamonds(displayName, brand, productType);
        const nextImageKey = isCuratedPreset
          ? existing.image_key
          : productType === 'gift_card'
          ? 'giftcard'
          : brand === 'Free Fire'
          ? 'diamonds'
          : 'game';

        updateStmt.run(
          nextName,
          nextDiamonds,
          region,
          usd,
          newCostCop,
          nextSellCop,
          actualMargin,
          shouldBeActive,
          remote.sku,
          remote.product_id,
          nextImageKey,
          productType,
          requiresTarget,
          brand,
          targetFieldsJson,
          targetSchemaJson,
          now,
          existing.id
        );
        updated++;
      } else {
        if (!remote.in_stock) continue;
        const newId = `c1_${remote.product_id}`;
        const diamantes = extractFreeFireDiamonds(displayName, brand, productType);
        const imageKey =
          productType === 'gift_card' ? 'giftcard' : brand === 'Free Fire' ? 'diamonds' : 'game';

        insertStmt.run(
          newId,
          displayName,
          diamantes,
          region,
          usd,
          newCostCop,
          nextSellCop,
          actualMargin,
          shouldBeActive,
          remote.sku,
          remote.product_id,
          imageKey,
          productType,
          requiresTarget,
          brand,
          targetFieldsJson,
          targetSchemaJson,
          now
        );
        inserted++;
      }
    }

    // Inactivar productos previos de Central One que desaparecieron del feed remoto
    for (const row of existingAll) {
      if (
        row.provider_name === 'centralone' &&
        row.activo === 1 &&
        !seenCentralOneProductIds.has(row.provider_product_id) &&
        !seenRemoteSkus.has(row.sku_proveedor)
      ) {
        db.prepare(`UPDATE products SET activo = 0, updated_at = ? WHERE id = ?`).run(now, row.id);
        inactivated++;
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Error importando catálogo Central One Global:', err);
    return {
      ok: false,
      updated: 0,
      inserted: 0,
      inactivated: 0,
      gamesCount: 0,
      giftCardsCount: 0,
      message: err instanceof Error ? err.message : 'Error guardando el catálogo en base de datos.',
    };
  }

  const counts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN COALESCE(product_type, 'game_topup') = 'gift_card' THEN 1 ELSE 0 END) as gift_cards,
         SUM(CASE WHEN COALESCE(product_type, 'game_topup') != 'gift_card' THEN 1 ELSE 0 END) as games
       FROM products WHERE activo = 1`
    )
    .get() as { gift_cards: number | null; games: number | null };

  const gamesCount = counts.games || 0;
  const giftCardsCount = counts.gift_cards || 0;

  recordAuditLog(actor, 'centralone_catalog_sync', 'products', {
    inserted,
    updated,
    inactivated,
    rate,
    remoteTotal: catalogItems.length,
    gamesCount,
    giftCardsCount,
  });

  return {
    ok: true,
    updated,
    inserted,
    inactivated,
    gamesCount,
    giftCardsCount,
    message: `Catálogo Central One Global sincronizado: ${inserted} nuevos, ${updated} actualizados (${gamesCount} juegos y ${giftCardsCount} tarjetas de regalo activas).`,
  };
}
