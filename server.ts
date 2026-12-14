import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { ulid } from 'ulid';
import { createServer as createViteServer } from 'vite';
import {
  getBalance as recargazoGetBalance,
  getPlayerDetailed as recargazoGetPlayerDetailed,
  isRecargazoConfigured,
  RECARGAZO_FREE_FIRE_2_PRODUCT_ID,
  RECARGAZO_FREE_FIRE_PRODUCT_ID,
} from './lib/recargazo.ts';
import {
  claimAdminBootstrap,
  getClientIp,
  getOrCreateUserId,
  isAdminConfigured,
  requireAdmin,
  signToken,
  verifyAdminPasscode,
  verifyToken,
} from './server/auth.ts';
import {
  computeActualMarginPct,
  currentPeriodKey,
  db,
  ensureWallet,
  initDatabase,
  recordAuditLog,
} from './server/db.ts';
import {
  claimDailyStreak,
  getBudgetStatus,
  redeemCoinsForOrder,
  resolveServerGameSession,
  ROULETTE_SEGMENTS,
  spinDailyRoulette,
  startServerGameSession,
} from './server/dynamics.ts';
import {
  deliverOrderToProvider,
  type OrderRow,
  type ProductRow,
  syncCatalogFromRecargazo,
  updateMissionProgress,
} from './server/orchestrator.ts';
import {
  createModoAGatewaySession,
  type GatewayProvider,
  generateStaticBrebQr,
  verifyGatewayWebhook,
} from './server/payments.ts';

initDatabase();

const PORT = Number(process.env.PORT || 3000);
const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Rate limiter simple en memoria por clave (IP + ruta)
const rateBuckets = new Map<string, number[]>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxRequests) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  return true;
}

// Configuración de subida de comprobantes Modo B (máximo 5 MB, solo imagen o PDF)
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const extMap: Record<string, string> = {
        'image/jpeg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'application/pdf': '.pdf',
      };
      const ext = extMap[file.mimetype] || '.bin';
      cb(null, `${ulid()}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      cb(new Error('Formato no permitido. Solo se aceptan imágenes (JPG, PNG, WEBP) o PDF de hasta 5 MB.'));
      return;
    }
    cb(null, true);
  },
});

async function bootstrap() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, recargazoConfigured: isRecargazoConfigured() });
  });

  // 1. Catálogo público (precios en COP desde la DB, sin exponer costos internos)
  app.get('/api/catalog', (req, res) => {
    const region = typeof req.query.region === 'string' ? req.query.region : '';
    const rows = db
      .prepare(
        `SELECT id, nombre, diamantes, region, precio_venta_cop, activo, redemption_coins, image_key, updated_at
         FROM products WHERE activo = 1 ORDER BY precio_venta_cop ASC`
      )
      .all() as Array<{
      id: string;
      nombre: string;
      diamantes: number;
      region: string;
      precio_venta_cop: number;
      activo: number;
      redemption_coins: number | null;
      image_key: string;
      updated_at: string;
    }>;

    const filtered =
      region && region !== 'Todas'
        ? rows.filter((p) => p.region.toLowerCase() === region.toLowerCase())
        : rows;

    const brebSetting = db.prepare(`SELECT value FROM app_settings WHERE key = 'breb_key'`).get() as
      | { value: string }
      | undefined;

    res.json({
      products: filtered,
      config: {
        paymentGateway: 'breb',
        brebKey: brebSetting?.value || '@CSO881',
        currency: 'COP',
        testMode: process.env.RECARGAZO_TEST_MODE !== 'false',
      },
    });
  });

  // Ticker real de últimas entregas completadas (enmascarado por privacidad)
  app.get('/api/recent-deliveries', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT o.order_ref, o.nick_verificado, o.origen, o.updated_at, p.nombre, p.region, p.diamantes
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.estado = 'completed'
         ORDER BY o.updated_at DESC
         LIMIT 10`
      )
      .all() as Array<{
      order_ref: string;
      nick_verificado: string;
      origen: string;
      updated_at: string;
      nombre: string;
      region: string;
      diamantes: number;
    }>;

    const masked = rows.map((r) => ({
      ref: r.order_ref.slice(-6),
      nick:
        r.nick_verificado.length > 3
          ? `${r.nick_verificado.slice(0, 3)}***`
          : `${r.nick_verificado}***`,
      producto: r.nombre,
      region: r.region,
      diamantes: r.diamantes,
      origen: r.origen,
      fecha: r.updated_at,
    }));

    res.json({ deliveries: masked });
  });

  // 2. Validación de jugador Free Fire en vivo vía lib/recargazo.ts
  app.post('/api/recargazo/validate-player', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`validate:${ip}`, 20, 60_000)) {
      return res.status(429).json({
        ok: false,
        error: 'Demasiadas consultas de ID. Espera un minuto antes de intentar de nuevo.',
      });
    }

    const playerId = String(req.body?.playerId || '').replace(/\D+/g, '').trim();
    const productId = String(req.body?.productId || RECARGAZO_FREE_FIRE_PRODUCT_ID).trim();

    if (!/^\d{5,16}$/.test(playerId)) {
      return res.status(400).json({
        ok: false,
        error: 'Ingresa un ID de jugador Free Fire válido (solo números, entre 5 y 16 dígitos).',
      });
    }

    if (!isRecargazoConfigured()) {
      return res.status(503).json({
        ok: false,
        configured: false,
        error:
          'Falta configurar RECARGAZO_API_KEY en Settings → Secrets del servidor para validar nicks en tiempo real.',
      });
    }

    let result = await recargazoGetPlayerDetailed(playerId, productId);
    if (
      (!result.ok || result.data?.status !== 'valid') &&
      productId !== RECARGAZO_FREE_FIRE_2_PRODUCT_ID
    ) {
      const fallback = await recargazoGetPlayerDetailed(playerId, RECARGAZO_FREE_FIRE_2_PRODUCT_ID);
      if (fallback.ok && fallback.data?.status === 'valid') {
        result = fallback;
      }
    }

    if (!result.ok || !result.data) {
      return res.status(502).json({
        ok: false,
        error:
          result.error?.message ||
          'No se pudo consultar el servidor de verificación en este momento.',
      });
    }

    if (result.data.status !== 'valid' || !result.data.player_name) {
      return res.status(200).json({
        ok: true,
        valid: false,
        playerId,
        playerName: null,
        error: 'ID no encontrado en la región LATAM/Colombia. Verifica tu ID dentro del juego.',
      });
    }

    res.json({
      ok: true,
      valid: true,
      playerId: result.data.player_id,
      playerName: result.data.player_name,
      region: result.data.region || 'LATAM',
    });
  });

  // 3. Creación de orden de compra (exclusivamente por Bre-B)
  app.post('/api/orders', async (req, res) => {
    const ip = getClientIp(req);
    const userId = getOrCreateUserId(req);
    const {
      productId,
      playerId,
      nickVerificado,
      metodoPago,
      applyDiscount,
    } = req.body || {};

    const cleanPlayerId = String(playerId || '').trim();
    const cleanNick = String(nickVerificado || '').trim();
    const method = String(metodoPago || 'breb_manual');

    if (!productId || !/^\d{5,16}$/.test(cleanPlayerId) || cleanNick.length < 1) {
      return res.status(400).json({ error: 'Verifica tu ID de jugador antes de crear el pedido.' });
    }
    if (method !== 'breb_manual') {
      return res.status(400).json({ error: 'Solo está habilitado el método de pago por Bre-B.' });
    }
    const email: string | null = null;
    const whatsapp: string | null = null;

    // Regla antifraude: máximo 3 pedidos por hora por player_id y por IP
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const byPlayer = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM orders WHERE player_id = ? AND created_at >= ?`)
        .get(cleanPlayerId, oneHourAgo) as { cnt: number }
    ).cnt;
    const byIp = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM orders WHERE client_ip = ? AND created_at >= ?`)
        .get(ip, oneHourAgo) as { cnt: number }
    ).cnt;

    if (byPlayer >= 3 || byIp >= 3) {
      return res.status(429).json({
        error: 'Límite antifraude alcanzado: máximo 3 pedidos por hora por ID de jugador o red.',
      });
    }

    const product = db.prepare(`SELECT * FROM products WHERE id = ? AND activo = 1`).get(productId) as
      | ProductRow
      | undefined;
    if (!product) {
      return res.status(404).json({ error: 'Paquete no disponible o inactivo.' });
    }

    // Bloqueo de compra si en modo producción el saldo de Recargazo es menor al costo del paquete
    const isTestMode = process.env.RECARGAZO_TEST_MODE !== 'false';
    if (!isTestMode) {
      const bal = await recargazoGetBalance();
      if (!bal || bal.balance < product.costo_proveedor_usdt) {
        return res.status(503).json({
          error: 'Inventario temporalmente agotado en el proveedor. Intenta más tarde.',
        });
      }
    }

    // Descuento disponible de ruleta (si aplica)
    let discountPct = 0;
    let discountRowId: string | null = null;
    if (applyDiscount) {
      const disc = db
        .prepare(`SELECT id, pct FROM user_discounts WHERE user_id = ? AND used = 0 ORDER BY created_at DESC LIMIT 1`)
        .get(userId) as { id: string; pct: number } | undefined;
      if (disc) {
        discountPct = disc.pct;
        discountRowId = disc.id;
      }
    }

    const finalMontoCop =
      discountPct > 0
        ? Math.max(1000, Math.round((product.precio_venta_cop * (1 - discountPct / 100)) / 1000) * 1000)
        : product.precio_venta_cop;

    const orderId = ulid();
    const orderRef = `BD-${ulid()}`;
    const now = new Date().toISOString();
    const initialState = method === 'breb_manual' ? 'pending_verification' : 'pending_payment';

    db.prepare(
      `INSERT INTO orders (
        id, order_ref, user_id, player_id, nick_verificado, product_id, monto_cop,
        metodo_pago, origen, estado, customer_email, customer_whatsapp, client_ip,
        discount_pct, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'compra', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      orderRef,
      userId,
      cleanPlayerId,
      cleanNick,
      product.id,
      finalMontoCop,
      method,
      initialState,
      email,
      whatsapp,
      ip,
      discountPct,
      now,
      now
    );

    if (discountRowId) {
      db.prepare(`UPDATE user_discounts SET used = 1 WHERE id = ?`).run(discountRowId);
    }

    const createdOrder = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId) as unknown as OrderRow;

    const qrDataUrl = await generateStaticBrebQr(finalMontoCop, orderRef);
    const brebKeyRow = db.prepare(`SELECT value FROM app_settings WHERE key = 'breb_key'`).get() as
      | { value: string }
      | undefined;
    return res.status(201).json({
      order: createdOrder,
      product: { id: product.id, nombre: product.nombre, diamantes: product.diamantes, region: product.region },
      mode: 'B',
      breb: {
        key: brebKeyRow?.value || '@CSO881',
        qrDataUrl,
        amountCop: finalMontoCop,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      },
    });
  });

  // Consultar órdenes del usuario actual
  app.get('/api/orders/user/mine', (req, res) => {
    const userId = getOrCreateUserId(req);
    const rows = db
      .prepare(
        `SELECT o.order_ref, o.player_id, o.nick_verificado, o.monto_cop, o.metodo_pago, o.origen, o.estado,
                o.provider_order_id, o.created_at, o.updated_at, p.nombre as product_name, p.diamantes, p.region
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.user_id = ?
         ORDER BY o.created_at DESC
         LIMIT 30`
      )
      .all(userId);
    res.json({ orders: rows });
  });

  // Consultar orden por order_ref (detalle público seguro para pantalla de resultado/transferencia)
  app.get('/api/orders/:orderRef', async (req, res) => {
    const order = db
      .prepare(
        `SELECT o.order_ref, o.player_id, o.nick_verificado, o.product_id, o.monto_cop, o.metodo_pago,
                o.origen, o.estado, o.payment_id, o.comprobante_url, o.fallback_doc_or_phone,
                o.provider_order_id, o.discount_pct, o.created_at, o.updated_at,
                p.nombre as product_name, p.diamantes, p.region
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.order_ref = ?`
      )
      .get(req.params.orderRef) as
      | (OrderRow & { product_name: string; diamantes: number; region: string })
      | undefined;

    if (!order) {
      return res.status(404).json({ error: 'Orden no encontrada.' });
    }

    let extra: Record<string, unknown> = {};
    if (order.metodo_pago === 'breb_manual' && order.estado === 'pending_verification') {
      const brebKeyRow = db.prepare(`SELECT value FROM app_settings WHERE key = 'breb_key'`).get() as
        | { value: string }
        | undefined;
      extra = {
        brebKey: brebKeyRow?.value || '@CSO881',
        qrDataUrl: await generateStaticBrebQr(order.monto_cop, order.order_ref),
      };
    }

    res.json({ order, ...extra });
  });

  // 4. Modo B: Subida de comprobante (imagen o PDF <= 5 MB). NUNCA marca como pagada ni entrega aquí.
  app.post('/api/orders/:orderRef/proof', (req, res) => {
    upload.single('comprobante')(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message });
      }
      const orderRef = req.params.orderRef;
      const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(orderRef) as
        | OrderRow
        | undefined;
      if (!order) {
        return res.status(404).json({ error: 'Orden no encontrada.' });
      }
      if (order.estado === 'completed') {
        return res.status(400).json({ error: 'Esta orden ya fue completada.' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Debes adjuntar el comprobante en imagen o PDF (máx 5 MB).' });
      }

      const fallbackDocOrPhone = String(req.body?.fallbackDocOrPhone || '').trim().slice(0, 40) || null;
      const proofUrl = `/api/admin/proofs/${path.basename(req.file.filename)}`;
      const now = new Date().toISOString();

      db.prepare(
        `UPDATE orders SET comprobante_url = ?, fallback_doc_or_phone = COALESCE(?, fallback_doc_or_phone), estado = 'pending_verification', updated_at = ? WHERE id = ?`
      ).run(proofUrl, fallbackDocOrPhone, now, order.id);

      recordAuditLog(order.user_id, 'proof_uploaded', 'orders', {
        orderRef,
        mime: req.file.mimetype,
        size: req.file.size,
        fallbackDocOrPhone,
      });

      res.json({
        ok: true,
        estado: 'pending_verification',
        message: 'Comprobante recibido. Quedó en verificación manual por el equipo.',
      });
    });
  });

  // 5. Modo A: Webhook de pasarela (Wompi / Bold) con validación de firma, monto, moneda e idempotencia estricta
  app.post('/api/webhooks/payment', async (req, res) => {
    const { provider, orderRef, amountCop, currency, paymentId, status, signature, timestamp } =
      req.body || {};

    const cleanRef = String(orderRef || '').trim();
    const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(cleanRef) as
      | OrderRow
      | undefined;

    if (!order) {
      return res.status(404).json({ error: 'Orden no encontrada.' });
    }

    const chosenProvider: GatewayProvider = provider === 'bold' ? 'bold' : 'wompi';
    const sigCheck = verifyGatewayWebhook({
      provider: chosenProvider,
      orderRef: cleanRef,
      amountCop: Number(amountCop),
      currency: String(currency || ''),
      paymentId: String(paymentId || ''),
      signature: String(signature || ''),
      timestamp: timestamp ? String(timestamp) : undefined,
    });

    if (!sigCheck.valid) {
      recordAuditLog('webhook', 'webhook_rejected_signature', 'orders', {
        orderRef: cleanRef,
        reason: sigCheck.reason,
      });
      return res.status(401).json({ error: sigCheck.reason || 'Firma inválida.' });
    }

    // Comparar monto y moneda contra la orden
    if (Number(amountCop) !== order.monto_cop || currency !== 'COP') {
      recordAuditLog('webhook', 'webhook_amount_mismatch', 'orders', {
        orderRef: cleanRef,
        expected: order.monto_cop,
        received: amountCop,
        currency,
      });
      return res.status(400).json({ error: 'El monto o moneda no coincide con la orden.' });
    }

    if (status !== 'APPROVED') {
      db.prepare(`UPDATE orders SET estado = 'failed', updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        order.id
      );
      return res.json({ ok: true, estado: 'failed', ignored: false });
    }

    // Idempotencia: si ya fue completada o está entregando, responder 200 sin duplicar
    if (order.estado === 'completed' || order.provider_order_id) {
      return res.json({
        ok: true,
        duplicate: true,
        estado: order.estado,
        providerOrderId: order.provider_order_id,
      });
    }

    db.prepare(`UPDATE orders SET estado = 'paid', payment_id = ?, updated_at = ? WHERE id = ?`).run(
      String(paymentId || order.payment_id || ''),
      new Date().toISOString(),
      order.id
    );

    const delivery = await deliverOrderToProvider(cleanRef, `webhook:${chosenProvider}`);
    return res.json({
      ok: delivery.ok,
      duplicate: Boolean(delivery.alreadyDelivered),
      estado: delivery.estado,
      providerOrderId: delivery.providerOrderId ?? null,
      error: delivery.error ?? null,
    });
  });

  // 6. Módulo de Dinámicas y Canje
  app.get('/api/dynamics/overview', (req, res) => {
    const userId = getOrCreateUserId(req);
    const wallet = ensureWallet(userId);
    const budget = getBudgetStatus();

    const ledger = db
      .prepare(`SELECT id, delta, motivo, referencia_id, saldo_resultante, fecha FROM coins_ledger WHERE user_id = ? ORDER BY fecha DESC LIMIT 20`)
      .all(userId);

    const streak = db.prepare(`SELECT dias_consecutivos, ultimo_dia FROM streaks WHERE user_id = ?`).get(userId) as
      | { dias_consecutivos: number; ultimo_dia: string | null }
      | undefined;

    const missions = db
      .prepare(
        `SELECT m.id, m.titulo, m.descripcion, m.tipo, m.meta, m.recompensa_fichas, m.action_url,
                COALESCE(mp.progreso, 0) as progreso, COALESCE(mp.completada, 0) as completada
         FROM missions m
         LEFT JOIN mission_progress mp ON mp.mission_id = m.id AND mp.user_id = ?
         WHERE m.activa = 1
         ORDER BY CASE WHEN m.tipo IN ('follow_tiktok', 'tiktok_engage') THEN 0 ELSE 1 END ASC, m.recompensa_fichas DESC`
      )
      .all(userId);

    const visitRows = db
      .prepare(`SELECT mission_id, visit_token, opened_at FROM mission_link_visits WHERE user_id = ?`)
      .all(userId) as Array<{ mission_id: string; visit_token: string; opened_at: string }>;
    const linkVisits: Record<string, { visitToken: string; openedAt: string }> = {};
    for (const v of visitRows) {
      linkVisits[v.mission_id] = { visitToken: v.visit_token, openedAt: v.opened_at };
    }

    const cooldowns = db
      .prepare(`SELECT juego, disponible_desde FROM game_cooldowns WHERE user_id = ?`)
      .all(userId) as Array<{ juego: string; disponible_desde: string }>;

    const cooldownMap: Record<string, string | null> = {};
    for (const c of cooldowns) {
      cooldownMap[c.juego] =
        new Date(c.disponible_desde).getTime() > Date.now() ? c.disponible_desde : null;
    }

    const raffle = db
      .prepare(
        `SELECT r.*, p.nombre as premio_nombre, p.diamantes as premio_diamantes
         FROM raffles r
         JOIN products p ON p.id = r.premio_product_id
         ORDER BY r.fecha_sorteo DESC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    const userTickets = raffle
      ? (
          db
            .prepare(`SELECT COUNT(*) as cnt FROM raffle_tickets WHERE raffle_id = ? AND user_id = ?`)
            .get(String(raffle.id), userId) as { cnt: number }
        ).cnt
      : 0;

    const totalTickets = raffle
      ? (
          db
            .prepare(`SELECT COUNT(*) as cnt FROM raffle_tickets WHERE raffle_id = ?`)
            .get(String(raffle.id)) as { cnt: number }
        ).cnt
      : 0;

    const hasFreeEntry = raffle
      ? Boolean(
          db
            .prepare(
              `SELECT id FROM raffle_tickets WHERE raffle_id = ? AND user_id = ? AND source = 'gratis'`
            )
            .get(String(raffle.id), userId)
        )
      : false;

    const ranking = db
      .prepare(
        `SELECT user_id, SUM(delta) as fichas_ganadas
         FROM coins_ledger
         WHERE delta > 0
         GROUP BY user_id
         ORDER BY fichas_ganadas DESC
         LIMIT 5`
      )
      .all() as Array<{ user_id: string; fichas_ganadas: number }>;

    const discount = db
      .prepare(`SELECT pct FROM user_discounts WHERE user_id = ? AND used = 0 ORDER BY created_at DESC LIMIT 1`)
      .get(userId) as { pct: number } | undefined;

    const minRedeem = db
      .prepare(`SELECT value FROM app_settings WHERE key = 'min_redeem_coins'`)
      .get() as { value: string } | undefined;

    res.json({
      userId,
      walletBalance: wallet.saldo,
      activeDiscountPct: discount?.pct || 0,
      minRedeemCoins: Number(minRedeem?.value || 1500),
      budget,
      ledger,
      streak: streak || { dias_consecutivos: 0, ultimo_dia: null },
      missions,
      linkVisits,
      cooldowns: cooldownMap,
      rouletteSegments: ROULETTE_SEGMENTS,
      raffle: raffle
        ? {
            ...raffle,
            userTickets,
            totalTickets,
            hasFreeEntry,
          }
        : null,
      ranking: ranking.map((r, idx) => ({
        rank: idx + 1,
        alias: r.user_id === userId ? 'Tú' : `Jugador #${r.user_id.slice(-4).toUpperCase()}`,
        fichas: r.fichas_ganadas,
      })),
    });
  });

  app.post('/api/dynamics/roulette/spin', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`game:${ip}`, 20, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }
    const userId = getOrCreateUserId(req);
    const playerId = req.body?.playerId ? String(req.body.playerId).trim() : undefined;
    const result = await spinDailyRoulette(userId, playerId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dynamics/game/start', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`game:${ip}`, 20, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Límite de solicitudes por minuto alcanzado.' });
    }
    const userId = getOrCreateUserId(req);
    const juego = String(req.body?.juego || '') as 'memory' | 'scratch' | 'trivia';
    if (!['memory', 'scratch', 'trivia'].includes(juego)) {
      return res.status(400).json({ ok: false, error: 'Minijuego no válido.' });
    }
    const result = startServerGameSession(userId, juego);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dynamics/game/resolve', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`game:${ip}`, 20, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Límite de solicitudes por minuto alcanzado.' });
    }
    const userId = getOrCreateUserId(req);
    const { nonce, answerIndex, answers, moves, indices } = req.body || {};
    if (!nonce) {
      return res.status(400).json({ ok: false, error: 'Nonce de partida requerido.' });
    }
    const result = resolveServerGameSession(userId, String(nonce), {
      answerIndex,
      answers,
      moves,
      indices,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dynamics/streak/claim', (req, res) => {
    const userId = getOrCreateUserId(req);
    const result = claimDailyStreak(userId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dynamics/mission/visit', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`visit:${ip}`, 30, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }
    const userId = getOrCreateUserId(req);
    const missionId = String(req.body?.missionId || '');
    if (!['m-follow-tiktok', 'm-tiktok-engage'].includes(missionId)) {
      return res.status(400).json({ ok: false, error: 'Misión de enlace no válida.' });
    }

    const mission = db
      .prepare(`SELECT id, action_url FROM missions WHERE id = ? AND activa = 1`)
      .get(missionId) as { id: string; action_url: string | null } | undefined;
    if (!mission || !mission.action_url) {
      return res.status(404).json({ ok: false, error: 'Enlace de misión no disponible.' });
    }

    const existingVisit = db
      .prepare(`SELECT visit_token, opened_at FROM mission_link_visits WHERE user_id = ? AND mission_id = ?`)
      .get(userId, missionId) as { visit_token: string; opened_at: string } | undefined;

    if (existingVisit) {
      return res.json({
        ok: true,
        visitToken: existingVisit.visit_token,
        openedAt: existingVisit.opened_at,
        minWaitSec: 3,
        url: mission.action_url,
      });
    }

    const openedAt = new Date().toISOString();
    const visitToken = signToken({ typ: 'mission_visit', userId, missionId, openedAt }, 60 * 60 * 24);
    db.prepare(
      `INSERT INTO mission_link_visits (user_id, mission_id, visit_token, opened_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, mission_id) DO UPDATE SET visit_token = excluded.visit_token, opened_at = excluded.opened_at`
    ).run(userId, missionId, visitToken, openedAt);

    res.json({
      ok: true,
      visitToken,
      openedAt,
      minWaitSec: 3,
      url: mission.action_url,
    });
  });

  app.post('/api/dynamics/mission/social', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`social:${ip}`, 15, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }

    const userId = getOrCreateUserId(req);
    const missionId = String(req.body?.missionId || '');
    const rawProof = String(req.body?.proof || '').trim();
    const visitToken = String(req.body?.visitToken || '').trim();

    if (!['m-follow-tiktok', 'm-tiktok-engage', 'm-invite-friend'].includes(missionId)) {
      return res.status(400).json({ ok: false, error: 'Misión no válida para reclamo social.' });
    }

    let proofKey = '';
    if (missionId === 'm-follow-tiktok' || missionId === 'm-tiktok-engage') {
      // Verificar en servidor que el usuario abrió el enlace oficial de TikTok (@free.fire.diamon7)
      const visitRow = db
        .prepare(`SELECT visit_token, opened_at FROM mission_link_visits WHERE user_id = ? AND mission_id = ?`)
        .get(userId, missionId) as { visit_token: string; opened_at: string } | undefined;

      const tokenPayload = visitToken ? verifyToken(visitToken) : null;
      const tokenMatches =
        Boolean(visitRow) &&
        (!visitToken ||
          (tokenPayload &&
            tokenPayload.typ === 'mission_visit' &&
            tokenPayload.userId === userId &&
            tokenPayload.missionId === missionId));

      if (!visitRow || !tokenMatches) {
        return res.status(400).json({
          ok: false,
          error: 'Primero abre el enlace oficial de TikTok (@free.fire.diamon7) para verificar tu seguimiento.',
        });
      }

      const elapsedMs = Date.now() - new Date(visitRow.opened_at).getTime();
      if (!Number.isFinite(elapsedMs) || elapsedMs < 3000) {
        const secsLeft = Math.max(1, Math.ceil((3000 - Math.max(0, elapsedMs)) / 1000));
        return res.status(400).json({
          ok: false,
          error: `Sigue la cuenta en TikTok y espera ${secsLeft}s antes de verificar el enlace.`,
        });
      }

      // Acepta tanto @usuario como enlace directo de perfil o video en tiktok.com/@usuario
      let normalizedHandle = '';
      if (/^https?:\/\//i.test(rawProof) || rawProof.toLowerCase().includes('tiktok.com/')) {
        try {
          const urlCandidate = /^https?:\/\//i.test(rawProof) ? rawProof : `https://${rawProof}`;
          const parsedUrl = new URL(urlCandidate);
          const host = parsedUrl.hostname.toLowerCase();
          if (host !== 'tiktok.com' && !host.endsWith('.tiktok.com')) {
            return res.status(400).json({
              ok: false,
              error: 'El enlace debe pertenecer al dominio oficial tiktok.com.',
            });
          }
          const match = parsedUrl.pathname.match(/\/@([a-zA-Z0-9._]{3,24})/);
          if (!match) {
            return res.status(400).json({
              ok: false,
              error: 'Tu enlace de TikTok debe incluir tu @usuario (ej: https://www.tiktok.com/@tu_usuario).',
            });
          }
          normalizedHandle = match[1].toLowerCase();
        } catch {
          return res.status(400).json({
            ok: false,
            error: 'Enlace de TikTok inválido. Ingresa tu @usuario o URL válida de TikTok.',
          });
        }
      } else {
        normalizedHandle = rawProof.replace(/^@+/, '').toLowerCase();
      }

      if (!/^[a-z0-9._]{3,24}$/.test(normalizedHandle)) {
        return res.status(400).json({
          ok: false,
          error: 'Ingresa tu @usuario o enlace válido de TikTok (3 a 24 caracteres).',
        });
      }
      if (normalizedHandle === 'free.fire.diamon7') {
        return res.status(400).json({
          ok: false,
          error: 'Ingresa tu propio @usuario o enlace de perfil TikTok, no el de la tienda.',
        });
      }
      proofKey = `tiktok:${normalizedHandle}`;
    } else {
      const normalizedFriendId = rawProof.replace(/\D+/g, '');
      if (!/^\d{7,14}$/.test(normalizedFriendId)) {
        return res.status(400).json({
          ok: false,
          error: 'Ingresa un ID de jugador Free Fire válido para tu referido (7 a 14 dígitos).',
        });
      }
      proofKey = `ff:${normalizedFriendId}`;
    }

    const existingMission = db
      .prepare(`SELECT completada FROM mission_progress WHERE user_id = ? AND mission_id = ?`)
      .get(userId, missionId) as { completada: number } | undefined;

    if (existingMission?.completada === 1) {
      return res.status(400).json({ ok: false, error: 'Ya completaste esta misión.' });
    }

    const duplicateClaim = db
      .prepare(`SELECT user_id FROM social_claims WHERE mission_id = ? AND proof_key = ?`)
      .get(missionId, proofKey) as { user_id: string } | undefined;

    if (duplicateClaim) {
      return res.status(400).json({
        ok: false,
        error:
          missionId === 'm-invite-friend'
            ? 'Ese ID de amigo ya fue reclamado en otra invitación.'
            : 'Ese @usuario de TikTok ya fue registrado para esta tarea.',
      });
    }

    db.prepare(
      `INSERT INTO social_claims (mission_id, proof_key, user_id, created_at) VALUES (?, ?, ?, ?)`
    ).run(missionId, proofKey, userId, new Date().toISOString());

    updateMissionProgress(userId, missionId, 1);
    recordAuditLog(userId, 'social_mission_claim', 'missions', {
      missionId,
      proofKey,
      linkVerified: missionId !== 'm-invite-friend',
    });

    res.json({ ok: true, walletBalance: ensureWallet(userId).saldo });
  });

  app.post('/api/dynamics/raffle/free-entry', (req, res) => {
    const userId = getOrCreateUserId(req);
    const raffle = db.prepare(`SELECT id FROM raffles WHERE estado = 'activo' LIMIT 1`).get() as
      | { id: string }
      | undefined;
    if (!raffle) {
      return res.status(404).json({ ok: false, error: 'No hay sorteo activo.' });
    }
    const existing = db
      .prepare(`SELECT id FROM raffle_tickets WHERE raffle_id = ? AND user_id = ? AND source = 'gratis'`)
      .get(raffle.id, userId);
    if (existing) {
      return res.status(400).json({ ok: false, error: 'Ya reclamaste tu ticket gratuito sin compra para este sorteo.' });
    }
    db.prepare(
      `INSERT INTO raffle_tickets (id, raffle_id, user_id, order_id, source, fecha) VALUES (?, ?, ?, NULL, 'gratis', ?)`
    ).run(ulid(), raffle.id, userId, new Date().toISOString());
    updateMissionProgress(userId, 'm-raffle-entry', 1);
    res.json({ ok: true, message: 'Ticket gratuito registrado en el sorteo semanal.' });
  });

  // Canje de Fichas -> orden real con origen "canje" hacia Recargazo
  app.post('/api/redeem', async (req, res) => {
    const userId = getOrCreateUserId(req);
    const { productId, playerId, nickVerificado } = req.body || {};
    const cleanPlayerId = String(playerId || '').trim();
    const cleanNick = String(nickVerificado || '').trim();

    if (!productId || !/^\d{5,16}$/.test(cleanPlayerId) || !cleanNick) {
      return res.status(400).json({ ok: false, error: 'Debes verificar tu ID de jugador antes de canjear.' });
    }

    const result = await redeemCoinsForOrder({
      userId,
      productId: String(productId),
      playerId: cleanPlayerId,
      nickVerificado: cleanNick,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // 7. Panel Admin protegido por rol
  app.get('/api/admin/auth-status', (_req, res) => {
    res.json({ configured: isAdminConfigured() });
  });

  app.post('/api/admin/bootstrap', (req, res) => {
    const passcode = String(req.body?.passcode || '');
    const result = claimAdminBootstrap(passcode);
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    const token = signToken({ sub: 'admin-owner', role: 'admin' });
    recordAuditLog('admin-owner', 'admin_bootstrap', 'admin_credentials', { claimed: true });
    res.json({ ok: true, token });
  });

  app.post('/api/admin/login', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`admin-login:${ip}`, 10, 60_000)) {
      return res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
    }
    const passcode = String(req.body?.passcode || '');
    if (!verifyAdminPasscode(passcode)) {
      return res.status(401).json({ error: 'Contraseña de administrador incorrecta.' });
    }
    const token = signToken({ sub: 'admin-owner', role: 'admin' });
    res.json({ ok: true, token });
  });

  // Servir comprobantes de Modo B solo a administradores autenticados y con verificación estricta de ruta
  app.get('/api/admin/proofs/:filename', requireAdmin, (req, res) => {
    const safeName = path.basename(String(req.params.filename || ''));
    const resolved = path.resolve(UPLOADS_DIR, safeName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'Comprobante no encontrado.' });
    }
    res.sendFile(resolved);
  });

  app.get('/api/admin/dashboard', requireAdmin, async (_req, res) => {
    const balance = await recargazoGetBalance();
    const products = db.prepare(`SELECT * FROM products ORDER BY precio_venta_cop ASC`).all();
    const orders = db
      .prepare(
        `SELECT o.*, p.nombre as product_name, p.costo_proveedor_cop
         FROM orders o
         JOIN products p ON p.id = o.product_id
         ORDER BY o.created_at DESC
         LIMIT 100`
      )
      .all();
    const priceHistory = db
      .prepare(
        `SELECT ph.*, p.nombre as product_name
         FROM price_history ph
         JOIN products p ON p.id = ph.product_id
         ORDER BY ph.fecha DESC LIMIT 30`
      )
      .all();
    const providerCalls = db
      .prepare(`SELECT * FROM provider_calls ORDER BY fecha DESC LIMIT 40`)
      .all();
    const auditLog = db.prepare(`SELECT * FROM audit_log ORDER BY fecha DESC LIMIT 40`).all();
    const settingsRows = db.prepare(`SELECT key, value FROM app_settings`).all() as Array<{
      key: string;
      value: string;
    }>;
    const settings: Record<string, string> = {};
    for (const s of settingsRows) settings[s.key] = s.value;

    const budget = getBudgetStatus();

    res.json({
      recargazoConfigured: isRecargazoConfigured(),
      recargazoBalance: balance,
      testMode: process.env.RECARGAZO_TEST_MODE !== 'false',
      products,
      orders,
      priceHistory,
      providerCalls,
      auditLog,
      settings,
      budget,
    });
  });

  app.post('/api/admin/orders/:orderRef/approve', requireAdmin, async (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(req.params.orderRef) as
      | OrderRow
      | undefined;
    if (!order) return res.status(404).json({ error: 'Orden no encontrada.' });
    if (order.estado === 'completed') {
      return res.json({ ok: true, alreadyDelivered: true, estado: 'completed' });
    }

    db.prepare(`UPDATE orders SET estado = 'paid', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      order.id
    );
    recordAuditLog(actor, 'approve_manual_payment', 'orders', { orderRef: order.order_ref });
    const delivery = await deliverOrderToProvider(order.order_ref, actor);
    res.json(delivery);
  });

  app.post('/api/admin/orders/:orderRef/reject', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(req.params.orderRef) as
      | OrderRow
      | undefined;
    if (!order) return res.status(404).json({ error: 'Orden no encontrada.' });
    db.prepare(`UPDATE orders SET estado = 'failed', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      order.id
    );
    recordAuditLog(actor, 'reject_manual_payment', 'orders', {
      orderRef: order.order_ref,
      reason: String(req.body?.reason || 'Comprobante rechazado'),
    });
    res.json({ ok: true, estado: 'failed' });
  });

  app.post('/api/admin/orders/:orderRef/retry', requireAdmin, async (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const delivery = await deliverOrderToProvider(req.params.orderRef, actor);
    res.json(delivery);
  });

  app.post('/api/admin/orders/:orderRef/refund', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(req.params.orderRef) as
      | OrderRow
      | undefined;
    if (!order) return res.status(404).json({ error: 'Orden no encontrada.' });
    db.prepare(`UPDATE orders SET estado = 'refunded', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      order.id
    );
    recordAuditLog(actor, 'refund_order', 'orders', { orderRef: order.order_ref, montoCop: order.monto_cop });
    res.json({ ok: true, estado: 'refunded' });
  });

  app.patch('/api/admin/products/:id', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const product = db.prepare(`SELECT * FROM products WHERE id = ?`).get(req.params.id) as
      | ProductRow
      | undefined;
    if (!product) return res.status(404).json({ error: 'Producto no encontrado.' });

    const newPriceRaw = Number(req.body?.precioVentaCop);
    if (!Number.isFinite(newPriceRaw) || newPriceRaw < 1000) {
      return res.status(400).json({ error: 'Precio COP inválido.' });
    }
    const roundedCop = Math.round(newPriceRaw / 500) * 500;
    const nextMargin = computeActualMarginPct(product.costo_proveedor_cop, roundedCop);
    // Regla de negocio: si el margen cae bajo 12%, el producto se inactiva solo (salvo reactivación explícita del admin)
    const nextActive = nextMargin < 12 ? 0 : req.body?.activo !== undefined ? (req.body.activo ? 1 : 0) : 1;

    db.prepare(
      `UPDATE products SET precio_venta_cop = ?, margen_pct = ?, activo = ?, custom_price_locked = 1, updated_at = ? WHERE id = ?`
    ).run(roundedCop, nextMargin, nextActive, new Date().toISOString(), product.id);

    recordAuditLog(actor, 'update_product_price', 'products', {
      productId: product.id,
      precioVentaCop: roundedCop,
      margenPct: nextMargin,
      activo: Boolean(nextActive),
    });

    res.json({
      ok: true,
      precioVentaCop: roundedCop,
      margenPct: nextMargin,
      activo: Boolean(nextActive),
      autoInactivated: nextMargin < 12,
    });
  });

  app.post('/api/admin/sync-catalog', requireAdmin, async (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const result = await syncCatalogFromRecargazo(actor);
    res.json(result);
  });

  app.post('/api/admin/settings', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const { paymentGateway, pausadoManual, topePctVentas, usdCopRate } = req.body || {};
    const now = new Date().toISOString();

    if (paymentGateway && ['wompi', 'bold'].includes(paymentGateway)) {
      db.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('payment_gateway', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(paymentGateway, now);
    }
    if (usdCopRate && Number(usdCopRate) >= 2000) {
      db.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('usd_cop_rate', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(String(Math.round(Number(usdCopRate))), now);
    }

    const periodo = currentPeriodKey();
    if (pausadoManual !== undefined) {
      db.prepare(`UPDATE prize_budget SET pausado_manual = ? WHERE periodo = ?`).run(
        pausadoManual ? 1 : 0,
        periodo
      );
    }
    if (topePctVentas !== undefined && Number(topePctVentas) >= 1 && Number(topePctVentas) <= 50) {
      db.prepare(`UPDATE prize_budget SET tope_pct_ventas = ? WHERE periodo = ?`).run(
        Number(topePctVentas),
        periodo
      );
    }

    recordAuditLog(actor, 'update_settings', 'app_settings', req.body || {});
    res.json({ ok: true, budget: getBudgetStatus() });
  });

  app.post('/api/admin/raffle/draw', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const raffle = db.prepare(`SELECT * FROM raffles WHERE estado = 'activo' LIMIT 1`).get() as
      | { id: string; semilla_publica: string }
      | undefined;
    if (!raffle) return res.status(404).json({ error: 'No hay sorteo activo.' });

    const tickets = db
      .prepare(`SELECT id, user_id FROM raffle_tickets WHERE raffle_id = ? ORDER BY fecha ASC`)
      .all(raffle.id) as Array<{ id: string; user_id: string }>;

    if (tickets.length === 0) {
      return res.status(400).json({ error: 'Aún no hay tickets registrados en el sorteo.' });
    }

    const hash = crypto
      .createHash('sha256')
      .update(`${raffle.semilla_publica}:${tickets.length}`)
      .digest();
    const index = hash.readUInt32BE(0) % tickets.length;
    const winner = tickets[index];

    db.prepare(`UPDATE raffles SET estado = 'sorteado', ganador_user_id = ? WHERE id = ?`).run(
      winner.user_id,
      raffle.id
    );
    recordAuditLog(actor, 'raffle_draw', 'raffles', {
      raffleId: raffle.id,
      winnerUserId: winner.user_id,
      ticketIndex: index,
      totalTickets: tickets.length,
    });
    res.json({ ok: true, winnerUserId: winner.user_id, ticketIndex: index });
  });

  // Cron diario de sincronización de costos con Recargazo (cada 24 horas)
  setInterval(() => {
    void syncCatalogFromRecargazo('cron-daily');
  }, 24 * 60 * 60 * 1000);

  // Integración Vite en desarrollo o archivos estáticos en producción
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BooyahDrop server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap();
