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

const CURRENCY_META: Record<string, { symbol: string; locale: string; decimals: number }> = {
  COP: { symbol: '$', locale: 'es-CO', decimals: 0 },
  MXN: { symbol: 'MX$', locale: 'es-MX', decimals: 0 },
  PEN: { symbol: 'S/', locale: 'es-PE', decimals: 2 },
  CLP: { symbol: 'CLP$', locale: 'es-CL', decimals: 0 },
  ARS: { symbol: 'ARS$', locale: 'es-AR', decimals: 0 },
  USD: { symbol: 'US$', locale: 'es-EC', decimals: 2 },
  USDT: { symbol: '', locale: 'en-US', decimals: 2 },
  DOP: { symbol: 'RD$', locale: 'es-DO', decimals: 0 },
  GTQ: { symbol: 'Q', locale: 'es-GT', decimals: 0 },
  CRC: { symbol: '₡', locale: 'es-CR', decimals: 0 },
  HNL: { symbol: 'L', locale: 'es-HN', decimals: 0 },
  NIO: { symbol: 'C$', locale: 'es-NI', decimals: 0 },
  PYG: { symbol: '₲', locale: 'es-PY', decimals: 0 },
  UYU: { symbol: '$U', locale: 'es-UY', decimals: 0 },
  BOB: { symbol: 'Bs', locale: 'es-BO', decimals: 2 },
  BRL: { symbol: 'R$', locale: 'pt-BR', decimals: 2 },
};

export function formatCop(amount: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatCurrencyAmount(
  amount: number,
  currency = 'COP',
  localeOverride?: string
): string {
  const upper = (currency || 'COP').toUpperCase();
  const meta = CURRENCY_META[upper] || { symbol: upper, locale: 'es-CO', decimals: 2 };
  const locale = localeOverride || meta.locale;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  }).format(Number(amount || 0));

  if (upper === 'USDT') {
    return `${formatted} USDT`;
  }
  return `${meta.symbol} ${formatted} ${upper}`.replace(/\s+/g, ' ').trim();
}

export function formatOrderAmount(order: {
  origen?: string;
  metodo_pago?: string;
  monto_cop: number;
  monto_local?: number | null;
  monto_usdt?: number | null;
  currency?: string | null;
}): string {
  if (order.origen === 'canje') return 'Canje de Fichas';
  if (order.metodo_pago === 'binance_pay' && order.monto_usdt && order.monto_usdt > 0) {
    return `${Number(order.monto_usdt).toFixed(2)} USDT`;
  }
  const cur = (order.currency || 'COP').toUpperCase();
  const val =
    typeof order.monto_local === 'number' && order.monto_local > 0
      ? order.monto_local
      : order.monto_cop;
  return formatCurrencyAmount(val, cur);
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

    if (typeof window !== 'undefined' && res.ok && !url.startsWith('/api/auth/me')) {
      const payload = json as Record<string, unknown> | null;
      const directBalance =
        payload && typeof payload === 'object' && typeof payload.walletBalance === 'number'
          ? payload.walletBalance
          : undefined;
      const method = (options.method || 'GET').toUpperCase();
      const mutatesWallet =
        method !== 'GET' &&
        (url.startsWith('/api/dynamics/') ||
          url.startsWith('/api/vip/') ||
          url.startsWith('/api/redeem') ||
          url.startsWith('/api/orders'));

      if (directBalance !== undefined || mutatesWallet) {
        window.dispatchEvent(
          new CustomEvent('booyahdrop:wallet-updated', {
            detail: { walletBalance: directBalance },
          })
        );
      }
    }

    return { ok: res.ok, status: res.status, data: json };
  } catch {
    return {
      ok: false,
      status: 0,
      data: { error: 'No se pudo conectar con el servidor. Reintenta en unos segundos.' } as T,
    };
  }
}
