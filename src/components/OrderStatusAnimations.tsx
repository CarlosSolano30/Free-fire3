import React, { useEffect, useState } from 'react';
import { animate, AnimatePresence, motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gem,
  Gift,
  Mail,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
  Zap,
} from 'lucide-react';
import type { OrderDetail } from '../types';
import { apiFetch, formatOrderAmount } from '../utils/api';
import { buildPaymentProofSummary, copyToClipboard } from '../utils/clipboard';
import { fireDeliveryConfetti, formatRelativeTimeEs } from '../utils/celebration';
import { playRechargeSuccessSound, playTone } from '../utils/sound';
import { useToast } from '../contexts/ToastContext';

function AnimatedDiamondCount({ target }: { target: number }) {
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    if (target <= 0) {
      setDisplay(0);
      return;
    }
    const controls = animate(0, target, {
      duration: 0.95,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (latest) => setDisplay(Math.round(latest)),
    });
    return () => controls.stop();
  }, [target]);

  return <span className="font-mono-num">{display.toLocaleString('es-CO')}</span>;
}

interface OrderStatusReceiptCardProps {
  order: OrderDetail;
  onGoCatalog: () => void;
}

export function OrderStatusReceiptCard({ order, onGoCatalog }: OrderStatusReceiptCardProps) {
  const { showToast } = useToast();
  const [copiedKind, setCopiedKind] = useState<'order' | 'proof' | null>(null);
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);
  const [burstKey, setBurstKey] = useState(0);
  const [localEmailStatus, setLocalEmailStatus] = useState<string | null | undefined>(
    order.email_status
  );
  const [resendingEmail, setResendingEmail] = useState(false);

  useEffect(() => {
    setLocalEmailStatus(order.email_status);
  }, [order.order_ref, order.email_status]);

  const effectiveEmailStatus = localEmailStatus ?? order.email_status ?? null;

  const isCompleted = order.estado === 'completed';
  const isGiftCard =
    order.product_type === 'gift_card' ||
    (order.requires_target ?? 1) === 0 ||
    Boolean(order.delivered_codes && order.delivered_codes.length > 0);
  const isPending = ['pending_payment', 'pending_verification', 'paid', 'delivering'].includes(
    order.estado
  );
  const isFailedOrReview = ['failed', 'refunded', 'manual_review'].includes(order.estado);

  const handleResendEmail = async () => {
    setResendingEmail(true);
    const { ok, data } = await apiFetch<{
      ok?: boolean;
      status?: string;
      error?: string;
    }>(`/api/orders/${encodeURIComponent(order.order_ref)}/resend-email`, {
      method: 'POST',
    });
    setResendingEmail(false);
    if (ok) {
      setLocalEmailStatus(data.status || 'sent');
      playTone('success');
      showToast({
        title: 'Confirmación enviada por correo',
        description: order.customer_email || undefined,
        variant: 'success',
      });
      return;
    }
    if (data.status) {
      setLocalEmailStatus(data.status);
    }
    playTone('error');
    showToast({
      title: 'No se pudo enviar el correo',
      description: data.error || 'Verifica la configuración de correo en la tienda.',
      variant: 'error',
    });
  };

  const copyOrderRef = async () => {
    const ok = await copyToClipboard(order.order_ref);
    if (!ok) {
      playTone('error');
      showToast({ title: 'No se pudo copiar la orden', variant: 'error', dedupeKey: 'copy-action' });
      return;
    }
    setCopiedKind('order');
    playTone('click');
    showToast({
      title: 'Número de orden copiado',
      description: order.order_ref,
      variant: 'success',
      dedupeKey: 'copy-action',
    });
    setTimeout(() => setCopiedKind((prev) => (prev === 'order' ? null : prev)), 1800);
  };

  const copyPaymentProof = async () => {
    const ok = await copyToClipboard(buildPaymentProofSummary(order));
    if (!ok) {
      playTone('error');
      showToast({ title: 'No se pudo copiar el comprobante', variant: 'error', dedupeKey: 'copy-action' });
      return;
    }
    setCopiedKind('proof');
    playTone('click');
    showToast({
      title: 'Comprobante de pago copiado',
      description: `Orden ${order.order_ref} lista para pegar`,
      variant: 'success',
      dedupeKey: 'copy-action',
    });
    setTimeout(() => setCopiedKind((prev) => (prev === 'proof' ? null : prev)), 1800);
  };

  const copyVoucherCode = async (code: string, idx: number) => {
    const ok = await copyToClipboard(code);
    if (!ok) {
      playTone('error');
      showToast({ title: 'No se pudo copiar el código PIN', variant: 'error', dedupeKey: 'copy-action' });
      return;
    }
    setCopiedCodeIdx(idx);
    playTone('click');
    showToast({
      title: 'Código PIN copiado',
      description: 'Listo para canjear en tu cuenta',
      variant: 'success',
      dedupeKey: 'copy-action',
    });
    setTimeout(() => setCopiedCodeIdx(null), 1800);
  };

  const triggerCelebration = () => {
    playRechargeSuccessSound();
    fireDeliveryConfetti();
    setBurstKey((k) => k + 1);
  };

  // Paso activo dentro de la línea de verificación de pago
  const stepIndex =
    order.estado === 'completed'
      ? 3
      : order.estado === 'paid' || order.estado === 'delivering'
      ? 2
      : 1;

  const paymentMethodLabel =
    order.origen === 'canje'
      ? 'Canje interno'
      : order.metodo_pago === 'binance_pay'
      ? 'Binance Pay / USDT'
      : order.metodo_pago === 'card_checkout'
      ? 'Tarjeta Crédito / Débito'
      : 'Bre-B (@CSO881)';

  const verificationSteps = [
    {
      id: 'created',
      label: 'Orden creada',
      sub: isGiftCard ? 'Producto digital reservado' : 'ID y nick validados',
    },
    {
      id: 'breb',
      label:
        order.origen === 'canje'
          ? 'Fichas verificadas'
          : stepIndex >= 2
          ? `Pago ${order.metodo_pago === 'binance_pay' ? 'Binance' : order.metodo_pago === 'card_checkout' ? 'Tarjeta' : 'Bre-B'} aprobado`
          : `Verificando pago ${order.metodo_pago === 'binance_pay' ? 'Binance' : order.metodo_pago === 'card_checkout' ? 'Tarjeta' : 'Bre-B'}`,
      sub:
        order.origen === 'canje'
          ? 'Saldo descontado'
          : stepIndex >= 2
          ? 'Pago confirmado'
          : order.metodo_pago === 'binance_pay'
          ? 'Revisando transferencia USDT'
          : order.metodo_pago === 'card_checkout'
          ? 'Confirmando pasarela segura'
          : 'Revisando transferencia @CSO881',
    },
    {
      id: 'delivery',
      label:
        stepIndex >= 3
          ? isGiftCard
            ? 'Código / PIN emitido'
            : order.diamantes > 0
            ? 'Diamantes acreditados'
            : 'Recarga acreditada'
          : isGiftCard
          ? 'Emitiendo código digital'
          : `Despacho en ${order.brand || 'el juego'}`,
      sub:
        stepIndex >= 3
          ? isGiftCard
            ? 'Disponible para copiar abajo'
            : `Enviado a ID ${order.player_id}`
          : isGiftCard
          ? 'Generación automática de PIN'
          : 'Acreditación directa por ID',
    },
  ];

  return (
    <AnimatePresence mode="wait">
      {isCompleted ? (
        <motion.section
          key={`receipt-${order.order_ref}-${burstKey}`}
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -12, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 300, damping: 24 }}
          aria-label="Recibo de éxito de diamantes"
          className="relative overflow-hidden rounded-3xl border border-emerald-500/45 bg-gradient-to-br from-emerald-500/14 via-white dark:via-[#11151E] to-sky-500/12 p-6 sm:p-8 shadow-xl space-y-6"
        >
          {/* Barrido luminoso diagonal (solo transform GPU) */}
          <motion.div
            aria-hidden="true"
            initial={{ x: '-130%' }}
            animate={{ x: '250%' }}
            transition={{ duration: 1.5, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}
            className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent -skew-x-12"
          />

          {/* Cabecera del Recibo de Éxito con sello SVG animado + partículas de diamantes */}
          <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="flex items-center gap-4">
              <div className="relative flex h-16 w-16 items-center justify-center shrink-0">
                {/* Anillo expansivo de éxito */}
                <motion.span
                  aria-hidden="true"
                  initial={{ scale: 0.65, opacity: 0.8 }}
                  animate={{ scale: [0.85, 1.38], opacity: [0.7, 0] }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
                  className="absolute inset-0 rounded-2xl border-2 border-emerald-400"
                />
                <motion.div
                  initial={{ scale: 0.4, rotate: -16 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 18 }}
                  className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/30"
                >
                  <svg viewBox="0 0 36 36" className="h-9 w-9" fill="none" aria-hidden="true">
                    <motion.circle
                      cx="18"
                      cy="18"
                      r="14"
                      stroke="rgba(255,255,255,0.35)"
                      strokeWidth="2.5"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.45, ease: 'easeOut' }}
                    />
                    <motion.path
                      d="M11.5 18.5L16 23L25 13.5"
                      stroke="#FFFFFF"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.45, delay: 0.18, ease: 'easeOut' }}
                    />
                  </svg>
                </motion.div>

                {/* Destellos alrededor del sello */}
                {[
                  { x: -24, y: -18, delay: 0.2 },
                  { x: 26, y: -16, delay: 0.35 },
                  { x: 24, y: 20, delay: 0.5 },
                ].map((sp, i) => (
                  <motion.span
                    key={i}
                    aria-hidden="true"
                    initial={{ opacity: 0, scale: 0, x: 0, y: 0 }}
                    animate={{
                      opacity: [0, 1, 0],
                      scale: [0.4, 1.1, 0.4],
                      x: sp.x,
                      y: sp.y,
                    }}
                    transition={{ duration: 1.3, delay: sp.delay, repeat: Infinity, repeatDelay: 1.4 }}
                    className="pointer-events-none absolute text-amber-400"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                  </motion.span>
                ))}
              </div>

              <div className="space-y-1">
                <motion.p
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.1 }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Recibo de entrega exitosa
                </motion.p>
                <motion.h2
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.16 }}
                  className="font-display text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white"
                >
                  {!isGiftCard && order.diamantes > 0 ? (
                    <span className="inline-flex items-center gap-2">
                      +<AnimatedDiamondCount target={order.diamantes} /> Diamantes
                      <motion.span
                        animate={{ rotate: [0, -10, 10, 0], scale: [1, 1.15, 1] }}
                        transition={{ duration: 1.2, delay: 0.45, repeat: Infinity, repeatDelay: 2.5 }}
                        className="text-sky-500 inline-flex"
                      >
                        <Gem className="h-6 w-6" />
                      </motion.span>
                    </span>
                  ) : (
                    order.product_name
                  )}
                </motion.h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {isGiftCard ? (
                    <>
                      Tarjeta digital emitida para <span className="font-bold">{order.nick_verificado}</span>
                    </>
                  ) : (
                    <>
                      Acreditado en la cuenta <span className="font-bold">{order.nick_verificado}</span> · ID{' '}
                      <span className="font-mono-num font-semibold">{order.player_id}</span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void copyOrderRef()}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/[0.15] bg-white/80 dark:bg-[#090B10]/80 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-emerald-500 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedKind === 'order' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKind === 'order' ? 'Orden copiada' : 'Copiar orden'}
              </button>

              <button
                type="button"
                onClick={() => void copyPaymentProof()}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedKind === 'proof' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKind === 'proof' ? 'Comprobante copiado' : 'Copiar comprobante'}
              </button>

              <button
                type="button"
                onClick={triggerCelebration}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-orange-500/40 bg-orange-500/12 px-3.5 py-2 text-xs font-semibold text-orange-600 dark:text-orange-300 hover:bg-orange-500/20 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Celebrar recarga
              </button>
            </div>
          </div>

          {/* Línea de hitos completados con entrada escalonada */}
          <motion.div
            initial="hidden"
            animate="visible"
            variants={{
              hidden: {},
              visible: { transition: { staggerChildren: 0.08, delayChildren: 0.18 } },
            }}
            className="relative grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          >
            {verificationSteps.map((st) => (
              <motion.div
                key={st.id}
                variants={{
                  hidden: { opacity: 0, y: 8 },
                  visible: { opacity: 1, y: 0 },
                }}
                className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-white/75 dark:bg-[#090B10]/65 px-3.5 py-2.5 text-xs"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white truncate">{st.label}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{st.sub}</p>
                </div>
              </motion.div>
            ))}
          </motion.div>

          {/* Códigos / PINes digitales entregados */}
          {order.delivered_codes && order.delivered_codes.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="relative rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                <Gift className="h-4 w-4" />
                <span>Código / PIN digital entregado</span>
              </div>
              <div className="space-y-2">
                {order.delivered_codes.map((code, idx) => (
                  <div
                    key={`${code}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-white dark:bg-[#090B10] px-4 py-2.5"
                  >
                    <span className="font-mono-num text-sm sm:text-base font-extrabold text-slate-950 dark:text-white break-all">
                      {code}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyVoucherCode(code, idx)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors shrink-0"
                    >
                      {copiedCodeIdx === idx ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedCodeIdx === idx ? 'Copiado' : 'Copiar código'}
                    </button>
                  </div>
                ))}
              </div>
            </motion.div>
          )}

          {/* Separador tipo recibo */}
          <div className="relative border-t border-dashed border-emerald-500/35 pt-5">
            <motion.div
              initial="hidden"
              animate="visible"
              variants={{
                hidden: {},
                visible: { transition: { staggerChildren: 0.05, delayChildren: 0.25 } },
              }}
              className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs"
            >
              {[
                { label: 'Referencia', value: order.order_ref, mono: true },
                { label: 'Paquete', value: order.product_name, mono: false },
                { label: 'Jugador / ID', value: `${order.nick_verificado} (${order.player_id})`, mono: false },
                {
                  label: 'Valor pagado',
                  value: formatOrderAmount(order),
                  mono: true,
                },
              ].map((cell) => (
                <motion.div
                  key={cell.label}
                  variants={{
                    hidden: { opacity: 0, y: 6 },
                    visible: { opacity: 1, y: 0 },
                  }}
                >
                  <p className="text-slate-500 dark:text-slate-400">{cell.label}</p>
                  <p className={`mt-0.5 font-semibold text-slate-950 dark:text-white break-all ${cell.mono ? 'font-mono-num' : ''}`}>
                    {cell.value}
                  </p>
                </motion.div>
              ))}
            </motion.div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
              <span>
                Método: {paymentMethodLabel} · Actualizado{' '}
                {formatRelativeTimeEs(order.updated_at || order.created_at)}
              </span>
              {order.provider_order_id && <span>Despacho: {order.provider_order_id}</span>}
            </div>

            {order.customer_email && (
              <div
                className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                  effectiveEmailStatus === 'sent' || effectiveEmailStatus === 'already_sent'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : effectiveEmailStatus === 'failed' || effectiveEmailStatus === 'not_configured'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#090B10]/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <Mail className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {effectiveEmailStatus === 'sent' || effectiveEmailStatus === 'already_sent'
                      ? `Confirmación enviada automáticamente a ${order.customer_email}`
                      : effectiveEmailStatus === 'not_configured'
                      ? `Correo vinculado (${order.customer_email}) · El administrador debe activar Resend/SMTP para enviar el aviso`
                      : effectiveEmailStatus === 'failed'
                      ? `No se pudo entregar el correo a ${order.customer_email}`
                      : `Notificación de entrega vinculada a ${order.customer_email}`}
                  </span>
                </span>

                {effectiveEmailStatus !== 'sent' && effectiveEmailStatus !== 'already_sent' && (
                  <button
                    type="button"
                    disabled={resendingEmail}
                    onClick={() => void handleResendEmail()}
                    className="font-semibold underline hover:no-underline disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {resendingEmail ? 'Enviando...' : 'Reintentar correo'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="relative pt-1">
            <button
              type="button"
              onClick={onGoCatalog}
              className="min-h-[46px] rounded-xl bg-orange-500 px-6 py-2.5 text-xs font-semibold text-white hover:bg-orange-600 active:scale-[0.98] transition-all"
            >
              Hacer otra recarga
            </button>
          </div>
        </motion.section>
      ) : (
        <motion.section
          key={`status-${order.order_ref}-${order.estado}`}
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 300, damping: 25 }}
          aria-label="Estado de verificación de pago Bre-B"
          className={`relative overflow-hidden rounded-3xl border p-6 sm:p-7 space-y-6 ${
            isPending
              ? 'border-amber-500/40 bg-gradient-to-br from-amber-500/10 via-white dark:via-[#11151E] to-orange-500/10'
              : 'border-red-500/35 bg-white dark:bg-[#11151E]'
          }`}
        >
          {/* Haz de escaneo continuo mientras verifica pago Bre-B */}
          {isPending && (
            <motion.div
              aria-hidden="true"
              initial={{ x: '-100%' }}
              animate={{ x: '240%' }}
              transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut', repeatDelay: 0.6 }}
              className="pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-amber-400/12 to-transparent -skew-x-12"
            />
          )}

          <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {isPending ? (
                <div className="relative flex h-14 w-14 items-center justify-center shrink-0">
                  <motion.span
                    aria-hidden="true"
                    animate={{ scale: [1, 1.42], opacity: [0.65, 0] }}
                    transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }}
                    className="absolute inset-0 rounded-2xl border-2 border-amber-500"
                  />
                  <motion.div
                    animate={{ scale: [1, 1.05, 1] }}
                    transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                    className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500 border border-amber-500/35"
                  >
                    <QrCode className="h-7 w-7" />
                  </motion.div>
                </div>
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/12 text-red-500 border border-red-500/30 shrink-0">
                  {order.estado === 'manual_review' ? (
                    <ShieldAlert className="h-7 w-7" />
                  ) : (
                    <XCircle className="h-7 w-7" />
                  )}
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-sm sm:text-base font-bold ${
                      isPending
                        ? 'text-amber-600 dark:text-amber-400'
                        : order.estado === 'manual_review'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {order.estado === 'pending_verification'
                      ? 'Verificando pago Bre-B con el administrador'
                      : order.estado === 'pending_payment'
                      ? 'Esperando comprobante de pago Bre-B'
                      : order.estado === 'paid' || order.estado === 'delivering'
                      ? 'Pago aprobado · Enviando diamantes a tu ID...'
                      : order.estado === 'manual_review'
                      ? 'En revisión técnica por soporte'
                      : order.estado === 'refunded'
                      ? 'Orden reembolsada'
                      : 'Pago rechazado o fallido'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {order.estado === 'pending_verification' && order.proof_analysis?.reason
                    ? order.proof_analysis.reason
                    : isPending
                    ? 'Esta pantalla se actualiza sola cada 4 segundos y emitirá tu recibo al acreditarse los diamantes.'
                    : 'Si necesitas ayuda con esta referencia, consúltala en el chat de Ayuda o escribe a soporte@booyahdrop.com.'}
                </p>
              </div>
            </div>

            {isPending && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                <motion.span
                  animate={{ opacity: [1, 0.3, 1] }}
                  transition={{ duration: 1.2, repeat: Infinity }}
                  className="h-2 w-2 rounded-full bg-amber-500"
                />
                Monitoreo en vivo
              </div>
            )}
          </div>

          {/* Pipeline visual de 3 pasos con indicador activo animado */}
          {!isFailedOrReview && (
            <div className="relative grid grid-cols-1 sm:grid-cols-3 gap-3">
              {verificationSteps.map((st, idx) => {
                const stepNum = idx + 1;
                const done = stepIndex > stepNum || (stepNum === 1 && stepIndex >= 1);
                const active =
                  (stepNum === 2 && stepIndex === 1) || (stepNum === 3 && stepIndex === 2);

                return (
                  <motion.div
                    key={st.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.08 }}
                    className={`relative overflow-hidden rounded-xl border px-3.5 py-3 text-xs transition-colors ${
                      done
                        ? 'border-emerald-500/35 bg-emerald-500/10'
                        : active
                        ? 'border-amber-500/45 bg-white dark:bg-[#090B10]'
                        : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#090B10]/50 opacity-75'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                      ) : active ? (
                        <motion.span
                          animate={{ rotate: 360 }}
                          transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
                          className="text-amber-500 shrink-0 inline-flex"
                        >
                          <Zap className="h-4 w-4" />
                        </motion.span>
                      ) : (
                        <Clock className="h-4 w-4 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white truncate">{st.label}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{st.sub}</p>
                      </div>
                    </div>

                    {active && (
                      <motion.div
                        aria-hidden="true"
                        initial={{ x: '-100%' }}
                        animate={{ x: '220%' }}
                        transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                        className="mt-2 h-1 w-1/2 rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500"
                      />
                    )}
                  </motion.div>
                );
              })}
            </div>
          )}

          {/* Resumen de orden */}
          <div className="relative grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-white/[0.08] text-xs">
            <div>
              <p className="text-slate-500">Número de orden</p>
              <div className="mt-0.5 flex items-center gap-1.5">
                <p className="font-mono-num font-semibold break-all">{order.order_ref}</p>
                <button
                  type="button"
                  aria-label="Copiar número de orden"
                  onClick={() => void copyOrderRef()}
                  className="p-1 rounded-md text-slate-500 hover:text-orange-500 hover:bg-orange-500/10 transition-colors shrink-0"
                >
                  {copiedKind === 'order' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
            <div>
              <p className="text-slate-500">Paquete</p>
              <p className="font-semibold mt-0.5">{order.product_name}</p>
            </div>
            <div>
              <p className="text-slate-500">Jugador</p>
              <p className="font-semibold mt-0.5">
                {order.nick_verificado} ({order.player_id})
              </p>
            </div>
            <div>
              <p className="text-slate-500">Total / Origen</p>
              <p className="font-mono-num font-semibold mt-0.5">
                {formatOrderAmount(order)}
              </p>
            </div>
          </div>

          {order.customer_email && isPending && (
            <div className="relative flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
              <Mail className="h-3.5 w-3.5 text-orange-500 shrink-0" />
              <span>
                Al completarse la entrega enviaremos el recibo automáticamente a{' '}
                <strong className="text-slate-900 dark:text-white">{order.customer_email}</strong>.
              </span>
            </div>
          )}

          <div className="relative flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onGoCatalog}
              className="min-h-[44px] rounded-xl bg-orange-500 px-5 py-2 text-xs font-semibold text-white hover:bg-orange-600 transition-colors whitespace-nowrap shrink-0"
            >
              Volver al catálogo
            </button>

            <button
              type="button"
              onClick={() => void copyOrderRef()}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-white/80 dark:bg-[#090B10]/80 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-orange-500 hover:text-orange-500 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedKind === 'order' ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKind === 'order' ? 'Orden copiada' : 'Copiar orden'}
            </button>

            <button
              type="button"
              onClick={() => void copyPaymentProof()}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedKind === 'proof' ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKind === 'proof' ? 'Comprobante copiado' : 'Copiar comprobante'}
            </button>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
