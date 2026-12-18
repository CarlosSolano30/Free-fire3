import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { getSessionSecret } from './auth.ts';
import { db } from './db.ts';
import type { OrderRow } from './orchestrator.ts';

export type GatewayProvider = 'wompi' | 'bold';
export type CardGatewayProvider = 'auto' | 'stripe' | 'wompi' | 'mercadopago';

function readAppSetting(key: string): string {
  try {
    const row = db.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return String(row?.value || '').trim();
  } catch {
    return '';
  }
}

export interface GatewaySessionPayload {
  provider: GatewayProvider;
  paymentId: string;
  qrDataUrl: string;
  brebDeepLink: string;
  sandboxSignature: string;
  sandboxMode: boolean;
  expiresAt: string;
}

export async function createModoAGatewaySession(
  order: OrderRow,
  provider: GatewayProvider
): Promise<GatewaySessionPayload> {
  const paymentId = `${provider.toUpperCase()}-SBX-${order.order_ref}`;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const brebKey = readAppSetting('breb_key') || process.env.BREB_KEY || '@CSO881';
  const brebDeepLink = `breb://pay?key=${encodeURIComponent(brebKey)}&amount=${order.monto_cop}&ref=${order.order_ref}&provider=${provider}`;

  const qrDataUrl = await QRCode.toDataURL(brebDeepLink, {
    width: 280,
    margin: 2,
    color: {
      dark: '#090B10',
      light: '#FFFFFF',
    },
  });

  const sandboxSignature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${order.order_ref}:${order.monto_cop}:COP:${paymentId}`)
    .digest('hex');

  const isRealSandboxKeyPresent =
    provider === 'wompi'
      ? Boolean(process.env.WOMPI_PUBLIC_KEY?.trim())
      : Boolean(process.env.BOLD_API_KEY?.trim());

  return {
    provider,
    paymentId,
    qrDataUrl,
    brebDeepLink,
    sandboxSignature,
    sandboxMode: !isRealSandboxKeyPresent,
    expiresAt,
  };
}

export async function generateStaticBrebQr(amountCop: number, orderRef: string, overrideKey?: string): Promise<string> {
  const brebKey = overrideKey || readAppSetting('breb_key') || process.env.BREB_KEY || '@CSO881';
  const payload = `BREB|KEY:${brebKey}|AMOUNT:${amountCop}|CUR:COP|REF:${orderRef}`;
  return QRCode.toDataURL(payload, {
    width: 280,
    margin: 2,
    color: {
      dark: '#090B10',
      light: '#FFFFFF',
    },
  });
}

export function verifyGatewayWebhook(params: {
  provider: GatewayProvider;
  orderRef: string;
  amountCop: number;
  currency: string;
  paymentId: string;
  signature: string;
  timestamp?: string;
}): { valid: boolean; reason?: string } {
  if (params.currency !== 'COP') {
    return { valid: false, reason: 'Moneda inválida: solo se acepta COP.' };
  }

  if (params.provider === 'wompi' && process.env.WOMPI_EVENTS_SECRET?.trim()) {
    const raw = `${params.paymentId}APPROVED${params.amountCop * 100}${params.timestamp || ''}${process.env.WOMPI_EVENTS_SECRET.trim()}`;
    const expected = crypto.createHash('sha256').update(raw).digest('hex');
    if (expected === params.signature) return { valid: true };
  }

  if (params.provider === 'bold' && process.env.BOLD_WEBHOOK_SECRET?.trim()) {
    const expected = crypto
      .createHmac('sha256', process.env.BOLD_WEBHOOK_SECRET.trim())
      .update(`${params.orderRef}:${params.amountCop}:${params.paymentId}`)
      .digest('hex');
    if (expected === params.signature) return { valid: true };
  }

  const sandboxExpected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${params.orderRef}:${params.amountCop}:COP:${params.paymentId}`)
    .digest('hex');

  const a = Buffer.from(params.signature || '');
  const b = Buffer.from(sandboxExpected);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    return { valid: true };
  }

  return { valid: false, reason: 'Firma de webhook inválida.' };
}

/* ============================================================================
 * BINANCE PAY & USDT (Internacional - Todos los países)
 * ========================================================================== */

export function getBinanceConfig() {
  const apiKey = process.env.BINANCE_PAY_API_KEY?.trim() || readAppSetting('binance_pay_api_key');
  const apiSecret = process.env.BINANCE_PAY_SECRET?.trim() || readAppSetting('binance_pay_secret');
  const payId = readAppSetting('binance_pay_id') || process.env.BINANCE_PAY_ID?.trim() || '';
  const accountName =
    readAppSetting('binance_account_name') || process.env.BINANCE_ACCOUNT_NAME?.trim() || 'BooyahDrop';
  const usdtTrc20 = readAppSetting('binance_usdt_trc20') || process.env.BINANCE_USDT_TRC20?.trim() || '';
  const usdtBep20 = readAppSetting('binance_usdt_bep20') || process.env.BINANCE_USDT_BEP20?.trim() || '';

  return {
    apiConfigured: Boolean(apiKey && apiSecret),
    manualConfigured: Boolean(payId || usdtTrc20 || usdtBep20),
    apiKey,
    apiSecret,
    payId,
    accountName,
    usdtTrc20,
    usdtBep20,
  };
}

export function getBinancePublicStatus() {
  const cfg = getBinanceConfig();
  return {
    enabled: cfg.apiConfigured || cfg.manualConfigured,
    apiConfigured: cfg.apiConfigured,
    manualConfigured: cfg.manualConfigured,
    payId: cfg.payId,
    accountName: cfg.accountName,
    usdtTrc20: cfg.usdtTrc20,
    usdtBep20: cfg.usdtBep20,
  };
}

export interface BinanceSessionResult {
  mode: 'merchant_api' | 'direct_transfer' | 'unconfigured';
  configured: boolean;
  amountUsdt: number;
  payId: string;
  accountName: string;
  usdtTrc20: string;
  usdtBep20: string;
  checkoutUrl: string | null;
  qrDataUrl: string | null;
  prepayId: string | null;
}

export async function createBinancePaySession(params: {
  orderRef: string;
  amountUsdt: number;
  productName: string;
  baseUrl: string;
}): Promise<BinanceSessionResult> {
  const cfg = getBinanceConfig();
  const amountUsdt = Number(Math.max(0.1, params.amountUsdt).toFixed(2));

  let checkoutUrl: string | null = null;
  let prepayId: string | null = null;
  let qrPayload = '';

  if (cfg.apiConfigured) {
    try {
      const timestamp = String(Date.now());
      const nonce = crypto.randomBytes(16).toString('hex');
      const bodyObj = {
        env: { terminalType: 'WEB' },
        merchantTradeNo: params.orderRef.replace(/[^A-Za-z0-9]/g, '').slice(0, 32),
        orderAmount: amountUsdt.toFixed(2),
        currency: 'USDT',
        description: params.productName.slice(0, 120),
        goodsDetails: [
          {
            goodsType: '02',
            goodsCategory: 'Z000',
            referenceGoodsId: params.orderRef,
            goodsName: params.productName.slice(0, 120),
          },
        ],
        returnUrl: `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}&payment_return=binance`,
        cancelUrl: `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}`,
        webhookUrl: `${params.baseUrl}/api/webhooks/binance`,
      };
      const bodyStr = JSON.stringify(bodyObj);
      const payloadToSign = `${timestamp}\n${nonce}\n${bodyStr}\n`;
      const signature = crypto
        .createHmac('sha512', cfg.apiSecret)
        .update(payloadToSign)
        .digest('hex')
        .toUpperCase();

      const resp = await fetch('https://bpay.binanceapi.com/binancepay/openapi/v3/order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'BinancePay-Timestamp': timestamp,
          'BinancePay-Nonce': nonce,
          'BinancePay-Certificate-SN': cfg.apiKey,
          'BinancePay-Signature': signature,
        },
        body: bodyStr,
      });

      if (resp.ok) {
        const json = (await resp.json()) as {
          status?: string;
          data?: {
            prepayId?: string;
            checkoutUrl?: string;
            qrcodeLink?: string;
            qrContent?: string;
          };
        };
        if (json?.status === 'SUCCESS' && json.data) {
          checkoutUrl = json.data.checkoutUrl || null;
          prepayId = json.data.prepayId || null;
          qrPayload = json.data.qrContent || json.data.checkoutUrl || '';
        }
      }
    } catch (err) {
      console.warn('Error iniciando sesión Binance Pay Merchant API:', err);
    }
  }

  if (!qrPayload) {
    if (cfg.usdtTrc20) {
      qrPayload = cfg.usdtTrc20;
    } else if (cfg.usdtBep20) {
      qrPayload = cfg.usdtBep20;
    } else if (cfg.payId) {
      qrPayload = `BINANCE_PAY|ID:${cfg.payId}|AMOUNT:${amountUsdt.toFixed(2)}|CUR:USDT|REF:${params.orderRef}`;
    }
  }

  const qrDataUrl = qrPayload
    ? await QRCode.toDataURL(qrPayload, {
        width: 260,
        margin: 2,
        color: { dark: '#090B10', light: '#FFFFFF' },
      })
    : null;

  const configured = Boolean(checkoutUrl || cfg.manualConfigured);
  return {
    mode: checkoutUrl ? 'merchant_api' : cfg.manualConfigured ? 'direct_transfer' : 'unconfigured',
    configured,
    amountUsdt,
    payId: cfg.payId,
    accountName: cfg.accountName,
    usdtTrc20: cfg.usdtTrc20,
    usdtBep20: cfg.usdtBep20,
    checkoutUrl,
    qrDataUrl,
    prepayId,
  };
}

/* ============================================================================
 * TARJETAS DE CRÉDITO Y DÉBITO (Stripe, Wompi, Mercado Pago)
 * ========================================================================== */

const ZERO_DECIMAL_CURRENCIES = new Set(['CLP', 'PYG']);

const MP_SITE_TO_CURRENCY: Record<string, string> = {
  MCO: 'COP',
  MLM: 'MXN',
  MPE: 'PEN',
  MLC: 'CLP',
  MLA: 'ARS',
  MLB: 'BRL',
  MLU: 'UYU',
  MBO: 'BOB',
  MEC: 'USD',
  MCR: 'CRC',
  MRD: 'DOP',
  MGT: 'GTQ',
  MHN: 'HNL',
  MNI: 'NIO',
  MPY: 'PYG',
  MSV: 'USD',
  MPA: 'USD',
};

interface MpSellerInfo {
  ok: boolean;
  siteId: string;
  currency: string;
  email: string;
  errorReason?: string;
}

const mpSellerCache = new Map<string, { info: MpSellerInfo; expiresAt: number }>();

export function inspectMercadoPagoTokenFormat(token: string): { valid: boolean; reason?: string } {
  const clean = token.trim();
  if (!clean) {
    return { valid: false, reason: 'No hay Access Token configurado.' };
  }
  if (/^https?:\/\//i.test(clean) || clean.includes('link.mercadopago')) {
    return {
      valid: false,
      reason:
        'Pegaste un enlace de pago (URL) en lugar del Access Token de Mercado Pago. Usa el "Access Token de Producción" (APP_USR-...).',
    };
  }
  if (/\s/.test(clean) || clean.length < 24) {
    return {
      valid: false,
      reason: 'El formato del Access Token de Mercado Pago es inválido.',
    };
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
    return {
      valid: false,
      reason: 'Ingresaste una Public Key en lugar del Access Token privado de Mercado Pago (APP_USR-...).',
    };
  }
  return { valid: true };
}

export async function validateAndGetMercadoPagoSeller(accessToken: string): Promise<MpSellerInfo> {
  const formatCheck = inspectMercadoPagoTokenFormat(accessToken);
  if (!formatCheck.valid) {
    return { ok: false, siteId: '', currency: '', email: '', errorReason: formatCheck.reason };
  }

  const cacheKey = crypto.createHash('sha256').update(accessToken.trim()).digest('hex');
  const cached = mpSellerCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.info;
  }

  try {
    const resp = await fetch('https://api.mercadopago.com/users/me', {
      headers: { Authorization: `Bearer ${accessToken.trim()}` },
    });
    const data = (await resp.json().catch(() => ({}))) as {
      site_id?: string;
      email?: string;
      message?: string;
      error?: string;
      status?: number;
    };

    if (!resp.ok) {
      const rawMsg = `${data.message || ''} ${data.error || ''}`.trim();
      const isPolicyOrAuth =
        resp.status === 401 ||
        resp.status === 403 ||
        /unauthorized|policy/i.test(rawMsg);
      const info: MpSellerInfo = {
        ok: false,
        siteId: '',
        currency: '',
        email: '',
        errorReason: isPolicyOrAuth
          ? 'Mercado Pago rechazó la credencial (UNAUTHORIZED). Asegúrate de pegar el "Access Token de Producción" (empieza por APP_USR-..., NO la Public Key ni un enlace de pago) y verifica que tu aplicación tenga permisos de Checkout Pro.'
          : data.message || `Mercado Pago respondió HTTP ${resp.status}.`,
      };
      return info;
    }

    const siteId = String(data.site_id || '').toUpperCase();
    const currency = MP_SITE_TO_CURRENCY[siteId] || '';
    const info: MpSellerInfo = {
      ok: true,
      siteId,
      currency,
      email: String(data.email || '').trim().toLowerCase(),
    };
    mpSellerCache.set(cacheKey, { info, expiresAt: Date.now() + 10 * 60 * 1000 });
    return info;
  } catch (err) {
    return {
      ok: false,
      siteId: '',
      currency: '',
      email: '',
      errorReason: err instanceof Error ? err.message : 'No se pudo validar el Access Token con Mercado Pago.',
    };
  }
}

export function getCardGatewayConfig() {
  const preferred = (readAppSetting('card_gateway_provider') ||
    process.env.CARD_GATEWAY_PROVIDER ||
    'auto') as CardGatewayProvider;
  const stripeSecretKey = process.env.STRIPE_SECRET_KEY?.trim() || readAppSetting('stripe_secret_key');
  const stripeWebhookSecret =
    process.env.STRIPE_WEBHOOK_SECRET?.trim() || readAppSetting('stripe_webhook_secret');
  const wompiPublicKey = process.env.WOMPI_PUBLIC_KEY?.trim() || readAppSetting('wompi_public_key');
  const wompiIntegritySecret =
    process.env.WOMPI_INTEGRITY_SECRET?.trim() || readAppSetting('wompi_integrity_secret');
  const rawMpToken =
    process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() || readAppSetting('mercadopago_access_token');
  const mpFormat = inspectMercadoPagoTokenFormat(rawMpToken);
  const mpAccessToken = mpFormat.valid ? rawMpToken : '';
  const mercadopagoInvalidReason = rawMpToken && !mpFormat.valid ? mpFormat.reason || null : null;

  return {
    preferred,
    stripeConfigured: Boolean(stripeSecretKey && (stripeSecretKey.startsWith('sk_') || stripeSecretKey.startsWith('rk_'))),
    wompiConfigured: Boolean(wompiPublicKey && wompiIntegritySecret),
    mercadopagoConfigured: Boolean(mpAccessToken),
    mercadopagoInvalidReason,
    stripeSecretKey,
    stripeWebhookSecret,
    wompiPublicKey,
    wompiIntegritySecret,
    mpAccessToken,
  };
}

export function getCardGatewayPublicStatus() {
  const cfg = getCardGatewayConfig();
  return {
    enabled: cfg.stripeConfigured || cfg.wompiConfigured || cfg.mercadopagoConfigured,
    preferred: cfg.preferred,
    stripeConfigured: cfg.stripeConfigured,
    wompiConfigured: cfg.wompiConfigured,
    mercadopagoConfigured: cfg.mercadopagoConfigured,
    mercadopagoInvalidReason: cfg.mercadopagoInvalidReason,
  };
}

export interface CardCheckoutSessionResult {
  configured: boolean;
  provider: 'stripe' | 'wompi' | 'mercadopago' | 'none';
  checkoutUrl: string | null;
  sessionId: string | null;
  currencyCharged: string;
  amountCharged: number;
  message: string;
}

export async function createCardCheckoutSession(params: {
  orderRef: string;
  productName: string;
  currency: string;
  amountLocal: number;
  amountUsd: number;
  amountCop: number;
  customerEmail?: string | null;
  baseUrl: string;
}): Promise<CardCheckoutSessionResult> {
  const cfg = getCardGatewayConfig();
  const cur = params.currency.toUpperCase();

  // Orden de prioridad según pasarela preferida y moneda
  const candidates: Array<'wompi' | 'stripe' | 'mercadopago'> = [];
  if (cfg.preferred === 'wompi') {
    if (cfg.wompiConfigured && cur === 'COP') candidates.push('wompi');
    if (cfg.stripeConfigured) candidates.push('stripe');
    if (cfg.mercadopagoConfigured) candidates.push('mercadopago');
  } else if (cfg.preferred === 'mercadopago') {
    if (cfg.mercadopagoConfigured) candidates.push('mercadopago');
    if (cfg.stripeConfigured) candidates.push('stripe');
    if (cfg.wompiConfigured && cur === 'COP') candidates.push('wompi');
  } else if (cfg.preferred === 'stripe') {
    if (cfg.stripeConfigured) candidates.push('stripe');
    if (cfg.mercadopagoConfigured) candidates.push('mercadopago');
    if (cfg.wompiConfigured && cur === 'COP') candidates.push('wompi');
  } else {
    if (cur === 'COP' && cfg.wompiConfigured) candidates.push('wompi');
    if (cfg.stripeConfigured) candidates.push('stripe');
    if (cfg.mercadopagoConfigured) candidates.push('mercadopago');
  }

  let lastErrorMessage = '';

  for (const selected of candidates) {
    if (selected === 'wompi' && cfg.wompiPublicKey && cfg.wompiIntegritySecret && cur === 'COP') {
      const amountInCents = Math.round(params.amountCop * 100);
      const sigRaw = `${params.orderRef}${amountInCents}COP${cfg.wompiIntegritySecret}`;
      const signature = crypto.createHash('sha256').update(sigRaw).digest('hex');
      const redirectUrl = `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}&payment_return=wompi`;
      const qs = new URLSearchParams({
        'public-key': cfg.wompiPublicKey,
        currency: 'COP',
        'amount-in-cents': String(amountInCents),
        reference: params.orderRef,
        'signature:integrity': signature,
        'redirect-url': redirectUrl,
      });
      if (params.customerEmail) {
        qs.set('customer-data:email', params.customerEmail);
      }
      return {
        configured: true,
        provider: 'wompi',
        checkoutUrl: `https://checkout.wompi.co/p/?${qs.toString()}`,
        sessionId: `WOMPI-${params.orderRef}`,
        currencyCharged: 'COP',
        amountCharged: params.amountCop,
        message: 'Checkout seguro de Wompi Colombia (Visa / Mastercard / PSE) listo.',
      };
    }

    if (selected === 'stripe' && cfg.stripeSecretKey) {
      const stripeCur = cur;
      const isZeroDecimal = ZERO_DECIMAL_CURRENCIES.has(stripeCur);
      const unitAmount = isZeroDecimal
        ? Math.round(params.amountLocal)
        : Math.round(params.amountLocal * 100);

      const form = new URLSearchParams();
      form.set('mode', 'payment');
      form.set(
        'success_url',
        `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}&payment_return=stripe&session_id={CHECKOUT_SESSION_ID}`
      );
      form.set('cancel_url', `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}`);
      form.set('client_reference_id', params.orderRef);
      form.set('metadata[order_ref]', params.orderRef);
      if (params.customerEmail) {
        form.set('customer_email', params.customerEmail);
      }
      form.set('line_items[0][quantity]', '1');
      form.set('line_items[0][price_data][currency]', stripeCur.toLowerCase());
      form.set('line_items[0][price_data][unit_amount]', String(Math.max(50, unitAmount)));
      form.set('line_items[0][price_data][product_data][name]', params.productName.slice(0, 120));

      try {
        const resp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.stripeSecretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        });
        const json = (await resp.json()) as {
          id?: string;
          url?: string;
          error?: { message?: string };
        };
        if (resp.ok && json.url && json.id) {
          return {
            configured: true,
            provider: 'stripe',
            checkoutUrl: json.url,
            sessionId: json.id,
            currencyCharged: stripeCur,
            amountCharged: params.amountLocal,
            message: 'Enlace seguro de pago con tarjeta generado vía Stripe Checkout.',
          };
        }
        lastErrorMessage =
          json.error?.message || 'Stripe rechazó la creación de la sesión para esta moneda.';
      } catch (err) {
        lastErrorMessage = err instanceof Error ? err.message : 'Error conectando con Stripe.';
      }
    }

    if (selected === 'mercadopago' && cfg.mpAccessToken) {
      try {
        // Verificar cuenta del vendedor en Mercado Pago para usar su moneda compatible y evitar errores de política
        const seller = await validateAndGetMercadoPagoSeller(cfg.mpAccessToken);
        if (!seller.ok) {
          lastErrorMessage =
            seller.errorReason ||
            'Mercado Pago rechazó el Access Token configurado. Revísalo en el Panel Admin.';
          continue;
        }

        // Mercado Pago Checkout Pro requiere que currency_id coincida con el país de la cuenta vendedora
        const mpCurrency = seller.currency || cur;
        const mpAmount =
          mpCurrency === cur
            ? params.amountLocal
            : mpCurrency === 'COP'
            ? params.amountCop
            : params.amountUsd;

        const unitPrice = ZERO_DECIMAL_CURRENCIES.has(mpCurrency) || mpCurrency === 'COP'
          ? Math.round(mpAmount)
          : Number(mpAmount.toFixed(2));

        // Evitar auto-pago si el comprador usa el mismo correo de la cuenta vendedora
        const safePayerEmail =
          params.customerEmail &&
          (!seller.email || params.customerEmail.trim().toLowerCase() !== seller.email)
            ? params.customerEmail.trim()
            : undefined;

        const isHttps = params.baseUrl.startsWith('https://');
        const payload: Record<string, unknown> = {
          external_reference: params.orderRef,
          statement_descriptor: 'BOOYAHDROP',
          items: [
            {
              id: params.orderRef,
              title: params.productName.slice(0, 120),
              quantity: 1,
              currency_id: mpCurrency,
              unit_price: Math.max(1, unitPrice),
            },
          ],
          back_urls: {
            success: `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}&payment_return=mercadopago`,
            pending: `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}&payment_return=mercadopago`,
            failure: `${params.baseUrl}/?orderRef=${encodeURIComponent(params.orderRef)}`,
          },
        };
        if (safePayerEmail) {
          payload.payer = { email: safePayerEmail };
        }
        if (isHttps) {
          payload.auto_return = 'approved';
        }

        const resp = await fetch('https://api.mercadopago.com/checkout/preferences', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.mpAccessToken}`,
            'Content-Type': 'application/json',
            'X-Idempotency-Key': params.orderRef,
          },
          body: JSON.stringify(payload),
        });
        const json = (await resp.json().catch(() => ({}))) as {
          id?: string;
          init_point?: string;
          sandbox_init_point?: string;
          message?: string;
          error?: string;
        };
        const isTestToken = cfg.mpAccessToken.startsWith('TEST-');
        const checkoutUrl = isTestToken
          ? json.sandbox_init_point || json.init_point
          : json.init_point || json.sandbox_init_point;

        if (resp.ok && checkoutUrl) {
          return {
            configured: true,
            provider: 'mercadopago',
            checkoutUrl,
            sessionId: json.id || `MP-${params.orderRef}`,
            currencyCharged: mpCurrency,
            amountCharged: unitPrice,
            message:
              mpCurrency !== cur
                ? `Checkout seguro de Mercado Pago listo (procesado en ${mpCurrency} según tu cuenta comercio).`
                : 'Checkout seguro de Mercado Pago listo.',
          };
        }

        const rawMsg = `${json.message || ''} ${json.error || ''}`.trim();
        if (resp.status === 401 || resp.status === 403 || /unauthorized|policy/i.test(rawMsg)) {
          lastErrorMessage =
            'Mercado Pago rechazó la autorización de la tienda (UNAUTHORIZED). El administrador debe verificar en el Panel Admin que el Access Token sea de Producción (APP_USR-..., no enlace de pago) y que Checkout Pro esté habilitado.';
        } else {
          lastErrorMessage = json.message || 'No se pudo generar preferencia en Mercado Pago.';
        }
      } catch (err) {
        lastErrorMessage = err instanceof Error ? err.message : 'Error conectando con Mercado Pago.';
      }
    }
  }

  if (candidates.length === 0) {
    return {
      configured: false,
      provider: 'none',
      checkoutUrl: null,
      sessionId: null,
      currencyCharged: cur,
      amountCharged: params.amountLocal,
      message:
        cfg.mercadopagoInvalidReason ||
        'La pasarela de tarjetas (Stripe, Wompi o Mercado Pago) aún no tiene credenciales válidas configuradas en el Panel Admin.',
    };
  }

  return {
    configured: true,
    provider: candidates[0],
    checkoutUrl: null,
    sessionId: null,
    currencyCharged: cur,
    amountCharged: params.amountLocal,
    message:
      lastErrorMessage ||
      'No fue posible iniciar el pago con tarjeta en este momento. Verifica las credenciales en el Panel Admin o usa Bre-B / Binance.',
  };
}

export async function verifyRemoteCardPayment(params: {
  provider: 'stripe' | 'wompi' | 'mercadopago';
  sessionOrTxId: string;
  expectedOrderRef: string;
  expectedCurrency: string;
  expectedAmountLocal: number;
  expectedAmountCop: number;
}): Promise<{ paid: boolean; paymentId?: string; reason?: string }> {
  const cfg = getCardGatewayConfig();

  if (params.provider === 'stripe') {
    if (!cfg.stripeSecretKey) return { paid: false, reason: 'Stripe no configurado.' };
    try {
      const resp = await fetch(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(params.sessionOrTxId)}`,
        {
          headers: { Authorization: `Bearer ${cfg.stripeSecretKey}` },
        }
      );
      if (!resp.ok) return { paid: false, reason: `Stripe HTTP ${resp.status}` };
      const data = (await resp.json()) as {
        id?: string;
        payment_status?: string;
        currency?: string;
        amount_total?: number;
        client_reference_id?: string;
        metadata?: { order_ref?: string };
      };
      const refMatches =
        data.client_reference_id === params.expectedOrderRef ||
        data.metadata?.order_ref === params.expectedOrderRef;
      const curUpper = String(data.currency || '').toUpperCase();
      const expectedMinor = ZERO_DECIMAL_CURRENCIES.has(params.expectedCurrency.toUpperCase())
        ? Math.round(params.expectedAmountLocal)
        : Math.round(params.expectedAmountLocal * 100);
      const amountOk =
        typeof data.amount_total === 'number' && Math.abs(data.amount_total - expectedMinor) <= 2;

      if (data.payment_status === 'paid' && refMatches && curUpper === params.expectedCurrency.toUpperCase() && amountOk) {
        return { paid: true, paymentId: data.id || params.sessionOrTxId };
      }
      return { paid: false, reason: 'El pago en Stripe aún no figura como pagado o no coincide.' };
    } catch (err) {
      return { paid: false, reason: err instanceof Error ? err.message : 'Error consultando Stripe.' };
    }
  }

  if (params.provider === 'wompi') {
    const base = cfg.wompiPublicKey.startsWith('pub_test_')
      ? 'https://sandbox.wompi.co/v1/transactions'
      : 'https://production.wompi.co/v1/transactions';
    try {
      const resp = await fetch(`${base}/${encodeURIComponent(params.sessionOrTxId)}`);
      if (!resp.ok) return { paid: false, reason: `Wompi HTTP ${resp.status}` };
      const json = (await resp.json()) as {
        data?: {
          id?: string;
          status?: string;
          currency?: string;
          amount_in_cents?: number;
          reference?: string;
        };
      };
      const d = json.data;
      if (
        d &&
        d.status === 'APPROVED' &&
        d.currency === 'COP' &&
        d.reference === params.expectedOrderRef &&
        d.amount_in_cents === Math.round(params.expectedAmountCop * 100)
      ) {
        return { paid: true, paymentId: d.id || params.sessionOrTxId };
      }
      return { paid: false, reason: 'Transacción Wompi pendiente o no aprobada.' };
    } catch (err) {
      return { paid: false, reason: err instanceof Error ? err.message : 'Error consultando Wompi.' };
    }
  }

  if (params.provider === 'mercadopago') {
    if (!cfg.mpAccessToken) return { paid: false, reason: 'Mercado Pago no configurado correctamente.' };
    try {
      const checkPaymentRecord = (data: {
        id?: number | string;
        status?: string;
        currency_id?: string;
        transaction_amount?: number;
        external_reference?: string;
      }): boolean => {
        if (data.status !== 'approved' || data.external_reference !== params.expectedOrderRef) {
          return false;
        }
        const paidCur = String(data.currency_id || '').toUpperCase();
        const paidAmt = Number(data.transaction_amount || 0);
        const matchesLocal =
          paidCur === params.expectedCurrency.toUpperCase() &&
          Math.abs(paidAmt - params.expectedAmountLocal) <= 2;
        const matchesCop = paidCur === 'COP' && Math.abs(paidAmt - params.expectedAmountCop) <= 50;
        return matchesLocal || matchesCop;
      };

      if (/^\d+$/.test(params.sessionOrTxId)) {
        const resp = await fetch(
          `https://api.mercadopago.com/v1/payments/${encodeURIComponent(params.sessionOrTxId)}`,
          {
            headers: { Authorization: `Bearer ${cfg.mpAccessToken}` },
          }
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            id?: number | string;
            status?: string;
            currency_id?: string;
            transaction_amount?: number;
            external_reference?: string;
          };
          if (checkPaymentRecord(data)) {
            return { paid: true, paymentId: String(data.id || params.sessionOrTxId) };
          }
        }
      }

      // Buscar pago por external_reference si el retorno solo trae preference_id
      const searchResp = await fetch(
        `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(
          params.expectedOrderRef
        )}&sort=date_created&criteria=desc`,
        {
          headers: { Authorization: `Bearer ${cfg.mpAccessToken}` },
        }
      );
      if (!searchResp.ok) {
        return { paid: false, reason: `Mercado Pago HTTP ${searchResp.status}` };
      }
      const searchJson = (await searchResp.json()) as {
        results?: Array<{
          id?: number | string;
          status?: string;
          currency_id?: string;
          transaction_amount?: number;
          external_reference?: string;
        }>;
      };
      const approved = (searchJson.results || []).find((r) => checkPaymentRecord(r));
      if (approved) {
        return { paid: true, paymentId: String(approved.id || params.sessionOrTxId) };
      }
      return { paid: false, reason: 'Pago en Mercado Pago aún no aprobado o monto distinto.' };
    } catch (err) {
      return { paid: false, reason: err instanceof Error ? err.message : 'Error consultando Mercado Pago.' };
    }
  }

  return { paid: false, reason: 'Proveedor no soportado.' };
}

export function verifyStripeWebhookSignature(rawBody: string, sigHeader: string, secret: string): boolean {
  if (!sigHeader || !secret) return false;
  const parts = sigHeader.split(',').reduce<Record<string, string>>((acc, item) => {
    const [k, v] = item.split('=');
    if (k && v) acc[k.trim()] = v.trim();
    return acc;
  }, {});
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(v1);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
