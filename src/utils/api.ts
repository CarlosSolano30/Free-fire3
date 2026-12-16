const USER_ID_STORAGE_KEY = 'booyahdrop_uid_v1';
const ACCOUNT_TOKEN_STORAGE_KEY = 'booyahdrop_acct_token_v1';

let firebaseTokenGetter: (() => Promise<string | null>) | null = null;

export function setFirebaseTokenGetter(getter: (() => Promise<string | null>) | null) {
  firebaseTokenGetter = getter;
}

export function getAccountToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACCOUNT_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAccountToken(token: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(ACCOUNT_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(ACCOUNT_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignorar si localStorage no está disponible en el visor
  }
}

export function getCustomerUserId(): string {
  if (typeof window === 'undefined') return 'usr-guest-ssr';
  try {
    let id = window.localStorage.getItem(USER_ID_STORAGE_KEY);
    if (!id || !/^usr_[a-zA-Z0-9_-]{4,60}$/.test(id)) {
      const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      id = `usr_${rand}`;
      window.localStorage.setItem(USER_ID_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return 'usr_guest_session';
  }
}

export function formatCop(amount: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(amount);
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit & { adminToken?: string | null } = {}
): Promise<{ ok: boolean; status: number; data: T }> {
  const headers = new Headers(options.headers || {});
  headers.set('X-User-Id', getCustomerUserId());

  let hasFirebaseToken = false;
  if (firebaseTokenGetter) {
    try {
      const idToken = await firebaseTokenGetter();
      if (idToken) {
        headers.set('X-Firebase-Id-Token', idToken);
        hasFirebaseToken = true;
      }
    } catch {
      // Continuar con token de cuenta o invitado si falla obtención silenciosa de Firebase
    }
  }

  if (!hasFirebaseToken) {
    const acctToken = getAccountToken();
    if (acctToken) {
      headers.set('X-Account-Token', acctToken);
    }
  }

  if (options.adminToken) {
    headers.set('Authorization', `Bearer ${options.adminToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const res = await fetch(url, { ...options, headers });
    const json = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data: json };
  } catch {
    return {
      ok: false,
      status: 0,
      data: { error: 'No se pudo conectar con el servidor. Reintenta en unos segundos.' } as T,
    };
  }
}
