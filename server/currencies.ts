import { db, getUsdCopRate } from './db.ts';

export interface LatamCountryConfig {
  code: string;
  name: string;
  currency: string;
  symbol: string;
  locale: string;
  defaultRatePerUsd: number;
  roundingStep: number;
  decimals: number;
  supportsBreb: boolean;
}

export const LATAM_COUNTRIES: LatamCountryConfig[] = [
  {
    code: 'CO',
    name: 'Colombia',
    currency: 'COP',
    symbol: '$',
    locale: 'es-CO',
    defaultRatePerUsd: 3500,
    roundingStep: 100,
    decimals: 0,
    supportsBreb: true,
  },
  {
    code: 'MX',
    name: 'México',
    currency: 'MXN',
    symbol: 'MX$',
    locale: 'es-MX',
    defaultRatePerUsd: 20.2,
    roundingStep: 1,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'PE',
    name: 'Perú',
    currency: 'PEN',
    symbol: 'S/',
    locale: 'es-PE',
    defaultRatePerUsd: 3.75,
    roundingStep: 0.5,
    decimals: 2,
    supportsBreb: false,
  },
  {
    code: 'CL',
    name: 'Chile',
    currency: 'CLP',
    symbol: 'CLP$',
    locale: 'es-CL',
    defaultRatePerUsd: 960,
    roundingStep: 100,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'AR',
    name: 'Argentina',
    currency: 'ARS',
    symbol: 'ARS$',
    locale: 'es-AR',
    defaultRatePerUsd: 1150,
    roundingStep: 50,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'EC',
    name: 'Ecuador',
    currency: 'USD',
    symbol: 'US$',
    locale: 'es-EC',
    defaultRatePerUsd: 1,
    roundingStep: 0.05,
    decimals: 2,
    supportsBreb: false,
  },
  {
    code: 'PA',
    name: 'Panamá',
    currency: 'USD',
    symbol: 'US$',
    locale: 'es-PA',
    defaultRatePerUsd: 1,
    roundingStep: 0.05,
    decimals: 2,
    supportsBreb: false,
  },
  {
    code: 'SV',
    name: 'El Salvador',
    currency: 'USD',
    symbol: 'US$',
    locale: 'es-SV',
    defaultRatePerUsd: 1,
    roundingStep: 0.05,
    decimals: 2,
    supportsBreb: false,
  },
  {
    code: 'VE',
    name: 'Venezuela',
    currency: 'USD',
    symbol: 'US$',
    locale: 'es-VE',
    defaultRatePerUsd: 1,
    roundingStep: 0.05,
    decimals: 2,
    supportsBreb: false,
  },
  {
    code: 'DO',
    name: 'Rep. Dominicana',
    currency: 'DOP',
    symbol: 'RD$',
    locale: 'es-DO',
    defaultRatePerUsd: 62,
    roundingStep: 5,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'GT',
    name: 'Guatemala',
    currency: 'GTQ',
    symbol: 'Q',
    locale: 'es-GT',
    defaultRatePerUsd: 7.75,
    roundingStep: 1,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'CR',
    name: 'Costa Rica',
    currency: 'CRC',
    symbol: '₡',
    locale: 'es-CR',
    defaultRatePerUsd: 515,
    roundingStep: 50,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'HN',
    name: 'Honduras',
    currency: 'HNL',
    symbol: 'L',
    locale: 'es-HN',
    defaultRatePerUsd: 25.4,
    roundingStep: 1,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'NI',
    name: 'Nicaragua',
    currency: 'NIO',
    symbol: 'C$',
    locale: 'es-NI',
    defaultRatePerUsd: 36.8,
    roundingStep: 1,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'PY',
    name: 'Paraguay',
    currency: 'PYG',
    symbol: '₲',
    locale: 'es-PY',
    defaultRatePerUsd: 7850,
    roundingStep: 500,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'UY',
    name: 'Uruguay',
    currency: 'UYU',
    symbol: '$U',
    locale: 'es-UY',
    defaultRatePerUsd: 42.5,
    roundingStep: 5,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'BO',
    name: 'Bolivia',
    currency: 'BOB',
    symbol: 'Bs',
    locale: 'es-BO',
    defaultRatePerUsd: 6.96,
    roundingStep: 0.5,
    decimals: 2,
    supportsBreb: false,
  },
  {
    code: 'BR',
    name: 'Brasil',
    currency: 'BRL',
    symbol: 'R$',
    locale: 'pt-BR',
    defaultRatePerUsd: 5.85,
    roundingStep: 0.5,
    decimals: 2,
    supportsBreb: false,
  },
];

const COUNTRY_BY_CODE = new Map(LATAM_COUNTRIES.map((c) => [c.code, c]));
const COUNTRY_BY_CURRENCY = new Map<string, LatamCountryConfig>();
for (const c of LATAM_COUNTRIES) {
  if (!COUNTRY_BY_CURRENCY.has(c.currency)) {
    COUNTRY_BY_CURRENCY.set(c.currency, c);
  }
}

export function getCountryConfig(countryCode?: string | null, currencyCode?: string | null): LatamCountryConfig {
  const cleanCountry = String(countryCode || '').trim().toUpperCase();
  if (cleanCountry && COUNTRY_BY_CODE.has(cleanCountry)) {
    return COUNTRY_BY_CODE.get(cleanCountry)!;
  }
  const cleanCurrency = String(currencyCode || '').trim().toUpperCase();
  if (cleanCurrency && COUNTRY_BY_CURRENCY.has(cleanCurrency)) {
    return COUNTRY_BY_CURRENCY.get(cleanCurrency)!;
  }
  return LATAM_COUNTRIES[0];
}

function readJsonSetting(key: string): Record<string, number> {
  try {
    const row = db.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    if (!row?.value) return {};
    const parsed = JSON.parse(row.value) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) {
        clean[k.toUpperCase()] = n;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function getFxRatesSnapshot(): {
  rates: Record<string, number>;
  overrides: Record<string, number>;
  updatedAt: string | null;
} {
  const copRate = getUsdCopRate();
  const cached = readJsonSetting('fx_rates_cache_json');
  const overrides = readJsonSetting('fx_rates_overrides_json');
  const updatedRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'fx_rates_updated_at'`)
    .get() as { value: string } | undefined;

  const rates: Record<string, number> = { USD: 1, COP: copRate };
  for (const country of LATAM_COUNTRIES) {
    if (country.currency === 'COP') {
      rates.COP = overrides.COP || copRate;
    } else if (country.currency === 'USD') {
      rates.USD = 1;
    } else {
      rates[country.currency] =
        overrides[country.currency] || cached[country.currency] || country.defaultRatePerUsd;
    }
  }

  return {
    rates,
    overrides,
    updatedAt: updatedRow?.value || null,
  };
}

export function saveFxRateOverrides(overrides: Record<string, number>): void {
  const now = new Date().toISOString();
  const clean: Record<string, number> = {};
  for (const [cur, val] of Object.entries(overrides)) {
    const upper = cur.trim().toUpperCase();
    const num = Number(val);
    if (/^[A-Z]{3}$/.test(upper) && upper !== 'USD' && Number.isFinite(num) && num > 0) {
      clean[upper] = Number(num.toFixed(4));
    }
  }
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('fx_rates_overrides_json', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(JSON.stringify(clean), now);
}

let lastFxFetchAttemptMs = 0;

export async function refreshFxRatesFromWeb(force = false): Promise<{
  ok: boolean;
  rates: Record<string, number>;
  updatedAt: string | null;
  source: string;
}> {
  const snapshot = getFxRatesSnapshot();
  const nowMs = Date.now();
  const lastUpdatedMs = snapshot.updatedAt ? new Date(snapshot.updatedAt).getTime() : 0;

  if (!force && lastUpdatedMs > 0 && nowMs - lastUpdatedMs < 6 * 60 * 60 * 1000) {
    return {
      ok: true,
      rates: snapshot.rates,
      updatedAt: snapshot.updatedAt,
      source: 'cache',
    };
  }

  if (!force && nowMs - lastFxFetchAttemptMs < 15 * 60 * 1000) {
    return {
      ok: true,
      rates: snapshot.rates,
      updatedAt: snapshot.updatedAt,
      source: 'fallback_throttle',
    };
  }

  lastFxFetchAttemptMs = nowMs;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!resp.ok) {
      return {
        ok: false,
        rates: snapshot.rates,
        updatedAt: snapshot.updatedAt,
        source: 'fallback_http',
      };
    }

    const data = (await resp.json()) as {
      result?: string;
      rates?: Record<string, number>;
    };

    if (!data?.rates || typeof data.rates !== 'object') {
      return {
        ok: false,
        rates: snapshot.rates,
        updatedAt: snapshot.updatedAt,
        source: 'fallback_invalid',
      };
    }

    const nextCache: Record<string, number> = {};
    for (const country of LATAM_COUNTRIES) {
      if (country.currency === 'USD' || country.currency === 'COP') continue;
      const liveVal = Number(data.rates[country.currency]);
      if (Number.isFinite(liveVal) && liveVal > 0) {
        nextCache[country.currency] = Number(liveVal.toFixed(4));
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('fx_rates_cache_json', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(JSON.stringify(nextCache), nowIso);

    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('fx_rates_updated_at', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(nowIso, nowIso);

    const updated = getFxRatesSnapshot();
    return {
      ok: true,
      rates: updated.rates,
      updatedAt: updated.updatedAt,
      source: 'open.er-api.com',
    };
  } catch {
    return {
      ok: false,
      rates: snapshot.rates,
      updatedAt: snapshot.updatedAt,
      source: 'fallback_network',
    };
  }
}

export function roundLocalCurrency(value: number, step: number, decimals: number): number {
  if (!Number.isFinite(value) || value <= 0) return step;
  const rounded = Math.ceil(value / step) * step;
  return Number(rounded.toFixed(decimals));
}

/**
 * Calcula el precio en cualquier moneda LATAM aplicando exactamente la misma lógica
 * comercial y de ganancia que en Colombia (margen efectivo sobre costo USDT >= 12%).
 */
export function calculateLocalPriceFromCop(params: {
  precioVentaCop: number;
  costoUsdt: number;
  usdCopRate: number;
  country: LatamCountryConfig;
  fxRate: number;
}): {
  precioLocal: number;
  precioUsdt: number;
  currency: string;
  fxRate: number;
} {
  const safeCopRate = Math.max(100, params.usdCopRate || 3500);
  const safeFx = params.country.currency === 'USD' ? 1 : Math.max(0.01, params.fxRate || params.country.defaultRatePerUsd);

  // Precio USD equivalente en Colombia (respeta paquetes curados como 110D a 3.200 COP y margen base 16%)
  const baseUsdSell = params.precioVentaCop / safeCopRate;
  const minMarginUsd = params.costoUsdt > 0 ? params.costoUsdt * 1.12 : baseUsdSell;
  const effectiveUsdSell = Math.max(baseUsdSell, minMarginUsd);
  const precioUsdt = Number(Math.max(0.1, Math.ceil(effectiveUsdSell * 100) / 100).toFixed(2));

  if (params.country.currency === 'COP') {
    return {
      precioLocal: params.precioVentaCop,
      precioUsdt,
      currency: 'COP',
      fxRate: safeCopRate,
    };
  }

  let local = roundLocalCurrency(
    effectiveUsdSell * safeFx,
    params.country.roundingStep,
    params.country.decimals
  );

  // Garantizar que el redondeo nunca baje el margen del 12% frente al costo USDT
  if (params.costoUsdt > 0 && local / safeFx < minMarginUsd) {
    local = Number((local + params.country.roundingStep).toFixed(params.country.decimals));
  }

  return {
    precioLocal: local,
    precioUsdt,
    currency: params.country.currency,
    fxRate: safeFx,
  };
}

export function formatLocalMoney(amount: number, currency: string, locale?: string): string {
  const upper = (currency || 'COP').toUpperCase();
  const cfg = getCountryConfig(null, upper);
  const usedLocale = locale || cfg.locale || 'es-CO';
  const decimals = cfg.decimals;
  const formatted = new Intl.NumberFormat(usedLocale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
  return `${cfg.symbol} ${formatted} ${upper}`.replace(/\s+/g, ' ').trim();
}
