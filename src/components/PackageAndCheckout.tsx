import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gamepad2,
  Gift,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { CatalogProduct, OrderDetail, ProofAnalysisResult, VipSummaryLite } from '../types';
import { apiFetch, formatCop } from '../utils/api';
import { buildPaymentProofSummary, copyToClipboard } from '../utils/clipboard';
import { playRechargeSuccessSound, playTone } from '../utils/sound';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';

function formatTargetFieldLabel(key: string): string {
  switch (key.toLowerCase()) {
    case 'player_id':
      return 'ID de Jugador (Player ID)';
    case 'user_id':
      return 'ID de Usuario (User ID)';
    case 'server_id':
      return 'ID de Servidor (Server ID)';
    case 'zone_id':
      return 'ID de Zona (Zone ID)';
    case 'riot_id':
      return 'Riot ID (Nombre#TAG)';
    case 'uid':
      return 'UID de Cuenta';
    case 'character_id':
      return 'ID de Personaje';
    case 'account_id':
      return 'ID de Cuenta';
    case 'server':
      return 'Servidor';
    default:
      return key
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

interface PackageDetailProps {
  product: CatalogProduct;
  onBack: () => void;
  onContinueToCheckout: (
    playerId: string,
    nick: string,
    targetPayload?: Record<string, string>
  ) => void;
}

export function PackageDetailView({ product, onBack, onContinueToCheckout }: PackageDetailProps) {
  const { isAuthenticated, profile, saveFavoritePlayer } = useAuth();
  const requiresTarget = (product.requires_target ?? 1) === 1;
  const isGiftCard = product.product_type === 'gift_card' || !requiresTarget;
  const isFreeFire = (product.brand || 'Free Fire').toLowerCase() === 'free fire';
  const dynamicFields =
    product.target_fields && product.target_fields.length > 0
      ? product.target_fields
      : ['player_id'];

  const [playerId, setPlayerId] = useState('');
  const [recipientLabel, setRecipientLabel] = useState('');
  const [targetValues, setTargetValues] = useState<Record<string, string>>({});
  const [verifying, setVerifying] = useState(false);
  const [verifiedNick, setVerifiedNick] = useState<string | null>(null);
  const [nickLookupMode, setNickLookupMode] = useState<'verified' | 'manual'>('verified');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isFreeFire && profile?.favoritePlayerId && !playerId) {
      setPlayerId(profile.favoritePlayerId);
    }
    if (profile?.displayName && !recipientLabel) {
      setRecipientLabel(profile.favoriteNick || profile.displayName);
    }
  }, [isFreeFire, profile?.favoritePlayerId, profile?.displayName, profile?.favoriteNick, playerId, recipientLabel]);

  const handleVerifyFreeFire = async (e: React.FormEvent) => {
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
      nickLookupMode?: 'manual' | string;
      error?: string;
    }>('/api/players/validate', {
      method: 'POST',
      body: JSON.stringify({ playerId: clean }),
    });
    setVerifying(false);

    if (!ok || !data.valid || !data.playerName) {
      setErrorMsg(data.error || 'No se encontró ese ID en Free Fire LATAM.');
      playTone('error');
      return;
    }

    setNickLookupMode(data.nickLookupMode === 'manual' ? 'manual' : 'verified');
    setVerifiedNick(data.playerName);
    playTone('success');
    if (data.nickLookupMode !== 'manual') {
      void saveFavoritePlayer(clean, data.playerName);
    }
  };

  const handleContinueGiftCard = (e: React.FormEvent) => {
    e.preventDefault();
    playTone('click');
    const safeNick = recipientLabel.trim().slice(0, 64) || 'Comprador Digital';
    const safeTarget = profile?.favoritePlayerId || 'GIFTCARD';
    onContinueToCheckout(safeTarget, safeNick);
  };

  const handleContinueOtherGame = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanedPayload: Record<string, string> = {};
    for (const field of dynamicFields) {
      const val = (targetValues[field] || '').trim();
      if (!val) {
        setErrorMsg(`Completa el campo "${formatTargetFieldLabel(field)}" para continuar.`);
        playTone('error');
        return;
      }
      cleanedPayload[field] = val.slice(0, 80);
    }

    const primaryTarget =
      cleanedPayload.player_id ||
      cleanedPayload.user_id ||
      Object.values(cleanedPayload)[0] ||
      'JUGADOR';
    const displayNick = `${product.brand || 'Jugador'} · ${primaryTarget}`;
    playTone('success');
    onContinueToCheckout(primaryTarget, displayNick, cleanedPayload);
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
            {product.region} ·{' '}
            {isGiftCard
              ? `${product.brand || 'Tarjeta Digital'} · Entrega de PIN`
              : `${product.brand || 'Free Fire'} · Acreditación automática`}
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
            {isGiftCard
              ? 'Nunca pedimos tu correo, teléfono ni contraseñas. Al acreditarse tu pago por Bre-B, tu código o PIN digital aparece de inmediato en el recibo.'
              : isFreeFire
              ? 'Nunca pedimos tu correo ni contraseña de Garena. Solo necesitamos tu ID numérico para confirmar tu cuenta y acreditar los diamantes directamente.'
              : `Nunca pedimos tu contraseña. Solo necesitamos tu ${dynamicFields
                  .map(formatTargetFieldLabel)
                  .join(' y ')} para acreditar tu recarga en ${product.brand || 'el juego'}.`}
          </p>
        </div>

        <div className="md:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-6">
          {!requiresTarget ? (
            <form onSubmit={handleContinueGiftCard} className="space-y-5">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500 shrink-0">
                  <Gift className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                    Paso 1: Tarjeta Digital sin contraseña ni correo
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Este producto entrega un código / PIN digital directo en pantalla al acreditarse tu transferencia Bre-B.
                  </p>
                </div>
              </div>

              <div>
                <label
                  htmlFor="gift-recipient"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
                >
                  Nombre o alias para tu recibo (opcional)
                </label>
                <input
                  id="gift-recipient"
                  type="text"
                  maxLength={64}
                  placeholder="Ej: Comprador Digital o tu alias"
                  value={recipientLabel}
                  onChange={(e) => setRecipientLabel(e.target.value)}
                  className="min-h-[48px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-4 text-sm text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.99] transition-all"
              >
                Continuar al pago por Bre-B
              </button>
            </form>
          ) : !isFreeFire ? (
            <form onSubmit={handleContinueOtherGame} className="space-y-5">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/15 text-blue-500 shrink-0">
                  <Gamepad2 className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                    Paso 1: Datos de tu cuenta en {product.brand || 'el juego'}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Verifica que el identificador esté exacto antes de generar el pago Bre-B.
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                {dynamicFields.map((fieldKey) => (
                  <div key={fieldKey}>
                    <label
                      htmlFor={`target-${fieldKey}`}
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
                    >
                      {formatTargetFieldLabel(fieldKey)}
                    </label>
                    <input
                      id={`target-${fieldKey}`}
                      type="text"
                      required
                      maxLength={80}
                      placeholder={`Ingresa tu ${formatTargetFieldLabel(fieldKey)}`}
                      value={targetValues[fieldKey] || ''}
                      onChange={(e) =>
                        setTargetValues((prev) => ({
                          ...prev,
                          [fieldKey]: e.target.value,
                        }))
                      }
                      className="min-h-[48px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-4 text-base font-mono-num text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                ))}
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300 flex items-start gap-2.5"
                >
                  <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.99] transition-all"
              >
                Confirmar datos y continuar al pago
              </button>
            </form>
          ) : (
            <>
              <div>
                <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                  Paso 1: Verifica tu ID de Free Fire
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Encuentra tu ID en tu perfil dentro del juego, debajo de tu nombre.
                </p>
              </div>

              <form onSubmit={handleVerifyFreeFire} className="space-y-4">
                <div>
                  <label
                    htmlFor="ff-player-id"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
                  >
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
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300 flex items-start gap-2.5"
                >
                  <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {verifiedNick && (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 space-y-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {nickLookupMode === 'manual'
                        ? 'ID confirmado para entrega directa LATAM'
                        : 'Jugador verificado en servidor LATAM'}
                    </span>
                  </div>
                  <div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {nickLookupMode === 'manual'
                        ? 'Referencia de jugador (editable)'
                        : 'Nick confirmado'}
                    </p>
                    {nickLookupMode === 'manual' ? (
                      <input
                        type="text"
                        maxLength={48}
                        value={verifiedNick}
                        onChange={(e) => setVerifiedNick(e.target.value)}
                        className="mt-1 min-h-[42px] w-full rounded-xl border border-emerald-500/35 bg-white/80 dark:bg-[#090B10] px-3 text-base font-bold text-slate-950 dark:text-white focus:border-emerald-500 focus:outline-none"
                      />
                    ) : (
                      <p className="font-display text-3xl font-extrabold text-slate-950 dark:text-white mt-0.5 break-all">
                        {verifiedNick}
                      </p>
                    )}
                    <p className="text-xs font-mono-num text-slate-600 dark:text-slate-400 mt-1">
                      ID: {playerId.trim()}
                      {isAuthenticated ? ' · Guardado en tu cuenta' : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      playTone('click');
                      const clean = playerId.trim();
                      onContinueToCheckout(
                        clean,
                        verifiedNick.trim() || `Jugador #${clean.slice(-4)}`,
                        { player_id: clean }
                      );
                    }}
                    className="w-full min-h-[48px] rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.99] transition-all"
                  >
                    Confirmar y continuar al pago
                  </button>
                </div>
              )}
            </>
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
  targetPayload?: Record<string, string>;
  activeDiscountPct: number;
  vipSummary?: VipSummaryLite | null;
  onBack: () => void;
  onOrderCreated: (payload: {
    order: OrderDetail;
    mode: 'B';
    breb?: {
      key: string;
      qrDataUrl: string;
      amountCop: number;
      verificationMessage?: string;
      expiresAt: string;
    };
  }) => void;
}

export function CheckoutView({
  product,
  playerId,
  nickVerificado,
  targetPayload,
  activeDiscountPct,
  vipSummary,
  onBack,
  onOrderCreated,
}: CheckoutViewProps) {
  const [applyDiscount, setApplyDiscount] = useState(activeDiscountPct > 0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const vipDiscountPct = vipSummary?.purchaseDiscountPct || 0;
  const rouletteDiscountPct = applyDiscount && activeDiscountPct > 0 ? activeDiscountPct : 0;
  const combinedDiscountPct = Math.min(12, vipDiscountPct + rouletteDiscountPct);

  const finalCop =
    combinedDiscountPct > 0
      ? Math.max(1000, Math.round((product.precio_venta_cop * (1 - combinedDiscountPct / 100)) / 100) * 100)
      : product.precio_venta_cop;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    const { ok, data } = await apiFetch<{
      error?: string;
      order?: OrderDetail;
      mode?: 'B';
      breb?: {
        key: string;
        qrDataUrl: string;
        amountCop: number;
        verificationMessage?: string;
        expiresAt: string;
      };
    }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        productId: product.id,
        playerId,
        nickVerificado,
        targetPayload,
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
        Cambiar datos o paquete
      </button>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
        <div className="md:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-6">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              {(product.requires_target ?? 1) === 0 ? 'Finalizar Compra Digital' : 'Finalizar Recarga'}
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {(product.requires_target ?? 1) === 0
                ? 'No pedimos correo ni número telefónico. Recibirás tu código o PIN digital directo en el recibo.'
                : 'No pedimos correo ni número telefónico. Tu recarga se procesa directo a tu cuenta confirmada.'}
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
                Al generar la orden recibirás un mensaje aleatorio de verificación único. Inclúyelo en la nota de tu transferencia desde Nequi, Bancolombia o Daviplata para que el sistema analice tu comprobante y apruebe tu entrega automáticamente.
              </p>
            </div>
          </div>

          {vipSummary && (vipSummary.purchaseDiscountPct > 0 || vipSummary.purchaseCoinsMultiplier > 1) && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs space-y-1">
              <p className="font-semibold text-amber-800 dark:text-amber-300">
                Beneficio Club VIP · Nivel {vipSummary.tierName}
              </p>
              <p className="text-amber-700 dark:text-amber-200/90 font-mono-num">
                {vipSummary.purchaseDiscountPct > 0
                  ? `${vipSummary.purchaseDiscountPct}% de descuento automático aplicado · `
                  : ''}
                Multiplicador {vipSummary.purchaseCoinsMultiplier}x en Fichas al completar esta compra
              </p>
            </div>
          )}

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
            <div
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300"
            >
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
              <span className="text-slate-500 dark:text-slate-400">Producto</span>
              <span className="font-semibold text-right">{product.nombre}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Región</span>
              <span className="font-medium">{product.region}</span>
            </div>
            {(product.requires_target ?? 1) === 1 ? (
              targetPayload && Object.keys(targetPayload).length > 1 ? (
                Object.entries(targetPayload).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">
                      {formatTargetFieldLabel(k)}
                    </span>
                    <span className="font-mono-num font-medium">{v}</span>
                  </div>
                ))
              ) : (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">ID Cuenta</span>
                    <span className="font-mono-num font-medium">{playerId}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Referencia</span>
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      {nickVerificado}
                    </span>
                  </div>
                </>
              )
            ) : (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Destinatario</span>
                <span className="font-semibold text-blue-600 dark:text-blue-400">
                  {nickVerificado}
                </span>
              </div>
            )}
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
  breb?: {
    key: string;
    qrDataUrl: string;
    amountCop: number;
    verificationMessage?: string;
    expiresAt: string;
  };
  autoDeliveryEnabled?: boolean;
  onComplete: (orderRef: string) => void;
}

export function PaymentTransferView({
  order,
  breb,
  autoDeliveryEnabled = true,
  onComplete,
}: PaymentTransferProps) {
  const { showToast } = useToast();
  const [copiedField, setCopiedField] = useState<'key' | 'message' | 'order' | 'proof' | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(15 * 60);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<ProofAnalysisResult | null>(null);
  const [submittedPending, setSubmittedPending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const verificationMessage = order.verification_message || breb?.verificationMessage || '';

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const handleCopy = async (kind: 'key' | 'message' | 'order' | 'proof', text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) {
      playTone('error');
      showToast({
        title: 'No se pudo copiar automáticamente',
        description: 'Copia el texto manualmente desde la tarjeta.',
        variant: 'error',
        dedupeKey: 'copy-action',
      });
      return;
    }
    setCopiedField(kind);
    playTone('click');
    const labels: Record<'key' | 'message' | 'order' | 'proof', { title: string; description: string }> = {
      key: { title: 'Llave Bre-B copiada', description: text },
      message: {
        title: 'Mensaje de verificación copiado',
        description: 'Pégalo en la nota/concepto de tu transferencia Bre-B',
      },
      order: { title: 'Número de orden copiado', description: text },
      proof: {
        title: 'Comprobante de pago copiado',
        description: `Resumen de la orden ${order.order_ref}`,
      },
    };
    showToast({
      ...labels[kind],
      variant: 'success',
      dedupeKey: 'copy-action',
    });
    setTimeout(() => {
      setCopiedField((prev) => (prev === kind ? null : prev));
    }, 1800);
  };

  // Subir comprobante Bre-B (analiza monto + mensaje aleatorio y auto-aprueba si coincide)
  const handleUploadProof = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setAnalysisResult(null);
    setSubmittedPending(false);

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
    const { ok, data } = await apiFetch<{
      ok?: boolean;
      autoApproved?: boolean;
      analysis?: ProofAnalysisResult;
      estado?: string;
      message?: string;
      error?: string;
    }>(`/api/orders/${encodeURIComponent(order.order_ref)}/proof`, {
      method: 'POST',
      body: form,
    });
    setUploading(false);

    if (!ok) {
      setErrorMsg(data.error || 'No se pudo procesar el comprobante.');
      playTone('error');
      return;
    }

    if (data.autoApproved) {
      if (data.estado === 'completed') {
        playRechargeSuccessSound();
      } else {
        playTone('success');
      }
      setFeedback(data.message || 'Comprobante verificado y pago aprobado automáticamente.');
      setTimeout(() => onComplete(order.order_ref), 1100);
      return;
    }

    if (data.analysis) {
      setAnalysisResult(data.analysis);
      setSubmittedPending(true);
      if (data.analysis.isValidReceipt) {
        playTone('click');
      } else {
        playTone('error');
      }
      return;
    }

    playTone('success');
    setFeedback(data.message || 'Comprobante recibido.');
    setTimeout(() => onComplete(order.order_ref), 1100);
  };

  return (
    <div className="mx-auto max-w-[780px] px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 25 }}
        className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 sm:p-8 space-y-6"
      >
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

        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-5 relative overflow-hidden flex flex-col items-center justify-center rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white p-5">
            <motion.div
              aria-hidden="true"
              initial={{ y: -96, opacity: 0 }}
              animate={{ y: [-92, 92, -92], opacity: [0.15, 0.85, 0.15] }}
              transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
              className="pointer-events-none absolute left-5 right-5 h-0.5 bg-gradient-to-r from-transparent via-blue-500 to-transparent shadow-sm"
            />
            {breb?.qrDataUrl ? (
              <img
                src={breb.qrDataUrl}
                alt="Código QR Bre-B para pago"
                className="relative h-52 w-52 object-contain"
              />
            ) : (
              <QrCode className="relative h-40 w-40 text-slate-900" />
            )}
            <p className="relative mt-2 text-xs font-medium text-slate-600 text-center">
              Escanea desde tu app bancaria colombiana
            </p>
          </div>

          <div className="md:col-span-7 space-y-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Monto exacto a transferir</p>
              <p className="font-mono-num text-3xl font-extrabold text-orange-500 tabular-nums">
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
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => void handleCopy('key', breb?.key || '@CSO881')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedField === 'key' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copiedField === 'key' ? 'Copiada' : 'Copiar llave'}
                </motion.button>
              </div>
            </div>

            {verificationMessage && (
              <div className="rounded-xl border-2 border-orange-500/50 bg-orange-500/10 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">
                    Mensaje de verificación obligatorio
                  </p>
                  <span className="text-[11px] font-semibold text-orange-600 dark:text-orange-400">
                    Aprobación automática
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono-num text-xl sm:text-2xl font-extrabold text-slate-950 dark:text-white tracking-wider">
                    {verificationMessage}
                  </span>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handleCopy('message', verificationMessage)}
                    className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-orange-600 transition-colors whitespace-nowrap shrink-0"
                  >
                    {copiedField === 'message' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copiedField === 'message' ? 'Copiado' : 'Copiar mensaje'}
                  </motion.button>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                  Copia y pega este código en la <strong>nota, descripción o concepto</strong> de tu transferencia Bre-B. Al subir tu comprobante, la plataforma leerá el valor y el mensaje para aprobar tu entrega automáticamente.
                </p>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-4 py-3 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-slate-500 dark:text-slate-400">Número de orden</p>
                  <p className="font-mono-num font-bold text-slate-900 dark:text-white break-all mt-0.5">
                    {order.order_ref}
                  </p>
                </div>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => void handleCopy('order', order.order_ref)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#171C28] px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-orange-500 hover:text-orange-500 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedField === 'order' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedField === 'order' ? 'Orden copiada' : 'Copiar orden'}
                </motion.button>
              </div>

              <div className="pt-2 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">
                  Respaldo rápido de pago y comprobante
                </span>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() =>
                    void handleCopy(
                      'proof',
                      buildPaymentProofSummary(
                        verificationMessage
                          ? { ...order, verification_message: verificationMessage }
                          : order,
                        {
                          brebKey: breb?.key,
                          proofFileName: file?.name || null,
                        }
                      )
                    )
                  }
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-blue-500/35 bg-blue-500/10 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedField === 'proof' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedField === 'proof' ? 'Comprobante copiado' : 'Copiar comprobante'}
                </motion.button>
              </div>
            </div>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {errorMsg && (
            <motion.div
              key="breb-error"
              role="alert"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300"
            >
              {errorMsg}
            </motion.div>
          )}

          {uploading && !feedback && (
            <motion.div
              key="breb-uploading"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="relative overflow-hidden rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3.5 space-y-2"
            >
              <div className="flex items-center gap-2.5 text-sm font-semibold text-amber-700 dark:text-amber-300">
                <motion.span
                  animate={{ rotate: 360 }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
                  className="inline-flex h-4 w-4 rounded-full border-2 border-amber-500 border-t-transparent"
                />
                <span>
                  {autoDeliveryEnabled
                    ? 'Analizando comprobante, monto COP y mensaje de verificación...'
                    : 'Validando y enviando tu comprobante Bre-B...'}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-500/20">
                <motion.div
                  initial={{ x: '-100%' }}
                  animate={{ x: '220%' }}
                  transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                  className="h-full w-1/2 rounded-full bg-amber-500"
                />
              </div>
            </motion.div>
          )}

          {submittedPending && analysisResult && !feedback && (
            <motion.div
              key="breb-analysis-review"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="rounded-2xl border border-amber-500/45 bg-amber-500/10 p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-bold text-slate-950 dark:text-white">
                    Comprobante recibido · En revisión manual
                  </p>
                  <p className="text-xs text-slate-700 dark:text-slate-300">
                    {analysisResult.reason}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white/80 dark:bg-[#090B10]/80 px-3 py-2">
                  <p className="text-slate-500">Monto en comprobante</p>
                  <p className={`font-mono-num font-bold mt-0.5 ${analysisResult.amountMatched ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {analysisResult.detectedAmountCop !== null
                      ? `${formatCop(analysisResult.detectedAmountCop)} (esperado ${formatCop(order.monto_cop)})`
                      : `No detectado (esperado ${formatCop(order.monto_cop)})`}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white/80 dark:bg-[#090B10]/80 px-3 py-2">
                  <p className="text-slate-500">Mensaje de verificación</p>
                  <p className={`font-mono-num font-bold mt-0.5 break-all ${analysisResult.messageMatched ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {analysisResult.detectedMessage
                      ? `${analysisResult.detectedMessage} (esperado ${verificationMessage || '—'})`
                      : `No visible (esperado ${verificationMessage || '—'})`}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Puedes volver a subir otra captura más nítida abajo o pasar al seguimiento manual.
                </p>
                <button
                  type="button"
                  onClick={() => onComplete(order.order_ref)}
                  className="min-h-[40px] rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0"
                >
                  Ver seguimiento manual de mi orden
                </button>
              </div>
            </motion.div>
          )}

          {feedback && (
            <motion.div
              key="breb-verified"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 24 }}
              className="relative overflow-hidden rounded-2xl border border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-teal-500/15 p-4 flex items-center gap-3.5"
            >
              <motion.div
                initial={{ scale: 0.5, rotate: -15 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 380, damping: 18 }}
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500 text-white shrink-0"
              >
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" aria-hidden="true">
                  <motion.path
                    d="M5 13l4 4L19 7"
                    stroke="#FFFFFF"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.4, ease: 'easeOut' }}
                  />
                </svg>
              </motion.div>
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Comprobante verificado automáticamente
                </p>
                <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                  {feedback} Abriendo tu recibo...
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <form onSubmit={handleUploadProof} className="border-t border-slate-100 dark:border-white/[0.06] pt-5 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Subir comprobante de transferencia
            </h2>
            {autoDeliveryEnabled && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                Análisis automático activo: si el comprobante muestra el monto exacto y el mensaje aleatorio{' '}
                <span className="font-mono-num font-bold">{verificationMessage || 'BD-...'}</span>, el pago se acepta y entrega al instante.
              </p>
            )}
          </div>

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

          <motion.button
            type="submit"
            disabled={uploading || Boolean(feedback)}
            whileTap={{ scale: 0.985 }}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors"
          >
            <Upload className="h-4 w-4" />
            {uploading
              ? 'Analizando comprobante...'
              : feedback
              ? 'Abriendo recibo de entrega...'
              : autoDeliveryEnabled
              ? 'Analizar comprobante y acreditar'
              : 'Enviar comprobante a verificación'}
          </motion.button>
        </form>
      </motion.div>
    </div>
  );
}
