import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Coins,
  CreditCard,
  Gamepad2,
  Gift,
  Minus,
  Plus,
  QrCode,
  ShoppingCart,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BinanceSessionPayload,
  CardCheckoutPayload,
  CatalogProduct,
  CouponValidationResult,
  OrderDetail,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useCart } from '../contexts/CartContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { useToast } from '../contexts/ToastContext';
import { apiFetch, formatCop } from '../utils/api';
import { playTone } from '../utils/sound';
import {
  PlayerIdErrorBanner,
  PlayerIdInputAdornment,
  PlayerIdVerifiedCheck,
  VerifyIdButtonLabel,
} from './PlayerIdStatusMotion';

type PaymentMethod = 'breb_manual' | 'binance_pay' | 'card_checkout';

interface CreatedOrderPayload {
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
}

interface CartDrawerProps {
  onOrderCreated: (payload: CreatedOrderPayload) => void;
  onSelectProduct: (product: CatalogProduct) => void;
}

export function CartDrawer({ onOrderCreated, onSelectProduct }: CartDrawerProps) {
  const { items, totalItems, totalCop, totalUsdt, isOpen, closeCart, updateQuantity, removeItem, clearCart } =
    useCart();
  const { profile } = useAuth();
  const { selectedCountry, formatLocal, formatProductPrice, estimateLocalFromCop } = useCurrency();
  const { showToast } = useToast();

  const [playerId, setPlayerId] = useState('');
  const [verifiedNick, setVerifiedNick] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [customerEmail, setCustomerEmail] = useState('');
  const [method, setMethod] = useState<PaymentMethod>(() =>
    selectedCountry.supportsBreb ? 'breb_manual' : 'card_checkout'
  );
  const [submitting, setSubmitting] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [couponDraft, setCouponDraft] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResult | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedCountry.supportsBreb && method === 'breb_manual') {
      setMethod('card_checkout');
    }
  }, [selectedCountry.supportsBreb, method]);

  useEffect(() => {
    if (profile?.favoritePlayerId && !playerId) {
      setPlayerId(profile.favoritePlayerId);
      if (profile.favoriteNick) {
        setVerifiedNick(profile.favoriteNick);
      }
    }
    if (profile?.hasRealEmail && profile.email && !customerEmail) {
      setCustomerEmail(profile.email);
    }
  }, [profile?.favoritePlayerId, profile?.favoriteNick, profile?.hasRealEmail, profile?.email, playerId, customerEmail]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCart();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, closeCart]);

  const needsFreeFireId = useMemo(
    () =>
      items.some((item) => {
        const reqTarget = (item.product.requires_target ?? 1) === 1;
        const isFF = (item.product.brand || 'Free Fire').toLowerCase() === 'free fire';
        return reqTarget && isFF && !item.playerId;
      }),
    [items]
  );

  const missingOtherGameItem = useMemo(
    () =>
      items.find((item) => {
        const reqTarget = (item.product.requires_target ?? 1) === 1;
        const isFF = (item.product.brand || 'Free Fire').toLowerCase() === 'free fire';
        return reqTarget && !isFF && !item.playerId;
      }),
    [items]
  );

  const firstItemCop = items[0]?.product.precio_venta_cop || 0;
  const effectiveCouponDiscountCop = useMemo(() => {
    if (!appliedCoupon?.valid || items.length === 0) return 0;
    const base = firstItemCop;
    if (appliedCoupon.discountType === 'pct') {
      const pct = Math.min(50, Math.max(1, Number(appliedCoupon.discountValue) || 0));
      const raw = Math.round((base * pct) / 100 / 100) * 100;
      const cap = Math.max(0, Math.min(base - 1000, Math.round((base * 0.5) / 100) * 100));
      return Math.max(0, Math.min(raw, cap));
    }
    const fixed = Math.max(100, Math.round((Number(appliedCoupon.discountValue) || 0) / 100) * 100);
    const cap = Math.max(0, Math.min(base - 1000, Math.round((base * 0.5) / 100) * 100));
    return Math.max(0, Math.min(fixed, cap));
  }, [appliedCoupon, firstItemCop, items.length]);

  const effectiveTotalCop = Math.max(1000 * Math.max(1, items.length > 0 ? 1 : 0), totalCop - effectiveCouponDiscountCop);

  const formattedTotalLocal = useMemo(() => {
    if (selectedCountry.currency === 'COP') {
      return formatCop(effectiveTotalCop);
    }
    const ratio = totalCop > 0 ? effectiveTotalCop / totalCop : 1;
    const localSum = items.reduce((sum, item) => {
      const unitLocal =
        typeof item.product.precio_local === 'number' &&
        item.product.currency &&
        item.product.currency.toUpperCase() === selectedCountry.currency.toUpperCase()
          ? item.product.precio_local
          : estimateLocalFromCop(item.product.precio_venta_cop).amountLocal;
      return sum + unitLocal * item.quantity;
    }, 0);
    return formatLocal(localSum * ratio, selectedCountry.currency);
  }, [items, selectedCountry.currency, totalCop, effectiveTotalCop, formatLocal, estimateLocalFromCop]);

  const handleApplyCoupon = useCallback(async () => {
    const clean = couponDraft.trim().toUpperCase();
    if (!clean) {
      setCouponError('Escribe un código de cupón.');
      return;
    }
    if (items.length === 0) return;
    setCouponError(null);
    setValidatingCoupon(true);
    const { ok, data } = await apiFetch<CouponValidationResult>('/api/coupons/validate', {
      method: 'POST',
      body: JSON.stringify({ code: clean, amountCop: items[0].product.precio_venta_cop }),
    });
    setValidatingCoupon(false);
    if (!ok || !data.valid) {
      setAppliedCoupon(null);
      setCouponError(data.error || 'Cupón no válido.');
      playTone('error');
      return;
    }
    setAppliedCoupon(data);
    setCouponDraft(data.code || clean);
    playTone('success');
    showToast({
      title: `Cupón ${data.code} aplicado`,
      description: data.summary || 'Descuento listo para tu primer artículo del carrito.',
      variant: 'success',
      durationMs: 2600,
    });
  }, [couponDraft, items, showToast]);

  const handleVerifyId = useCallback(async () => {
    const clean = playerId.replace(/\D+/g, '').trim();
    if (!/^\d{5,16}$/.test(clean)) {
      setVerifyError('Ingresa un ID numérico válido de Free Fire (5 a 16 dígitos).');
      playTone('error');
      return;
    }
    setVerifyError(null);
    setVerifying(true);
    const { ok, data } = await apiFetch<{
      valid?: boolean;
      playerName?: string | null;
      error?: string;
    }>('/api/players/validate', {
      method: 'POST',
      body: JSON.stringify({ brand: 'Free Fire', playerId: clean }),
    });
    setVerifying(false);
    if (!ok || !data.valid || !data.playerName) {
      setVerifiedNick(null);
      setVerifyError(data.error || 'No se encontró ese ID en Free Fire.');
      playTone('error');
      return;
    }
    setPlayerId(clean);
    setVerifiedNick(data.playerName);
    playTone('success');
  }, [playerId]);

  const handleCheckout = async () => {
    setCheckoutError(null);
    if (items.length === 0) return;

    if (missingOtherGameItem) {
      setCheckoutError(
        `Completa los datos de "${missingOtherGameItem.product.nombre}" desde su página antes de pagar.`
      );
      playTone('error');
      return;
    }

    if (needsFreeFireId && (!/^\d{5,16}$/.test(playerId.trim()) || !verifiedNick)) {
      setCheckoutError('Verifica tu ID de Free Fire para recibir tus diamantes antes de continuar.');
      playTone('error');
      return;
    }

    // Expandir unidades para crear órdenes individuales válidas en el backend
    const queue = items.flatMap((item) =>
      Array.from({ length: item.quantity }, () => item)
    );

    setSubmitting(true);
    const created: CreatedOrderPayload[] = [];
    let failedCount = 0;

    for (let i = 0; i < queue.length; i += 1) {
      const entry = queue[i];
      setProgressLabel(`Creando pedido ${i + 1} de ${queue.length}...`);

      const reqTarget = (entry.product.requires_target ?? 1) === 1;
      const isFF = (entry.product.brand || 'Free Fire').toLowerCase() === 'free fire';
      const targetPid = entry.playerId || (reqTarget && isFF ? playerId.trim() : profile?.favoritePlayerId || 'GIFTCARD');
      const targetNick =
        entry.nickVerificado ||
        (reqTarget && isFF ? verifiedNick || `Jugador #${targetPid.slice(-4)}` : profile?.displayName || 'Comprador Digital');

      const { ok, data } = await apiFetch<CreatedOrderPayload & { error?: string }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          productId: entry.product.id,
          playerId: targetPid,
          nickVerificado: targetNick,
          targetPayload: entry.targetPayload || (reqTarget && isFF ? { player_id: targetPid } : undefined),
          metodoPago: method,
          applyDiscount: i === 0,
          couponCode: i === 0 && appliedCoupon?.valid ? appliedCoupon.code : undefined,
          currency: selectedCountry.currency,
          countryCode: selectedCountry.code,
          customerEmail: customerEmail.trim() || undefined,
        }),
      });

      if (ok && data.order) {
        created.push({
          order: data.order,
          mode: data.mode,
          breb: data.breb,
          binance: data.binance,
          card: data.card,
        });
      } else {
        failedCount += 1;
        if (created.length === 0) {
          setCheckoutError(data.error || 'No se pudo crear el pedido.');
          break;
        }
      }
    }

    setSubmitting(false);
    setProgressLabel(null);

    if (created.length === 0) {
      playTone('error');
      return;
    }

    clearCart();
    setAppliedCoupon(null);
    setCouponDraft('');
    closeCart();
    playTone('success');

    if (created.length > 1) {
      const refs = created.map((c) => c.order.order_ref).join(', ');
      showToast({
        title: `${created.length} pedidos creados en tu carrito`,
        description: `Referencias: ${refs}${failedCount > 0 ? ` (${failedCount} no se pudo crear)` : ''}. También los verás en Historial.`,
        variant: 'success',
        durationMs: 6500,
      });
    } else {
      showToast({
        title: 'Pedido creado',
        description: `Referencia ${created[0].order.order_ref}`,
        variant: 'success',
      });
    }

    onOrderCreated(created[0]);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            key="cart-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={closeCart}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs"
          />

          <motion.aside
            key="cart-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Carrito de compras"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            className="fixed top-0 right-0 bottom-0 z-50 w-full max-w-[430px] bg-white dark:bg-[#0D1119] border-l border-slate-200 dark:border-white/[0.1] shadow-2xl flex flex-col"
          >
            {/* Cabecera */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-500">
                  <ShoppingCart className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-950 dark:text-white leading-tight">
                    Tu carrito
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {totalItems === 0
                      ? 'Sin productos todavía'
                      : `${totalItems} ${totalItems === 1 ? 'producto' : 'productos'} · ${selectedCountry.name}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeCart}
                aria-label="Cerrar carrito"
                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.12] text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Lista de artículos */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {items.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <div className="mx-auto h-12 w-12 rounded-2xl bg-slate-100 dark:bg-white/[0.06] flex items-center justify-center text-slate-400">
                    <ShoppingCart className="h-6 w-6" />
                  </div>
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Tu carrito está vacío
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-[260px] mx-auto">
                    Toca el ícono de carrito en cualquier recarga o tarjeta para juntar varios pedidos y pagarlos más rápido.
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-2.5">
                    <AnimatePresence initial={false}>
                      {items.map((item) => {
                        const isGift = item.product.product_type === 'gift_card' || (item.product.requires_target ?? 1) === 0;
                        return (
                          <motion.div
                            key={item.key}
                            layout
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, x: 24, scale: 0.96 }}
                            transition={{ duration: 0.2 }}
                            className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#111622] p-3 flex items-start gap-3"
                          >
                            <div className="h-10 w-10 rounded-lg bg-slate-900 flex items-center justify-center shrink-0">
                              {isGift ? (
                                <Gift className="h-4 w-4 text-amber-400" />
                              ) : (
                                <Gamepad2 className="h-4 w-4 text-sky-400" />
                              )}
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="text-xs font-bold text-slate-950 dark:text-white leading-snug line-clamp-2">
                                {item.product.nombre}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {item.product.region} · {formatProductPrice(item.product)} c/u
                              </p>
                              {item.playerId && (
                                <p className="text-[11px] font-mono-num text-emerald-600 dark:text-emerald-400 truncate">
                                  ID: {item.playerId} {item.nickVerificado ? `(${item.nickVerificado})` : ''}
                                </p>
                              )}

                              <div className="pt-1 flex items-center justify-between gap-2">
                                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#090B10]">
                                  <button
                                    type="button"
                                    aria-label="Disminuir cantidad"
                                    onClick={() => updateQuantity(item.key, item.quantity - 1)}
                                    className="h-7 w-7 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-orange-500"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>
                                  <span className="w-7 text-center text-xs font-mono-num font-bold">
                                    {item.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label="Aumentar cantidad"
                                    onClick={() => updateQuantity(item.key, item.quantity + 1)}
                                    className="h-7 w-7 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-orange-500"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    playTone('click');
                                    removeItem(item.key);
                                  }}
                                  aria-label={`Quitar ${item.product.nombre}`}
                                  className="text-slate-400 hover:text-red-500 p-1 transition-colors"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>

                  {/* Aviso si falta configurar otro juego */}
                  {missingOtherGameItem && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-2">
                      <p>
                        <strong>{missingOtherGameItem.product.nombre}</strong> necesita los datos de tu cuenta en {missingOtherGameItem.product.brand || 'el juego'}.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          closeCart();
                          onSelectProduct(missingOtherGameItem.product);
                        }}
                        className="font-bold underline hover:no-underline"
                      >
                        Abrir para ingresar ID
                      </button>
                    </div>
                  )}

                  {/* ID rápido de Free Fire si aplica */}
                  {needsFreeFireId && (
                    <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] p-3.5 space-y-2.5">
                      <label htmlFor="cart-ff-id" className="block text-xs font-semibold text-slate-900 dark:text-white">
                        ID de Free Fire para recibir tus recargas
                      </label>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <input
                            id="cart-ff-id"
                            type="text"
                            inputMode="numeric"
                            placeholder="Ej: 2379867405"
                            value={playerId}
                            onChange={(e) => {
                              const cleaned = e.target.value.replace(/\D+/g, '').slice(0, 16);
                              setPlayerId(cleaned);
                              setVerifiedNick(null);
                              setVerifyError(null);
                            }}
                            className={`min-h-[40px] w-full rounded-xl border bg-slate-50 dark:bg-[#090B10] pl-3 pr-9 font-mono-num text-xs focus:outline-none ${
                              verifiedNick
                                ? 'border-emerald-500/60'
                                : verifyError
                                ? 'border-red-500/60'
                                : 'border-slate-300 dark:border-white/[0.14] focus:border-blue-500'
                            }`}
                          />
                          <PlayerIdInputAdornment
                            verifying={verifying}
                            verified={Boolean(verifiedNick)}
                            hasError={Boolean(verifyError)}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={verifying}
                          onClick={() => void handleVerifyId()}
                          className={`min-h-[40px] min-w-[98px] rounded-xl px-3 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors ${
                            verifiedNick && !verifying
                              ? 'bg-emerald-600 hover:bg-emerald-700'
                              : 'bg-blue-600 hover:bg-blue-700'
                          }`}
                        >
                          <VerifyIdButtonLabel
                            verifying={verifying}
                            verified={Boolean(verifiedNick)}
                            idleLabel="Verificar"
                            loadingLabel="..."
                            verifiedLabel="Listo"
                          />
                        </button>
                      </div>
                      {verifiedNick && (
                        <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                          <PlayerIdVerifiedCheck />
                          <span>{verifiedNick}</span>
                        </p>
                      )}
                      {verifyError && <PlayerIdErrorBanner compact message={verifyError} />}
                    </div>
                  )}

                  {/* Cupón de descuento */}
                  <div className="space-y-1.5">
                    <label htmlFor="cart-coupon" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      ¿Tienes un cupón de descuento?
                    </label>
                    {appliedCoupon?.valid ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <Tag className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                          <div className="min-w-0">
                            <p className="font-mono-num font-bold text-emerald-700 dark:text-emerald-300 truncate">
                              {appliedCoupon.code} · {appliedCoupon.summary}
                            </p>
                            {items.length > 1 && (
                              <p className="text-[10px] text-emerald-700/80 dark:text-emerald-200/80">
                                Aplicado al primer artículo del carrito
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setAppliedCoupon(null);
                            setCouponError(null);
                          }}
                          aria-label="Quitar cupón"
                          className="text-emerald-700 dark:text-emerald-300 hover:text-red-500 p-1"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <input
                          id="cart-coupon"
                          type="text"
                          value={couponDraft}
                          onChange={(e) => {
                            setCouponDraft(e.target.value.toUpperCase());
                            setCouponError(null);
                          }}
                          placeholder="Ej: BOOYAH10"
                          className="min-h-[38px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs uppercase focus:border-orange-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={validatingCoupon}
                          onClick={() => void handleApplyCoupon()}
                          className="min-h-[38px] rounded-xl border border-orange-500/40 bg-orange-500/10 px-3 text-xs font-semibold text-orange-600 dark:text-orange-300 hover:bg-orange-500/20 disabled:opacity-60 transition-colors shrink-0"
                        >
                          {validatingCoupon ? '...' : 'Aplicar'}
                        </button>
                      </div>
                    )}
                    {couponError && (
                      <p className="text-[11px] font-medium text-red-500">{couponError}</p>
                    )}
                  </div>

                  {/* Correo de confirmación */}
                  <div className="space-y-1.5">
                    <label htmlFor="cart-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Correo para confirmar entrega (opcional)
                    </label>
                    <input
                      id="cart-email"
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="tu@correo.com"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>

                  {/* Método de pago */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Método de pago
                    </p>
                    <div className="grid grid-cols-1 gap-2 text-xs">
                      {selectedCountry.supportsBreb && (
                        <button
                          type="button"
                          onClick={() => setMethod('breb_manual')}
                          className={`min-h-[40px] rounded-xl border px-3 py-2 flex items-center gap-2.5 text-left font-semibold transition-colors ${
                            method === 'breb_manual'
                              ? 'border-orange-500 bg-orange-500/10 text-orange-600 dark:text-orange-400'
                              : 'border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <QrCode className="h-4 w-4 shrink-0" />
                          <span>Bre-B Colombia (QR instantáneo)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setMethod('binance_pay')}
                        className={`min-h-[40px] rounded-xl border px-3 py-2 flex items-center gap-2.5 text-left font-semibold transition-colors ${
                          method === 'binance_pay'
                            ? 'border-amber-500 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Coins className="h-4 w-4 shrink-0" />
                        <span>Binance Pay / USDT ({totalUsdt.toFixed(2)} USDT)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMethod('card_checkout')}
                        className={`min-h-[40px] rounded-xl border px-3 py-2 flex items-center gap-2.5 text-left font-semibold transition-colors ${
                          method === 'card_checkout'
                            ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : 'border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <CreditCard className="h-4 w-4 shrink-0" />
                        <span>Tarjeta Crédito / Débito</span>
                      </button>
                    </div>
                  </div>

                  {checkoutError && <PlayerIdErrorBanner compact message={checkoutError} />}
                </>
              )}
            </div>

            {/* Footer de resumen y CTA */}
            {items.length > 0 && (
              <div className="px-5 py-4 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#11151E] space-y-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Total estimado ({selectedCountry.currency})
                    </p>
                    <p className="font-mono-num text-xl font-extrabold text-slate-950 dark:text-white leading-tight">
                      {formattedTotalLocal}
                    </p>
                    {effectiveCouponDiscountCop > 0 && (
                      <p className="text-[10px] font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                        Ahorro cupón: -{formatCop(effectiveCouponDiscountCop)}
                      </p>
                    )}
                    {selectedCountry.currency !== 'COP' && (
                      <p className="text-[10px] font-mono-num text-slate-500">
                        Base COP: {formatCop(effectiveTotalCop)} · {totalUsdt.toFixed(2)} USDT
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTone('click');
                      clearCart();
                    }}
                    className="text-[11px] font-semibold text-slate-500 hover:text-red-500 underline"
                  >
                    Vaciar
                  </button>
                </div>

                <motion.button
                  type="button"
                  disabled={submitting}
                  whileHover={submitting ? undefined : { scale: 1.01 }}
                  whileTap={submitting ? undefined : { scale: 0.98 }}
                  onClick={() => void handleCheckout()}
                  className="w-full min-h-[46px] rounded-xl bg-orange-500 px-5 py-3 text-sm font-bold text-white hover:bg-orange-600 disabled:opacity-65 transition-colors"
                >
                  {submitting
                    ? progressLabel || 'Procesando...'
                    : `Ir a pagar (${totalItems} ${totalItems === 1 ? 'artículo' : 'artículos'})`}
                </motion.button>
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
