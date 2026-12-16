import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  return process.env.SESSION_SECRET?.trim() || EPHEMERAL_SECRET;
}

export function hashPasswordScrypt(password: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return { hash: derived, salt: usedSalt };
}

export function verifyPasswordScrypt(password: string, storedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const target = Buffer.from(storedHash, 'hex');
  if (derived.length !== target.length) return false;
  return crypto.timingSafeEqual(derived, target);
}

export function getAdminConfigStatus(): {
  configured: boolean;
  adminUsername: string | null;
} {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return {
      configured: true,
      adminUsername: process.env.ADMIN_USERNAME?.trim() || 'admin',
    };
  }
  const row = db
    .prepare(`SELECT id, admin_username FROM admin_credentials WHERE id = 1`)
    .get() as { id: number; admin_username: string | null } | undefined;
  return {
    configured: Boolean(row),
    adminUsername: row ? row.admin_username || 'admin' : null,
  };
}

export function isAdminConfigured(): boolean {
  return getAdminConfigStatus().configured;
}

export function verifyAdminPasscode(passcode: string, username?: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const envUser = process.env.ADMIN_USERNAME?.trim().toLowerCase();
    if (envUser && username && username.trim().toLowerCase() !== envUser) {
      return false;
    }
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPass);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const row = db
    .prepare(`SELECT password_hash, salt, admin_username FROM admin_credentials WHERE id = 1`)
    .get() as { password_hash: string; salt: string; admin_username: string | null } | undefined;
  if (!row) return false;
  if (row.admin_username && username && username.trim().toLowerCase() !== row.admin_username.toLowerCase()) {
    return false;
  }
  if (row.admin_username && !username) {
    return false;
  }
  return verifyPasswordScrypt(passcode, row.password_hash, row.salt);
}

export function claimAdminBootstrap(
  passcode: string,
  username?: string
): { ok: boolean; error?: string; adminUsername?: string } {
  if (isAdminConfigured()) {
    return {
      ok: false,
      error: 'Ya existe el único usuario administrador autorizado. No se pueden crear más cuentas admin.',
    };
  }
  const cleanUser = (username || 'admin').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,64}$/.test(cleanUser)) {
    return {
      ok: false,
      error: 'Ingresa un usuario o correo administrador válido (3 a 64 caracteres).',
    };
  }
  if (!passcode || passcode.trim().length < 6) {
    return { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' };
  }
  const { hash, salt } = hashPasswordScrypt(passcode.trim());
  db.prepare(
    `INSERT INTO admin_credentials (id, admin_username, password_hash, salt, created_at) VALUES (1, ?, ?, ?, ?)`
  ).run(cleanUser, hash, salt, new Date().toISOString());
  return { ok: true, adminUsername: cleanUser };
}

export function signToken(payload: Record<string, unknown>, ttlSeconds = 60 * 60 * 12): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const auth = req.headers.authorization || '';
  const headerToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const token = headerToken || queryToken;
  const payload = token ? verifyToken(token) : null;
  if (!payload || payload.role !== 'admin') {
    return res.status(401).json({ error: 'Acceso restringido al único administrador.' });
  }
  (req as Request & { adminActor?: string }).adminActor = String(payload.sub || 'admin');
  next();
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  name: string | null;
  emailVerified: boolean;
}

export type AuthenticatedRequest = Request & {
  adminActor?: string;
  firebaseUser?: VerifiedFirebaseUser;
  accountUser?: { uid: string; email: string; name: string };
  resolvedUserId?: string;
};

let cachedProjectId: string | null = null;
function getFirebaseProjectId(): string {
  if (cachedProjectId !== null) return cachedProjectId;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId) {
        cachedProjectId = parsed.projectId;
        return cachedProjectId;
      }
    }
  } catch {
    // Fallback a variable de entorno si no existe el archivo
  }
  cachedProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || '';
  return cachedProjectId;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedCerts: { keys: Record<string, string>; expiresAt: number } | null = null;

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.keys;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    if (cachedCerts) return cachedCerts.keys;
    throw new Error('No se pudieron descargar los certificados públicos de Firebase Auth.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  const keys = (await resp.json()) as Record<string, string>;
  cachedCerts = { keys, expiresAt: now + ttlMs };
  return keys;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      return null;
    }

    let certs = await getGooglePublicCerts(false);
    let certPem = certs[header.kid];
    if (!certPem) {
      certs = await getGooglePublicCerts(true);
      certPem = certs[header.kid];
    }
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureValid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
    if (!signatureValid) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: unknown;
      iss?: unknown;
      sub?: unknown;
      exp?: unknown;
      iat?: unknown;
      auth_time?: unknown;
      email?: unknown;
      name?: unknown;
      email_verified?: unknown;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (
      typeof payload.sub !== 'string' ||
      payload.sub.length < 1 ||
      payload.sub.length > 128 ||
      !/^[a-zA-Z0-9_-]+$/.test(payload.sub)
    ) {
      return null;
    }
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      name: typeof payload.name === 'string' ? payload.name : null,
      emailVerified: payload.email_verified === true,
    };
  } catch {
    return null;
  }
}

export async function attachFirebaseUser(req: Request, res: Response, next: NextFunction) {
  const authReq = req as AuthenticatedRequest;
  const rawToken = req.headers['x-firebase-id-token'];
  const idToken = typeof rawToken === 'string' ? rawToken.trim() : '';

  if (idToken) {
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      return res.status(401).json({
        ok: false,
        error: 'Tu sesión de Google expiró o no es válida. Vuelve a iniciar sesión.',
      });
    }
    authReq.firebaseUser = verified;
    authReq.resolvedUserId = `fb_${verified.uid}`;
    return next();
  }

  const rawAccountToken = req.headers['x-account-token'];
  const acctToken = typeof rawAccountToken === 'string' ? rawAccountToken.trim() : '';
  if (acctToken) {
    const payload = verifyToken(acctToken);
    if (!payload || payload.typ !== 'customer_account' || typeof payload.uid !== 'string') {
      return res.status(401).json({
        ok: false,
        error: 'Tu sesión expiró o no es válida. Inicia sesión nuevamente.',
      });
    }
    authReq.accountUser = {
      uid: payload.uid,
      email: String(payload.email || ''),
      name: String(payload.name || 'Jugador'),
    };
    authReq.resolvedUserId = `acct_${payload.uid}`;
    return next();
  }

  authReq.resolvedUserId = getGuestUserIdFromHeader(req);
  return next();
}

export function getGuestUserIdFromHeader(req: Request): string {
  const headerId = req.headers['x-user-id'];
  if (typeof headerId === 'string') {
    const trimmed = headerId.trim();
    // Nunca permitir suplantar cuentas Google (fb_*) ni admin mediante cabecera sin firma
    if (/^usr_[a-zA-Z0-9_-]{4,60}$/.test(trimmed) || trimmed === 'usr-guest-default') {
      return trimmed;
    }
  }
  return 'usr-guest-default';
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function getOrCreateUserId(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (authReq.resolvedUserId) {
    return authReq.resolvedUserId;
  }
  return getGuestUserIdFromHeader(req);
}
