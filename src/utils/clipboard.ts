import type { OrderDetail } from '../types';
import { formatOrderAmount } from './api';

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Continuar con respaldo DOM en iframes con restricciones
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function buildPaymentProofSummary(
  order: OrderDetail,
  extra?: { brebKey?: string; proofFileName?: string | null }
): string {
  const methodLabel =
    order.origen === 'canje'
      ? 'Canje interno de Fichas'
      : order.metodo_pago === 'binance_pay'
      ? 'Binance Pay / USDT'
      : order.metodo_pago === 'card_checkout'
      ? 'Tarjeta Crédito / Débito'
      : `Bre-B (${extra?.brebKey || '@CSO881'})`;
  const amountLabel = formatOrderAmount(order);
  const lines = [
    'Comprobante de pago · BooyahDrop',
    `Orden: ${order.order_ref}`,
    `Producto: ${order.product_name}`,
    `Cuenta / ID: ${order.nick_verificado} (${order.player_id})`,
    `Valor: ${amountLabel}`,
    `Método: ${methodLabel}`,
    `Estado: ${order.estado}`,
  ];

  if (order.provider_order_id) {
    lines.push(`Despacho: ${order.provider_order_id}`);
  }
  if (extra?.proofFileName) {
    lines.push(`Archivo comprobante: ${extra.proofFileName}`);
  } else if (order.comprobante_url && typeof window !== 'undefined') {
    lines.push(`Soporte adjunto: ${window.location.origin}${order.comprobante_url}`);
  }
  if (order.delivered_codes && order.delivered_codes.length > 0) {
    lines.push(`Códigos entregados: ${order.delivered_codes.join(', ')}`);
  }

  return lines.join('\n');
}
