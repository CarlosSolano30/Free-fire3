import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Copy, Check, QrCode, ShieldAlert, Upload, Clock } from 'lucide-react';
import type { CatalogProduct, OrderDetail } from '../types';
import { apiFetch, formatCop } from '../utils/api';
import { playTone } from '../utils/sound';

interface PackageDetailProps {
  product: CatalogProduct;
  onBack: () => void;
  onContinueToCheckout: (playerId: string, nick: string) => void;
}

export function PackageDetailView({ product, onBack, onContinueToCheckout }: PackageDetailProps) {
  const [playerId, setPlayerId] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifiedNick, setVerifiedNick] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setVerifiedNick(null);
    const clean = playerId.replace(/\D+/g, '').trim();
    if (!/^\d{5,16}$/.test(clean)) {
      setErrorMsg('Ingresa un ID numérico válido de Free Fire (5 a 16 dígitos).');
      playTone('error');
      return;
    }

    setPlayerId(clean);
    setVerifying(true);
    const { ok, data } = await apiFetch<{
      ok: boolean;
      valid?: boolean;
      playerName?: string | null;
      error?: string;
    }>('/api/recargazo/validate-player', {
      method: 'POST',
      body: JSON.stringify({ playerId: clean }),
    });
    setVerifying(false);

    if (!ok || !data.valid || !data.playerName) {
      setErrorMsg(data.error || 'No se encontró ese ID en Free Fire LATAM.');
      playTone('error');
      return;
    }

    setVerifiedNick(data.playerName);
    playTone('success');
  };

  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-orange-500 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        Volver al catálogo
      </button>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
        <div className="md:col-span-5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {product.region} · Entrega automática por ID
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            {product.nombre}
          </h1>
          <div className="pt-4 border-t border-slate-100 dark:border-white/[0.06]">
            <p className="text-xs text-slate-500 dark:text-slate-400">Total en COP</p>
            <p className="font-mono-num text-3xl font-extrabold text-orange-500 mt-1">
              {formatCop(product.precio_venta_cop)}
            </p>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Nunca pedimos tu correo ni contraseña de Garena. Solo necesitamos tu ID numérico para
            validar tu nick y acreditar los diamantes directamente.
          </p>
        </div>

        <div className="md:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-6">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Paso 1: Verifica tu ID de Free Fire
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Encuentra tu ID en tu perfil dentro del juego, debajo de tu nombre.
            </p>
          </div>

          <form onSubmit={handleVerify} className="space-y-4">
            <div>
              <label htmlFor="ff-player-id" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                ID de Jugador (solo números)
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  id="ff-player-id"
                  type="text"
                  inputMode="numeric"
                  placeholder="Ej: 2379867405"
                  value={playerId}
                  onChange={(e) => {
                    setPlayerId(e.target.value);
                    setVerifiedNick(null);
                  }}
                  className="min-h-[48px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-4 text-base font-mono-num text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={verifying}
                  className="min-h-[48px] rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {verifying ? 'Verificando...' : 'Verificar ID'}
                </button>
              </div>
            </div>
          </form>

          {errorMsg && (
            <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300 flex items-start gap-2.5">
              <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {verifiedNick && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                <span>Jugador verificado en servidor LATAM</span>
              </div>
              <div>
                <p className="text-xs text-slate-600 dark:text-slate-400">Nick confirmado</p>
                <p className="font-display text-3xl font-extrabold text-slate-950 dark:text-white mt-0.5 break-all">
                  {verifiedNick}
                </p>
                <p className="text-xs font-mono-num text-slate-600 dark:text-slate-400 mt-1">
                  ID: {playerId.trim()}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  onContinueToCheckout(playerId.trim(), verifiedNick);
                }}
                className="w-full min-h-[48px] rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.99] transition-all"
              >
                Confirmar nick y continuar al pago
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface CheckoutViewProps {
  product: CatalogProduct;
  playerId: string;
  nickVerificado: string;
  activeDiscountPct: number;
  onBack: () => void;
  onOrderCreated: (payload: {
    order: OrderDetail;
    mode: 'B';
    breb?: { key: string; qrDataUrl: string; amountCop: number; expiresAt: string };
  }) => void;
}

export function CheckoutView({
  product,
  playerId,
  nickVerificado,
  activeDiscountPct,
  onBack,
  onOrderCreated,
}: CheckoutViewProps) {
  const [applyDiscount, setApplyDiscount] = useState(activeDiscountPct > 0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const finalCop =
    applyDiscount && activeDiscountPct > 0
      ? Math.max(1000, Math.round((product.precio_venta_cop * (1 - activeDiscountPct / 100)) / 1000) * 1000)
      : product.precio_venta_cop;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    const { ok, data } = await apiFetch<{
      error?: string;
      order?: OrderDetail;
      mode?: 'B';
      breb?: { key: string; qrDataUrl: string; amountCop: number; expiresAt: string };
    }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        productId: product.id,
        playerId,
        nickVerificado,
        metodoPago: 'breb_manual',
        applyDiscount,
      }),
    });
    setSubmitting(false);

    if (!ok || !data.order) {
      setErrorMsg(data.error || 'No fue posible crear la orden.');
      playTone('error');
      return;
    }

    playTone('success');
    onOrderCreated({
      order: data.order,
      mode: 'B',
      breb: data.breb,
    });
  };

  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-orange-500 transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        Cambiar ID o paquete
      </button>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
        <div className="md:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-6">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              Finalizar Recarga
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              No pedimos correo ni número telefónico. Tu recarga se procesa directo a tu ID verificado.
            </p>
          </div>

          <div className="space-y-3">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Método de pago habilitado en COP
            </p>

            <div className="rounded-xl border border-orange-500/50 bg-orange-500/5 p-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <QrCode className="h-4 w-4 text-orange-500 shrink-0" />
                <p className="text-sm font-semibold text-slate-950 dark:text-white">
                  Transferencia directa por Bre-B · Llave @CSO881
                </p>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Paga desde Nequi, Bancolombia, Daviplata o cualquier banco colombiano usando el QR o la llave @CSO881 y adjunta tu comprobante en el siguiente paso.
              </p>
            </div>
          </div>

          {activeDiscountPct > 0 && (
            <label className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 cursor-pointer">
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                Aplicar premio de ruleta ({activeDiscountPct}% de descuento)
              </span>
              <input
                type="checkbox"
                checked={applyDiscount}
                onChange={(e) => setApplyDiscount(e.target.checked)}
              />
            </label>
          )}

          {errorMsg && (
            <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60 transition-all"
          >
            {submitting ? 'Generando orden...' : `Generar orden por ${formatCop(finalCop)}`}
          </button>
        </div>

        <aside className="md:col-span-5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
            Resumen del pedido
          </h2>
          <div className="space-y-3 text-sm border-t border-slate-100 dark:border-white/[0.06] pt-4">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Paquete</span>
              <span className="font-semibold text-right">{product.nombre}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Región</span>
              <span className="font-medium">{product.region}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">ID Jugador</span>
              <span className="font-mono-num font-medium">{playerId}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Nick verificado</span>
              <span className="font-semibold text-blue-600 dark:text-blue-400">{nickVerificado}</span>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-white/[0.08] flex items-baseline justify-between">
            <span className="text-sm font-semibold">Total a pagar</span>
            <span className="font-mono-num text-2xl font-extrabold text-orange-500">
              {formatCop(finalCop)}
            </span>
          </div>
        </aside>
      </form>
    </div>
  );
}

interface PaymentTransferProps {
  order: OrderDetail;
  breb?: { key: string; qrDataUrl: string; amountCop: number; expiresAt: string };
  onComplete: (orderRef: string) => void;
}

export function PaymentTransferView({ order, breb, onComplete }: PaymentTransferProps) {
  const [copied, setCopied] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(15 * 60);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const copyText = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    playTone('click');
    setTimeout(() => setCopied(false), 1800);
  };

  // Subir comprobante Bre-B (nunca marca como pagada ni entrega hasta aprobación admin)
  const handleUploadProof = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!file) {
      setErrorMsg('Adjunta la imagen o PDF de tu comprobante (máximo 5 MB).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('El archivo supera el límite de 5 MB.');
      return;
    }

    const form = new FormData();
    form.append('comprobante', file);

    setUploading(true);
    const { ok, data } = await apiFetch<{ ok?: boolean; message?: string; error?: string }>(
      `/api/orders/${encodeURIComponent(order.order_ref)}/proof`,
      {
        method: 'POST',
        body: form,
      }
    );
    setUploading(false);

    if (!ok) {
      setErrorMsg(data.error || 'No se pudo subir el comprobante.');
      playTone('error');
      return;
    }

    playTone('success');
    setFeedback(data.message || 'Comprobante enviado a verificación.');
    setTimeout(() => onComplete(order.order_ref), 900);
  };

  return (
    <div className="mx-auto max-w-[780px] px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-white/[0.06] pb-4">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Orden {order.order_ref} · {order.nick_verificado}
            </p>
            <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white mt-0.5">
              Pago por Bre-B
            </h1>
          </div>

          <div className="inline-flex items-center gap-2 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3.5 py-2 text-xs font-mono-num font-semibold text-orange-600 dark:text-orange-300">
            <Clock className="h-4 w-4" />
            <span>Expira en {mm}:{ss}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          <div className="md:col-span-5 flex flex-col items-center justify-center rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white p-5">
            {breb?.qrDataUrl ? (
              <img
                src={breb.qrDataUrl}
                alt="Código QR Bre-B para pago"
                className="h-52 w-52 object-contain"
              />
            ) : (
              <QrCode className="h-40 w-40 text-slate-900" />
            )}
            <p className="mt-2 text-xs font-medium text-slate-600 text-center">
              Escanea desde tu app bancaria colombiana
            </p>
          </div>

          <div className="md:col-span-7 space-y-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Monto exacto a transferir</p>
              <p className="font-mono-num text-3xl font-extrabold text-orange-500">
                {formatCop(order.monto_cop)}
              </p>
            </div>

            <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 space-y-2">
              <p className="text-xs font-medium text-blue-700 dark:text-blue-300">
                Llave Bre-B destino
              </p>
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono-num text-2xl font-extrabold text-slate-950 dark:text-white tracking-wide">
                  {breb?.key || '@CSO881'}
                </span>
                <button
                  type="button"
                  onClick={() => copyText(breb?.key || '@CSO881')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors"
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Copiada' : 'Copiar llave'}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-4 py-3 text-xs space-y-1">
              <p className="text-slate-500 dark:text-slate-400">Referencia de la orden</p>
              <p className="font-mono-num font-bold text-slate-900 dark:text-white break-all">
                {order.order_ref}
              </p>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {feedback && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
            {feedback}
          </div>
        )}

        <form onSubmit={handleUploadProof} className="border-t border-slate-100 dark:border-white/[0.06] pt-5 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
            Subir comprobante de transferencia
          </h2>

          <div>
            <label htmlFor="proof-file" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Archivo del comprobante (JPG, PNG, WEBP o PDF · máx. 5 MB)
            </label>
            <input
              id="proof-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="block w-full text-sm text-slate-600 dark:text-slate-300 file:mr-4 file:min-h-[44px] file:rounded-xl file:border-0 file:bg-slate-200 dark:file:bg-[#171C28] file:px-4 file:py-2 file:text-xs file:font-semibold file:text-slate-900 dark:file:text-white hover:file:bg-slate-300"
            />
          </div>

          <button
            type="submit"
            disabled={uploading}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors"
          >
            <Upload className="h-4 w-4" />
            {uploading ? 'Subiendo comprobante...' : 'Enviar comprobante a verificación'}
          </button>
        </form>
      </div>
    </div>
  );
}
