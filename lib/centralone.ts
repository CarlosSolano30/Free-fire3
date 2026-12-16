/**
 * lib/centralone.ts
 * Módulo dedicado para comunicarse con la API de Central One Global (https://portal.centraloneglobal.com/api/v1).
 * Nunca se expone la llave de API al cliente.
 */

const DEFAULT_CENTRALONE_BASE_URL = 'https://portal.centraloneglobal.com/api/v1';

export interface CentralOneRawCall {
  endpoint: string;
  method: string;
  requestPayload: unknown;
  responsePayload: unknown;
  httpStatus: number;
}

export interface CentralOneBalance {
  currency: string;
  availableBalance: number;
  availableBalanceRaw: string;
  heldBalanceRaw: string;
  totalBalanceRaw: string;
}

export interface CentralOneCatalogItem {
  product_id: string;
  sku: string;
  name: string;
  display_name?: string;
  category: string;
  product_type: string;
  market?: string;
  region?: string;
  currency: string;
  reseller_price: string;
  status: string;
  product_family_id?: string;
  product_family_name?: string;
  requires_target: boolean;
  target_fields?: unknown;
  target_schema?: unknown;
  in_stock: boolean;
  available_stock: number | null;
}

export interface CentralOneOrderResponse {
  id?: string;
  order_id?: string;
  status?: string;
  total?: string;
  currency?: string;
  items?: Array<{
    id?: string;
    catalog_item_id?: string;
    sku?: string;
    name?: string;
    quantity?: number;
    status?: string;
    codes?: unknown;
    pins?: unknown;
    vouchers?: unknown;
    code?: unknown;
    pin?: unknown;
    serial?: unknown;
    voucher_code?: unknown;
    fulfillment?: Record<string, unknown>;
    delivery?: Record<string, unknown>;
    [key: string]: unknown;
  }>;
  codes?: unknown;
  pins?: unknown;
  vouchers?: unknown;
  created_at?: string;
  [key: string]: unknown;
}

export interface CentralOneResult<T> {
  ok: boolean;
  data: T | null;
  httpStatus: number;
  error?: { code: string; message: string } | null;
  rawCall: CentralOneRawCall;
}

let customKeyResolver: (() => string | null) | null = null;

export function registerCentralOneKeyProvider(fn: () => string | null): void {
  customKeyResolver = fn;
}

function getBaseUrl(): string {
  if (typeof process !== 'undefined' && process.env?.CENTRALONE_BASE_URL) {
    return process.env.CENTRALONE_BASE_URL.replace(/\/+$/, '');
  }
  return DEFAULT_CENTRALONE_BASE_URL;
}

function resolveApiKey(overrideKey?: string | null): string | null {
  if (typeof overrideKey === 'string' && overrideKey.trim().length > 0) {
    return overrideKey.trim();
  }
  if (typeof process !== 'undefined' && process.env?.CENTRALONE_API_KEY) {
    const trimmed = process.env.CENTRALONE_API_KEY.trim();
    if (trimmed.length > 0) return trimmed;
  }
  if (customKeyResolver) {
    const resolved = customKeyResolver();
    if (resolved && resolved.trim().length > 0) return resolved.trim();
  }
  return null;
}

export function isCentralOneConfigured(): boolean {
  return resolveApiKey() !== null;
}

async function centralOneFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    headers?: Record<string, string>;
    overrideApiKey?: string | null;
    timeoutMs?: number;
  } = {}
): Promise<CentralOneResult<T>> {
  const apiKey = resolveApiKey(options.overrideApiKey);
  const method = options.method || 'GET';
  const url = `${getBaseUrl()}${path}`;

  if (!apiKey) {
    return {
      ok: false,
      data: null,
      httpStatus: 0,
      error: {
        code: 'missing_api_key',
        message: 'CENTRALONE_API_KEY no está configurada en el servidor.',
      },
      rawCall: {
        endpoint: path,
        method,
        requestPayload: options.body ?? null,
        responsePayload: { error: 'missing_api_key' },
        httpStatus: 0,
      },
    };
  }

  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs ?? 20000),
    });

    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = { rawText: text.slice(0, 500) };
    }

    const rawCall: CentralOneRawCall = {
      endpoint: path,
      method,
      requestPayload: options.body ?? null,
      responsePayload: parsed,
      httpStatus: res.status,
    };

    if (!res.ok) {
      const errObj =
        parsed && typeof parsed.error === 'object' && parsed.error !== null
          ? (parsed.error as { code?: string; message?: string })
          : null;
      const msgFromFields =
        errObj?.message ||
        (typeof parsed?.message === 'string' ? parsed.message : null) ||
        (typeof parsed?.detail === 'string' ? parsed.detail : null) ||
        (typeof parsed?.error === 'string' ? parsed.error : null);
      const codeFromFields =
        errObj?.code ||
        (typeof parsed?.code === 'string' ? parsed.code : null) ||
        (typeof parsed?.error === 'string' ? parsed.error : null) ||
        `http_${res.status}`;

      return {
        ok: false,
        data: null,
        httpStatus: res.status,
        error: {
          code: codeFromFields,
          message: msgFromFields || `Central One respondió con estado ${res.status}`,
        },
        rawCall,
      };
    }

    const data = (parsed && 'data' in parsed ? parsed.data : parsed) as T;
    return {
      ok: true,
      data,
      httpStatus: res.status,
      error: null,
      rawCall,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error de red consultando Central One Global';
    return {
      ok: false,
      data: null,
      httpStatus: 0,
      error: { code: 'network_error', message },
      rawCall: {
        endpoint: path,
        method,
        requestPayload: options.body ?? null,
        responsePayload: { error: message },
        httpStatus: 0,
      },
    };
  }
}

export async function getCentralOneBalance(overrideApiKey?: string | null): Promise<CentralOneBalance | null> {
  const res = await centralOneFetch<{
    currency?: string;
    available_balance?: string;
    held_balance?: string;
    total_balance?: string;
  }>('/balance', { overrideApiKey });

  if (!res.ok || !res.data) return null;

  return {
    currency: res.data.currency || 'USD',
    availableBalance: Number.parseFloat(res.data.available_balance || '0') || 0,
    availableBalanceRaw: res.data.available_balance || '0.0000',
    heldBalanceRaw: res.data.held_balance || '0.0000',
    totalBalanceRaw: res.data.total_balance || '0.0000',
  };
}

export async function testCentralOneBalance(overrideApiKey?: string | null): Promise<CentralOneResult<CentralOneBalance>> {
  const res = await centralOneFetch<{
    currency?: string;
    available_balance?: string;
    held_balance?: string;
    total_balance?: string;
  }>('/balance', { overrideApiKey });

  if (!res.ok || !res.data) {
    return {
      ok: false,
      data: null,
      httpStatus: res.httpStatus,
      error: res.error,
      rawCall: res.rawCall,
    };
  }

  return {
    ok: true,
    data: {
      currency: res.data.currency || 'USD',
      availableBalance: Number.parseFloat(res.data.available_balance || '0') || 0,
      availableBalanceRaw: res.data.available_balance || '0.0000',
      heldBalanceRaw: res.data.held_balance || '0.0000',
      totalBalanceRaw: res.data.total_balance || '0.0000',
    },
    httpStatus: res.httpStatus,
    error: null,
    rawCall: res.rawCall,
  };
}

export async function getCentralOneCatalog(
  overrideApiKey?: string | null
): Promise<CentralOneCatalogItem[] | null> {
  const res = await centralOneFetch<{ items?: CentralOneCatalogItem[] } | CentralOneCatalogItem[]>(
    '/catalog',
    { overrideApiKey, timeoutMs: 35000 }
  );
  if (!res.ok || !res.data) return null;
  if (Array.isArray(res.data)) return res.data;
  if (Array.isArray(res.data.items)) return res.data.items;
  return null;
}

export async function createCentralOneOrder(params: {
  catalogItemId: string;
  quantity?: number;
  playerId?: string | null;
  targetPayload?: Record<string, string> | null;
  requiresTarget?: boolean;
  idempotencyKey: string;
}): Promise<CentralOneResult<CentralOneOrderResponse>> {
  const itemPayload: {
    catalog_item_id: string;
    quantity: number;
    target_payload?: Record<string, string>;
  } = {
    catalog_item_id: params.catalogItemId,
    quantity: params.quantity ?? 1,
  };

  if (params.requiresTarget) {
    const cleanedPayload: Record<string, string> = {};
    if (params.targetPayload && typeof params.targetPayload === 'object') {
      for (const [k, v] of Object.entries(params.targetPayload)) {
        const key = String(k || '').trim();
        const val = typeof v === 'string' ? v.trim() : String(v ?? '').trim();
        if (key && val) {
          cleanedPayload[key] = val;
        }
      }
    }

    if (Object.keys(cleanedPayload).length > 0) {
      itemPayload.target_payload = cleanedPayload;
    } else if (params.playerId && params.playerId.trim()) {
      itemPayload.target_payload = { player_id: params.playerId.trim() };
    }
  }

  return centralOneFetch<CentralOneOrderResponse>('/orders', {
    method: 'POST',
    headers: {
      'Idempotency-Key': params.idempotencyKey,
    },
    body: {
      items: [itemPayload],
    },
  });
}

export async function getCentralOneOrder(
  providerOrderId: string
): Promise<CentralOneOrderResponse | null> {
  if (!providerOrderId) return null;
  const res = await centralOneFetch<CentralOneOrderResponse>(
    `/orders/${encodeURIComponent(providerOrderId)}`
  );
  if (!res.ok || !res.data) return null;
  return res.data;
}

/**
 * Extrae de forma segura códigos, PINs o vouchers de una respuesta de orden Central One Global.
 */
export function extractCentralOneCodes(orderPayload: CentralOneOrderResponse | null | undefined): string[] {
  if (!orderPayload || typeof orderPayload !== 'object') return [];
  const collected = new Set<string>();

  const pushEntry = (val: unknown) => {
    if (!val) return;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) collected.add(trimmed);
      return;
    }
    if (Array.isArray(val)) {
      for (const entry of val) pushEntry(entry);
      return;
    }
    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const codeCandidate =
        obj.code || obj.pin || obj.voucher_code || obj.voucher || obj.token || obj.serial || obj.key;
      if (typeof codeCandidate === 'string' && codeCandidate.trim()) {
        const serialPart =
          typeof obj.serial === 'string' && obj.serial.trim() && obj.serial.trim() !== codeCandidate.trim()
            ? ` (Serial: ${obj.serial.trim()})`
            : '';
        collected.add(`${codeCandidate.trim()}${serialPart}`);
      }
    }
  };

  pushEntry(orderPayload.codes);
  pushEntry(orderPayload.pins);
  pushEntry(orderPayload.vouchers);

  if (Array.isArray(orderPayload.items)) {
    for (const item of orderPayload.items) {
      if (!item || typeof item !== 'object') continue;
      pushEntry(item.codes);
      pushEntry(item.pins);
      pushEntry(item.vouchers);
      pushEntry(item.code);
      pushEntry(item.pin);
      pushEntry(item.voucher_code);
      if (item.fulfillment && typeof item.fulfillment === 'object') {
        pushEntry((item.fulfillment as Record<string, unknown>).codes);
        pushEntry((item.fulfillment as Record<string, unknown>).pins);
        pushEntry((item.fulfillment as Record<string, unknown>).vouchers);
      }
      if (item.delivery && typeof item.delivery === 'object') {
        pushEntry((item.delivery as Record<string, unknown>).codes);
        pushEntry((item.delivery as Record<string, unknown>).pins);
        pushEntry((item.delivery as Record<string, unknown>).vouchers);
      }
    }
  }

  return Array.from(collected);
}
