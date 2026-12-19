import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, CheckCircle2, Clock, Coins, Copy, History, Search, ShieldAlert, XCircle } from 'lucide-react';
import type { CatalogProduct, DynamicsOverview, OrderDetail } from '../types';
import { apiFetch, formatOrderAmount } from '../utils/api';
import { copyToClipboard } from '../utils/clipboard';
import { fireDeliveryConfetti, formatRelativeTimeEs } from '../utils/celebration';
import { playRechargeSuccessSound, playTone } from '../utils/sound';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { AccountSyncBanner } from './AccountSyncBanner';
import { OrderStatusReceiptCard } from './OrderStatusAnimations';
import {
  PlayerIdErrorBanner,
  PlayerIdInputAdornment,
  PlayerIdLoadingCard,
  PlayerIdVerifiedCheck,
  VerifyIdButtonLabel,
} from './PlayerIdStatusMotion';

interface RedeemViewProps {
  products: CatalogProduct[];
  onRedeemed: (orderRef: string) => void;
}

export function RedeemStoreView({ products, onRedeemed }: RedeemViewProps) {
  const { authReady, authVersion, profile, saveFavoritePlayer } = useAuth();
  const { showToast } = useToast();
  const [overview, setOverview] = useState<DynamicsOverview | null>(null);
  const [playerId, setPlayerId] = useState('');
  const [verifiedNick, setVerifiedNick] = useState<string | null>(null);
  const [nickLookupMode, setNickLookupMode] = useState<'verified' | 'manual'>('verified');
  const [verifying, setVerifying] = useState(false);
  const [redeemingId, setRedeemingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastAutoIdRef = useRef('');
  const lookupSeqRef = useRef(0);

  const loadOverview = useCallback(async () => {
    const res = await apiFetch<DynamicsOverview>('/api/dynamics/overview');
    if (res.ok) setOverview(res.data);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    void loadOverview();
  }, [authReady, authVersion, loadOverview]);

  useEffect(() => {
    if (profile?.favoritePlayerId && !playerId) {
      setPlayerId(profile.favoritePlayerId);
    }
  }, [profile?.favoritePlayerId, playerId]);

  const redeemable = products.filter((p) => p.redemption_coins !== null && p.redemption_coins > 0);

  const runLookup = useCallback(
    async (rawId: string, options?: { silent?: boolean; force?: boolean }) => {
      const clean = rawId.replace(/\D+/g, '').trim();
      if (!/^\d{5,16}$/.test(clean)) {
        if (!options?.silent) {
          setErrorMsg('Ingresa un ID numérico válido de Free Fire.');
          playTone('error');
        }
        return;
      }
      if (!options?.force && lastAutoIdRef.current === clean && verifiedNick) return;

      const seq = ++lookupSeqRef.current;
      lastAutoIdRef.current = clean;
      setErrorMsg(null);
      setVerifying(true);
      const { ok, data } = await apiFetch<{
        valid?: boolean;
        playerName?: string | null;
        nickLookupMode?: 'verified' | 'manual' | string;
        error?: string;
      }>('/api/players/validate', {
        method: 'POST',
        body: JSON.stringify({ brand: 'Free Fire', playerId: clean }),
      });
      if (seq !== lookupSeqRef.current) return;
      setVerifying(false);
      if (!ok || !data.valid || !data.playerName) {
        setVerifiedNick(null);
        setErrorMsg(data.error || 'ID no encontrado.');
        if (!options?.silent) playTone('error');
        return;
      }
      const mode = data.nickLookupMode === 'manual' ? 'manual' : 'verified';
      setNickLookupMode(mode);
      setVerifiedNick(data.playerName);
      if (!options?.silent || mode === 'verified') {
        playTone('success');
      }
      if (mode === 'verified') {
        void saveFavoritePlayer(clean, data.playerName);
      }
    },
    [saveFavoritePlayer, verifiedNick]
  );

  useEffect(() => {
    const clean = playerId.replace(/\D+/g, '').trim();
    if (clean.length < 6 || clean.length > 16) return;
    if (lastAutoIdRef.current === clean) return;
    const timer = window.setTimeout(() => {
      void runLookup(clean, { silent: true });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [playerId, runLookup]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = playerId.replace(/\D+/g, '').trim();
    setPlayerId(clean);
    await runLookup(clean, { silent: false, force: true });
  };

  const handleRedeem = async (product: CatalogProduct) => {
    if (!verifiedNick) {
      setErrorMsg('Primero verifica tu ID de jugador para recibir el canje.');
      return;
    }
    setErrorMsg(null);
    setRedeemingId(product.id);
    const { ok, data } = await apiFetch<{
      ok: boolean;
      orderRef?: string;
      estado?: string;
      error?: string;
    }>('/api/redeem', {
      method: 'POST',
      body: JSON.stringify({
        productId: product.id,
        playerId: playerId.trim(),
        nickVerificado: verifiedNick,
      }),
    });
    setRedeemingId(null);

    if (!ok || !data.orderRef) {
      setErrorMsg(data.error || 'No se pudo completar el canje.');
      playTone('error');
      return;
    }

    if (data.estado === 'completed') {
      playRechargeSuccessSound();
    } else {
      playTone('success');
    }
    showToast({
      title: 'Canje confirmado',
      description: `${product.nombre} · Orden ${data.orderRef}`,
      variant: 'success',
    });
    onRedeemed(data.orderRef);
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <AccountSyncBanner compact />

      <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Tienda de Canje de Fichas
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Cada canje crea una orden real con origen "canje" y despacho automático a tu ID. Mínimo base:{' '}
            <span className="font-mono-num font-semibold text-slate-900 dark:text-white">
              {(overview?.minRedeemCoins || 1500).toLocaleString('es-CO')} Fichas
            </span>
            {overview?.vipSummary && overview.vipSummary.redeemDiscountPct > 0 && (
              <span className="ml-2 font-semibold text-emerald-600 dark:text-emerald-400">
                · Nivel {overview.vipSummary.tierName}: {overview.vipSummary.redeemDiscountPct}% OFF aplicado en Fichas
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2.5 rounded-xl border border-orange-500/30 bg-orange-500/10 px-4 py-2.5">
          <Coins className="h-5 w-5 text-orange-500" />
          <span className="font-mono-num text-lg font-extrabold text-slate-950 dark:text-white">
            {overview?.walletBalance.toLocaleString('es-CO') || 0} Fichas
          </span>
        </div>
      </div>

      {/* Verificador de ID para canje */}
      <form
        onSubmit={handleVerify}
        className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4"
      >
        <p className="text-sm font-semibold text-slate-950 dark:text-white">
          ID destino para tu canje
        </p>
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <input
              type="text"
              inputMode="numeric"
              placeholder="Pega tu ID Free Fire (ej: 2379867405)"
              value={playerId}
              onChange={(e) => {
                const cleaned = e.target.value.replace(/\D+/g, '').slice(0, 16);
                setPlayerId(cleaned);
                if (cleaned !== lastAutoIdRef.current) {
                  setVerifiedNick(null);
                  setErrorMsg(null);
                  lastAutoIdRef.current = '';
                }
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text').replace(/\D+/g, '').slice(0, 16);
                if (pasted.length >= 5) {
                  e.preventDefault();
                  setPlayerId(pasted);
                  void runLookup(pasted, { silent: false, force: true });
                }
              }}
              className={`min-h-[46px] w-full rounded-xl border bg-slate-50 dark:bg-[#090B10] pl-4 pr-10 font-mono-num text-sm transition-colors focus:outline-none ${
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
            className={`min-h-[46px] min-w-[136px] rounded-xl px-5 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-80 ${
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
        <AnimatePresence mode="wait" initial={false}>
          {verifying && (
            <PlayerIdLoadingCard
              key="redeem-loading"
              compact
              label="Consultando nombre del jugador..."
            />
          )}
          {!verifying && verifiedNick && (
            <motion.div
              key={`redeem-verified-${playerId.trim()}`}
              initial={{ opacity: 0, y: 8, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.985 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 flex items-center gap-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300"
            >
              <PlayerIdVerifiedCheck />
              <span>
                {nickLookupMode === 'verified' ? 'Jugador confirmado: ' : 'Referencia de ID: '}
                <strong className="font-bold text-slate-950 dark:text-white">{verifiedNick}</strong>
              </span>
            </motion.div>
          )}
          {!verifying && errorMsg && (
            <PlayerIdErrorBanner key={`redeem-err-${errorMsg}`} message={errorMsg} compact />
          )}
        </AnimatePresence>
      </form>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {redeemable.map((product) => {
          const baseRequired = product.redemption_coins || 0;
          const vipRedeemPct = overview?.vipSummary?.redeemDiscountPct || 0;
          const required =
            vipRedeemPct > 0
              ? Math.max(100, Math.round(baseRequired * (1 - vipRedeemPct / 100)))
              : baseRequired;
          const balance = overview?.walletBalance || 0;
          const canAfford = balance >= required;
          const missing = Math.max(0, required - balance);
          return (
            <div
              key={product.id}
              className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 flex flex-col justify-between space-y-4"
            >
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {product.region}
                  {vipRedeemPct > 0 ? ` · Dto. VIP ${vipRedeemPct}%` : ''}
                </p>
                <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white mt-1">
                  {product.nombre}
                </h2>
                {!canAfford && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono-num">
                    Te faltan {missing.toLocaleString('es-CO')} Fichas
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-3">
                <div>
                  {vipRedeemPct > 0 && required < baseRequired && (
                    <span className="block font-mono-num text-xs text-slate-400 line-through">
                      {baseRequired.toLocaleString('es-CO')} Fichas
                    </span>
                  )}
                  <span className="font-mono-num text-lg font-extrabold text-orange-500">
                    {required.toLocaleString('es-CO')} Fichas
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!canAfford || !verifiedNick || redeemingId === product.id}
                  onClick={() => handleRedeem(product)}
                  className="min-h-[44px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-45 transition-colors"
                >
                  {redeemingId === product.id ? 'Canjeando...' : 'Canjear'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface OrderResultProps {
  initialOrderRef?: string | null;
  onGoCatalog: () => void;
  onOrderCompleted?: () => void;
}

export function OrdersAndResultView({ initialOrderRef, onGoCatalog, onOrderCompleted }: OrderResultProps) {
  const { authReady, authVersion, isAuthenticated, profile } = useAuth();
  const { showToast } = useToast();
  const [lookupInput, setLookupInput] = useState(initialOrderRef || '');
  const [selectedOrder, setSelectedOrder] = useState<OrderDetail | null>(null);
  const [playerOrders, setPlayerOrders] = useState<OrderDetail[]>([]);
  const [queriedPlayerId, setQueriedPlayerId] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [myOrders, setMyOrders] = useState<OrderDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiedRowRef, setCopiedRowRef] = useState<string | null>(null);
  const celebratedRefsRef = useRef<Set<string>>(new Set());

  const handleCopyRowRef = async (e: React.MouseEvent, orderRef: string) => {
    e.stopPropagation();
    const ok = await copyToClipboard(orderRef);
    if (!ok) {
      playTone('error');
      showToast({ title: 'No se pudo copiar la orden', variant: 'error', dedupeKey: 'copy-action' });
      return;
    }
    setCopiedRowRef(orderRef);
    playTone('click');
    showToast({
      title: 'Número de orden copiado',
      description: orderRef,
      variant: 'success',
      dedupeKey: 'copy-action',
    });
    setTimeout(() => setCopiedRowRef((prev) => (prev === orderRef ? null : prev)), 1600);
  };

  const fetchOrder = useCallback(async (ref: string, silent = false) => {
    if (!ref.trim()) return;
    if (!silent) {
      setLoading(true);
      setLookupError(null);
    }
    const { ok, data } = await apiFetch<{ order?: OrderDetail; error?: string }>(
      `/api/orders/${encodeURIComponent(ref.trim().toUpperCase())}`
    );
    if (!silent) setLoading(false);
    if (ok && data.order) {
      setSelectedOrder(data.order);
      setQueriedPlayerId(null);
      setPlayerOrders([]);
    } else if (!silent) {
      setLookupError(data.error || 'No se encontró ninguna orden con esa referencia.');
    }
  }, []);

  const fetchByPlayerId = useCallback(async (rawPlayerId: string, silent = false) => {
    const cleanId = rawPlayerId.replace(/\D+/g, '').trim();
    if (!/^\d{5,16}$/.test(cleanId)) {
      setLookupError('Ingresa un ID numérico de Free Fire válido (5 a 16 dígitos) o una referencia BD-...');
      return;
    }
    if (!silent) {
      setLoading(true);
      setLookupError(null);
    }
    const { ok, data } = await apiFetch<{ playerId?: string; orders?: OrderDetail[]; error?: string }>(
      `/api/orders/by-player/${encodeURIComponent(cleanId)}`
    );
    if (!silent) setLoading(false);
    if (!ok) {
      setLookupError(data.error || 'No se pudo consultar el historial para ese ID.');
      return;
    }
    const list = data.orders || [];
    setQueriedPlayerId(cleanId);
    setPlayerOrders(list);
    if (list.length > 0) {
      setSelectedOrder(list[0]);
    } else {
      setSelectedOrder(null);
    }
  }, []);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = lookupInput.trim();
    if (!raw) return;
    playTone('click');
    if (/^BD-/i.test(raw)) {
      void fetchOrder(raw);
    } else {
      void fetchByPlayerId(raw);
    }
  };

  const loadMine = useCallback(async () => {
    const { ok, data } = await apiFetch<{ orders?: OrderDetail[] }>('/api/orders/user/mine');
    if (ok && data.orders) setMyOrders(data.orders);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    void loadMine();
    if (initialOrderRef) {
      void fetchOrder(initialOrderRef);
    } else if (profile?.favoritePlayerId && !lookupInput) {
      setLookupInput(profile.favoritePlayerId);
      void fetchByPlayerId(profile.favoritePlayerId, true);
    }
  }, [authReady, authVersion, initialOrderRef, profile?.favoritePlayerId, fetchOrder, fetchByPlayerId, loadMine]);

  useEffect(() => {
    if (!selectedOrder || selectedOrder.estado !== 'completed') return;
    if (celebratedRefsRef.current.has(selectedOrder.order_ref)) return;
    celebratedRefsRef.current.add(selectedOrder.order_ref);
    fireDeliveryConfetti();
    playRechargeSuccessSound();
    onOrderCompleted?.();
  }, [selectedOrder, onOrderCompleted]);

  useEffect(() => {
    if (!selectedOrder) return;
    const isPending = ['pending_payment', 'pending_verification', 'paid', 'delivering'].includes(
      selectedOrder.estado
    );
    if (!isPending) return;
    const timer = setInterval(() => {
      void fetchOrder(selectedOrder.order_ref, true);
      void loadMine();
    }, 4000);
    return () => clearInterval(timer);
  }, [selectedOrder, fetchOrder, loadMine]);

  const statusMeta = (estado: string) => {
    switch (estado) {
      case 'completed':
        return { label: 'Entregada con éxito', tone: 'text-emerald-600 dark:text-emerald-400', Icon: CheckCircle2 };
      case 'pending_verification':
        return { label: 'Pendiente de verificación manual', tone: 'text-amber-600 dark:text-amber-400', Icon: Clock };
      case 'pending_payment':
        return { label: 'Esperando confirmación de pago', tone: 'text-blue-600 dark:text-blue-400', Icon: Clock };
      case 'manual_review':
        return { label: 'En revisión técnica por soporte', tone: 'text-amber-600 dark:text-amber-400', Icon: ShieldAlert };
      case 'refunded':
        return { label: 'Reembolsada', tone: 'text-slate-500', Icon: XCircle };
      case 'failed':
        return { label: 'Pago rechazado o fallido', tone: 'text-red-600 dark:text-red-400', Icon: XCircle };
      default:
        return { label: estado, tone: 'text-slate-600 dark:text-slate-300', Icon: Clock };
    }
  };

  return (
    <div className="mx-auto max-w-[1000px] px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <AccountSyncBanner compact />

      <section className="rounded-2xl border border-orange-500/30 bg-white dark:bg-[#11151E] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white flex items-center gap-2.5">
              <History className="h-6 w-6 text-orange-500 shrink-0" />
              <span>Historial de Recargas por ID</span>
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Ingresa tu ID de Free Fire para consultar sus recargas recientes al instante, o busca por referencia <span className="font-mono-num">BD-...</span>.
            </p>
          </div>
        </div>

        <form onSubmit={handleLookupSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            placeholder="Ej: 2379867405 (ID Free Fire) o BD-..."
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            className="min-h-[46px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-4 text-sm font-mono-num focus:border-orange-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Search className="h-4 w-4" />
            {loading ? 'Consultando...' : 'Consultar historial'}
          </button>
        </form>

        {lookupError && (
          <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
            {lookupError}
          </p>
        )}
      </section>

      {loading && <div className="h-36 rounded-2xl bg-slate-200 dark:bg-white/[0.06] animate-pulse" />}

      {queriedPlayerId && (
        <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              Recargas recientes del ID{' '}
              <span className="font-mono-num text-orange-500">{queriedPlayerId}</span>
            </h2>
            <span className="font-mono-num text-xs text-slate-500">
              {playerOrders.length} {playerOrders.length === 1 ? 'registro' : 'registros'}
            </span>
          </div>

          {playerOrders.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-400">
              No encontramos recargas recientes registradas para este ID todavía.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-white/[0.08] text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-4">Referencia</th>
                    <th className="py-2.5 pr-4">Paquete</th>
                    <th className="py-2.5 pr-4">Nick</th>
                    <th className="py-2.5 pr-4">Monto</th>
                    <th className="py-2.5 pr-4">Estado</th>
                    <th className="py-2.5">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {playerOrders.map((o) => {
                    const meta = statusMeta(o.estado);
                    return (
                      <tr
                        key={o.order_ref}
                        onClick={() => setSelectedOrder(o)}
                        className="cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                      >
                        <td className="py-3 pr-4 font-mono-num font-semibold">
                          <div className="inline-flex items-center gap-1.5">
                            <span>{o.order_ref}</span>
                            <button
                              type="button"
                              aria-label={`Copiar orden ${o.order_ref}`}
                              onClick={(e) => void handleCopyRowRef(e, o.order_ref)}
                              className="p-1 rounded-md text-slate-400 hover:text-orange-500 hover:bg-orange-500/10 transition-colors"
                            >
                              {copiedRowRef === o.order_ref ? (
                                <Check className="h-3.5 w-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="py-3 pr-4">{o.product_name}</td>
                        <td className="py-3 pr-4">{o.nick_verificado}</td>
                        <td className="py-3 pr-4 font-mono-num">
                          {formatOrderAmount(o)}
                        </td>
                        <td className={`py-3 pr-4 font-semibold ${meta.tone}`}>{meta.label}</td>
                        <td className="py-3 font-mono-num text-slate-500">
                          {formatRelativeTimeEs(o.updated_at || o.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {selectedOrder && (
        <OrderStatusReceiptCard order={selectedOrder} onGoCatalog={onGoCatalog} />
      )}

      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
          {isAuthenticated ? 'Historial de tu cuenta' : 'Historial de tus órdenes en este navegador'}
        </h2>
        {myOrders.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Todavía no tienes órdenes registradas aquí.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-white/[0.08] text-slate-500">
                <tr>
                  <th className="py-2.5 pr-4">Referencia</th>
                  <th className="py-2.5 pr-4">Paquete</th>
                  <th className="py-2.5 pr-4">Nick / ID</th>
                  <th className="py-2.5 pr-4">Monto</th>
                  <th className="py-2.5">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {myOrders.map((o) => {
                  const meta = statusMeta(o.estado);
                  return (
                    <tr
                      key={o.order_ref}
                      onClick={() => setSelectedOrder(o)}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                    >
                      <td className="py-3 pr-4 font-mono-num font-semibold">
                        <div className="inline-flex items-center gap-1.5">
                          <span>{o.order_ref}</span>
                          <button
                            type="button"
                            aria-label={`Copiar orden ${o.order_ref}`}
                            onClick={(e) => void handleCopyRowRef(e, o.order_ref)}
                            className="p-1 rounded-md text-slate-400 hover:text-orange-500 hover:bg-orange-500/10 transition-colors"
                          >
                            {copiedRowRef === o.order_ref ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 pr-4">{o.product_name}</td>
                      <td className="py-3 pr-4">
                        {o.nick_verificado} · <span className="font-mono-num">{o.player_id}</span>
                      </td>
                      <td className="py-3 pr-4 font-mono-num">
                        {formatOrderAmount(o)}
                      </td>
                      <td className={`py-3 font-semibold ${meta.tone}`}>{meta.label}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
