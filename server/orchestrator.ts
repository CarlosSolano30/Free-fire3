import { ulid } from 'ulid';
import {
  createOrder as recargazoCreateOrder,
  getBalance as recargazoGetBalance,
  getProducts as recargazoGetProducts,
  isRecargazoConfigured,
  RECARGAZO_FREE_FIRE_2_PRODUCT_ID,
  RECARGAZO_FREE_FIRE_PRODUCT_ID,
} from '../lib/recargazo.ts';
import {
  appendCoinsLedger,
  calculateSellingPriceCop,
  computeActualMarginPct,
  db,
  getDefaultMarginPct,
  getUsdCopRate,
  recordAuditLog,
} from './db.ts';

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
  discount_pct: number;
  created_at: string;
  updated_at: string;
}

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
 * Ejecuta la entrega al proveedor Recargazo con idempotencia estricta,
 * verificación de saldo previo, reintento único en caso de falla, y acreditación post-entrega.
 */
export async function deliverOrderToProvider(
  orderRef: string,
  actor = 'system'
): Promise<{
  ok: boolean;
  estado: string;
  providerOrderId?: string | null;
  alreadyDelivered?: boolean;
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

  // 1. Verificar saldo en Recargazo con getBalance()
  const isTestMode = process.env.RECARGAZO_TEST_MODE !== 'false';
  const balance = await recargazoGetBalance();
  logProviderCall({
    orderId: order.id,
    request: { endpoint: '/balance', method: 'GET' },
    response: balance ?? { error: 'unavailable_or_missing_key' },
    httpStatus: balance ? 200 : 0,
    intento: 1,
  });

  if (!isTestMode && (!balance || balance.balance < product.costo_proveedor_usdt)) {
    db.prepare(`UPDATE orders SET estado = 'manual_review', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      order.id
    );
    recordAuditLog(actor, 'delivery_blocked_low_balance', 'orders', {
      orderRef,
      requiredUsdt: product.costo_proveedor_usdt,
      currentUsdt: balance?.balance ?? null,
    });
    return {
      ok: false,
      estado: 'manual_review',
      error: 'Saldo en Recargazo insuficiente para entrega automática. Orden enviada a revisión manual.',
    };
  }

  // 2. Llamar a createOrder (máximo 2 intentos: inicial + 1 reintento)
  let finalResult = await recargazoCreateOrder(product.sku_proveedor, order.player_id, order.order_ref, {
    test: isTestMode,
  });
  logProviderCall({
    orderId: order.id,
    request: finalResult.rawCall.requestPayload,
    response: finalResult.rawCall.responsePayload,
    httpStatus: finalResult.httpStatus,
    intento: 1,
  });

  if (!finalResult.ok || !finalResult.data) {
    // Reintento único automático
    finalResult = await recargazoCreateOrder(product.sku_proveedor, order.player_id, order.order_ref, {
      test: isTestMode,
    });
    logProviderCall({
      orderId: order.id,
      request: finalResult.rawCall.requestPayload,
      response: finalResult.rawCall.responsePayload,
      httpStatus: finalResult.httpStatus,
      intento: 2,
    });
  }

  if (!finalResult.ok || !finalResult.data) {
    db.prepare(`UPDATE orders SET estado = 'manual_review', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      order.id
    );
    recordAuditLog(actor, 'delivery_failed_manual_review', 'orders', {
      orderRef,
      error: finalResult.error,
      httpStatus: finalResult.httpStatus,
    });
    return {
      ok: false,
      estado: 'manual_review',
      error:
        finalResult.error?.message ||
        'El proveedor no pudo completar la entrega tras 2 intentos. Requiere revisión manual.',
    };
  }

  // 3. Entrega exitosa
  const providerOrderId = finalResult.data.id;
  const completedAt = new Date().toISOString();
  db.prepare(
    `UPDATE orders SET estado = 'completed', provider_order_id = ?, updated_at = ? WHERE id = ?`
  ).run(providerOrderId, completedAt, order.id);

  // 4. Si es compra en COP, acreditar Fichas, Tickets de Sorteo y Misiones
  if (order.origen === 'compra' && order.monto_cop > 0) {
    const coinsEarned = Math.max(10, Math.floor(order.monto_cop / 1000) * 2);
    appendCoinsLedger({
      userId: order.user_id,
      delta: coinsEarned,
      motivo: 'reward_purchase',
      referenciaId: order.order_ref,
    });

    // Tickets de sorteo semanal
    const raffle = db.prepare(`SELECT * FROM raffles WHERE estado = 'activo' LIMIT 1`).get() as
      | { id: string; ticket_amount_cop: number }
      | undefined;
    if (raffle) {
      const ticketsCount = Math.max(1, Math.floor(order.monto_cop / raffle.ticket_amount_cop));
      const insertTicket = db.prepare(
        `INSERT INTO raffle_tickets (id, raffle_id, user_id, order_id, source, fecha) VALUES (?, ?, ?, ?, 'compra', ?)`
      );
      for (let i = 0; i < ticketsCount; i++) {
        insertTicket.run(ulid(), raffle.id, order.user_id, order.id, completedAt);
      }
    }

    // Misiones de compra y sorteo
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

  recordAuditLog(actor, 'order_delivered', 'orders', {
    orderRef,
    providerOrderId,
    origen: order.origen,
    playerId: order.player_id,
    notifications: {
      email: order.customer_email || null,
      whatsapp: order.customer_whatsapp || null,
      status: 'dispatched',
    },
  });

  return {
    ok: true,
    estado: 'completed',
    providerOrderId,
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

/**
 * Cron / sincronización de catálogo desde Recargazo:
 * Actualiza costos en COP, registra price_history e inactiva SKUs con margen < 12%.
 */
export async function syncCatalogFromRecargazo(actor = 'cron'): Promise<{
  ok: boolean;
  updated: number;
  inactivated: number;
  message: string;
}> {
  if (!isRecargazoConfigured()) {
    return {
      ok: false,
      updated: 0,
      inactivated: 0,
      message: 'RECARGAZO_API_KEY no configurada en el servidor; manteniendo catálogo local vigente.',
    };
  }

  const rate = getUsdCopRate();
  const defaultMargin = getDefaultMarginPct();
  const now = new Date().toISOString();
  let updated = 0;
  let inactivated = 0;

  for (const prodId of [RECARGAZO_FREE_FIRE_PRODUCT_ID, RECARGAZO_FREE_FIRE_2_PRODUCT_ID]) {
    const detail = await recargazoGetProducts(prodId);
    if (!detail || !detail.offers) continue;

    for (const offer of detail.offers) {
      const existing = db
        .prepare(`SELECT * FROM products WHERE sku_proveedor = ?`)
        .get(offer.id) as ProductRow | undefined;

      const usdt = Number.parseFloat(offer.price) || 0;
      if (usdt <= 0) continue;
      const newCostCop = Math.round(usdt * rate);

      if (existing) {
        if (existing.costo_proveedor_cop !== newCostCop) {
          db.prepare(
            `INSERT INTO price_history (id, product_id, costo_anterior, costo_nuevo, fecha) VALUES (?, ?, ?, ?, ?)`
          ).run(ulid(), existing.id, existing.costo_proveedor_cop, newCostCop, now);
        }

        const locked = (existing as ProductRow & { custom_price_locked?: number }).custom_price_locked === 1;
        const nextSellCop = locked
          ? existing.precio_venta_cop
          : calculateSellingPriceCop(newCostCop, defaultMargin);
        const actualMargin = computeActualMarginPct(newCostCop, nextSellCop);
        const shouldBeActive = offer.in_stock && (locked || actualMargin >= 12) ? 1 : 0;
        if (shouldBeActive === 0) inactivated++;

        db.prepare(
          `UPDATE products SET costo_proveedor_usdt = ?, costo_proveedor_cop = ?, precio_venta_cop = ?, margen_pct = ?, activo = ?, updated_at = ? WHERE id = ?`
        ).run(usdt, newCostCop, nextSellCop, actualMargin, shouldBeActive, now, existing.id);
        updated++;
      }
    }
  }

  recordAuditLog(actor, 'catalog_sync', 'products', { updated, inactivated, rate });
  return {
    ok: true,
    updated,
    inactivated,
    message: `Sincronización completada: ${updated} paquetes actualizados.`,
  };
}
