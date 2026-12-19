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
  getCentralOneBalance,
  isCentralOneConfigured,
  testCentralOneBalance,
} from './lib/centralone.ts';
import {
  attachFirebaseUser,
  type AuthenticatedRequest,
  claimAdminBootstrap,
  getAdminConfigStatus,
  getClientIp,
  getOrCreateUserId,
  hashPasswordScrypt,
  requireAdmin,
  signToken,
  verifyAdminPasscode,
  verifyPasswordScrypt,
  verifyToken,
} from './server/auth.ts';
import { askSupportBot, type ChatHistoryTurn } from './server/chatbot.ts';
import {
  checkpointDatabase,
  computeActualMarginPct,
  consumeCouponAtomic,
  createCouponRecord,
  currentPeriodKey,
  db,
  deleteCouponRecord,
  ensureWallet,
  getAdminAnalytics,
  getAutoApproveSettings,
  getCentralOneMaskedKey,
  getDefaultMarginPct,
  getEmailSubscriberCounts,
  getGoogleProfileByUserId,
  getOrCreateEmailPreferences,
  getUsdCopRate,
  getUserNotificationEmail,
  initDatabase,
  listAllCoupons,
  listRecentEmailCampaigns,
  mergeGuestAccountToFirebaseUser,
  recalculateCatalogPrices,
  recordAuditLog,
  saveCentralOneApiKey,
  setCouponActive,
  unsubscribeEmailByToken,
  updateEmailPreferences,
  upsertGoogleProfile,
  validateCouponForAmount,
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
  createAdminNotification,
  dispatchExternalNotification,
  getNotificationConfig,
  registerLiveBoardSseClient,
  registerNotificationSseClient,
} from './server/notifications.ts';
import {
  completeOrderManually,
  deliverOrderToProvider,
  type OrderRow,
  type ProductRow,
  syncCatalogFromCentralOne,
  updateMissionProgress,
} from './server/orchestrator.ts';
import {
  createModoAGatewaySession,
  createBinancePaySession,
  createCardCheckoutSession,
  type GatewayProvider,
  generateStaticBrebQr,
  getBinanceConfig,
  getBinancePublicStatus,
  getCardGatewayConfig,
  getCardGatewayPublicStatus,
  inspectMercadoPagoTokenFormat,
  validateAndGetMercadoPagoSeller,
  verifyGatewayWebhook,
  verifyRemoteCardPayment,
  verifyStripeWebhookSignature,
} from './server/payments.ts';
import {
  LATAM_COUNTRIES,
  calculateLocalPriceFromCop,
  formatLocalMoney,
  getCountryConfig,
  getFxRatesSnapshot,
  refreshFxRatesFromWeb,
  saveFxRateOverrides,
} from './server/currencies.ts';
import {
  getEmailConfigPublicStatus,
  isRealDeliverableEmail,
  notifyOrderCompletedByRef,
  saveEmailSettings,
  sendCampaignBroadcastEmail,
  sendPendingOrderEmailsForUser,
  sendPriceDropAlertEmail,
  sendRawTransactionalEmail,
  sendWelcomeEmail,
} from './server/emailNotifier.ts';
import { analyzeBinanceProofDocument, analyzeBrebProofDocument } from './server/proofAnalyzer.ts';
import {
  lookupFreeFireNickname,
  lookupGamePlayer,
  saveCachedPlayerNickname,
} from './server/playerLookup.ts';
import {
  claimAccumulatedRechargeReward,
  claimVipMilestone,
  claimVipMonthlyReward,
  deliverPendingDiamondReward,
  getUserVipOverview,
  getUserVipStats,
  spinVipRoulette,
  type VipTierId,
  type VipWheelType,
} from './server/vip.ts';

initDatabase();
void refreshFxRatesFromWeb(false);

const PORT = Number(process.env.PORT || 3000);
const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const formatCopSimple = (n: number) => `$${Number(n || 0).toLocaleString('es-CO')} COP`;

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

function verifyUploadedFileMagicBytes(filePath: string, mimeType: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;

    if (mimeType === 'image/jpeg') {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (mimeType === 'image/png') {
      return (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    }
    if (mimeType === 'image/webp') {
      return (
        bytesRead >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    if (mimeType === 'application/pdf') {
      return buf.subarray(0, 4).toString('ascii') === '%PDF';
    }
    return false;
  } catch {
    return false;
  }
}

function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

function safeUnlink(filePath?: string | null) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignorar fallo de limpieza temporal
  }
}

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
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use('/api', attachFirebaseUser);
  app.use('/api', (req, _res, next) => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.firebaseUser) {
      const { isNew } = upsertGoogleProfile({
        firebaseUid: authReq.firebaseUser.uid,
        email: authReq.firebaseUser.email,
        displayName: authReq.firebaseUser.name,
      });
      if (isNew && isRealDeliverableEmail(authReq.firebaseUser.email)) {
        const fbUserId = `fb_${authReq.firebaseUser.uid}`;
        const wallet = ensureWallet(fbUserId);
        const appBaseUrl = `${req.protocol}://${req.get('host') || ''}`;
        void sendWelcomeEmail({
          userId: fbUserId,
          email: authReq.firebaseUser.email,
          displayName: authReq.firebaseUser.name,
          isNewAccount: true,
          walletBalance: wallet.saldo,
          appBaseUrl,
        });
      }
    }
    next();
  });

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      centralOneConfigured: isCentralOneConfigured(),
      provider: 'centralone',
    });
  });

  // Registro e inicio de sesión por Correo Electrónico (+ ID opcional de Free Fire y migración de progreso)
  app.post('/api/auth/register', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`acct-reg:${ip}`, 12, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos. Espera un minuto.' });
    }
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanPlayerId = String(req.body?.playerId || req.body?.favoritePlayerId || '')
      .replace(/\D+/g, '')
      .trim();
    const password = String(req.body?.password || '');
    const rawDisplayName = String(req.body?.displayName || '').trim().slice(0, 80);
    const guestUserId = String(req.body?.guestUserId || '').trim();

    if (!isRealDeliverableEmail(cleanEmail)) {
      return res.status(400).json({
        ok: false,
        error: 'Ingresa un correo electrónico válido para recibir tus notificaciones de recarga.',
      });
    }
    if (cleanPlayerId && !/^\d{5,16}$/.test(cleanPlayerId)) {
      return res.status(400).json({
        ok: false,
        error: 'Si ingresas ID de Free Fire, debe tener entre 5 y 16 dígitos numéricos.',
      });
    }
    if (password.length < 4 || password.length > 120) {
      return res.status(400).json({
        ok: false,
        error: 'La contraseña debe tener entre 4 y 120 caracteres.',
      });
    }

    const existsEmail = db
      .prepare(`SELECT id FROM user_accounts WHERE LOWER(email) = LOWER(?)`)
      .get(cleanEmail);
    if (existsEmail) {
      return res.status(409).json({
        ok: false,
        error: 'Este correo ya está registrado. Inicia sesión con tu correo y contraseña.',
      });
    }

    if (cleanPlayerId) {
      const existsPid = db
        .prepare(`SELECT id FROM user_accounts WHERE player_id = ?`)
        .get(cleanPlayerId);
      if (existsPid) {
        return res.status(409).json({
          ok: false,
          error: 'Este ID de Free Fire ya está vinculado a otra cuenta. Inicia sesión o deja el ID vacío.',
        });
      }
    }

    let resolvedNick = '';
    if (cleanPlayerId) {
      try {
        const ffLookup = await lookupFreeFireNickname(cleanPlayerId);
        if (ffLookup.found && ffLookup.playerName) {
          resolvedNick = ffLookup.playerName.trim().slice(0, 64);
        }
      } catch {
        resolvedNick = '';
      }
    }

    const emailAlias = cleanEmail.split('@')[0]?.slice(0, 24) || 'Jugador';
    const displayName = rawDisplayName || resolvedNick || emailAlias;
    const acctId = ulid().toLowerCase();
    const { hash, salt } = hashPasswordScrypt(password);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO user_accounts (
        id, email, player_id, display_name, password_hash, password_salt,
        favorite_player_id, favorite_nick, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      acctId,
      cleanEmail,
      cleanPlayerId || null,
      displayName,
      hash,
      salt,
      cleanPlayerId,
      resolvedNick || displayName,
      now,
      now
    );

    const targetUserId = `acct_${acctId}`;
    ensureWallet(targetUserId);

    let merge = { alreadyMerged: false, mergedFichas: 0, mergedOrders: 0 };
    if (/^usr_[a-zA-Z0-9_-]{4,60}$/.test(guestUserId)) {
      const m = mergeGuestAccountToFirebaseUser(guestUserId, targetUserId);
      if (m.ok) merge = m;
    }

    const targetWallet = ensureWallet(targetUserId);
    getOrCreateEmailPreferences(targetUserId, cleanEmail);
    const appBaseUrl = `${req.protocol}://${req.get('host') || ''}`;
    void sendWelcomeEmail({
      userId: targetUserId,
      email: cleanEmail,
      displayName,
      isNewAccount: true,
      walletBalance: targetWallet.saldo,
      appBaseUrl,
    });

    const token = signToken(
      { typ: 'customer_account', uid: acctId, email: cleanEmail, name: displayName },
      60 * 60 * 24 * 30
    );

    return res.status(201).json({
      ok: true,
      token,
      account: {
        uid: acctId,
        playerId: cleanPlayerId,
        email: cleanEmail,
        hasRealEmail: true,
        displayName,
        favoritePlayerId: cleanPlayerId,
        favoriteNick: resolvedNick || (cleanPlayerId ? displayName : ''),
      },
      merge,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`acct-login:${ip}`, 15, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos de inicio de sesión. Espera un minuto.' });
    }
    const rawIdentifier = String(req.body?.email || req.body?.identifier || '').trim();
    const cleanEmail = rawIdentifier.includes('@') ? rawIdentifier.toLowerCase() : '';
    const cleanPlayerId = String(
      req.body?.playerId || (!rawIdentifier.includes('@') ? rawIdentifier : '')
    )
      .replace(/\D+/g, '')
      .trim();
    const password = String(req.body?.password || '');
    const guestUserId = String(req.body?.guestUserId || '').trim();

    const row = (
      cleanEmail
        ? db
            .prepare(
              `SELECT id, email, player_id, display_name, password_hash, password_salt, favorite_player_id, favorite_nick
               FROM user_accounts WHERE LOWER(email) = LOWER(?)`
            )
            .get(cleanEmail)
        : cleanPlayerId
        ? db
            .prepare(
              `SELECT id, email, player_id, display_name, password_hash, password_salt, favorite_player_id, favorite_nick
               FROM user_accounts WHERE player_id = ?`
            )
            .get(cleanPlayerId)
        : undefined
    ) as
      | {
          id: string;
          email: string;
          player_id: string | null;
          display_name: string;
          password_hash: string;
          password_salt: string;
          favorite_player_id: string;
          favorite_nick: string;
        }
      | undefined;

    if (!row || !verifyPasswordScrypt(password, row.password_hash, row.password_salt)) {
      return res.status(401).json({ ok: false, error: 'Correo o contraseña incorrectos.' });
    }

    const targetUserId = `acct_${row.id}`;
    ensureWallet(targetUserId);

    let merge = { alreadyMerged: false, mergedFichas: 0, mergedOrders: 0 };
    if (/^usr_[a-zA-Z0-9_-]{4,60}$/.test(guestUserId)) {
      const m = mergeGuestAccountToFirebaseUser(guestUserId, targetUserId);
      if (m.ok) merge = m;
    }

    const pid = row.player_id || row.favorite_player_id || '';
    const hasRealEmail = isRealDeliverableEmail(row.email);
    const displayEmail = hasRealEmail ? row.email : '';
    if (hasRealEmail) {
      const targetWallet = ensureWallet(targetUserId);
      getOrCreateEmailPreferences(targetUserId, displayEmail);
      const appBaseUrl = `${req.protocol}://${req.get('host') || ''}`;
      void sendWelcomeEmail({
        userId: targetUserId,
        email: displayEmail,
        displayName: row.display_name,
        isNewAccount: false,
        walletBalance: targetWallet.saldo,
        appBaseUrl,
      });
    }
    const token = signToken(
      { typ: 'customer_account', uid: row.id, email: displayEmail || pid, name: row.display_name },
      60 * 60 * 24 * 30
    );

    return res.json({
      ok: true,
      token,
      account: {
        uid: row.id,
        playerId: pid,
        email: displayEmail,
        hasRealEmail,
        displayName: row.display_name,
        favoritePlayerId: pid,
        favoriteNick: row.favorite_nick || row.display_name,
      },
      merge,
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const resolvedUserId = getOrCreateUserId(req);
    const wallet = ensureWallet(resolvedUserId);
    const vipStats = getUserVipStats(resolvedUserId);

    if (authReq.firebaseUser) {
      const userId = `fb_${authReq.firebaseUser.uid}`;
      const gp = getGoogleProfileByUserId(userId);
      const email = gp?.email || authReq.firebaseUser.email || '';
      const hasRealEmail = isRealDeliverableEmail(email);
      return res.json({
        ok: true,
        provider: 'google',
        walletBalance: wallet.saldo,
        vipTierName: vipStats.currentTier.name,
        completedOrders: vipStats.completedOrders,
        account: {
          uid: authReq.firebaseUser.uid,
          playerId: gp?.favorite_player_id || '',
          email: hasRealEmail ? email : '',
          hasRealEmail,
          displayName: gp?.display_name || authReq.firebaseUser.name || email.split('@')[0] || 'Jugador',
          favoritePlayerId: gp?.favorite_player_id || '',
          favoriteNick: gp?.favorite_nick || '',
        },
      });
    }
    if (authReq.accountUser) {
      const row = db
        .prepare(
          `SELECT id, email, player_id, display_name, favorite_player_id, favorite_nick FROM user_accounts WHERE id = ?`
        )
        .get(authReq.accountUser.uid) as
        | {
            id: string;
            email: string;
            player_id: string | null;
            display_name: string;
            favorite_player_id: string;
            favorite_nick: string;
          }
        | undefined;
      if (!row) {
        return res.status(401).json({ ok: false, error: 'Cuenta no encontrada.' });
      }
      const pid = row.player_id || row.favorite_player_id || '';
      const hasRealEmail = isRealDeliverableEmail(row.email);
      return res.json({
        ok: true,
        provider: 'email',
        walletBalance: wallet.saldo,
        vipTierName: vipStats.currentTier.name,
        completedOrders: vipStats.completedOrders,
        account: {
          uid: row.id,
          playerId: pid,
          email: hasRealEmail ? row.email : '',
          hasRealEmail,
          displayName: row.display_name,
          favoritePlayerId: pid,
          favoriteNick: row.favorite_nick || row.display_name,
        },
      });
    }
    return res.json({
      ok: true,
      provider: null,
      walletBalance: wallet.saldo,
      vipTierName: vipStats.currentTier.name,
      completedOrders: vipStats.completedOrders,
      account: null,
    });
  });

  app.post('/api/auth/profile', async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.accountUser) {
      return res.status(401).json({ ok: false, error: 'Sesión de cuenta requerida.' });
    }
    const nextEmailRaw = req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : null;
    const nextNameRaw = req.body?.displayName !== undefined ? String(req.body.displayName).trim().slice(0, 80) : null;
    const nextPidRaw = req.body?.playerId !== undefined ? String(req.body.playerId).replace(/\D+/g, '').trim() : null;

    if (nextEmailRaw !== null) {
      if (!isRealDeliverableEmail(nextEmailRaw)) {
        return res.status(400).json({ ok: false, error: 'Ingresa un correo electrónico válido.' });
      }
      const conflict = db
        .prepare(`SELECT id FROM user_accounts WHERE LOWER(email) = LOWER(?) AND id != ?`)
        .get(nextEmailRaw, authReq.accountUser.uid);
      if (conflict) {
        return res.status(409).json({ ok: false, error: 'Ese correo ya está en uso por otra cuenta.' });
      }
    }

    if (nextPidRaw !== null && nextPidRaw !== '' && !/^\d{5,16}$/.test(nextPidRaw)) {
      return res.status(400).json({ ok: false, error: 'El ID de Free Fire debe tener entre 5 y 16 dígitos.' });
    }

    const current = db
      .prepare(`SELECT id, email, player_id, display_name, favorite_player_id, favorite_nick FROM user_accounts WHERE id = ?`)
      .get(authReq.accountUser.uid) as
      | {
          id: string;
          email: string;
          player_id: string | null;
          display_name: string;
          favorite_player_id: string;
          favorite_nick: string;
        }
      | undefined;
    if (!current) return res.status(404).json({ ok: false, error: 'Cuenta no encontrada.' });

    const finalEmail = nextEmailRaw || current.email;
    const finalName = nextNameRaw || current.display_name;
    let finalFavPid = nextPidRaw !== null ? nextPidRaw : current.favorite_player_id;
    let finalFavNick = current.favorite_nick;

    if (nextPidRaw && nextPidRaw !== current.favorite_player_id) {
      try {
        const ff = await lookupFreeFireNickname(nextPidRaw);
        if (ff.found && ff.playerName) {
          finalFavNick = ff.playerName.trim().slice(0, 64);
        }
      } catch {
        // Conservar nick previo
      }
    }

    db.prepare(
      `UPDATE user_accounts SET email = ?, display_name = ?, favorite_player_id = ?, favorite_nick = ?, updated_at = ? WHERE id = ?`
    ).run(finalEmail, finalName, finalFavPid, finalFavNick, new Date().toISOString(), current.id);

    const hasRealEmail = isRealDeliverableEmail(finalEmail);
    return res.json({
      ok: true,
      account: {
        uid: current.id,
        playerId: current.player_id || finalFavPid,
        email: hasRealEmail ? finalEmail : '',
        hasRealEmail,
        displayName: finalName,
        favoritePlayerId: finalFavPid,
        favoriteNick: finalFavNick,
      },
    });
  });

  app.post('/api/auth/favorite-player', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.firebaseUser && !authReq.accountUser) {
      return res.status(401).json({ ok: false, error: 'Sesión de cuenta requerida.' });
    }
    const cleanId = String(req.body?.playerId || '').replace(/\D+/g, '').trim();
    const cleanNick = String(req.body?.nick || '').trim().slice(0, 64);
    if (!/^\d{5,16}$/.test(cleanId) || !cleanNick) {
      return res.status(400).json({ ok: false, error: 'ID y nick requeridos.' });
    }
    if (authReq.firebaseUser) {
      upsertGoogleProfile({
        firebaseUid: authReq.firebaseUser.uid,
        email: authReq.firebaseUser.email,
        displayName: authReq.firebaseUser.name,
        favoritePlayerId: cleanId,
        favoriteNick: cleanNick,
      });
      return res.json({ ok: true });
    }
    db.prepare(
      `UPDATE user_accounts SET favorite_player_id = ?, favorite_nick = ?, updated_at = ? WHERE id = ?`
    ).run(cleanId, cleanNick, new Date().toISOString(), authReq.accountUser!.uid);
    return res.json({ ok: true });
  });

  // Notificación de bienvenida por correo al iniciar sesión (Google o Correo, con cooldown anti-spam de 12h)
  app.post('/api/auth/session-welcome', async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.firebaseUser
      ? `fb_${authReq.firebaseUser.uid}`
      : authReq.accountUser
      ? `acct_${authReq.accountUser.uid}`
      : null;

    if (!userId) {
      return res.status(401).json({ ok: false, error: 'Sesión requerida.' });
    }

    const email = getUserNotificationEmail(userId) || authReq.firebaseUser?.email || '';
    const wallet = ensureWallet(userId);
    const gp = authReq.firebaseUser ? getGoogleProfileByUserId(userId) : null;
    const displayName =
      gp?.display_name || authReq.firebaseUser?.name || authReq.accountUser?.name || 'Jugador';
    const isNewAccount = Boolean(req.body?.isNewAccount === true);
    const appBaseUrl = `${req.protocol}://${req.get('host') || ''}`;

    const result = await sendWelcomeEmail({
      userId,
      email,
      displayName,
      isNewAccount,
      walletBalance: wallet.saldo,
      appBaseUrl,
    });

    return res.json({
      ok: true,
      emailSent: result.ok && result.status === 'sent',
      status: result.status,
      emailConfigured: getEmailConfigPublicStatus().configured,
    });
  });

  // Preferencias de correo (bienvenida, descuentos y novedades) del usuario autenticado
  app.get('/api/auth/email-preferences', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.firebaseUser
      ? `fb_${authReq.firebaseUser.uid}`
      : authReq.accountUser
      ? `acct_${authReq.accountUser.uid}`
      : null;

    if (!userId) {
      return res.status(401).json({ ok: false, error: 'Sesión requerida.' });
    }

    const email = getUserNotificationEmail(userId) || authReq.firebaseUser?.email || '';
    const prefs = getOrCreateEmailPreferences(userId, email);
    return res.json({
      ok: true,
      email: prefs.email,
      hasRealEmail: isRealDeliverableEmail(prefs.email),
      welcomeOptIn: prefs.welcome_opt_in === 1,
      discountsOptIn: prefs.discounts_opt_in === 1,
      newsOptIn: prefs.news_opt_in === 1,
      marketingOptIn: prefs.marketing_opt_in === 1,
    });
  });

  app.post('/api/auth/email-preferences', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.firebaseUser
      ? `fb_${authReq.firebaseUser.uid}`
      : authReq.accountUser
      ? `acct_${authReq.accountUser.uid}`
      : null;

    if (!userId) {
      return res.status(401).json({ ok: false, error: 'Sesión requerida.' });
    }

    const email = getUserNotificationEmail(userId) || authReq.firebaseUser?.email || '';
    const body = req.body || {};
    const updated = updateEmailPreferences(userId, {
      email,
      welcomeOptIn: typeof body.welcomeOptIn === 'boolean' ? body.welcomeOptIn : undefined,
      discountsOptIn: typeof body.discountsOptIn === 'boolean' ? body.discountsOptIn : undefined,
      newsOptIn: typeof body.newsOptIn === 'boolean' ? body.newsOptIn : undefined,
      marketingOptIn: typeof body.marketingOptIn === 'boolean' ? body.marketingOptIn : undefined,
    });

    return res.json({
      ok: true,
      email: updated.email,
      hasRealEmail: isRealDeliverableEmail(updated.email),
      welcomeOptIn: updated.welcome_opt_in === 1,
      discountsOptIn: updated.discounts_opt_in === 1,
      newsOptIn: updated.news_opt_in === 1,
      marketingOptIn: updated.marketing_opt_in === 1,
    });
  });

  // Baja rápida en 1 clic desde el pie de los correos (no afecta comprobantes de compra)
  app.get('/api/email-preferences/unsubscribe', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const rawCat = typeof req.query.category === 'string' ? req.query.category : 'all';
    const category: 'all' | 'discounts' | 'news' | 'welcome' =
      rawCat === 'discounts' || rawCat === 'news' || rawCat === 'welcome' ? rawCat : 'all';
    const result = unsubscribeEmailByToken(token, category);

    const safeLabel =
      category === 'discounts'
        ? 'descuentos y promociones'
        : category === 'news'
        ? 'novedades y lanzamientos'
        : category === 'welcome'
        ? 'correos de bienvenida y acceso'
        : 'correos promocionales y novedades';

    const title = result.ok ? 'Preferencia actualizada' : 'Enlace no válido';
    const body = result.ok
      ? `Dejaste de recibir alertas de ${safeLabel}. Seguirás recibiendo tus comprobantes de entrega cuando compres diamantes.`
      : 'No encontramos una suscripción activa con este enlace.';

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${title} · BooyahDrop</title>
  </head>
  <body style="margin:0;background:#090b10;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;">
    <div style="max-width:440px;width:100%;background:#111622;border:1px solid #1e293b;border-radius:16px;padding:28px;text-align:center;">
      <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;color:#f97316;text-transform:uppercase;">BooyahDrop</div>
      <h1 style="margin:10px 0 8px 0;font-size:20px;">${title}</h1>
      <p style="margin:0 0 20px 0;font-size:14px;color:#cbd5e1;line-height:1.55;">${body}</p>
      <a href="/" style="display:inline-block;background:#f97316;color:#fff;text-decoration:none;font-weight:700;font-size:13px;padding:10px 18px;border-radius:10px;">Volver a BooyahDrop</a>
    </div>
  </body>
</html>`);
  });

  // Países y monedas LATAM + métodos de pago disponibles
  app.get('/api/currencies', (_req, res) => {
    const fx = getFxRatesSnapshot();
    const binance = getBinancePublicStatus();
    const card = getCardGatewayPublicStatus();
    res.json({
      countries: LATAM_COUNTRIES.map((c) => ({
        ...c,
        fxRate: fx.rates[c.currency] || c.defaultRatePerUsd,
      })),
      rates: fx.rates,
      updatedAt: fx.updatedAt,
      paymentMethods: {
        breb: true,
        binance,
        card,
      },
    });
  });

  // Unificación segura de progreso de invitado local -> cuenta verificada (Google o Correo)
  app.post('/api/auth/merge-guest', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const targetUserId = authReq.firebaseUser
      ? `fb_${authReq.firebaseUser.uid}`
      : authReq.accountUser
      ? `acct_${authReq.accountUser.uid}`
      : null;

    if (!targetUserId) {
      return res.status(401).json({ ok: false, error: 'Se requiere sesión iniciada para sincronizar.' });
    }
    const guestUserId = String(req.body?.guestUserId || '').trim();

    if (!/^usr_[a-zA-Z0-9_-]{4,60}$/.test(guestUserId)) {
      ensureWallet(targetUserId);
      return res.json({ ok: true, alreadyMerged: false, mergedFichas: 0, mergedOrders: 0 });
    }

    const result = mergeGuestAccountToFirebaseUser(guestUserId, targetUserId);
    if (!result.ok) {
      return res.status(400).json({ ok: false, error: 'No fue posible sincronizar los datos previos.' });
    }
    if (!result.alreadyMerged && (result.mergedFichas > 0 || result.mergedOrders > 0)) {
      recordAuditLog(targetUserId, 'guest_account_merged', 'wallets', {
        guestUserId,
        mergedFichas: result.mergedFichas,
        mergedOrders: result.mergedOrders,
      });
    }
    void sendPendingOrderEmailsForUser(targetUserId);
    return res.json(result);
  });

  // 1. Catálogo público paginado y con facetas (precios en COP desde la DB, sin exponer costos internos)
  app.get('/api/catalog', (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : 'all';
    const brand = typeof req.query.brand === 'string' ? req.query.brand.trim() : '';
    const region = typeof req.query.region === 'string' ? req.query.region.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawCardType = typeof req.query.cardType === 'string' ? req.query.cardType.trim() : 'all';
    const rawSort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'recommended';
    const redeemableOnly = req.query.redeemable === '1';
    const offersOnly = req.query.offers === '1';

    const allowedCardTypes = new Set(['all', 'gaming', 'stores', 'streaming', 'prepaid']);
    const cardType = allowedCardTypes.has(rawCardType) ? rawCardType : 'all';

    const allowedSorts = new Set(['recommended', 'popular', 'price_asc', 'price_desc', 'name_asc']);
    const sort = allowedSorts.has(rawSort) ? rawSort : 'recommended';

    const rawLimit = Number.parseInt(String(req.query.limit || '60'), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 240) : 60;
    const rawOffset = Number.parseInt(String(req.query.offset || '0'), 10);
    const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0;

    const giftCardCategorySql = `
      CASE
        WHEN LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%netflix%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%spotify%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%disney%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%twitch%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%tinder%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%tiktok%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%bigo%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%bilibili%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%chatgpt%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%discord%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%hakuna%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%imo%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%crunchyroll%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%youtube%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%hulu%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%vision plus%'
          THEN 'streaming'
        WHEN LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%astropay%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%binance%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%airalo%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%visa%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%mastercard%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%paysafe%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%rewarble%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%a-cash%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%ozon%'
          THEN 'prepaid'
        WHEN LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%apple%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%google play%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%amazon%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%walmart%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%airbnb%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%sephora%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%microsoft windows%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%adobe%'
          OR LOWER(COALESCE(p.brand, '') || ' ' || p.nombre) LIKE '%uber%'
          THEN 'stores'
        ELSE 'gaming'
      END
    `;

    const conditions: string[] = ['p.activo = 1'];
    const params: Array<string | number> = [];

    if (redeemableOnly) {
      conditions.push('p.redemption_coins IS NOT NULL AND p.redemption_coins > 0');
    }
    if (offersOnly) {
      conditions.push('p.previous_price_cop IS NOT NULL AND p.previous_price_cop > p.precio_venta_cop');
    }

    if (cardType !== 'all') {
      conditions.push(`COALESCE(p.product_type, 'game_topup') = 'gift_card'`);
      conditions.push(`(${giftCardCategorySql}) = ?`);
      params.push(cardType);
    } else if (type === 'gift_card') {
      conditions.push(`COALESCE(p.product_type, 'game_topup') = 'gift_card'`);
    } else if (type === 'game_topup') {
      conditions.push(`COALESCE(p.product_type, 'game_topup') != 'gift_card'`);
    }

    if (brand && brand !== 'Todas') {
      conditions.push(`LOWER(COALESCE(p.brand, 'Free Fire')) = LOWER(?)`);
      params.push(brand);
    }

    if (region && region !== 'Todas') {
      conditions.push(`LOWER(p.region) = LOWER(?)`);
      params.push(region);
    }

    if (q) {
      const likeTerm = `%${q.toLowerCase()}%`;
      conditions.push(
        `(LOWER(p.nombre) LIKE ? OR LOWER(COALESCE(p.brand, '')) LIKE ? OR LOWER(p.sku_proveedor) LIKE ? OR LOWER(p.region) LIKE ?)`
      );
      params.push(likeTerm, likeTerm, likeTerm, likeTerm);
    }

    const whereSql = conditions.join(' AND ');

    const total = (
      db.prepare(`SELECT COUNT(*) as cnt FROM products p WHERE ${whereSql}`).get(...params) as {
        cnt: number;
      }
    ).cnt;

    let orderSql = '';
    switch (sort) {
      case 'popular':
        orderSql = `
          ORDER BY
            COALESCE(pop.sales_count, 0) DESC,
            CASE
              WHEN p.id LIKE 'ff-%' THEN 0
              WHEN LOWER(COALESCE(p.brand, '')) IN ('free fire', 'roblox', 'steam', 'playstation', 'mobile legends', 'google play', 'apple', 'xbox', 'valorant', 'netflix', 'amazon', 'spotify') THEN 1
              WHEN LOWER(COALESCE(p.brand, '')) IN ('pubg mobile', 'brawl stars', 'genshin impact', 'call of duty', 'fortnite', 'nintendo', 'league of legends', 'razer gold') THEN 2
              ELSE 3
            END ASC,
            CASE
              WHEN LOWER(p.region) IN ('colombia', 'latam', 'global') THEN 0
              ELSE 1
            END ASC,
            p.precio_venta_cop ASC,
            p.nombre ASC
        `;
        break;
      case 'price_asc':
        orderSql = `ORDER BY p.precio_venta_cop ASC, p.nombre ASC`;
        break;
      case 'price_desc':
        orderSql = `ORDER BY p.precio_venta_cop DESC, p.nombre ASC`;
        break;
      case 'name_asc':
        orderSql = `ORDER BY p.nombre ASC, p.precio_venta_cop ASC`;
        break;
      case 'recommended':
      default:
        orderSql = `
          ORDER BY
            CASE
              WHEN LOWER(COALESCE(p.brand, 'Free Fire')) = 'free fire' THEN 0
              WHEN LOWER(COALESCE(p.brand, '')) IN (
                'mobile legends', 'pubg mobile', 'call of duty', 'valorant', 'roblox',
                'steam', 'playstation', 'xbox', 'google play', 'netflix', 'spotify',
                'brawl stars', 'genshin impact', 'blood strike', 'honor of kings',
                'nintendo', 'razer gold', 'apple', 'amazon', 'fortnite', 'league of legends'
              ) THEN 1
              ELSE 2
            END ASC,
            CASE
              WHEN LOWER(COALESCE(p.brand, 'Free Fire')) = 'free fire' THEN 0
              WHEN LOWER(COALESCE(p.brand, '')) = 'roblox' THEN 1
              WHEN LOWER(COALESCE(p.brand, '')) = 'steam' THEN 2
              WHEN LOWER(COALESCE(p.brand, '')) = 'google play' THEN 3
              WHEN LOWER(COALESCE(p.brand, '')) = 'playstation' THEN 4
              WHEN LOWER(COALESCE(p.brand, '')) = 'xbox' THEN 5
              WHEN LOWER(COALESCE(p.brand, '')) = 'netflix' THEN 6
              WHEN LOWER(COALESCE(p.brand, '')) = 'mobile legends' THEN 7
              WHEN LOWER(COALESCE(p.brand, '')) = 'pubg mobile' THEN 8
              WHEN LOWER(COALESCE(p.brand, '')) = 'valorant' THEN 9
              WHEN LOWER(COALESCE(p.brand, '')) = 'call of duty' THEN 10
              WHEN LOWER(COALESCE(p.brand, '')) = 'brawl stars' THEN 11
              WHEN LOWER(COALESCE(p.brand, '')) = 'genshin impact' THEN 12
              WHEN LOWER(COALESCE(p.brand, '')) = 'blood strike' THEN 13
              ELSE 50
            END ASC,
            LOWER(COALESCE(p.brand, 'Otros')) ASC,
            CASE
              WHEN LOWER(p.region) = 'colombia' THEN 0
              WHEN LOWER(p.region) = 'latam' THEN 1
              WHEN LOWER(p.region) = 'global' THEN 2
              WHEN LOWER(p.region) = 'usa' THEN 3
              WHEN LOWER(p.region) = 'brasil' THEN 4
              WHEN LOWER(p.region) = 'méxico' THEN 5
              WHEN LOWER(p.region) = 'europa' THEN 6
              ELSE 7
            END ASC,
            p.region ASC,
            CASE WHEN p.id LIKE 'ff-%' THEN 0 WHEN p.id LIKE 'c1-%' THEN 1 ELSE 2 END ASC,
            p.precio_venta_cop ASC,
            p.nombre ASC
        `;
        break;
    }

    const baseSelectSql = `
      SELECT p.id, p.nombre, p.diamantes, p.region, p.costo_proveedor_usdt, p.precio_venta_cop, p.previous_price_cop, p.activo, p.redemption_coins, p.image_key,
             p.provider_name, p.product_type, p.requires_target, p.brand, p.target_fields, p.updated_at,
             COALESCE(pop.sales_count, 0) AS sales_count,
             CASE WHEN COALESCE(p.product_type, 'game_topup') = 'gift_card' THEN (${giftCardCategorySql}) ELSE NULL END AS card_category
      FROM products p
      LEFT JOIN (
        SELECT product_id, COUNT(*) AS sales_count
        FROM orders
        WHERE estado IN ('completed', 'delivering', 'paid')
        GROUP BY product_id
      ) pop ON pop.product_id = p.id
      WHERE ${whereSql}
      ${orderSql}
    `;

    const querySql = redeemableOnly ? baseSelectSql : `${baseSelectSql} LIMIT ? OFFSET ?`;

    const rows = (
      redeemableOnly
        ? db.prepare(querySql).all(...params)
        : db.prepare(querySql).all(...params, limit, offset)
    ) as Array<{
      id: string;
      nombre: string;
      diamantes: number;
      region: string;
      costo_proveedor_usdt: number;
      precio_venta_cop: number;
      previous_price_cop: number | null;
      activo: number;
      redemption_coins: number | null;
      image_key: string;
      provider_name: string;
      product_type: string;
      requires_target: number;
      brand: string;
      target_fields: string | null;
      sales_count: number;
      card_category: string | null;
      updated_at: string;
    }>;

    const reqCountry = typeof req.query.country === 'string' ? req.query.country.trim() : '';
    const reqCurrency = typeof req.query.currency === 'string' ? req.query.currency.trim() : '';
    const activeCountry = getCountryConfig(reqCountry, reqCurrency);
    const fxSnapshot = getFxRatesSnapshot();
    const usdCopRate = getUsdCopRate();
    const activeFxRate =
      activeCountry.currency === 'USD'
        ? 1
        : fxSnapshot.rates[activeCountry.currency] || activeCountry.defaultRatePerUsd;

    const products = rows.map((row) => {
      let parsedFields: string[] = [];
      if (row.target_fields) {
        try {
          const parsed = JSON.parse(row.target_fields);
          if (Array.isArray(parsed)) {
            parsedFields = parsed.filter((f): f is string => typeof f === 'string' && f.trim().length > 0);
          }
        } catch {
          parsedFields = [];
        }
      }
      const localized = calculateLocalPriceFromCop({
        precioVentaCop: row.precio_venta_cop,
        costoUsdt: row.costo_proveedor_usdt,
        usdCopRate,
        country: activeCountry,
        fxRate: activeFxRate,
      });
      const { costo_proveedor_usdt: _omitCost, ...publicRow } = row;
      return {
        ...publicRow,
        precio_local: localized.precioLocal,
        precio_usdt: localized.precioUsdt,
        currency: localized.currency,
        target_fields: parsedFields,
      };
    });

    const countsRow = db
      .prepare(
        `SELECT
           COUNT(*) as all_cnt,
           SUM(CASE WHEN COALESCE(product_type, 'game_topup') = 'gift_card' THEN 1 ELSE 0 END) as gift_cnt,
           SUM(CASE WHEN COALESCE(product_type, 'game_topup') != 'gift_card' THEN 1 ELSE 0 END) as game_cnt
         FROM products WHERE activo = 1`
      )
      .get() as { all_cnt: number; gift_cnt: number | null; game_cnt: number | null };

    const cardTypeRows = db
      .prepare(
        `SELECT (${giftCardCategorySql}) as category, COUNT(*) as count
         FROM products p
         WHERE p.activo = 1 AND COALESCE(p.product_type, 'game_topup') = 'gift_card'
         GROUP BY category`
      )
      .all() as Array<{ category: string; count: number }>;

    const cardTypes = {
      all: countsRow.gift_cnt || 0,
      gaming: 0,
      stores: 0,
      streaming: 0,
      prepaid: 0,
    };
    for (const r of cardTypeRows) {
      if (r.category === 'gaming' || r.category === 'stores' || r.category === 'streaming' || r.category === 'prepaid') {
        cardTypes[r.category] = r.count;
      }
    }

    const facetScopeConditions: string[] = ['p.activo = 1'];
    const facetScopeParams: Array<string | number> = [];
    if (cardType !== 'all') {
      facetScopeConditions.push(`COALESCE(p.product_type, 'game_topup') = 'gift_card'`);
      facetScopeConditions.push(`(${giftCardCategorySql}) = ?`);
      facetScopeParams.push(cardType);
    } else if (type === 'gift_card') {
      facetScopeConditions.push(`COALESCE(p.product_type, 'game_topup') = 'gift_card'`);
    } else if (type === 'game_topup') {
      facetScopeConditions.push(`COALESCE(p.product_type, 'game_topup') != 'gift_card'`);
    }
    const facetScopeWhere = facetScopeConditions.join(' AND ');

    const brandScopeConditions = [...facetScopeConditions];
    const brandScopeParams = [...facetScopeParams];
    if (region && region !== 'Todas') {
      brandScopeConditions.push(`LOWER(p.region) = LOWER(?)`);
      brandScopeParams.push(region);
    }

    const brandRows = db
      .prepare(
        `SELECT COALESCE(NULLIF(p.brand, ''), 'Otros') as brand,
                COALESCE(p.product_type, 'game_topup') as product_type,
                COUNT(*) as count
         FROM products p
         WHERE ${brandScopeConditions.join(' AND ')}
         GROUP BY COALESCE(NULLIF(p.brand, ''), 'Otros'), COALESCE(p.product_type, 'game_topup')
         ORDER BY CASE WHEN LOWER(COALESCE(p.brand, '')) = 'free fire' THEN 0 ELSE 1 END ASC, count DESC, brand ASC`
      )
      .all(...brandScopeParams) as Array<{ brand: string; product_type: string; count: number }>;

    const regionScopeConditions = [...facetScopeConditions];
    const regionScopeParams = [...facetScopeParams];
    if (brand && brand !== 'Todas') {
      regionScopeConditions.push(`LOWER(COALESCE(p.brand, 'Free Fire')) = LOWER(?)`);
      regionScopeParams.push(brand);
    }

    const regionRows = db
      .prepare(
        `SELECT p.region, COUNT(*) as count
         FROM products p
         WHERE ${regionScopeConditions.join(' AND ')}
         GROUP BY p.region
         ORDER BY CASE WHEN LOWER(p.region) = 'colombia' THEN 0 WHEN LOWER(p.region) = 'latam' THEN 1 WHEN LOWER(p.region) = 'global' THEN 2 WHEN LOWER(p.region) = 'usa' THEN 3 WHEN LOWER(p.region) = 'brasil' THEN 4 WHEN LOWER(p.region) = 'méxico' THEN 5 WHEN LOWER(p.region) = 'europa' THEN 6 ELSE 7 END ASC, count DESC, p.region ASC
         LIMIT 80`
      )
      .all(...regionScopeParams) as Array<{ region: string; count: number }>;

    const brebSetting = db.prepare(`SELECT value FROM app_settings WHERE key = 'breb_key'`).get() as
      | { value: string }
      | undefined;

    const autoCfg = getAutoApproveSettings();

    res.json({
      products,
      total,
      limit,
      offset,
      sort,
      facets: {
        counts: {
          all: countsRow.all_cnt || 0,
          game_topup: countsRow.game_cnt || 0,
          gift_card: countsRow.gift_cnt || 0,
        },
        cardTypes,
        brands: brandRows,
        regions: regionRows,
      },
      config: {
        paymentGateway: 'breb',
        brebKey: brebSetting?.value || '@CSO881',
        currency: activeCountry.currency,
        countryCode: activeCountry.code,
        countryName: activeCountry.name,
        fxRate: activeFxRate,
        supportsBreb: activeCountry.supportsBreb,
        paymentMethods: {
          breb: activeCountry.supportsBreb,
          binance: getBinancePublicStatus(),
          card: getCardGatewayPublicStatus(),
        },
        autoDeliveryEnabled: autoCfg.enabled,
        testMode: process.env.CENTRALONE_TEST_MODE === 'true',
      },
    });
  });

  // Ticker real de últimas entregas completadas (enmascarado por privacidad)
  app.get('/api/recent-deliveries', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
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

  // Ranking público en vivo de recargas (actualizado automáticamente con cada entrega completada)
  app.get('/api/rankings/top-recharges', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rows = db
      .prepare(
        `SELECT o.player_id,
                MAX(o.nick_verificado) as nick,
                MAX(COALESCE(p.brand, 'Free Fire')) as brand,
                COUNT(*) as total_recargas,
                COALESCE(SUM(p.diamantes), 0) as total_diamantes,
                MAX(o.updated_at) as ultima_recarga
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.estado = 'completed'
           AND TRIM(COALESCE(o.player_id, '')) != ''
           AND UPPER(o.player_id) != 'GIFTCARD'
         GROUP BY o.player_id
         ORDER BY total_diamantes DESC, total_recargas DESC, ultima_recarga DESC
         LIMIT 10`
      )
      .all() as Array<{
      player_id: string;
      nick: string;
      brand: string;
      total_recargas: number;
      total_diamantes: number;
      ultima_recarga: string;
    }>;

    const totals = db
      .prepare(
        `SELECT COUNT(*) as total_orders,
                COALESCE(SUM(p.diamantes), 0) as total_diamonds,
                COUNT(DISTINCT CASE WHEN TRIM(COALESCE(o.player_id, '')) != '' AND UPPER(o.player_id) != 'GIFTCARD' THEN o.player_id ELSE o.user_id END) as unique_players
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.estado = 'completed'`
      )
      .get() as { total_orders: number; total_diamonds: number; unique_players: number };

    const ranking = rows.map((r, idx) => ({
      rank: idx + 1,
      nick: r.nick,
      playerIdMasked:
        r.player_id.length > 6
          ? `${r.player_id.slice(0, 3)}***${r.player_id.slice(-3)}`
          : `${r.player_id.slice(0, 2)}***`,
      brand: r.brand,
      totalRecargas: r.total_recargas,
      totalDiamantes: r.total_diamantes,
      ultimaRecarga: r.ultima_recarga,
    }));

    res.json({
      ranking,
      stats: {
        totalOrders: totals.total_orders || 0,
        totalDiamonds: totals.total_diamonds || 0,
        uniquePlayers: totals.unique_players || 0,
      },
      updatedAt: new Date().toISOString(),
    });
  });

  // Stream SSE público para sincronizar en vivo la tabla y ticker tras cada recarga completada
  app.get('/api/live-board/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    registerLiveBoardSseClient(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);
    req.on('close', () => clearInterval(heartbeat));
  });

  // Chatbot de ayuda IA (Gemini server-side)
  app.post('/api/support/chat', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`chat:${ip}`, 18, 60_000)) {
      return res.status(429).json({
        ok: false,
        error: 'Has enviado muchas consultas seguidas. Espera un minuto antes de continuar.',
      });
    }
    const message = String(req.body?.message || '');
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const history: ChatHistoryTurn[] = rawHistory
      .filter(
        (h: unknown): h is ChatHistoryTurn =>
          Boolean(h) &&
          typeof h === 'object' &&
          ((h as ChatHistoryTurn).role === 'user' || (h as ChatHistoryTurn).role === 'model') &&
          typeof (h as ChatHistoryTurn).text === 'string'
      )
      .slice(-10);

    const result = await askSupportBot({ message, history });
    return res.status(result.status).json(result);
  });

  // 2. Validación y búsqueda de nombre real de jugador (Free Fire, Roblox, Mobile Legends y caché local)
  app.post('/api/players/validate', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`validate:${ip}`, 45, 60_000)) {
      return res.status(429).json({
        ok: false,
        error: 'Demasiadas consultas de ID. Espera un minuto antes de intentar de nuevo.',
      });
    }

    const brand = String(req.body?.brand || 'Free Fire').trim() || 'Free Fire';
    const isFreeFire = brand.toLowerCase() === 'free fire';
    const rawTargetPayload =
      req.body?.targetPayload && typeof req.body.targetPayload === 'object'
        ? (req.body.targetPayload as Record<string, unknown>)
        : {};
    const rawPlayerId = String(
      req.body?.playerId ||
        rawTargetPayload.player_id ||
        rawTargetPayload.user_id ||
        rawTargetPayload.game_user_id ||
        rawTargetPayload.uid ||
        ''
    ).trim();
    const rawZoneId = String(
      req.body?.zoneId ||
        rawTargetPayload.zone_id ||
        rawTargetPayload.server_id ||
        rawTargetPayload.game_zone_id ||
        rawTargetPayload.server ||
        ''
    ).trim();

    if (isFreeFire) {
      const playerId = rawPlayerId.replace(/\D+/g, '').trim();
      if (!/^\d{5,16}$/.test(playerId)) {
        return res.status(400).json({
          ok: false,
          error: 'Ingresa un ID de jugador Free Fire válido (solo números, entre 5 y 16 dígitos).',
        });
      }

      const result = await lookupFreeFireNickname(playerId);
      return res.json({
        ok: true,
        valid: result.valid,
        found: result.found,
        playerId: result.playerId,
        playerName: result.playerName,
        nickLookupMode: result.nickLookupMode,
        region: result.region,
        source: result.source,
        lookupMessage: result.lookupMessage,
        provider: 'centralone',
      });
    }

    const minIdLength = brand.toLowerCase().includes('roblox') ? 1 : 2;
    if (!rawPlayerId || rawPlayerId.length < minIdLength) {
      return res.status(400).json({
        ok: false,
        error: `Ingresa un ID válido de ${brand} para consultar el jugador.`,
      });
    }

    const result = await lookupGamePlayer({
      brand,
      playerId: rawPlayerId,
      zoneId: rawZoneId,
    });
    return res.json({
      ok: true,
      valid: result.valid,
      found: result.found,
      playerId: result.playerId,
      playerName: result.playerName,
      nickLookupMode: result.nickLookupMode,
      region: result.region,
      source: result.source,
      lookupMessage: result.lookupMessage,
      provider: 'centralone',
    });
  });

  // 2.5 Validación pública de cupón promocional (el descuento final siempre se recalcula al crear la orden)
  app.post('/api/coupons/validate', (req, res) => {
    const { code, amountCop } = req.body || {};
    const result = validateCouponForAmount({
      code: String(code || ''),
      amountCop: Number(amountCop) || 0,
    });
    if (!result.valid) {
      return res.status(400).json({ valid: false, error: result.error });
    }
    return res.json({
      valid: true,
      code: result.coupon.code,
      description: result.coupon.description,
      discountType: result.coupon.discount_type,
      discountValue: result.coupon.discount_value,
      discountCop: result.discountCop,
      finalAmountCop: result.finalAmountCop,
      minOrderCop: result.coupon.min_order_cop,
      summary: result.summary,
    });
  });

  // 3. Creación de orden de compra multi-país (Bre-B Colombia, Binance Pay / USDT, Tarjeta Crédito/Débito)
  app.post('/api/orders', async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const ip = getClientIp(req);
    const userId = getOrCreateUserId(req);
    const {
      productId,
      playerId,
      nickVerificado,
      targetPayload,
      metodoPago,
      applyDiscount,
      couponCode,
      currency,
      countryCode,
      customerEmail,
    } = req.body || {};

    const method = String(metodoPago || 'breb_manual').trim();
    if (!['breb_manual', 'binance_pay', 'card_checkout'].includes(method)) {
      return res.status(400).json({ error: 'Método de pago no válido. Usa Bre-B, Binance o Tarjeta.' });
    }
    if (!productId) {
      return res.status(400).json({ error: 'Selecciona un paquete o tarjeta de regalo válida.' });
    }

    const product = db.prepare(`SELECT * FROM products WHERE id = ? AND activo = 1`).get(productId) as
      | ProductRow
      | undefined;
    if (!product) {
      return res.status(404).json({ error: 'Paquete no disponible o inactivo.' });
    }

    const requiresTarget = (product.requires_target ?? 1) === 1;
    const isFreeFire = (product.brand || 'Free Fire').toLowerCase() === 'free fire';
    let cleanPlayerId = String(playerId || '').trim();
    let cleanNick = String(nickVerificado || '').trim().slice(0, 64);
    let serializedTargetPayload: string | null = null;

    if (requiresTarget && isFreeFire) {
      cleanPlayerId = cleanPlayerId.replace(/\D+/g, '').trim();
      if (!/^\d{5,16}$/.test(cleanPlayerId) || cleanNick.length < 1) {
        return res.status(400).json({ error: 'Verifica tu ID de jugador antes de crear el pedido.' });
      }
      serializedTargetPayload = JSON.stringify({ player_id: cleanPlayerId });
    } else if (requiresTarget) {
      let requiredFields: string[] = [];
      if (product.target_fields) {
        try {
          const parsed = JSON.parse(product.target_fields);
          if (Array.isArray(parsed)) {
            requiredFields = parsed.filter((f): f is string => typeof f === 'string' && f.trim().length > 0);
          }
        } catch {
          requiredFields = [];
        }
      }
      if (requiredFields.length === 0) {
        requiredFields = ['player_id'];
      }

      const cleanPayloadObj: Record<string, string> = {};
      if (targetPayload && typeof targetPayload === 'object' && !Array.isArray(targetPayload)) {
        for (const [k, v] of Object.entries(targetPayload as Record<string, unknown>)) {
          const key = String(k || '').trim().slice(0, 48);
          const val = String(v ?? '').trim().slice(0, 80);
          if (key && val) {
            cleanPayloadObj[key] = val;
          }
        }
      }
      if (Object.keys(cleanPayloadObj).length === 0 && cleanPlayerId) {
        cleanPayloadObj[requiredFields[0]] = cleanPlayerId.slice(0, 80);
      }

      const missingField = requiredFields.find((f) => !cleanPayloadObj[f] || cleanPayloadObj[f].length < 1);
      if (missingField) {
        return res.status(400).json({
          error: `Completa el campo requerido (${missingField}) de tu cuenta en ${product.brand || 'el juego'}.`,
        });
      }

      cleanPlayerId =
        cleanPayloadObj.player_id ||
        cleanPayloadObj.user_id ||
        Object.values(cleanPayloadObj)[0] ||
        cleanPlayerId.slice(0, 64);
      cleanNick = cleanNick || `${product.brand || 'Jugador'} (${cleanPlayerId.slice(0, 24)})`;
      serializedTargetPayload = JSON.stringify(cleanPayloadObj);
    } else {
      cleanNick = cleanNick || 'Comprador Digital';
      const normalizedTarget = cleanPlayerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
      cleanPlayerId = normalizedTarget || 'GIFTCARD';
    }

    // Correo de notificación: tomar el proporcionado en checkout o el de la cuenta autenticada (Google o Correo)
    let resolvedEmail: string | null = null;
    const rawEmailInput = String(customerEmail || '').trim().toLowerCase();
    if (rawEmailInput) {
      if (!isRealDeliverableEmail(rawEmailInput)) {
        return res.status(400).json({ error: 'Ingresa un correo electrónico válido para notificarte la entrega.' });
      }
      resolvedEmail = rawEmailInput;
    } else if (authReq.firebaseUser?.email && isRealDeliverableEmail(authReq.firebaseUser.email)) {
      resolvedEmail = authReq.firebaseUser.email.trim().toLowerCase();
    } else {
      resolvedEmail = getUserNotificationEmail(userId);
    }

    const whatsapp: string | null = null;

    // Regla antifraude: máximo 5 pedidos por hora por IP / player_id
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const byPlayer = requiresTarget
      ? (
          db
            .prepare(`SELECT COUNT(*) as cnt FROM orders WHERE player_id = ? AND created_at >= ?`)
            .get(cleanPlayerId, oneHourAgo) as { cnt: number }
        ).cnt
      : (
          db
            .prepare(`SELECT COUNT(*) as cnt FROM orders WHERE user_id = ? AND created_at >= ?`)
            .get(userId, oneHourAgo) as { cnt: number }
        ).cnt;
    const byIp = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM orders WHERE client_ip = ? AND created_at >= ?`)
        .get(ip, oneHourAgo) as { cnt: number }
    ).cnt;

    if (byPlayer >= 5 || byIp >= 5) {
      return res.status(429).json({
        error: 'Límite antifraude alcanzado: máximo 5 pedidos por hora por cuenta o red.',
      });
    }

    // Descuento VIP automático + descuento disponible de ruleta (tope 12% combinado)
    const vipStats = getUserVipStats(userId);
    const vipDiscountPct = vipStats.currentTier.purchaseDiscountPct || 0;
    let rouletteDiscountPct = 0;
    let discountRowId: string | null = null;
    if (applyDiscount) {
      const disc = db
        .prepare(`SELECT id, pct FROM user_discounts WHERE user_id = ? AND used = 0 ORDER BY created_at DESC LIMIT 1`)
        .get(userId) as { id: string; pct: number } | undefined;
      if (disc) {
        rouletteDiscountPct = disc.pct;
        discountRowId = disc.id;
      }
    }
    const discountPct = Math.min(12, vipDiscountPct + rouletteDiscountPct);

    // País y moneda seleccionados (si es Bre-B, siempre es Colombia COP)
    const country =
      method === 'breb_manual'
        ? getCountryConfig('CO', 'COP')
        : getCountryConfig(countryCode ? String(countryCode) : null, currency ? String(currency) : null);

    const usdCopRate = getUsdCopRate();
    const fxSnapshot = getFxRatesSnapshot();
    const activeFxRate =
      country.currency === 'USD' ? 1 : fxSnapshot.rates[country.currency] || country.defaultRatePerUsd;

    const localizedBase = calculateLocalPriceFromCop({
      precioVentaCop: product.precio_venta_cop,
      costoUsdt: product.costo_proveedor_usdt,
      usdCopRate,
      country,
      fxRate: activeFxRate,
    });

    const subtotalAfterPctCop =
      discountPct > 0
        ? Math.max(1000, Math.round((product.precio_venta_cop * (1 - discountPct / 100)) / 100) * 100)
        : product.precio_venta_cop;

    // Cupón promocional opcional validado 100% en el servidor
    let appliedCouponId: string | null = null;
    let appliedCouponCode: string | null = null;
    let couponDiscountCop = 0;
    const rawCouponInput = typeof couponCode === 'string' ? couponCode.trim() : '';
    if (rawCouponInput) {
      const couponCheck = validateCouponForAmount({
        code: rawCouponInput,
        amountCop: subtotalAfterPctCop,
      });
      if (!couponCheck.valid) {
        return res.status(400).json({ error: couponCheck.error });
      }
      appliedCouponId = couponCheck.coupon.id;
      appliedCouponCode = couponCheck.coupon.code;
      couponDiscountCop = couponCheck.discountCop;
    }

    const minSafeCop = product.costo_proveedor_cop > 0 ? Math.round((product.costo_proveedor_cop * 1.05) / 100) * 100 : 1000;
    const rawFinalCop = Math.max(1000, subtotalAfterPctCop - couponDiscountCop);
    const finalMontoCop = Math.max(Math.min(minSafeCop, subtotalAfterPctCop), rawFinalCop);
    if (appliedCouponCode) {
      couponDiscountCop = Math.max(0, subtotalAfterPctCop - finalMontoCop);
    }

    const effectiveRatio = product.precio_venta_cop > 0 ? finalMontoCop / product.precio_venta_cop : 1;

    const finalMontoLocal =
      country.currency === 'COP'
        ? finalMontoCop
        : effectiveRatio < 0.9999
        ? Math.max(
            country.roundingStep,
            Number((Math.ceil((localizedBase.precioLocal * effectiveRatio) / country.roundingStep) * country.roundingStep).toFixed(country.decimals))
          )
        : localizedBase.precioLocal;

    const rawUsdtAfterDisc =
      effectiveRatio < 0.9999 ? localizedBase.precioUsdt * effectiveRatio : localizedBase.precioUsdt;
    const minSafeUsdt = product.costo_proveedor_usdt > 0 ? product.costo_proveedor_usdt * 1.05 : 0.1;
    const finalMontoUsdt = Number(Math.max(0.1, minSafeUsdt, rawUsdtAfterDisc).toFixed(2));

    const orderId = ulid();
    const orderRef = `BD-${ulid()}`;
    const now = new Date().toISOString();
    const initialState = method === 'card_checkout' ? 'pending_payment' : 'pending_verification';
    const baseUrl = `${req.protocol}://${req.get('host')}`;

    let paymentId: string | null = null;
    let externalCheckoutUrl: string | null = null;
    let binancePayload: Record<string, unknown> | undefined;
    let cardPayload: Record<string, unknown> | undefined;

    if (method === 'binance_pay') {
      const binanceRes = await createBinancePaySession({
        orderRef,
        amountUsdt: finalMontoUsdt,
        productName: product.nombre,
        baseUrl,
      });
      if (!binanceRes.configured) {
        return res.status(400).json({
          error:
            'Binance aún no está configurado en la tienda. El administrador debe ingresar el Binance Pay ID o wallet USDT TRC20/BEP20 en el panel Admin.',
        });
      }
      paymentId = binanceRes.prepayId;
      externalCheckoutUrl = binanceRes.checkoutUrl;
      binancePayload = {
        ...binanceRes,
        expiresAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
      };
    } else if (method === 'card_checkout') {
      const cardRes = await createCardCheckoutSession({
        orderRef,
        productName: product.nombre,
        currency: country.currency,
        amountLocal: finalMontoLocal,
        amountUsd: finalMontoUsdt,
        amountCop: finalMontoCop,
        customerEmail: resolvedEmail,
        baseUrl,
      });
      if (!cardRes.configured || !cardRes.checkoutUrl) {
        return res.status(400).json({
          error: cardRes.message || 'Pasarela de tarjetas no configurada aún en el panel Admin.',
        });
      }
      paymentId = cardRes.sessionId;
      externalCheckoutUrl = cardRes.checkoutUrl;
      cardPayload = {
        ...cardRes,
        expiresAt: new Date(Date.now() + 25 * 60 * 1000).toISOString(),
      };
    }

    if (appliedCouponId) {
      const consumed = consumeCouponAtomic(appliedCouponId);
      if (!consumed) {
        return res.status(409).json({ error: 'Este cupón ya no tiene usos disponibles.' });
      }
    }

    db.prepare(
      `INSERT INTO orders (
        id, order_ref, user_id, player_id, nick_verificado, product_id, monto_cop,
        currency, monto_local, monto_usdt, fx_rate, country_code,
        metodo_pago, origen, estado, payment_id, external_checkout_url,
        customer_email, customer_whatsapp, client_ip,
        target_payload, verification_message, discount_pct, coupon_code, coupon_discount_cop, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'compra', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      orderRef,
      userId,
      cleanPlayerId,
      cleanNick,
      product.id,
      finalMontoCop,
      country.currency,
      finalMontoLocal,
      finalMontoUsdt,
      activeFxRate,
      country.code,
      method,
      initialState,
      paymentId,
      externalCheckoutUrl,
      resolvedEmail,
      whatsapp,
      ip,
      serializedTargetPayload,
      discountPct,
      appliedCouponCode,
      couponDiscountCop,
      now,
      now
    );

    if (discountRowId) {
      db.prepare(`UPDATE user_discounts SET used = 1 WHERE id = ?`).run(discountRowId);
    }

    if (requiresTarget && cleanPlayerId && cleanNick) {
      saveCachedPlayerNickname(product.brand || 'Free Fire', cleanPlayerId, cleanNick, 'order');
    }

    const createdOrder = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId) as unknown as OrderRow;

    if (method === 'binance_pay') {
      createAdminNotification({
        tipo: 'new_order',
        titulo: `Nuevo pedido Binance (${finalMontoUsdt.toFixed(2)} USDT)`,
        mensaje: `${cleanNick} (${cleanPlayerId}) solicitó ${product.nombre} desde ${country.name}.`,
        orderRef,
        montoCop: finalMontoCop,
      });
      return res.status(201).json({
        order: createdOrder,
        product: { id: product.id, nombre: product.nombre, diamantes: product.diamantes, region: product.region },
        mode: 'BINANCE',
        binance: binancePayload,
      });
    }

    if (method === 'card_checkout') {
      createAdminNotification({
        tipo: 'new_order',
        titulo: `Pago con Tarjeta (${formatLocalMoney(finalMontoLocal, country.currency)})`,
        mensaje: `${cleanNick} (${cleanPlayerId}) inició checkout con tarjeta vía ${String(cardPayload?.provider || 'gateway')} (${country.name}).`,
        orderRef,
        montoCop: finalMontoCop,
      });
      return res.status(201).json({
        order: createdOrder,
        product: { id: product.id, nombre: product.nombre, diamantes: product.diamantes, region: product.region },
        mode: 'CARD',
        card: cardPayload,
      });
    }

    const brebKeyRow = db.prepare(`SELECT value FROM app_settings WHERE key = 'breb_key'`).get() as
      | { value: string }
      | undefined;
    const activeBrebKey = brebKeyRow?.value || '@CSO881';

    createAdminNotification({
      tipo: 'new_order',
      titulo: `Nuevo pedido Bre-B (${formatCopSimple(finalMontoCop)})`,
      mensaje: `${cleanNick} (${cleanPlayerId}) solicitó ${product.nombre} · Pago esperado a llave ${activeBrebKey}.`,
      orderRef,
      montoCop: finalMontoCop,
    });

    const qrDataUrl = await generateStaticBrebQr(finalMontoCop, orderRef);
    return res.status(201).json({
      order: createdOrder,
      product: { id: product.id, nombre: product.nombre, diamantes: product.diamantes, region: product.region },
      mode: 'B',
      breb: {
        key: activeBrebKey,
        qrDataUrl,
        amountCop: finalMontoCop,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      },
    });
  });

  // Consultar historial de recargas recientes por ID de Free Fire (vista rápida pública segura)
  app.get('/api/orders/by-player/:playerId', (req, res) => {
    const cleanPlayerId = String(req.params.playerId || '').replace(/\D+/g, '').trim();
    if (!/^\d{5,16}$/.test(cleanPlayerId)) {
      return res.status(400).json({ error: 'Ingresa un ID numérico de Free Fire válido (5 a 16 dígitos).' });
    }
    const rows = db
      .prepare(
        `SELECT o.order_ref, o.player_id, o.nick_verificado, o.product_id, o.monto_cop,
                o.currency, o.monto_local, o.monto_usdt, o.country_code, o.metodo_pago,
                o.origen, o.estado, o.provider_order_id, o.discount_pct, o.created_at, o.updated_at,
                p.nombre as product_name, p.diamantes, p.region
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.player_id = ?
         ORDER BY o.created_at DESC
         LIMIT 25`
      )
      .all(cleanPlayerId);
    res.json({ playerId: cleanPlayerId, orders: rows });
  });

  // Consultar órdenes del usuario actual
  app.get('/api/orders/user/mine', (req, res) => {
    const userId = getOrCreateUserId(req);
    const rows = db
      .prepare(
        `SELECT o.order_ref, o.player_id, o.nick_verificado, o.monto_cop, o.currency, o.monto_local, o.monto_usdt, o.country_code,
                o.metodo_pago, o.origen, o.estado, o.customer_email, o.provider_order_id, o.delivered_codes, o.verification_message, o.proof_analysis,
                o.external_checkout_url, o.created_at, o.updated_at,
                p.nombre as product_name, p.diamantes, p.region, p.product_type, p.brand,
                (SELECT status FROM email_notifications en WHERE en.order_ref = o.order_ref ORDER BY en.created_at DESC LIMIT 1) as email_status
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.user_id = ?
         ORDER BY o.created_at DESC
         LIMIT 30`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const parsedRows = rows.map((r) => {
      let codes: string[] | null = null;
      if (typeof r.delivered_codes === 'string' && r.delivered_codes) {
        try {
          codes = JSON.parse(r.delivered_codes) as string[];
        } catch {
          codes = null;
        }
      }
      let analysis: unknown = null;
      if (typeof r.proof_analysis === 'string' && r.proof_analysis) {
        try {
          analysis = JSON.parse(r.proof_analysis);
        } catch {
          analysis = null;
        }
      }
      return { ...r, delivered_codes: codes, proof_analysis: analysis };
    });

    res.json({ orders: parsedRows });
  });

  // Consultar orden por order_ref (detalle público seguro para pantalla de resultado/transferencia)
  app.get('/api/orders/:orderRef', async (req, res) => {
    const order = db
      .prepare(
        `SELECT o.order_ref, o.player_id, o.nick_verificado, o.product_id, o.monto_cop, o.currency, o.monto_local, o.monto_usdt, o.fx_rate, o.country_code,
                o.metodo_pago, o.origen, o.estado, o.payment_id, o.external_checkout_url, o.comprobante_url, o.fallback_doc_or_phone,
                o.customer_email, o.provider_order_id, o.delivered_codes, o.verification_message, o.proof_analysis, o.discount_pct, o.created_at, o.updated_at,
                p.nombre as product_name, p.diamantes, p.region, p.product_type, p.brand, p.requires_target,
                (SELECT status FROM email_notifications en WHERE en.order_ref = o.order_ref ORDER BY en.created_at DESC LIMIT 1) as email_status
         FROM orders o
         JOIN products p ON p.id = o.product_id
         WHERE o.order_ref = ?`
      )
      .get(req.params.orderRef) as
      | (OrderRow & {
          product_name: string;
          diamantes: number;
          region: string;
          product_type?: string;
          brand?: string;
          requires_target?: number;
          email_status?: string | null;
        })
      | undefined;

    if (!order) {
      return res.status(404).json({ error: 'Orden no encontrada.' });
    }

    let parsedCodes: string[] | null = null;
    if (typeof order.delivered_codes === 'string' && order.delivered_codes) {
      try {
        parsedCodes = JSON.parse(order.delivered_codes) as string[];
      } catch {
        parsedCodes = null;
      }
    }

    let parsedAnalysis: unknown = null;
    if (typeof order.proof_analysis === 'string' && order.proof_analysis) {
      try {
        parsedAnalysis = JSON.parse(order.proof_analysis);
      } catch {
        parsedAnalysis = null;
      }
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
    } else if (order.metodo_pago === 'binance_pay' && order.estado === 'pending_verification') {
      const baseUrl = `${req.protocol}://${req.get('host')}`;
      const binance = await createBinancePaySession({
        orderRef: order.order_ref,
        amountUsdt: Number(order.monto_usdt || 0) || Number((order.monto_cop / getUsdCopRate()).toFixed(2)),
        productName: order.product_name,
        baseUrl,
      });
      extra = { binance };
    } else if (order.metodo_pago === 'card_checkout' && order.estado === 'pending_payment') {
      extra = {
        card: {
          checkoutUrl: order.external_checkout_url,
          sessionId: order.payment_id,
          currencyCharged: order.currency || 'COP',
          amountCharged: order.monto_local || order.monto_cop,
        },
      };
    }

    res.json({
      order: {
        ...order,
        customer_email: order.customer_email || null,
        delivered_codes: parsedCodes,
        proof_analysis: parsedAnalysis,
      },
      ...extra,
    });
  });

  // 4. Modo B: Subida de comprobante Bre-B con validación real de archivo y auto-acreditación configurable
  app.post('/api/orders/:orderRef/proof', (req, res) => {
    upload.single('comprobante')(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ error: err.message });
      }
      const orderRef = req.params.orderRef;
      const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(orderRef) as
        | OrderRow
        | undefined;
      if (!order) {
        safeUnlink(req.file?.path);
        return res.status(404).json({ error: 'Orden no encontrada.' });
      }
      if (order.estado === 'completed' || order.estado === 'delivering' || order.estado === 'paid') {
        safeUnlink(req.file?.path);
        return res.status(400).json({ error: 'Esta orden ya fue pagada o completada.' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Debes adjuntar el comprobante en imagen o PDF (máx 5 MB).' });
      }

      if (!verifyUploadedFileMagicBytes(req.file.path, req.file.mimetype)) {
        safeUnlink(req.file.path);
        return res.status(400).json({
          error: 'El archivo no corresponde a una imagen (JPG, PNG, WEBP) o PDF válido.',
        });
      }

      const proofHash = computeFileSha256(req.file.path);
      const duplicateProof = db
        .prepare(`SELECT order_ref FROM orders WHERE proof_hash = ? AND id != ? LIMIT 1`)
        .get(proofHash, order.id) as { order_ref: string } | undefined;

      if (duplicateProof) {
        safeUnlink(req.file.path);
        recordAuditLog(order.user_id, 'duplicate_proof_rejected', 'orders', {
          orderRef,
          duplicateOf: duplicateProof.order_ref,
        });
        return res.status(400).json({
          error: 'Este comprobante ya fue utilizado en otra orden. Adjunta el comprobante correspondiente a este pago.',
        });
      }

      const fallbackDocOrPhone = String(req.body?.fallbackDocOrPhone || '').trim().slice(0, 40) || null;
      const proofUrl = `/api/admin/proofs/${path.basename(req.file.filename)}`;
      const now = new Date().toISOString();

      db.prepare(
        `UPDATE orders SET comprobante_url = ?, proof_hash = ?, fallback_doc_or_phone = COALESCE(?, fallback_doc_or_phone), estado = 'pending_verification', updated_at = ? WHERE id = ?`
      ).run(proofUrl, proofHash, fallbackDocOrPhone, now, order.id);

      recordAuditLog(order.user_id, 'proof_uploaded', 'orders', {
        orderRef,
        mime: req.file.mimetype,
        size: req.file.size,
        fallbackDocOrPhone,
      });

      const autoCfg = getAutoApproveSettings();
      const isBinance = order.metodo_pago === 'binance_pay';

      if (isBinance) {
        const binanceCfg = getBinanceConfig();
        const expectedAmountUsdt =
          Number(order.monto_usdt || 0) || Number((order.monto_cop / getUsdCopRate()).toFixed(2));
        const expectedTargets = [
          binanceCfg.payId,
          binanceCfg.usdtTrc20,
          binanceCfg.usdtBep20,
          binanceCfg.accountName,
        ].filter(Boolean);

        const analysis = await analyzeBinanceProofDocument({
          filePath: req.file.path,
          mimeType: req.file.mimetype,
          expectedAmountUsdt,
          expectedTargets,
        });

        db.prepare(`UPDATE orders SET proof_analysis = ?, updated_at = ? WHERE id = ?`).run(
          JSON.stringify(analysis),
          new Date().toISOString(),
          order.id
        );

        recordAuditLog(order.user_id, 'proof_analyzed_binance', 'orders', {
          orderRef,
          expectedAmountUsdt,
          matched: analysis.matched,
          amountMatched: analysis.amountMatched,
          destinationMatched: analysis.destinationMatched,
          detectedAmountUsdt: analysis.detectedAmountUsdt,
          detectedTxId: analysis.detectedTxId,
          confidence: analysis.confidence,
        });

        if (autoCfg.enabled && order.monto_cop <= autoCfg.maxCop && analysis.matched) {
          db.prepare(`UPDATE orders SET estado = 'paid', updated_at = ? WHERE id = ?`).run(
            new Date().toISOString(),
            order.id
          );
          const delivery = await deliverOrderToProvider(orderRef, 'auto-binance-verified');
          createAdminNotification({
            tipo: delivery.ok ? 'auto_delivered' : 'proof_uploaded',
            titulo: delivery.ok
              ? `Auto-entrega Binance (${expectedAmountUsdt.toFixed(2)} USDT)`
              : `Pago Binance validado · entrega pendiente (${orderRef})`,
            mensaje: delivery.ok
              ? `${order.nick_verificado} (${order.player_id}) pagó ${expectedAmountUsdt.toFixed(2)} USDT en Binance y recibió su pedido automáticamente.`
              : `${order.nick_verificado} validó ${expectedAmountUsdt.toFixed(2)} USDT en ${orderRef}: ${delivery.error || 'revisar despacho'}.`,
            orderRef,
            montoCop: order.monto_cop,
          });
          return res.json({
            ok: true,
            autoApproved: true,
            analysis,
            estado: delivery.estado,
            providerOrderId: delivery.providerOrderId ?? null,
            deliveredCodes: delivery.deliveredCodes ?? null,
            emailStatus: delivery.emailStatus ?? null,
            notifiedEmail: delivery.notifiedEmail ?? null,
            message: delivery.ok
              ? `¡Pago Binance verificado automáticamente! (${expectedAmountUsdt.toFixed(2)} USDT).`
              : delivery.error || 'Pago verificado automáticamente; despacho en revisión técnica.',
          });
        }

        createAdminNotification({
          tipo: 'proof_uploaded',
          titulo: `Comprobante Binance para revisar (${orderRef})`,
          mensaje: `${order.nick_verificado} (${order.player_id}) · Esperado: ${expectedAmountUsdt.toFixed(2)} USDT. Análisis: ${analysis.reason}`,
          orderRef,
          montoCop: order.monto_cop,
        });

        return res.json({
          ok: true,
          autoApproved: false,
          analysis,
          estado: 'pending_verification',
          message: analysis.reason,
        });
      }

      const brebKeyRow = db.prepare(`SELECT value FROM app_settings WHERE key = 'breb_key'`).get() as
        | { value: string }
        | undefined;
      const expectedBrebKey = brebKeyRow?.value || '@CSO881';

      const analysis = await analyzeBrebProofDocument({
        filePath: req.file.path,
        mimeType: req.file.mimetype,
        expectedAmountCop: order.monto_cop,
        expectedBrebKey,
      });

      db.prepare(`UPDATE orders SET proof_analysis = ?, updated_at = ? WHERE id = ?`).run(
        JSON.stringify(analysis),
        new Date().toISOString(),
        order.id
      );

      recordAuditLog(order.user_id, 'proof_analyzed', 'orders', {
        orderRef,
        expectedBrebKey,
        expectedAmountCop: order.monto_cop,
        matched: analysis.matched,
        amountMatched: analysis.amountMatched,
        destinationMatched: analysis.destinationMatched,
        detectedAmountCop: analysis.detectedAmountCop,
        detectedDestination: analysis.detectedDestination,
        confidence: analysis.confidence,
        reason: analysis.reason,
      });

      if (autoCfg.enabled && order.monto_cop <= autoCfg.maxCop && analysis.matched) {
        db.prepare(`UPDATE orders SET estado = 'paid', updated_at = ? WHERE id = ?`).run(
          new Date().toISOString(),
          order.id
        );
        recordAuditLog(order.user_id, 'auto_approve_breb_proof', 'orders', {
          orderRef,
          montoCop: order.monto_cop,
          expectedBrebKey,
          maxAutoCop: autoCfg.maxCop,
        });

        const delivery = await deliverOrderToProvider(orderRef, 'auto-ai-verified');
        createAdminNotification({
          tipo: delivery.ok ? 'auto_delivered' : 'proof_uploaded',
          titulo: delivery.ok
            ? `Auto-entrega aprobada por análisis (${formatCopSimple(order.monto_cop)})`
            : `Pago validado · entrega requiere revisión (${orderRef})`,
          mensaje: delivery.ok
            ? `${order.nick_verificado} (${order.player_id}) envió comprobante válido a ${expectedBrebKey} por ${formatCopSimple(order.monto_cop)} y recibió su pedido automáticamente.`
            : `${order.nick_verificado} validó ${expectedBrebKey} y ${formatCopSimple(order.monto_cop)} en ${orderRef}: ${delivery.error || 'revisar despacho'}.`,
          orderRef,
          montoCop: order.monto_cop,
        });

        return res.json({
          ok: true,
          autoApproved: true,
          analysis,
          estado: delivery.estado,
          providerOrderId: delivery.providerOrderId ?? null,
          deliveredCodes: delivery.deliveredCodes ?? null,
          emailStatus: delivery.emailStatus ?? null,
          notifiedEmail: delivery.notifiedEmail ?? null,
          message: delivery.ok
            ? `¡Pago verificado automáticamente! Coinciden la llave Bre-B (${expectedBrebKey}) y el precio (${formatCopSimple(order.monto_cop)}).`
            : delivery.error || 'Pago verificado automáticamente; despacho en revisión técnica.',
        });
      }

      createAdminNotification({
        tipo: 'proof_uploaded',
        titulo: `Comprobante Bre-B para revisar (${orderRef})`,
        mensaje: `${order.nick_verificado} (${order.player_id}) · Esperado: ${expectedBrebKey} / ${formatCopSimple(order.monto_cop)}. Análisis: ${analysis.reason}`,
        orderRef,
        montoCop: order.monto_cop,
      });

      res.json({
        ok: true,
        autoApproved: false,
        analysis,
        estado: 'pending_verification',
        message: analysis.reason,
      });
    });
  });

  // Confirmación verificada al regresar de pasarela de Tarjeta (Stripe / Wompi / Mercado Pago)
  app.post('/api/orders/:orderRef/card/confirm', async (req, res) => {
    const orderRef = String(req.params.orderRef || '').trim();
    const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(orderRef) as
      | OrderRow
      | undefined;
    if (!order) {
      return res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
    }
    if (order.estado === 'completed' || order.estado === 'delivering' || order.provider_order_id) {
      return res.json({
        ok: true,
        paid: true,
        alreadyDelivered: true,
        estado: order.estado,
        providerOrderId: order.provider_order_id,
      });
    }

    const providerRaw = String(req.body?.provider || '').toLowerCase();
    const txOrSessionId = String(
      req.body?.sessionId || req.body?.transactionId || req.body?.paymentId || order.payment_id || ''
    ).trim();

    let provider: 'stripe' | 'wompi' | 'mercadopago' = 'stripe';
    if (providerRaw === 'wompi' || txOrSessionId.startsWith('WOMPI')) provider = 'wompi';
    else if (providerRaw === 'mercadopago' || txOrSessionId.startsWith('MP-')) provider = 'mercadopago';
    else if (providerRaw === 'stripe' || txOrSessionId.startsWith('cs_')) provider = 'stripe';

    if (!txOrSessionId) {
      return res.status(400).json({ ok: false, error: 'Falta identificador de transacción para verificar el pago.' });
    }

    const verified = await verifyRemoteCardPayment({
      provider,
      sessionOrTxId: txOrSessionId,
      expectedOrderRef: order.order_ref,
      expectedCurrency: order.currency || 'COP',
      expectedAmountLocal: Number(order.monto_local || order.monto_cop),
      expectedAmountCop: order.monto_cop,
    });

    if (!verified.paid) {
      return res.status(400).json({
        ok: false,
        paid: false,
        estado: order.estado,
        error: verified.reason || 'El pago con tarjeta aún no figura aprobado.',
      });
    }

    db.prepare(`UPDATE orders SET estado = 'paid', payment_id = ?, updated_at = ? WHERE id = ?`).run(
      verified.paymentId || txOrSessionId,
      new Date().toISOString(),
      order.id
    );

    const delivery = await deliverOrderToProvider(order.order_ref, `card:${provider}`);
    createAdminNotification({
      tipo: delivery.ok ? 'auto_delivered' : 'new_order',
      titulo: delivery.ok
        ? `Tarjeta aprobada y entregada (${formatLocalMoney(Number(order.monto_local || order.monto_cop), order.currency || 'COP')})`
        : `Tarjeta aprobada · revisión (${order.order_ref})`,
      mensaje: `${order.nick_verificado} (${order.player_id}) pagó con tarjeta vía ${provider}.`,
      orderRef: order.order_ref,
      montoCop: order.monto_cop,
    });

    return res.json({
      ok: delivery.ok,
      paid: true,
      estado: delivery.estado,
      providerOrderId: delivery.providerOrderId ?? null,
      deliveredCodes: delivery.deliveredCodes ?? null,
      emailStatus: delivery.emailStatus ?? null,
      notifiedEmail: delivery.notifiedEmail ?? null,
      message: delivery.ok
        ? '¡Pago con tarjeta verificado y pedido entregado!'
        : delivery.error || 'Pago verificado; entrega en proceso.',
    });
  });

  // Reenvío seguro de confirmación por correo para una orden completada del usuario actual
  app.post('/api/orders/:orderRef/resend-email', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`resend_email:${ip}`, 10, 10 * 60 * 1000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos. Espera unos minutos.' });
    }

    const orderRef = String(req.params.orderRef || '').trim();
    const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(orderRef) as
      | OrderRow
      | undefined;
    if (!order) {
      return res.status(404).json({ ok: false, error: 'Orden no encontrada.' });
    }

    const callerUserId = getOrCreateUserId(req);
    const authReq = req as AuthenticatedRequest;
    const fbEmail = authReq.firebaseUser?.email?.trim().toLowerCase() || '';
    const orderEmail = (order.customer_email || '').trim().toLowerCase();
    const ownsOrder =
      order.user_id === callerUserId ||
      (Boolean(fbEmail) && Boolean(orderEmail) && fbEmail === orderEmail);

    if (!ownsOrder) {
      return res.status(403).json({
        ok: false,
        error: 'Inicia sesión con la cuenta que realizó la orden para reenviar su confirmación.',
      });
    }

    const result = await notifyOrderCompletedByRef(orderRef, fbEmail || order.customer_email);
    if (!result.ok) {
      return res.status(result.status === 'not_configured' ? 400 : 400).json(result);
    }
    return res.json(result);
  });

  // Webhook Stripe Checkout (firma verificada)
  app.post('/api/webhooks/stripe', async (req, res) => {
    const cfg = getCardGatewayConfig();
    const rawBody = (req as express.Request & { rawBody?: string }).rawBody || '';
    const sig = String(req.headers['stripe-signature'] || '');

    if (!cfg.stripeWebhookSecret || !verifyStripeWebhookSignature(rawBody, sig, cfg.stripeWebhookSecret)) {
      return res.status(401).json({ error: 'Firma de webhook Stripe inválida.' });
    }

    const event = req.body as {
      type?: string;
      data?: {
        object?: {
          id?: string;
          payment_status?: string;
          client_reference_id?: string;
          metadata?: { order_ref?: string };
        };
      };
    };

    if (event.type === 'checkout.session.completed') {
      const sess = event.data?.object;
      const orderRef = sess?.client_reference_id || sess?.metadata?.order_ref || '';
      if (orderRef && sess?.payment_status === 'paid') {
        const order = db.prepare(`SELECT * FROM orders WHERE order_ref = ?`).get(orderRef) as OrderRow | undefined;
        if (order && order.estado !== 'completed' && !order.provider_order_id) {
          db.prepare(`UPDATE orders SET estado = 'paid', payment_id = ?, updated_at = ? WHERE id = ?`).run(
            sess.id || order.payment_id || '',
            new Date().toISOString(),
            order.id
          );
          await deliverOrderToProvider(orderRef, 'webhook:stripe');
        }
      }
    }
    return res.json({ received: true });
  });

  // Webhook Binance Pay Merchant API (firma HMAC-SHA512 verificada)
  app.post('/api/webhooks/binance', async (req, res) => {
    const cfg = getBinanceConfig();
    const rawBody = (req as express.Request & { rawBody?: string }).rawBody || '';
    const timestamp = String(req.headers['binancepay-timestamp'] || '');
    const nonce = String(req.headers['binancepay-nonce'] || '');
    const signature = String(req.headers['binancepay-signature'] || '');

    if (cfg.apiSecret && timestamp && nonce && signature) {
      const expected = crypto
        .createHmac('sha512', cfg.apiSecret)
        .update(`${timestamp}\n${nonce}\n${rawBody}\n`)
        .digest('hex')
        .toUpperCase();
      if (expected !== signature.toUpperCase()) {
        return res.status(401).json({ returnCode: 'FAIL', returnMessage: 'Invalid signature' });
      }
    } else {
      return res.status(401).json({ returnCode: 'FAIL', returnMessage: 'Binance Pay webhook secret missing' });
    }

    const body = req.body as {
      bizStatus?: string;
      data?: string | { merchantTradeNo?: string; prepayId?: string };
    };
    if (body.bizStatus === 'PAY_SUCCESS') {
      let dataObj: { merchantTradeNo?: string; prepayId?: string } = {};
      if (typeof body.data === 'string') {
        try {
          dataObj = JSON.parse(body.data);
        } catch {
          dataObj = {};
        }
      } else if (body.data && typeof body.data === 'object') {
        dataObj = body.data;
      }

      const prepayId = String(dataObj.prepayId || '');
      const order = prepayId
        ? (db.prepare(`SELECT * FROM orders WHERE payment_id = ?`).get(prepayId) as OrderRow | undefined)
        : undefined;
      if (order && order.estado !== 'completed' && !order.provider_order_id) {
        db.prepare(`UPDATE orders SET estado = 'paid', updated_at = ? WHERE id = ?`).run(
          new Date().toISOString(),
          order.id
        );
        await deliverOrderToProvider(order.order_ref, 'webhook:binance');
      }
    }

    return res.json({ returnCode: 'SUCCESS', returnMessage: null });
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

    const vipOverview = getUserVipOverview(userId);

    res.json({
      userId,
      walletBalance: wallet.saldo,
      activeDiscountPct: discount?.pct || 0,
      vipDiscountPct: vipOverview.currentTier.purchaseDiscountPct,
      vipSummary: {
        tierId: vipOverview.currentTier.id,
        tierName: vipOverview.currentTier.name,
        vipPoints: vipOverview.vipPoints,
        totalDiamonds: vipOverview.stats.totalDiamonds,
        vipRouletteUnlocked: vipOverview.vipRoulettes.unlocked,
        accumulatedUnlocked: vipOverview.accumulatedRecharge.unlocked,
        accumulatedClaimed: vipOverview.accumulatedRecharge.claimed,
        purchaseDiscountPct: vipOverview.currentTier.purchaseDiscountPct,
        redeemDiscountPct: vipOverview.currentTier.redeemDiscountPct,
        purchaseCoinsMultiplier: vipOverview.currentTier.purchaseCoinsMultiplier,
        activityBonusPct: vipOverview.currentTier.activityBonusPct,
        claimableCount:
          vipOverview.milestones.filter((m) => m.claimable).length +
          (vipOverview.monthlyReward.eligible && !vipOverview.monthlyReward.claimed ? 1 : 0) +
          (vipOverview.accumulatedRecharge.unlocked && !vipOverview.accumulatedRecharge.claimed ? 1 : 0),
      },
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
        alias:
          r.user_id === userId
            ? 'Tú'
            : r.user_id.startsWith('fb_')
            ? `Cuenta #${r.user_id.slice(-4).toUpperCase()}`
            : `Jugador #${r.user_id.slice(-4).toUpperCase()}`,
        fichas: r.fichas_ganadas,
      })),
    });
  });

  // 6b. Módulo de Fidelización y Niveles VIP
  app.get('/api/vip/overview', (req, res) => {
    const userId = getOrCreateUserId(req);
    res.json(getUserVipOverview(userId));
  });

  app.post('/api/vip/claim-milestone', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`vip:${ip}`, 20, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }
    const userId = getOrCreateUserId(req);
    const tierId = String(req.body?.tierId || '') as VipTierId;
    const result = claimVipMilestone(userId, tierId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/vip/claim-monthly', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`vip:${ip}`, 15, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }
    const userId = getOrCreateUserId(req);
    const result = claimVipMonthlyReward(userId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/vip/claim-accumulated', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`vip:${ip}`, 15, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }
    const userId = getOrCreateUserId(req);
    const playerId = req.body?.playerId ? String(req.body.playerId).trim() : undefined;
    const result = await claimAccumulatedRechargeReward(userId, playerId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/vip/roulette/spin', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`vip-roulette:${ip}`, 20, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }
    const userId = getOrCreateUserId(req);
    const rawWheel = String(req.body?.wheelType || 'weekly');
    if (rawWheel !== 'weekly' && rawWheel !== 'elite') {
      return res.status(400).json({ ok: false, error: 'Tipo de ruleta VIP no válido.' });
    }
    const playerId = req.body?.playerId ? String(req.body.playerId).trim() : undefined;
    const result = await spinVipRoulette(userId, rawWheel as VipWheelType, playerId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/vip/rewards/:rewardId/deliver', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`vip-deliver:${ip}`, 15, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Demasiados intentos en un minuto.' });
    }
    const userId = getOrCreateUserId(req);
    const rewardId = String(req.params.rewardId || '').trim();
    const playerId = String(req.body?.playerId || '').trim();
    const result = await deliverPendingDiamondReward(userId, rewardId, playerId);
    res.status(result.ok ? 200 : 400).json(result);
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

  // Canje de Fichas -> orden real con origen "canje" hacia Central One Global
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
    if (result.ok && result.orderRef) {
      createAdminNotification({
        tipo: 'redeem_order',
        titulo: 'Canje de Fichas ejecutado',
        mensaje: `${cleanNick} (ID ${cleanPlayerId}) canjeó Fichas (${result.estado || 'procesado'}).`,
        orderRef: result.orderRef,
        montoCop: 0,
      });
    }
    res.status(result.ok ? 200 : 400).json(result);
  });

  // 7. Panel Admin único protegido por rol
  app.get('/api/admin/auth-status', (_req, res) => {
    res.json(getAdminConfigStatus());
  });

  app.post('/api/admin/bootstrap', (req, res) => {
    const username = String(req.body?.username || 'admin');
    const passcode = String(req.body?.passcode || '');
    const result = claimAdminBootstrap(passcode, username);
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    const actor = result.adminUsername || 'admin-owner';
    const token = signToken({ sub: actor, role: 'admin' });
    recordAuditLog(actor, 'admin_bootstrap', 'admin_credentials', { claimed: true, username: actor });
    res.json({ ok: true, token, adminUsername: actor });
  });

  app.post('/api/admin/login', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`admin-login:${ip}`, 10, 60_000)) {
      return res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
    }
    const username = typeof req.body?.username === 'string' ? req.body.username : undefined;
    const passcode = String(req.body?.passcode || '');
    if (!verifyAdminPasscode(passcode, username)) {
      return res.status(401).json({ error: 'Usuario o contraseña del administrador incorrectos.' });
    }
    const status = getAdminConfigStatus();
    const actor = status.adminUsername || 'admin-owner';
    const token = signToken({ sub: actor, role: 'admin' });
    res.json({ ok: true, token, adminUsername: actor });
  });

  app.get('/api/admin/notifications', requireAdmin, (_req, res) => {
    const notifications = db
      .prepare(`SELECT * FROM admin_notifications ORDER BY created_at DESC LIMIT 40`)
      .all();
    const unreadCount = (
      db.prepare(`SELECT COUNT(*) as cnt FROM admin_notifications WHERE leida = 0`).get() as { cnt: number }
    ).cnt;
    res.json({
      notifications,
      unreadCount,
      config: getNotificationConfig(),
    });
  });

  app.get('/api/admin/notifications/stream', requireAdmin, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    registerNotificationSseClient(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);
    req.on('close', () => clearInterval(heartbeat));
  });

  app.post('/api/admin/notifications/read-all', requireAdmin, (_req, res) => {
    db.prepare(`UPDATE admin_notifications SET leida = 1 WHERE leida = 0`).run();
    res.json({ ok: true });
  });

  app.post('/api/admin/notifications/config', requireAdmin, async (req, res) => {
    const actor = (req as AuthenticatedRequest).adminActor || 'admin';
    const { telegramBotToken, telegramChatId, webhookUrl, sendTest } = req.body || {};
    const now = new Date().toISOString();
    const upsertSetting = db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    if (typeof telegramBotToken === 'string' && telegramBotToken.trim() && !telegramBotToken.includes('...')) {
      upsertSetting.run('telegram_bot_token', telegramBotToken.trim(), now);
    }
    if (typeof telegramChatId === 'string') {
      upsertSetting.run('telegram_chat_id', telegramChatId.trim(), now);
    }
    if (typeof webhookUrl === 'string') {
      upsertSetting.run('notification_webhook_url', webhookUrl.trim(), now);
    }

    recordAuditLog(actor, 'update_notification_settings', 'app_settings', {
      telegramUpdated: Boolean(telegramBotToken || telegramChatId),
      webhookUpdated: typeof webhookUrl === 'string',
    });

    if (sendTest) {
      await dispatchExternalNotification(
        'Prueba de notificaciones BooyahDrop',
        'Conexión de alertas en tiempo real verificada desde la consola del único administrador.',
        null
      );
    }

    res.json({ ok: true, config: getNotificationConfig() });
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

  app.get('/api/admin/dashboard', requireAdmin, async (req, res) => {
    const productQ = typeof req.query.productQ === 'string' ? req.query.productQ.trim().toLowerCase() : '';
    const centralOneBalance = await getCentralOneBalance();

    const products = productQ
      ? db
          .prepare(
            `SELECT * FROM products
             WHERE LOWER(nombre) LIKE ? OR LOWER(COALESCE(brand, '')) LIKE ? OR LOWER(sku_proveedor) LIKE ?
             ORDER BY activo DESC, precio_venta_cop ASC
             LIMIT 200`
          )
          .all(`%${productQ}%`, `%${productQ}%`, `%${productQ}%`)
      : db
          .prepare(
            `SELECT * FROM products
             ORDER BY
               CASE WHEN id LIKE 'ff-%' THEN 0 WHEN id LIKE 'c1-%' THEN 1 ELSE 2 END ASC,
               activo DESC,
               precio_venta_cop ASC
             LIMIT 200`
          )
          .all();

    const catalogStatsRow = db
      .prepare(
        `SELECT
           COUNT(*) as total_all,
           SUM(CASE WHEN activo = 1 THEN 1 ELSE 0 END) as total_active,
           SUM(CASE WHEN activo = 1 AND COALESCE(product_type, 'game_topup') = 'gift_card' THEN 1 ELSE 0 END) as gift_cards,
           SUM(CASE WHEN activo = 1 AND COALESCE(product_type, 'game_topup') != 'gift_card' THEN 1 ELSE 0 END) as games,
           COUNT(DISTINCT CASE WHEN activo = 1 THEN COALESCE(NULLIF(brand, ''), 'Otros') END) as brands_count
         FROM products`
      )
      .get() as {
      total_all: number;
      total_active: number | null;
      gift_cards: number | null;
      games: number | null;
      brands_count: number | null;
    };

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
    const hiddenKeys = new Set([
      'centralone_api_key',
      'telegram_bot_token',
      'resend_api_key',
      'smtp_pass',
      'stripe_secret_key',
      'stripe_webhook_secret',
      'wompi_integrity_secret',
      'mercadopago_access_token',
      'binance_pay_api_key',
      'binance_pay_secret',
    ]);
    for (const s of settingsRows) {
      if (!hiddenKeys.has(s.key)) {
        settings[s.key] = s.value;
      }
    }

    const budget = getBudgetStatus();
    const adminNotifications = db
      .prepare(`SELECT * FROM admin_notifications ORDER BY created_at DESC LIMIT 30`)
      .all();
    const unreadNotifications = (
      db.prepare(`SELECT COUNT(*) as cnt FROM admin_notifications WHERE leida = 0`).get() as { cnt: number }
    ).cnt;
    const recentEmails = db
      .prepare(`SELECT order_ref, recipient_email, subject, status, provider, error_message, created_at FROM email_notifications ORDER BY created_at DESC LIMIT 15`)
      .all();

    const fxSnapshot = getFxRatesSnapshot();
    const emailSubscribers = getEmailSubscriberCounts();
    const emailCampaigns = listRecentEmailCampaigns(15);

    res.json({
      centralOneConfigured: isCentralOneConfigured(),
      centralOneBalance,
      centralOneMaskedKey: getCentralOneMaskedKey(),
      testMode: process.env.CENTRALONE_TEST_MODE === 'true',
      adminUsername: getAdminConfigStatus().adminUsername,
      catalogStats: {
        totalAll: catalogStatsRow.total_all || 0,
        totalActive: catalogStatsRow.total_active || 0,
        gamesCount: catalogStatsRow.games || 0,
        giftCardsCount: catalogStatsRow.gift_cards || 0,
        brandsCount: catalogStatsRow.brands_count || 0,
      },
      products,
      orders,
      priceHistory,
      providerCalls,
      auditLog,
      settings,
      budget,
      adminNotifications,
      unreadNotifications,
      notificationConfig: getNotificationConfig(),
      emailConfig: getEmailConfigPublicStatus(),
      emailSubscribers,
      emailCampaigns,
      binanceConfig: getBinancePublicStatus(),
      cardConfig: getCardGatewayPublicStatus(),
      recentEmails,
      currencies: {
        countries: LATAM_COUNTRIES,
        rates: fxSnapshot.rates,
        overrides: fxSnapshot.overrides,
        updatedAt: fxSnapshot.updatedAt,
      },
    });
  });

  app.post('/api/admin/integrations/payments', requireAdmin, async (req, res) => {
    const actor = (req as AuthenticatedRequest).adminActor || 'admin';
    const now = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    const b = req.body || {};

    // Validar formatos de llaves antes de guardar para evitar errores UNAUTHORIZED en checkout
    if (typeof b.stripeSecretKey === 'string' && b.stripeSecretKey.trim() && b.stripeSecretKey.trim() !== '***') {
      const sk = b.stripeSecretKey.trim();
      if (!sk.startsWith('sk_') && !sk.startsWith('rk_')) {
        return res.status(400).json({
          ok: false,
          error:
            'La Stripe Secret Key debe empezar por sk_live_ o sk_test_ (no uses la clave pública pk_...).',
        });
      }
    }

    if (typeof b.wompiPublicKey === 'string' && b.wompiPublicKey.trim()) {
      const wp = b.wompiPublicKey.trim();
      if (!wp.startsWith('pub_')) {
        return res.status(400).json({
          ok: false,
          error: 'La Wompi Public Key debe empezar por pub_prod_ o pub_test_.',
        });
      }
    }

    let mpSellerSite: string | null = null;
    let mpSellerCurrency: string | null = null;

    if (b.clearMercadoPago === true) {
      db.prepare(`DELETE FROM app_settings WHERE key = 'mercadopago_access_token'`).run();
    } else if (
      typeof b.mercadopagoAccessToken === 'string' &&
      b.mercadopagoAccessToken.trim() &&
      b.mercadopagoAccessToken.trim() !== '***'
    ) {
      const mpTok = b.mercadopagoAccessToken.trim();
      const fmt = inspectMercadoPagoTokenFormat(mpTok);
      if (!fmt.valid) {
        return res.status(400).json({
          ok: false,
          error: fmt.reason || 'Access Token de Mercado Pago inválido.',
        });
      }
      const seller = await validateAndGetMercadoPagoSeller(mpTok);
      if (!seller.ok) {
        return res.status(400).json({
          ok: false,
          error:
            seller.errorReason ||
            'Mercado Pago rechazó ese Access Token. Verifica que sea el Access Token de Producción (APP_USR-...).',
        });
      }
      mpSellerSite = seller.siteId || null;
      mpSellerCurrency = seller.currency || null;
    }

    const stringFields: Array<[string, string]> = [
      ['brebKey', 'breb_key'],
      ['binancePayId', 'binance_pay_id'],
      ['binanceAccountName', 'binance_account_name'],
      ['binanceUsdtTrc20', 'binance_usdt_trc20'],
      ['binanceUsdtBep20', 'binance_usdt_bep20'],
      ['cardGatewayProvider', 'card_gateway_provider'],
      ['wompiPublicKey', 'wompi_public_key'],
    ];
    for (const [bodyKey, dbKey] of stringFields) {
      if (typeof b[bodyKey] === 'string') {
        upsert.run(dbKey, b[bodyKey].trim(), now);
      }
    }

    const secretFields: Array<[string, string]> = [
      ['binanceApiKey', 'binance_pay_api_key'],
      ['binanceApiSecret', 'binance_pay_secret'],
      ['stripeSecretKey', 'stripe_secret_key'],
      ['stripeWebhookSecret', 'stripe_webhook_secret'],
      ['wompiIntegritySecret', 'wompi_integrity_secret'],
      ['mercadopagoAccessToken', 'mercadopago_access_token'],
    ];
    for (const [bodyKey, dbKey] of secretFields) {
      if (typeof b[bodyKey] === 'string' && b[bodyKey].trim() && b[bodyKey].trim() !== '***') {
        upsert.run(dbKey, b[bodyKey].trim(), now);
      }
    }

    recordAuditLog(actor, 'update_payment_integrations', 'app_settings', {
      binanceUpdated: Boolean(b.binancePayId || b.binanceUsdtTrc20 || b.binanceUsdtBep20),
      cardUpdated: Boolean(b.cardGatewayProvider || b.stripeSecretKey || b.wompiPublicKey || b.mercadopagoAccessToken || b.clearMercadoPago),
      mpSellerSite,
      mpSellerCurrency,
    });

    res.json({
      ok: true,
      mpSellerSite,
      mpSellerCurrency,
      binanceConfig: getBinancePublicStatus(),
      cardConfig: getCardGatewayPublicStatus(),
    });
  });

  app.post('/api/admin/integrations/email', requireAdmin, async (req, res) => {
    const actor = (req as AuthenticatedRequest).adminActor || 'admin';
    const { emailFrom, resendApiKey, smtpHost, smtpPort, smtpUser, smtpPass, smtpSecure, testEmailTo } = req.body || {};

    saveEmailSettings({
      emailFrom: typeof emailFrom === 'string' ? emailFrom : undefined,
      resendApiKey: typeof resendApiKey === 'string' ? resendApiKey : undefined,
      smtpHost: typeof smtpHost === 'string' ? smtpHost : undefined,
      smtpPort: smtpPort !== undefined ? Number(smtpPort) : undefined,
      smtpUser: typeof smtpUser === 'string' ? smtpUser : undefined,
      smtpPass: typeof smtpPass === 'string' ? smtpPass : undefined,
      smtpSecure: typeof smtpSecure === 'boolean' ? smtpSecure : undefined,
    });

    recordAuditLog(actor, 'update_email_settings', 'app_settings', {
      smtpHost: smtpHost || null,
      hasResend: Boolean(resendApiKey),
    });

    let testResult: { ok: boolean; status: string; error?: string } | null = null;
    if (typeof testEmailTo === 'string' && testEmailTo.trim()) {
      testResult = await sendRawTransactionalEmail({
        to: testEmailTo.trim(),
        subject: 'Prueba de notificaciones BooyahDrop',
        html: '<p><strong>¡Correo conectado!</strong> Las notificaciones automáticas de entrega de diamantes de BooyahDrop están activas.</p>',
        text: 'Correo conectado: las notificaciones automáticas de BooyahDrop están activas.',
        orderRef: 'ADMIN-TEST',
      });
    }

    res.json({
      ok: true,
      emailConfig: getEmailConfigPublicStatus(),
      testResult,
    });
  });

  app.get('/api/admin/email-campaigns', requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      subscribers: getEmailSubscriberCounts(),
      campaigns: listRecentEmailCampaigns(25),
      emailConfig: getEmailConfigPublicStatus(),
    });
  });

  app.post('/api/admin/email-campaigns/send', requireAdmin, async (req, res) => {
    const actor = (req as AuthenticatedRequest).adminActor || 'admin';
    const b = req.body || {};
    const category: 'discount' | 'news' = b.category === 'discount' ? 'discount' : 'news';
    const appBaseUrl = `${req.protocol}://${req.get('host') || ''}`;

    const result = await sendCampaignBroadcastEmail({
      category,
      title: String(b.title || ''),
      subject: String(b.subject || ''),
      message: String(b.message || ''),
      discountCode: typeof b.discountCode === 'string' ? b.discountCode : undefined,
      discountPct: b.discountPct !== undefined && b.discountPct !== '' ? Number(b.discountPct) : null,
      ctaLabel: typeof b.ctaLabel === 'string' ? b.ctaLabel : undefined,
      ctaUrl: typeof b.ctaUrl === 'string' ? b.ctaUrl : undefined,
      createdBy: actor,
      testEmailTo: typeof b.testEmailTo === 'string' && b.testEmailTo.trim() ? b.testEmailTo.trim() : undefined,
      appBaseUrl,
    });

    if (!result.isTest) {
      recordAuditLog(actor, 'send_email_campaign', 'email_campaigns', {
        category,
        campaignId: result.campaignId || null,
        recipientsCount: result.recipientsCount,
        sentCount: result.sentCount,
        failedCount: result.failedCount,
        status: result.status,
      });
    }

    res.status(result.ok ? 200 : 400).json({
      ...result,
      subscribers: getEmailSubscriberCounts(),
      campaigns: listRecentEmailCampaigns(20),
    });
  });

  app.post('/api/admin/currencies/refresh', requireAdmin, async (req, res) => {
    const actor = (req as AuthenticatedRequest).adminActor || 'admin';
    if (req.body?.overrides && typeof req.body.overrides === 'object') {
      saveFxRateOverrides(req.body.overrides as Record<string, number>);
    }
    const result = await refreshFxRatesFromWeb(Boolean(req.body?.force !== false));
    recordAuditLog(actor, 'refresh_latam_fx', 'app_settings', { source: result.source });
    res.json(result);
  });

  app.post('/api/admin/providers/centralone', requireAdmin, async (req, res) => {
    const actor = (req as AuthenticatedRequest).adminActor || 'admin';
    const { apiKey, clearKey, syncCatalog } = req.body || {};
    let message = 'Configuración de Central One Global actualizada.';
    let syncSummary: { inserted?: number; updated?: number; gamesCount?: number; giftCardsCount?: number } | null = null;
    let savedNewKey = false;

    if (clearKey === true) {
      saveCentralOneApiKey('');
      recordAuditLog(actor, 'clear_centralone_key', 'app_settings', {});
      message = 'Llave guardada de Central One Global eliminada.';
    } else if (typeof apiKey === 'string' && apiKey.trim() && !apiKey.includes('...')) {
      const cleanKey = apiKey.trim();
      const testRes = await testCentralOneBalance(cleanKey);
      if (!testRes.ok || !testRes.data) {
        return res.status(400).json({
          ok: false,
          error:
            testRes.error?.message ||
            'Central One Global rechazó la llave de API proporcionada.',
        });
      }
      saveCentralOneApiKey(cleanKey);
      savedNewKey = true;
      recordAuditLog(actor, 'save_centralone_key', 'app_settings', {
        currency: testRes.data.currency,
      });
      message = `Conexión verificada con Central One Global (Saldo: ${testRes.data.availableBalanceRaw} ${testRes.data.currency}).`;
    }

    if (syncCatalog === true || (savedNewKey && syncCatalog !== false)) {
      const syncRes = await syncCatalogFromCentralOne(actor);
      if (!syncRes.ok) {
        if (syncCatalog === true) {
          return res.status(400).json({ ok: false, error: syncRes.message });
        }
      } else {
        syncSummary = {
          inserted: syncRes.inserted,
          updated: syncRes.updated,
          gamesCount: syncRes.gamesCount,
          giftCardsCount: syncRes.giftCardsCount,
        };
        message = savedNewKey
          ? `API verificada y catálogo importado: ${syncRes.gamesCount} juegos y ${syncRes.giftCardsCount} tarjetas de regalo activas.`
          : syncRes.message;
      }
    }

    const centralOneBalance = await getCentralOneBalance();
    return res.json({
      ok: true,
      centralOneConfigured: isCentralOneConfigured(),
      centralOneMaskedKey: getCentralOneMaskedKey(),
      centralOneBalance,
      syncSummary,
      message,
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

  app.post('/api/admin/orders/:orderRef/complete-manual', requireAdmin, async (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const codes = Array.isArray(req.body?.deliveredCodes) ? req.body.deliveredCodes : undefined;
    const result = await completeOrderManually(req.params.orderRef, actor, codes);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/admin/orders/:orderRef/resend-email', requireAdmin, async (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const explicitEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : undefined;
    const result = await notifyOrderCompletedByRef(req.params.orderRef, explicitEmail);
    recordAuditLog(actor, 'resend_order_email', 'email_notifications', {
      orderRef: req.params.orderRef,
      status: result.status,
      recipientEmail: result.recipientEmail,
    });
    res.status(result.ok ? 200 : 400).json(result);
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
    const roundedCop = Math.round(newPriceRaw / 100) * 100;
    const nextMargin = computeActualMarginPct(product.costo_proveedor_cop, roundedCop);
    // Regla de negocio: si el margen cae bajo 12%, el producto se inactiva solo (salvo reactivación explícita del admin)
    const nextActive = nextMargin < 12 ? 0 : req.body?.activo !== undefined ? (req.body.activo ? 1 : 0) : 1;

    const oldPriceCop = Number(product.precio_venta_cop || 0);
    const priceDropped =
      nextActive === 1 &&
      roundedCop < oldPriceCop &&
      (oldPriceCop - roundedCop >= 500 || (oldPriceCop - roundedCop) / oldPriceCop >= 0.05);

    const existingPrev = product.previous_price_cop ? Number(product.previous_price_cop) : null;
    const nextPreviousPrice = priceDropped
      ? oldPriceCop
      : existingPrev && roundedCop < existingPrev
      ? existingPrev
      : null;

    db.prepare(
      `UPDATE products SET precio_venta_cop = ?, previous_price_cop = ?, margen_pct = ?, activo = ?, custom_price_locked = 1, updated_at = ? WHERE id = ?`
    ).run(roundedCop, nextPreviousPrice, nextMargin, nextActive, new Date().toISOString(), product.id);

    if (priceDropped) {
      const appBaseUrl = `${req.protocol}://${req.get('host') || ''}`;
      void sendPriceDropAlertEmail({
        productName: product.nombre,
        brand: product.brand,
        oldPriceCop,
        newPriceCop: roundedCop,
        createdBy: actor,
        appBaseUrl,
      });
    }

    recordAuditLog(actor, 'update_product_price', 'products', {
      productId: product.id,
      precioVentaCop: roundedCop,
      previousPriceCop: nextPreviousPrice,
      margenPct: nextMargin,
      activo: Boolean(nextActive),
      priceDropAlertTriggered: priceDropped,
    });

    res.json({
      ok: true,
      precioVentaCop: roundedCop,
      previousPriceCop: nextPreviousPrice,
      margenPct: nextMargin,
      activo: Boolean(nextActive),
      autoInactivated: nextMargin < 12,
      priceDropAlertTriggered: priceDropped,
    });
  });

  // Cupones promocionales (Admin)
  app.get('/api/admin/coupons', requireAdmin, (_req, res) => {
    res.json({ coupons: listAllCoupons() });
  });

  app.post('/api/admin/coupons', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const { code, description, discountType, discountValue, minOrderCop, maxUses, expiresAt } = req.body || {};
    const result = createCouponRecord({
      code: String(code || ''),
      description: String(description || ''),
      discountType: discountType === 'fixed' ? 'fixed' : 'pct',
      discountValue: Number(discountValue) || 0,
      minOrderCop: Number(minOrderCop) || 0,
      maxUses: maxUses === '' || maxUses === null || maxUses === undefined ? null : Number(maxUses),
      expiresAt: expiresAt ? String(expiresAt) : null,
      createdBy: actor,
    });
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    recordAuditLog(actor, 'create_coupon', 'coupons', {
      code: result.coupon.code,
      discountType: result.coupon.discount_type,
      discountValue: result.coupon.discount_value,
    });
    return res.status(201).json({ ok: true, coupon: result.coupon });
  });

  app.patch('/api/admin/coupons/:id', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const active = Boolean(req.body?.active);
    const updated = setCouponActive(String(req.params.id || ''), active);
    if (!updated) {
      return res.status(404).json({ error: 'Cupón no encontrado.' });
    }
    recordAuditLog(actor, 'toggle_coupon', 'coupons', { id: req.params.id, active });
    return res.json({ ok: true, active });
  });

  app.delete('/api/admin/coupons/:id', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const deleted = deleteCouponRecord(String(req.params.id || ''));
    if (!deleted) {
      return res.status(404).json({ error: 'Cupón no encontrado.' });
    }
    recordAuditLog(actor, 'delete_coupon', 'coupons', { id: req.params.id });
    return res.json({ ok: true });
  });

  // Analítica simple de ventas y cupones (Admin)
  app.get('/api/admin/analytics', requireAdmin, (req, res) => {
    const daysRaw = Number(req.query.days || 14);
    const days = Number.isFinite(daysRaw) ? Math.min(30, Math.max(7, Math.round(daysRaw))) : 14;
    res.json(getAdminAnalytics(days));
  });

  app.post('/api/admin/sync-catalog', requireAdmin, async (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const result = await syncCatalogFromCentralOne(actor);
    res.json(result);
  });

  app.post('/api/admin/settings', requireAdmin, (req, res) => {
    const actor = (req as express.Request & { adminActor?: string }).adminActor || 'admin';
    const { paymentGateway, pausadoManual, topePctVentas, usdCopRate, defaultMarginPct, autoApproveBreb, autoApproveMaxCop } = req.body || {};
    const now = new Date().toISOString();

    const upsertSetting = db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    let shouldRecalculate = false;
    if (paymentGateway && ['wompi', 'bold'].includes(paymentGateway)) {
      upsertSetting.run('payment_gateway', paymentGateway, now);
    }
    if (usdCopRate && Number(usdCopRate) >= 2000) {
      upsertSetting.run('usd_cop_rate', String(Math.round(Number(usdCopRate))), now);
      shouldRecalculate = true;
    }
    if (defaultMarginPct !== undefined && Number(defaultMarginPct) >= 12 && Number(defaultMarginPct) <= 100) {
      upsertSetting.run('default_margin_pct', String(Math.round(Number(defaultMarginPct))), now);
      shouldRecalculate = true;
    }
    if (typeof autoApproveBreb === 'boolean') {
      upsertSetting.run('auto_approve_breb', autoApproveBreb ? '1' : '0', now);
    }
    if (autoApproveMaxCop !== undefined && Number(autoApproveMaxCop) >= 1000) {
      upsertSetting.run('auto_approve_max_cop', String(Math.round(Number(autoApproveMaxCop))), now);
    }

    let recalculatedCount = 0;
    if (shouldRecalculate) {
      recalculatedCount = recalculateCatalogPrices(getUsdCopRate(), getDefaultMarginPct()).updated;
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

    recordAuditLog(actor, 'update_settings', 'app_settings', {
      ...(req.body || {}),
      recalculatedCount,
    });
    res.json({
      ok: true,
      recalculatedCount,
      budget: getBudgetStatus(),
      autoApprove: getAutoApproveSettings(),
    });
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

  // Auto-importar catálogo completo de Central One Global al iniciar si la llave está configurada y aún faltan productos
  if (isCentralOneConfigured()) {
    const c1Count = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM products WHERE provider_name = 'centralone' AND activo = 1`)
        .get() as { cnt: number }
    ).cnt;
    if (c1Count <= 20) {
      void syncCatalogFromCentralOne('boot-auto-sync');
    }
  }

  // Cron diario de sincronización de costos con Central One Global (cada 24 horas)
  setInterval(() => {
    if (isCentralOneConfigured()) {
      void syncCatalogFromCentralOne('cron-daily');
    }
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

  const handleShutdown = () => {
    checkpointDatabase('TRUNCATE');
    process.exit(0);
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
}

bootstrap();
