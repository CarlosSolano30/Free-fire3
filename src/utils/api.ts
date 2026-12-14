const USER_ID_STORAGE_KEY = 'booyahdrop_uid_v1';

export function getCustomerUserId(): string {
  if (typeof window === 'undefined') return 'usr-guest-ssr';
  let id = window.localStorage.getItem(USER_ID_STORAGE_KEY);
  if (!id || !/^[a-zA-Z0-9_-]{6,64}$/.test(id)) {
    const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    id = `usr_${rand}`;
    window.localStorage.setItem(USER_ID_STORAGE_KEY, id);
  }
  return id;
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
  if (options.adminToken) {
    headers.set('Authorization', `Bearer ${options.adminToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers });
  const json = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data: json };
}
