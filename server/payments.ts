import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { getSessionSecret } from './auth.ts';
import type { OrderRow } from './orchestrator.ts';

export type GatewayProvider = 'wompi' | 'bold';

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
  const brebDeepLink = `breb://pay?key=${encodeURIComponent(process.env.BREB_KEY || '@CSO881')}&amount=${order.monto_cop}&ref=${order.order_ref}&provider=${provider}`;

  const qrDataUrl = await QRCode.toDataURL(brebDeepLink, {
    width: 280,
    margin: 2,
    color: {
      dark: '#090B10',
      light: '#FFFFFF',
    },
  });

  // Firma verificable del webhook sandbox (solo el servidor conoce SESSION_SECRET)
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

export async function generateStaticBrebQr(amountCop: number, orderRef: string): Promise<string> {
  const brebKey = process.env.BREB_KEY || '@CSO881';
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

/**
 * Valida la firma del webhook de Wompi, Bold o firma sandbox emitida por nuestro servidor.
 */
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

  // 1. Verificar firma oficial de Wompi si WOMPI_EVENTS_SECRET está configurada
  if (params.provider === 'wompi' && process.env.WOMPI_EVENTS_SECRET?.trim()) {
    const raw = `${params.paymentId}APPROVED${params.amountCop * 100}${params.timestamp || ''}${process.env.WOMPI_EVENTS_SECRET.trim()}`;
    const expected = crypto.createHash('sha256').update(raw).digest('hex');
    if (expected === params.signature) return { valid: true };
  }

  // 2. Verificar firma oficial de Bold si BOLD_WEBHOOK_SECRET está configurada
  if (params.provider === 'bold' && process.env.BOLD_WEBHOOK_SECRET?.trim()) {
    const expected = crypto
      .createHmac('sha256', process.env.BOLD_WEBHOOK_SECRET.trim())
      .update(`${params.orderRef}:${params.amountCop}:${params.paymentId}`)
      .digest('hex');
    if (expected === params.signature) return { valid: true };
  }

  // 3. Verificar firma sandbox emitida por este mismo servidor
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
