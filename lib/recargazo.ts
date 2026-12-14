/**
 * lib/recargazo.ts
 * ÚNICO módulo autorizado para comunicarse con la API de Recargazo (https://recargazo.com/api/v1).
 * Ninguna otra parte del proyecto debe llamar a Recargazo directamente.
 *
 * Autenticación verificada en Fase 1:
 *   - `Authorization: Bearer <RECARGAZO_API_KEY>` -> 200 OK
 *   - `X-API-Key` -> 401 {"error":{"code":"unauthorized","message":"Falta la clave de API o no es válida. Envíala en la cabecera Authorization: Bearer <tu clave>."}}
 */

const RECARGAZO_BASE_URL = 'https://recargazo.com/api/v1';

// ID de producto verificado para Free Fire (LATAM) en Recargazo
export const RECARGAZO_FREE_FIRE_PRODUCT_ID = '997dfcae-e36b-41c8-b57f-1449120e278c';
export const RECARGAZO_FREE_FIRE_2_PRODUCT_ID = '4daacfb4-c128-45bd-93b1-cee3c1b55722';

export interface RecargazoRawCall {
  endpoint: string;
  method: string;
  requestPayload: unknown;
  responsePayload: unknown;
  httpStatus: number;
}

export interface RecargazoBalance {
  balance: number;
  balanceRaw: string;
  currency: 'USDT' | string;
}

export interface RecargazoOffer {
  id: string; // offer_id (UUID) utilizado como sku_proveedor en createOrder
  name: string;
  price: string; // USDT decimal string e.g. "0.75"
  in_stock: boolean;
  stock: number | null;
  min_quantity: number;
  max_quantity: number;
}

export interface RecargazoProductSummary {
  id: string;
  slug: string;
  name: string;
  type: string;
  region: string | null;
  platform: string | null;
  image_url: string | null;
  from_price: string;
  currency: string;
}

export interface RecargazoProductDetail extends RecargazoProductSummary {
  fields: Array<{ key: string; label: string; type: string }>;
  validates_player: boolean;
  offers: RecargazoOffer[];
}

export interface RecargazoPlayerValidation {
  status: 'valid' | 'invalid';
  player_id: string;
  player_name: string | null;
  region: string | null;
}

export interface RecargazoOrderData {
  id: string;
  test: boolean;
  reference: string | null;
  source: string;
  status: 'completed' | 'pending' | 'processing' | 'failed' | string;
  type: string;
  product: string;
  offer: string;
  quantity: number;
  unit_price: string;
  total: string;
  currency: string;
  fields: Record<string, string>;
  player_name: string | null;
  codes: string[];
  fail_reason: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface RecargazoResult<T> {
  ok: boolean;
  data: T | null;
  httpStatus: number;
  error?: { code: string; message: string } | null;
  rawCall: RecargazoRawCall;
}

function getApiKey(): string | null {
  if (typeof process !== 'undefined' && process.env && process.env.RECARGAZO_API_KEY) {
    const trimmed = process.env.RECARGAZO_API_KEY.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export function isRecargazoConfigured(): boolean {
  return getApiKey() !== null;
}

async function recargazoFetch<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<RecargazoResult<T>> {
  const apiKey = getApiKey();
  const method = options.method || 'GET';
  const url = `${RECARGAZO_BASE_URL}${path}`;

  if (!apiKey) {
    return {
      ok: false,
      data: null,
      httpStatus: 0,
      error: {
        code: 'missing_api_key',
        message: 'RECARGAZO_API_KEY no está configurada en las variables de entorno del servidor.',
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
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(15000),
    });

    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = { rawText: text.slice(0, 500) };
    }

    const rawCall: RecargazoRawCall = {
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
      return {
        ok: false,
        data: null,
        httpStatus: res.status,
        error: {
          code: errObj?.code || `http_${res.status}`,
          message: errObj?.message || `Recargazo respondió con estado ${res.status}`,
        },
        rawCall,
      };
    }

    const data = parsed && 'data' in parsed ? (parsed.data as T) : (parsed as T);
    return {
      ok: true,
      data,
      httpStatus: res.status,
      error: null,
      rawCall,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error de red consultando Recargazo';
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

/**
 * GET /api/v1/balance
 * Devuelve el saldo actual en Recargazo (en USDT). Si falla o no hay llave, devuelve null.
 */
export async function getBalance(): Promise<RecargazoBalance | null> {
  const res = await recargazoFetch<{ balance: string; currency: string }>('/balance');
  if (!res.ok || !res.data) return null;
  return {
    balance: Number.parseFloat(res.data.balance) || 0,
    balanceRaw: res.data.balance,
    currency: res.data.currency || 'USDT',
  };
}

/**
 * GET /api/v1/products y GET /api/v1/products/{id}
 * Lista los productos de Free Fire (LATAM) con sus ofertas y precios reales en USDT.
 */
export async function getProducts(
  productId: string = RECARGAZO_FREE_FIRE_PRODUCT_ID
): Promise<RecargazoProductDetail | null> {
  const res = await recargazoFetch<RecargazoProductDetail>(`/products/${encodeURIComponent(productId)}`);
  if (!res.ok || !res.data) return null;
  return res.data;
}

/**
 * GET /api/v1/products (catálogo completo resumido)
 */
export async function getAllCatalogProducts(): Promise<RecargazoProductSummary[] | null> {
  const res = await recargazoFetch<RecargazoProductSummary[]>('/products');
  if (!res.ok || !res.data) return null;
  return res.data;
}

/**
 * POST /api/v1/products/{productId}/validate
 * Valida un ID de jugador Free Fire y retorna su nick verificado (`player_name`).
 */
export async function getPlayerDetailed(
  playerId: string,
  productId: string = RECARGAZO_FREE_FIRE_PRODUCT_ID
): Promise<RecargazoResult<RecargazoPlayerValidation>> {
  const cleanId = playerId.replace(/\D+/g, '').trim();
  if (!cleanId) {
    return {
      ok: false,
      data: null,
      httpStatus: 400,
      error: { code: 'invalid_player_id', message: 'ID de jugador vacío.' },
      rawCall: {
        endpoint: `/products/${productId}/validate`,
        method: 'POST',
        requestPayload: { fields: { player_id: '' } },
        responsePayload: null,
        httpStatus: 400,
      },
    };
  }

  const res = await recargazoFetch<{
    status: 'valid' | 'invalid';
    player_name: string | null;
    region: string | null;
  }>(`/products/${encodeURIComponent(productId)}/validate`, {
    method: 'POST',
    body: {
      fields: {
        player_id: cleanId,
      },
    },
  });

  if (!res.ok || !res.data) {
    return {
      ok: false,
      data: null,
      httpStatus: res.httpStatus,
      error: res.error || { code: 'provider_error', message: 'Error consultando proveedor.' },
      rawCall: res.rawCall,
    };
  }

  return {
    ok: true,
    data: {
      status: res.data.status,
      player_id: cleanId,
      player_name: res.data.player_name,
      region: res.data.region,
    },
    httpStatus: res.httpStatus,
    error: null,
    rawCall: res.rawCall,
  };
}

export async function getPlayer(
  playerId: string,
  productId: string = RECARGAZO_FREE_FIRE_PRODUCT_ID
): Promise<RecargazoPlayerValidation | null> {
  const res = await getPlayerDetailed(playerId, productId);
  return res.ok ? res.data : null;
}

/**
 * POST /api/v1/orders
 * Crea una orden de entrega en Recargazo.
 * Nota: `reference` garantiza idempotencia del lado del proveedor (un `reference` repetido devuelve 200 con la misma orden).
 * TODO: Confirmar en producción con saldo positivo qué códigos de error específicos retorna cuando el saldo USDT es insuficiente (402 vs 422) o cuando un paquete entra en mantenimiento temporal.
 */
export async function createOrder(
  sku: string,
  playerId: string,
  orderRef: string,
  options: { test?: boolean; quantity?: number } = {}
): Promise<RecargazoResult<RecargazoOrderData>> {
  const useTestMode =
    options.test !== undefined
      ? options.test
      : process.env.RECARGAZO_TEST_MODE !== 'false';

  return recargazoFetch<RecargazoOrderData>('/orders', {
    method: 'POST',
    body: {
      offer_id: sku,
      fields: {
        player_id: playerId.trim(),
      },
      reference: orderRef,
      quantity: options.quantity ?? 1,
      test: useTestMode,
    },
  });
}

/**
 * GET /api/v1/orders/{providerOrderId}
 * Consulta el estado de una orden existente en Recargazo.
 * TODO: Verificar si Recargazo soporta webhooks salientes de actualización de estado para órdenes que inicien en `pending` o `processing` (por ahora se consulta vía polling con `getOrder`).
 */
export async function getOrder(providerOrderId: string): Promise<RecargazoOrderData | null> {
  if (!providerOrderId) return null;
  const res = await recargazoFetch<RecargazoOrderData>(`/orders/${encodeURIComponent(providerOrderId)}`);
  if (!res.ok || !res.data) return null;
  return res.data;
}
