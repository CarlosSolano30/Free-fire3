import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  CreditCard,
  ExternalLink,
  Gamepad2,
  Gift,
  Mail,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import type {
  BinanceSessionPayload,
  CardCheckoutPayload,
  CatalogProduct,
  CouponValidationResult,
  OrderDetail,
  ProofAnalysisResult,
  VipSummaryLite,
} from '../types';
import { apiFetch, formatCop, formatOrderAmount } from '../utils/api';
import { buildPaymentProofSummary, copyToClipboard } from '../utils/clipboard';
import { playRechargeSuccessSound, playTone } from '../utils/sound';
import { useAuth } from '../contexts/AuthContext';
import { useCart } from '../contexts/CartContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { useToast } from '../contexts/ToastContext';
import {
  PlayerIdErrorBanner,
  PlayerIdInputAdornment,
  PlayerIdLoadingCard,
  PlayerIdVerifiedCheck,
  VerifyIdButtonLabel,
} from './PlayerIdStatusMotion';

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
  const { addItem, openCart } = useCart();
  const { showToast } = useToast();
  const { selectedCountry, formatProductPrice } = useCurrency();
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
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [otherGameNick, setOtherGameNick] = useState<string | null>(null);
  const [otherGameVerifying, setOtherGameVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastAutoLookupIdRef = useRef<string>('');
  const lookupSeqRef = useRef(0);
  const otherLookupKeyRef = useRef<string>('');
  const otherLookupSeqRef = useRef(0);

  useEffect(() => {
    if (isFreeFire && profile?.favoritePlayerId && !playerId) {
      setPlayerId(profile.favoritePlayerId);
    }
    if (profile?.displayName && !recipientLabel) {
      setRecipientLabel(profile.favoriteNick || profile.displayName);
    }
  }, [isFreeFire, profile?.favoritePlayerId, profile?.displayName, profile?.favoriteNick, playerId, recipientLabel]);

  const executeFreeFireLookup = useCallback(
    async (rawId: string, options?: { silentInvalid?: boolean; force?: boolean }) => {
      const clean = rawId.replace(/\D+/g, '').trim();
      if (!/^\d{5,16}$/.test(clean)) {
        if (!options?.silentInvalid) {
          setErrorMsg('Ingresa un ID numérico válido de Free Fire (5 a 16 dígitos).');
          playTone('error');
        }
        return;
      }

      if (!options?.force && lastAutoLookupIdRef.current === clean && verifiedNick) {
        return;
      }

      const seq = ++lookupSeqRef.current;
      lastAutoLookupIdRef.current = clean;
      setErrorMsg(null);
      setLookupMessage(null);
      setVerifying(true);

      const { ok, data } = await apiFetch<{
        ok: boolean;
        valid?: boolean;
        found?: boolean;
        playerName?: string | null;
        nickLookupMode?: 'manual' | 'verified' | string;
        lookupMessage?: string;
        error?: string;
      }>('/api/players/validate', {
        method: 'POST',
        body: JSON.stringify({ brand: 'Free Fire', playerId: clean }),
      });

      if (seq !== lookupSeqRef.current) return;
      setVerifying(false);

      if (!ok || !data.valid || !data.playerName) {
        setVerifiedNick(null);
        setErrorMsg(data.error || 'No se encontró ese ID en Free Fire LATAM.');
        if (!options?.silentInvalid) playTone('error');
        return;
      }

      const mode = data.nickLookupMode === 'manual' ? 'manual' : 'verified';
      setNickLookupMode(mode);
      setLookupMessage(data.lookupMessage || null);
      setVerifiedNick(data.playerName);
      if (!options?.silentInvalid || mode === 'verified') {
        playTone('success');
      }
      if (mode === 'verified') {
        void saveFavoritePlayer(clean, data.playerName);
      }
    },
    [saveFavoritePlayer, verifiedNick]
  );

  // Auto-consultar nombre al pegar o terminar de escribir un ID Free Fire (5+ dígitos)
  useEffect(() => {
    if (!requiresTarget || !isFreeFire) return;
    const clean = playerId.replace(/\D+/g, '').trim();
    if (clean.length < 5 || clean.length > 16) return;
    if (lastAutoLookupIdRef.current === clean) return;

    const timer = window.setTimeout(() => {
      void executeFreeFireLookup(clean, { silentInvalid: true });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [playerId, requiresTarget, isFreeFire, executeFreeFireLookup]);

  // Auto-consultar nombre para otros juegos (Roblox, Mobile Legends, etc.) cuando pegan su ID
  useEffect(() => {
    if (!requiresTarget || isFreeFire) return;
    const primaryTarget = (
      targetValues.player_id ||
      targetValues.user_id ||
      targetValues.game_user_id ||
      targetValues.uid ||
      Object.values(targetValues)[0] ||
      ''
    ).trim();
    const zoneVal = (
      targetValues.zone_id ||
      targetValues.server_id ||
      targetValues.game_zone_id ||
      targetValues.server ||
      ''
    ).trim();

    const minLen = (product.brand || '').toLowerCase().includes('roblox') ? 1 : 2;
    if (primaryTarget.length < minLen) {
      setOtherGameNick(null);
      otherLookupKeyRef.current = '';
      return;
    }

    const brand = (product.brand || '').trim();
    const lookupKey = `${brand}:${primaryTarget}:${zoneVal}`;
    if (otherLookupKeyRef.current === lookupKey) return;

    const timer = window.setTimeout(async () => {
      const seq = ++otherLookupSeqRef.current;
      otherLookupKeyRef.current = lookupKey;
      setOtherGameVerifying(true);
      const { ok, data } = await apiFetch<{
        ok?: boolean;
        found?: boolean;
        playerName?: string | null;
      }>('/api/players/validate', {
        method: 'POST',
        body: JSON.stringify({
          brand,
          playerId: primaryTarget,
          zoneId: zoneVal,
          targetPayload: targetValues,
        }),
      });
      if (seq !== otherLookupSeqRef.current) return;
      setOtherGameVerifying(false);
      if (ok && data.found && data.playerName) {
        setOtherGameNick(data.playerName);
        playTone('success');
      } else {
        setOtherGameNick(null);
      }
    }, 380);

    return () => window.clearTimeout(timer);
  }, [requiresTarget, isFreeFire, product.brand, targetValues]);

  const handleVerifyFreeFire = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = playerId.replace(/\D+/g, '').trim();
    setPlayerId(clean);
    await executeFreeFireLookup(clean, { silentInvalid: false, force: true });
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
      cleanedPayload.game_user_id ||
      Object.values(cleanedPayload)[0] ||
      'JUGADOR';
    const displayNick = otherGameNick || `${product.brand || 'Jugador'} · ${primaryTarget}`;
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
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Total en {selectedCountry.name} ({selectedCountry.currency})
            </p>
            <p className="font-mono-num text-3xl font-extrabold text-orange-500 mt-1">
              {formatProductPrice(product)}
            </p>
            {selectedCountry.currency !== 'COP' && (
              <p className="text-[11px] font-mono-num text-slate-500 mt-1">
                Base Colombia: {formatCop(product.precio_venta_cop)} · Binance:{' '}
                {(product.precio_usdt ?? product.precio_venta_cop / 3500).toFixed(2)} USDT
              </p>
            )}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {isGiftCard
              ? 'Nunca pedimos contraseñas de tus plataformas. Puedes pagar con Tarjeta, Binance Pay / USDT o Bre-B Colombia y recibir tu código en pantalla y por correo.'
              : isFreeFire
              ? 'Nunca pedimos contraseña de Garena. Solo necesitamos tu ID numérico para confirmar tu cuenta y enviarte confirmación por correo al llegar tus diamantes.'
              : `Nunca pedimos contraseña. Solo necesitamos tu ${dynamicFields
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
                    Paso 1: Tarjeta Digital sin contraseña
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Entrega inmediata de código o PIN en tu recibo al acreditarse tu pago por Tarjeta, Binance Pay o Bre-B.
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

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="submit"
                  className="flex-1 min-h-[48px] rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.99] transition-all"
                >
                  Continuar al método de pago
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const safeNick = recipientLabel.trim().slice(0, 64) || 'Comprador Digital';
                    addItem(product, {
                      quantity: 1,
                      playerId: profile?.favoritePlayerId || 'GIFTCARD',
                      nickVerificado: safeNick,
                    });
                    playTone('success');
                    showToast({ title: 'Agregado al carrito', description: product.nombre, variant: 'success' });
                    openCart();
                  }}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] px-4 py-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-orange-500 hover:text-orange-500 transition-colors whitespace-nowrap"
                >
                  <ShoppingCart className="h-4 w-4" />
                  Agregar al carrito
                </button>
              </div>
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
                    Verifica que el identificador esté exacto antes de elegir el pago en tu país.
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

              <AnimatePresence mode="wait" initial={false}>
                {otherGameVerifying && !otherGameNick && (
                  <PlayerIdLoadingCard
                    key="other-loading"
                    compact
                    label={`Buscando nombre de jugador en ${product.brand || 'el juego'}...`}
                  />
                )}

                {!otherGameVerifying && otherGameNick && (
                  <motion.div
                    key={`other-verified-${otherGameNick}`}
                    initial={{ opacity: 0, y: 10, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 space-y-0.5"
                  >
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <PlayerIdVerifiedCheck />
                      Jugador encontrado
                    </p>
                    <p className="font-display text-lg font-bold text-slate-950 dark:text-white break-all">
                      {otherGameNick}
                    </p>
                  </motion.div>
                )}

                {!otherGameVerifying && errorMsg && (
                  <PlayerIdErrorBanner key={`other-err-${errorMsg}`} message={errorMsg} />
                )}
              </AnimatePresence>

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
                    <div className="relative flex-1">
                      <input
                        id="ff-player-id"
                        type="text"
                        inputMode="numeric"
                        placeholder="Pega tu ID aquí (ej: 2379867405)"
                        value={playerId}
                        onChange={(e) => {
                          const cleaned = e.target.value.replace(/\D+/g, '').slice(0, 16);
                          setPlayerId(cleaned);
                          if (cleaned !== lastAutoLookupIdRef.current) {
                            setVerifiedNick(null);
                            setLookupMessage(null);
                            setErrorMsg(null);
                            lastAutoLookupIdRef.current = '';
                          }
                        }}
                        onPaste={(e) => {
                          const pasted = e.clipboardData.getData('text').replace(/\D+/g, '').slice(0, 16);
                          if (pasted.length >= 5) {
                            e.preventDefault();
                            setPlayerId(pasted);
                            void executeFreeFireLookup(pasted, { silentInvalid: false, force: true });
                          }
                        }}
                        className={`min-h-[48px] w-full rounded-xl border bg-slate-50 dark:bg-[#090B10] pl-4 pr-10 text-base font-mono-num text-slate-900 dark:text-white transition-colors focus:outline-none ${
                          verifying
                            ? 'border-blue-500/70 ring-2 ring-blue-500/15'
                            : verifiedNick
                            ? 'border-emerald-500/60 ring-2 ring-emerald-500/15'
                            : errorMsg
                            ? 'border-red-500/60 ring-2 ring-red-500/15'
                            : 'border-slate-300 dark:border-white/[0.14] focus:border-blue-500'
                        }`}
                      />
                      <PlayerIdInputAdornment
                        verifying={verifying}
                        verified={Boolean(verifiedNick)}
                        hasError={Boolean(errorMsg)}
                      />
                    </div>
                    <motion.button
                      type="submit"
                      disabled={verifying}
                      whileHover={verifying ? undefined : { scale: 1.015 }}
                      whileTap={verifying ? undefined : { scale: 0.97 }}
                      transition={{ type: 'spring', stiffness: 460, damping: 28 }}
                      className={`min-h-[48px] min-w-[144px] rounded-xl px-6 py-3 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-80 ${
                        verifiedNick && !verifying
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-blue-600 hover:bg-blue-700'
                      }`}
                    >
                      <VerifyIdButtonLabel
                        verifying={verifying}
                        verified={Boolean(verifiedNick)}
                        idleLabel="Verificar ID"
                        loadingLabel="Buscando..."
                        verifiedLabel="Verificado"
                      />
                    </motion.button>
                  </div>
                </div>
              </form>

              <AnimatePresence mode="wait" initial={false}>
                {verifying && (
                  <PlayerIdLoadingCard
                    key="ff-loading"
                    label="Consultando el nombre del jugador para este ID..."
                  />
                )}

                {!verifying && errorMsg && (
                  <PlayerIdErrorBanner key={`ff-err-${errorMsg}`} message={errorMsg} />
                )}

                {!verifying && verifiedNick && (
                  <motion.div
                    key={`ff-verified-${playerId.trim()}-${nickLookupMode}`}
                    initial={{ opacity: 0, y: 12, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8, scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                    className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 space-y-4"
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <PlayerIdVerifiedCheck />
                      <span>
                        {nickLookupMode === 'manual'
                          ? 'ID confirmado para entrega directa LATAM'
                          : 'Nombre del jugador encontrado'}
                      </span>
                    </div>
                    <div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {nickLookupMode === 'manual'
                          ? 'Nombre de referencia (editable)'
                          : 'Nombre en el juego'}
                      </p>
                      {nickLookupMode === 'manual' ? (
                        <>
                          <input
                            type="text"
                            maxLength={48}
                            value={verifiedNick}
                            onChange={(e) => setVerifiedNick(e.target.value)}
                            className="mt-1 min-h-[42px] w-full rounded-xl border border-emerald-500/35 bg-white/80 dark:bg-[#090B10] px-3 text-base font-bold text-slate-950 dark:text-white focus:border-emerald-500 focus:outline-none"
                          />
                          {lookupMessage && (
                            <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                              {lookupMessage}
                            </p>
                          )}
                        </>
                      ) : (
                        <motion.p
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: 0.05, duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                          className="font-display text-3xl font-extrabold text-slate-950 dark:text-white mt-0.5 break-all"
                        >
                          {verifiedNick}
                        </motion.p>
                      )}
                      <p className="text-xs font-mono-num text-slate-600 dark:text-slate-400 mt-1">
                        ID: {playerId.trim()}
                        {isAuthenticated ? ' · Guardado en tu cuenta' : ''}
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <motion.button
                        type="button"
                        whileHover={{ scale: 1.012, y: -1 }}
                        whileTap={{ scale: 0.98 }}
                        transition={{ type: 'spring', stiffness: 450, damping: 28 }}
                        onClick={() => {
                          playTone('click');
                          const clean = playerId.trim();
                          onContinueToCheckout(
                            clean,
                            verifiedNick.trim() || `Jugador #${clean.slice(-4)}`,
                            { player_id: clean }
                          );
                        }}
                        className="flex-1 min-h-[48px] rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 transition-colors"
                      >
                        Confirmar y continuar al pago
                      </motion.button>
                      <button
                        type="button"
                        onClick={() => {
                          const clean = playerId.trim();
                          addItem(product, {
                            quantity: 1,
                            playerId: clean,
                            nickVerificado: verifiedNick.trim() || `Jugador #${clean.slice(-4)}`,
                            targetPayload: { player_id: clean },
                          });
                          playTone('success');
                          showToast({ title: 'Agregado al carrito', description: product.nombre, variant: 'success' });
                          openCart();
                        }}
                        className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-white/70 dark:bg-[#090B10]/70 px-4 py-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 transition-colors whitespace-nowrap"
                      >
                        <ShoppingCart className="h-4 w-4" />
                        Al carrito
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type CheckoutPaymentMethod = 'breb_manual' | 'binance_pay' | 'card_checkout';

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
    mode: 'B' | 'BINANCE' | 'CARD';
    breb?: {
      key: string;
      qrDataUrl: string;
      amountCop: number;
      verificationMessage?: string;
      expiresAt: string;
    };
    binance?: BinanceSessionPayload;
    card?: CardCheckoutPayload;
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
  const { profile } = useAuth();
  const { selectedCountry, paymentMethods, formatLocal, estimateLocalFromCop } = useCurrency();

  const [selectedMethod, setSelectedMethod] = useState<CheckoutPaymentMethod>(() => {
    if (selectedCountry.supportsBreb) return 'breb_manual';
    if (paymentMethods.card.enabled) return 'card_checkout';
    if (paymentMethods.binance.enabled) return 'binance_pay';
    return 'card_checkout';
  });
  const [customerEmail, setCustomerEmail] = useState(() =>
    profile?.hasRealEmail && profile.email ? profile.email : ''
  );
  const [applyDiscount, setApplyDiscount] = useState(activeDiscountPct > 0);
  const [couponDraft, setCouponDraft] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResult | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (profile?.hasRealEmail && profile.email && !customerEmail) {
      setCustomerEmail(profile.email);
    }
  }, [profile?.hasRealEmail, profile?.email, customerEmail]);

  useEffect(() => {
    if (!selectedCountry.supportsBreb && selectedMethod === 'breb_manual') {
      setSelectedMethod(paymentMethods.card.enabled ? 'card_checkout' : 'binance_pay');
    }
  }, [selectedCountry.supportsBreb, selectedMethod, paymentMethods.card.enabled]);

  const vipDiscountPct = vipSummary?.purchaseDiscountPct || 0;
  const rouletteDiscountPct = applyDiscount && activeDiscountPct > 0 ? activeDiscountPct : 0;
  const combinedDiscountPct = Math.min(12, vipDiscountPct + rouletteDiscountPct);

  const subtotalCop =
    combinedDiscountPct > 0
      ? Math.max(1000, Math.round((product.precio_venta_cop * (1 - combinedDiscountPct / 100)) / 100) * 100)
      : product.precio_venta_cop;

  const couponDiscountCop = (() => {
    if (!appliedCoupon?.valid) return 0;
    const cap = Math.max(0, Math.min(subtotalCop - 1000, Math.round((subtotalCop * 0.5) / 100) * 100));
    if (appliedCoupon.discountType === 'pct') {
      const pct = Math.min(50, Math.max(1, Number(appliedCoupon.discountValue) || 0));
      const raw = Math.round((subtotalCop * pct) / 100 / 100) * 100;
      return Math.max(0, Math.min(raw, cap));
    }
    const fixed = Math.max(100, Math.round((Number(appliedCoupon.discountValue) || 0) / 100) * 100);
    return Math.max(0, Math.min(fixed, cap));
  })();

  const finalCop = Math.max(1000, subtotalCop - couponDiscountCop);
  const effectiveRatio = product.precio_venta_cop > 0 ? finalCop / product.precio_venta_cop : 1;

  const baseLocalAmount =
    typeof product.precio_local === 'number' &&
    product.currency?.toUpperCase() === selectedCountry.currency
      ? product.precio_local
      : estimateLocalFromCop(product.precio_venta_cop).amountLocal;

  const step = selectedCountry.roundingStep || 1;
  const finalLocalAmount =
    selectedCountry.currency === 'COP'
      ? finalCop
      : effectiveRatio < 0.9999
      ? Math.max(
          step,
          Number(
            (Math.ceil((baseLocalAmount * effectiveRatio) / step) * step).toFixed(
              selectedCountry.decimals
            )
          )
        )
      : baseLocalAmount;

  const baseUsdt =
    typeof product.precio_usdt === 'number' && product.precio_usdt > 0
      ? product.precio_usdt
      : estimateLocalFromCop(product.precio_venta_cop).amountUsdt;
  const finalUsdt = Number(
    Math.max(0.1, effectiveRatio < 0.9999 ? baseUsdt * effectiveRatio : baseUsdt).toFixed(2)
  );

  const handleApplyCoupon = async () => {
    const clean = couponDraft.trim().toUpperCase();
    if (!clean) {
      setCouponError('Ingresa un código de cupón.');
      return;
    }
    setCouponError(null);
    setValidatingCoupon(true);
    const { ok, data } = await apiFetch<CouponValidationResult>('/api/coupons/validate', {
      method: 'POST',
      body: JSON.stringify({ code: clean, amountCop: subtotalCop }),
    });
    setValidatingCoupon(false);
    if (!ok || !data.valid) {
      setAppliedCoupon(null);
      setCouponError(data.error || 'Cupón inválido o vencido.');
      playTone('error');
      return;
    }
    setAppliedCoupon(data);
    setCouponDraft(data.code || clean);
    playTone('success');
  };

  const displayTotalLabel =
    selectedMethod === 'breb_manual'
      ? formatCop(finalCop)
      : selectedMethod === 'binance_pay'
      ? `${finalUsdt.toFixed(2)} USDT`
      : formatLocal(finalLocalAmount, selectedCountry.currency);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedEmail = customerEmail.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(trimmedEmail)) {
      setErrorMsg('Revisa el formato de tu correo electrónico para recibir la confirmación de entrega.');
      playTone('error');
      return;
    }

    setSubmitting(true);

    const { ok, data } = await apiFetch<{
      error?: string;
      order?: OrderDetail;
      mode?: 'B' | 'BINANCE' | 'CARD';
      breb?: {
        key: string;
        qrDataUrl: string;
        amountCop: number;
        verificationMessage?: string;
        expiresAt: string;
      };
      binance?: BinanceSessionPayload;
      card?: CardCheckoutPayload;
    }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        productId: product.id,
        playerId,
        nickVerificado,
        targetPayload,
        metodoPago: selectedMethod,
        applyDiscount,
        couponCode: appliedCoupon?.valid ? appliedCoupon.code : undefined,
        currency: selectedMethod === 'breb_manual' ? 'COP' : selectedCountry.currency,
        countryCode: selectedMethod === 'breb_manual' ? 'CO' : selectedCountry.code,
        customerEmail: trimmedEmail || undefined,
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
      mode: data.mode || (selectedMethod === 'binance_pay' ? 'BINANCE' : selectedMethod === 'card_checkout' ? 'CARD' : 'B'),
      breb: data.breb,
      binance: data.binance,
      card: data.card,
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
              País seleccionado: <strong>{selectedCountry.name} ({selectedCountry.currency})</strong>. Elige tu método de pago disponible y confirma tu correo para enviarte aviso cuando lleguen tus diamantes o códigos.
            </p>
          </div>

          <div className="space-y-3">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Elige tu método de pago
            </p>

            {/* Tarjeta Crédito / Débito (Todos los países) */}
            <button
              type="button"
              onClick={() => setSelectedMethod('card_checkout')}
              className={`w-full text-left rounded-xl border p-4 space-y-1.5 transition-all ${
                selectedMethod === 'card_checkout'
                  ? 'border-orange-500 bg-orange-500/5 ring-1 ring-orange-500/30'
                  : 'border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-blue-500 shrink-0" />
                  <span className="text-sm font-semibold text-slate-950 dark:text-white">
                    Tarjeta Crédito / Débito ({selectedCountry.currency})
                  </span>
                </div>
                <span className="font-mono-num text-xs font-bold text-slate-900 dark:text-white">
                  {formatLocal(finalLocalAmount, selectedCountry.currency)}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {paymentMethods.card.enabled
                  ? 'Checkout seguro certificado con Visa, Mastercard o Amex en tu moneda local y acreditación automática al aprobarse.'
                  : 'Pasarela de tarjetas pendiente de activar en Panel Admin (Stripe, Wompi o Mercado Pago).'}
              </p>
            </button>

            {/* Binance Pay / USDT (Internacional) */}
            <button
              type="button"
              onClick={() => setSelectedMethod('binance_pay')}
              className={`w-full text-left rounded-xl border p-4 space-y-1.5 transition-all ${
                selectedMethod === 'binance_pay'
                  ? 'border-orange-500 bg-orange-500/5 ring-1 ring-orange-500/30'
                  : 'border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className="text-sm font-semibold text-slate-950 dark:text-white">
                    Binance Pay / USDT (Todos los países)
                  </span>
                </div>
                <span className="font-mono-num text-xs font-bold text-amber-600 dark:text-amber-400">
                  {finalUsdt.toFixed(2)} USDT
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {paymentMethods.binance.enabled
                  ? `Paga sin fronteras con Binance Pay ID${paymentMethods.binance.payId ? ` (${paymentMethods.binance.payId})` : ''} o red USDT TRC20/BEP20.`
                  : 'Binance Pay / wallet USDT pendiente de configurar en Panel Admin.'}
              </p>
            </button>

            {/* Bre-B Colombia */}
            <button
              type="button"
              disabled={!selectedCountry.supportsBreb}
              onClick={() => setSelectedMethod('breb_manual')}
              className={`w-full text-left rounded-xl border p-4 space-y-1.5 transition-all ${
                !selectedCountry.supportsBreb
                  ? 'opacity-50 cursor-not-allowed border-slate-200 dark:border-white/[0.06]'
                  : selectedMethod === 'breb_manual'
                  ? 'border-orange-500 bg-orange-500/5 ring-1 ring-orange-500/30'
                  : 'border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.2]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-orange-500 shrink-0" />
                  <span className="text-sm font-semibold text-slate-950 dark:text-white">
                    Bre-B Colombia · Llave @CSO881
                  </span>
                </div>
                <span className="font-mono-num text-xs font-bold text-orange-500">
                  {formatCop(finalCop)}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {selectedCountry.supportsBreb
                  ? 'Transferencia inmediata desde Nequi, Bancolombia o Daviplata en COP con verificación automática del comprobante.'
                  : 'Disponible únicamente cuando seleccionas Colombia (COP). Para otros países usa Tarjeta o Binance Pay.'}
              </p>
            </button>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="checkout-email"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              <Mail className="h-3.5 w-3.5 text-orange-500" />
              Correo para notificarte cuando lleguen tus diamantes
            </label>
            <input
              id="checkout-email"
              type="email"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              placeholder="tu@correo.com (te avisamos apenas se complete la recarga)"
              className="min-h-[46px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-sm text-slate-900 dark:text-white focus:border-orange-500 focus:outline-none"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {profile?.provider === 'google' && profile.hasRealEmail
                ? `Conectado con Google (${profile.email}): enviaremos confirmación automática a este correo apenas se complete la recarga.`
                : profile?.hasRealEmail
                ? 'Tomado de tu cuenta verificada; puedes cambiarlo para este pedido si prefieres.'
                : 'Opcional si compras rápido; inicia sesión con Google o escribe tu correo para recibir la confirmación automática.'}
            </p>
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

          {/* Cupón promocional */}
          <div className="space-y-2 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50/60 dark:bg-[#0D1119] p-3.5">
            <label htmlFor="checkout-coupon" className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-orange-500" />
              <span>¿Tienes un código de cupón?</span>
            </label>
            {appliedCoupon?.valid ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs">
                <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-300">
                  {appliedCoupon.code} · {appliedCoupon.summary} (-{formatCop(couponDiscountCop)})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAppliedCoupon(null);
                    setCouponError(null);
                  }}
                  aria-label="Quitar cupón"
                  className="text-emerald-700 dark:text-emerald-300 hover:text-red-500"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  id="checkout-coupon"
                  type="text"
                  value={couponDraft}
                  onChange={(e) => {
                    setCouponDraft(e.target.value.toUpperCase());
                    setCouponError(null);
                  }}
                  placeholder="Ej: BOOYAH10"
                  className="min-h-[40px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 font-mono-num text-xs uppercase focus:border-orange-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={validatingCoupon}
                  onClick={() => void handleApplyCoupon()}
                  className="min-h-[40px] rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 px-4 text-xs font-semibold hover:opacity-90 disabled:opacity-60 transition-opacity"
                >
                  {validatingCoupon ? 'Validando...' : 'Aplicar'}
                </button>
              </div>
            )}
            {couponError && <p className="text-[11px] font-medium text-red-500">{couponError}</p>}
          </div>

          {selectedMethod === 'card_checkout' && !paymentMethods.card.enabled && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
              Aún falta configurar Stripe, Wompi o Mercado Pago en el Panel Admin para habilitar cobros con tarjeta.
            </div>
          )}
          {selectedMethod === 'binance_pay' && !paymentMethods.binance.enabled && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
              Aún falta configurar el Binance Pay ID o la dirección USDT en el Panel Admin.
            </div>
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
            {submitting ? 'Generando orden...' : `Continuar y pagar ${displayTotalLabel}`}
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
              <span className="text-slate-500 dark:text-slate-400">País / Moneda</span>
              <span className="font-medium">
                {selectedMethod === 'breb_manual'
                  ? 'Colombia (COP)'
                  : `${selectedCountry.name} (${selectedCountry.currency})`}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">Región producto</span>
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
            {customerEmail.trim() && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Correo aviso</span>
                <span className="font-mono-num text-xs text-emerald-600 dark:text-emerald-400 truncate max-w-[180px]">
                  {customerEmail.trim()}
                </span>
              </div>
            )}
            {couponDiscountCop > 0 && appliedCoupon?.valid && (
              <div className="flex justify-between gap-2 text-emerald-600 dark:text-emerald-400">
                <span>Cupón {appliedCoupon.code}</span>
                <span className="font-mono-num font-semibold">-{formatCop(couponDiscountCop)}</span>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-white/[0.08] flex items-baseline justify-between">
            <span className="text-sm font-semibold">Total a pagar</span>
            <span className="font-mono-num text-2xl font-extrabold text-orange-500">
              {displayTotalLabel}
            </span>
          </div>
          {selectedMethod !== 'breb_manual' && (
            <p className="text-[11px] font-mono-num text-slate-500 text-right">
              Referencia Colombia: {formatCop(finalCop)} · {finalUsdt.toFixed(2)} USDT
            </p>
          )}
        </aside>
      </form>
    </div>
  );
}

interface PaymentTransferProps {
  order: OrderDetail;
  mode?: 'B' | 'BINANCE' | 'CARD';
  breb?: {
    key: string;
    qrDataUrl: string;
    amountCop: number;
    verificationMessage?: string;
    expiresAt: string;
  };
  binance?: BinanceSessionPayload;
  card?: CardCheckoutPayload;
  autoDeliveryEnabled?: boolean;
  onComplete: (orderRef: string) => void;
}

export function PaymentTransferView({
  order,
  mode,
  breb,
  binance,
  card,
  autoDeliveryEnabled = true,
  onComplete,
}: PaymentTransferProps) {
  const { showToast } = useToast();
  const [copiedField, setCopiedField] = useState<'key' | 'order' | 'proof' | 'trc20' | 'bep20' | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(15 * 60);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [checkingCard, setCheckingCard] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<ProofAnalysisResult | null>(null);
  const [submittedPending, setSubmittedPending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effectiveMode: 'B' | 'BINANCE' | 'CARD' =
    mode ||
    (order.metodo_pago === 'binance_pay'
      ? 'BINANCE'
      : order.metodo_pago === 'card_checkout'
      ? 'CARD'
      : 'B');

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  const handleCopy = async (
    kind: 'key' | 'order' | 'proof' | 'trc20' | 'bep20',
    text: string
  ) => {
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
    const labels: Record<
      'key' | 'order' | 'proof' | 'trc20' | 'bep20',
      { title: string; description: string }
    > = {
      key: {
        title: effectiveMode === 'BINANCE' ? 'Binance Pay ID copiado' : 'Llave Bre-B copiada',
        description: text,
      },
      trc20: { title: 'Wallet USDT TRC20 copiada', description: text },
      bep20: { title: 'Wallet USDT BEP20 copiada', description: text },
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

  const handleConfirmCardPayment = async () => {
    setErrorMsg(null);
    setCheckingCard(true);
    const { ok, data } = await apiFetch<{
      ok?: boolean;
      paid?: boolean;
      estado?: string;
      message?: string;
      error?: string;
    }>(`/api/orders/${encodeURIComponent(order.order_ref)}/card/confirm`, {
      method: 'POST',
      body: JSON.stringify({
        provider: card?.provider && card.provider !== 'none' ? card.provider : undefined,
        sessionId: card?.sessionId || order.payment_id || undefined,
      }),
    });
    setCheckingCard(false);

    if (!ok) {
      setErrorMsg(data.error || 'No se pudo consultar el estado del pago con tarjeta.');
      playTone('error');
      return;
    }

    const isVerifiedPaid = Boolean(
      data.paid ||
        data.estado === 'completed' ||
        data.estado === 'paid' ||
        data.estado === 'delivering' ||
        data.estado === 'manual_review'
    );

    if (isVerifiedPaid) {
      if (data.estado === 'completed') {
        playRechargeSuccessSound();
      } else {
        playTone('success');
      }
      setFeedback(data.message || 'Pago con tarjeta confirmado.');
      setTimeout(() => onComplete(order.order_ref), 900);
      return;
    }

    playTone('click');
    setErrorMsg(
      data.message ||
        'La pasarela aún reporta el pago pendiente. Completa el checkout seguro arriba y vuelve a verificar.'
    );
  };

  // Subir comprobante (Bre-B o Binance Pay / USDT)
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

  const amountUsdt = Number(binance?.amountUsdt ?? order.monto_usdt ?? 0).toFixed(2);
  const cardUrl = card?.checkoutUrl || order.external_checkout_url || null;

  if (effectiveMode === 'CARD') {
    const providerTitle =
      card?.provider === 'stripe'
        ? 'Stripe Checkout'
        : card?.provider === 'wompi'
        ? 'Wompi Tarjetas'
        : card?.provider === 'mercadopago'
        ? 'Mercado Pago'
        : 'Pasarela Segura de Tarjetas';

    return (
      <div className="mx-auto max-w-[740px] px-4 sm:px-6 py-8 sm:py-12 space-y-6">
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
                Pago Seguro con Tarjeta
              </h1>
            </div>
            <div className="inline-flex items-center gap-2 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2 text-xs font-mono-num font-semibold text-blue-600 dark:text-blue-300">
              <CreditCard className="h-4 w-4" />
              <span>{providerTitle}</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400">Total a cobrar</span>
              <span className="font-mono-num text-3xl font-extrabold text-orange-500">
                {formatOrderAmount(order)}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Por seguridad bancaria (PCI-DSS), ingresarás los datos de tu tarjeta directamente en el checkout oficial de <strong>{providerTitle}</strong>. Al completar el pago regresarás aquí automáticamente y recibirás tu confirmación por correo.
            </p>
            {order.customer_email && (
              <p className="text-[11px] font-mono-num text-emerald-600 dark:text-emerald-400">
                Correo de confirmación: {order.customer_email}
              </p>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300"
            >
              {errorMsg}
            </div>
          )}

          {feedback && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>{feedback} Abriendo tu recibo...</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            {cardUrl && (
              <button
                type="button"
                onClick={() => {
                  window.location.href = cardUrl;
                }}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 transition-colors"
              >
                <ExternalLink className="h-4 w-4" />
                Ir a pagar con Tarjeta
              </button>
            )}
            <button
              type="button"
              disabled={checkingCard}
              onClick={() => void handleConfirmCardPayment()}
              className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:border-blue-500 disabled:opacity-60 transition-colors"
            >
              <RefreshCw className={`h-4 w-4 ${checkingCard ? 'animate-spin' : ''}`} />
              {checkingCard ? 'Verificando pago...' : 'Ya pagué · Verificar confirmación'}
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  const isBinance = effectiveMode === 'BINANCE';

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
              {isBinance ? 'Pago Internacional con Binance Pay / USDT' : 'Pago por Bre-B Colombia'}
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
            {isBinance ? (
              binance?.qrDataUrl ? (
                <img
                  src={binance.qrDataUrl}
                  alt="Código QR Binance Pay / USDT"
                  className="relative h-52 w-52 object-contain"
                />
              ) : (
                <QrCode className="relative h-40 w-40 text-slate-900" />
              )
            ) : breb?.qrDataUrl ? (
              <img
                src={breb.qrDataUrl}
                alt="Código QR Bre-B para pago"
                className="relative h-52 w-52 object-contain"
              />
            ) : (
              <QrCode className="relative h-40 w-40 text-slate-900" />
            )}
            <p className="relative mt-2 text-xs font-medium text-slate-600 text-center">
              {isBinance
                ? 'Escanea desde tu app de Binance'
                : 'Escanea desde tu app bancaria colombiana'}
            </p>
            {isBinance && binance?.checkoutUrl && (
              <button
                type="button"
                onClick={() => {
                  window.location.href = binance.checkoutUrl!;
                }}
                className="relative mt-3 w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir Binance Pay
              </button>
            )}
          </div>

          <div className="md:col-span-7 space-y-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Monto exacto a transferir</p>
              <p className="font-mono-num text-3xl font-extrabold text-orange-500 tabular-nums">
                {isBinance ? `${amountUsdt} USDT` : formatCop(order.monto_cop)}
              </p>
              {isBinance && order.currency && order.currency !== 'COP' && order.monto_local && (
                <p className="text-[11px] font-mono-num text-slate-500 mt-0.5">
                  Referencia local: {formatOrderAmount({ ...order, metodo_pago: 'card_checkout' })}
                </p>
              )}
            </div>

            {isBinance ? (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                    Datos oficiales Binance ({binance?.accountName || 'BooyahDrop'})
                  </p>
                  <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Verificación automática
                  </span>
                </div>

                {binance?.payId && (
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">Binance Pay ID</p>
                      <span className="font-mono-num text-xl font-extrabold text-slate-950 dark:text-white">
                        {binance.payId}
                      </span>
                    </div>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => void handleCopy('key', binance.payId)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedField === 'key' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      {copiedField === 'key' ? 'Copiado' : 'Copiar ID'}
                    </motion.button>
                  </div>
                )}

                {binance?.usdtTrc20 && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-amber-500/20">
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">Wallet USDT (Red TRC20)</p>
                      <p className="font-mono-num text-xs font-semibold text-slate-900 dark:text-white break-all">
                        {binance.usdtTrc20}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy('trc20', binance.usdtTrc20)}
                      className="min-h-[34px] rounded-lg border border-amber-500/40 px-2.5 py-1 text-[11px] font-semibold shrink-0"
                    >
                      {copiedField === 'trc20' ? 'Copiada' : 'Copiar TRC20'}
                    </button>
                  </div>
                )}

                {binance?.usdtBep20 && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-amber-500/20">
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">Wallet USDT (Red BEP20 / BSC)</p>
                      <p className="font-mono-num text-xs font-semibold text-slate-900 dark:text-white break-all">
                        {binance.usdtBep20}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy('bep20', binance.usdtBep20)}
                      className="min-h-[34px] rounded-lg border border-amber-500/40 px-2.5 py-1 text-[11px] font-semibold shrink-0"
                    >
                      {copiedField === 'bep20' ? 'Copiada' : 'Copiar BEP20'}
                    </button>
                  </div>
                )}

                <p className="text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                  Envía exactamente <strong>{amountUsdt} USDT</strong>. Luego sube la captura del envío para validar automáticamente el monto en USDT y entregarte de inmediato.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-blue-700 dark:text-blue-300">
                    Llave Bre-B destino
                  </p>
                  <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                    Verificación automática
                  </span>
                </div>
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
                <p className="text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                  Transfiere el monto exacto en COP a esta llave. Al subir tu comprobante, verificaremos automáticamente que la <strong>llave Bre-B</strong> y el <strong>precio</strong> coincidan.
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
                      buildPaymentProofSummary(order, {
                        brebKey: isBinance ? binance?.payId || binance?.usdtTrc20 : breb?.key,
                        proofFileName: file?.name || null,
                      })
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
                  {isBinance
                    ? 'Verificando pago Binance Pay / USDT y monto exacto...'
                    : autoDeliveryEnabled
                    ? 'Analizando comprobante, llave Bre-B y precio en COP...'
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
                  <p className="text-slate-500">
                    {isBinance ? 'Destino / TX Binance en captura' : 'Llave Bre-B en comprobante'}
                  </p>
                  <p className={`font-mono-num font-bold mt-0.5 break-all ${analysisResult.destinationMatched ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {analysisResult.detectedDestination || analysisResult.detectedTxId
                      ? `${analysisResult.detectedDestination || analysisResult.detectedTxId}`
                      : `No visible (esperado ${isBinance ? binance?.payId || 'wallet USDT' : breb?.key || '@CSO881'})`}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white/80 dark:bg-[#090B10]/80 px-3 py-2">
                  <p className="text-slate-500">
                    {isBinance ? 'Monto USDT en comprobante' : 'Precio en comprobante'}
                  </p>
                  <p className={`font-mono-num font-bold mt-0.5 ${analysisResult.amountMatched ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {isBinance
                      ? typeof analysisResult.detectedAmountUsdt === 'number'
                        ? `${analysisResult.detectedAmountUsdt.toFixed(2)} USDT (esperado ${amountUsdt} USDT)`
                        : `No detectado (esperado ${amountUsdt} USDT)`
                      : analysisResult.detectedAmountCop !== null
                      ? `${formatCop(analysisResult.detectedAmountCop)} (esperado ${formatCop(order.monto_cop)})`
                      : `No detectado (esperado ${formatCop(order.monto_cop)})`}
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
              {isBinance ? 'Subir comprobante de Binance / USDT' : 'Subir comprobante de transferencia'}
            </h2>
            {autoDeliveryEnabled && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                {isBinance ? (
                  <>
                    Verificación automática activa: si la captura muestra el monto exacto de{' '}
                    <span className="font-mono-num font-bold">{amountUsdt} USDT</span> y nuestro Pay ID/wallet, se aprueba y entrega al instante.
                  </>
                ) : (
                  <>
                    Verificación automática activa: si el comprobante muestra la llave Bre-B{' '}
                    <span className="font-mono-num font-bold">{breb?.key || '@CSO881'}</span> y el precio exacto de{' '}
                    <span className="font-mono-num font-bold">{formatCop(order.monto_cop)}</span>, el pago se aprueba y entrega al instante.
                  </>
                )}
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
