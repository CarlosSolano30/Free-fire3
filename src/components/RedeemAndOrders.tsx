import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, Clock, Coins, Search, ShieldAlert, Sparkles, XCircle } from 'lucide-react';
import type { CatalogProduct, DynamicsOverview, OrderDetail } from '../types';
import { apiFetch, formatCop } from '../utils/api';
import { fireDeliveryConfetti } from '../utils/celebration';
import { playTone } from '../utils/sound';

interface RedeemViewProps {
  products: CatalogProduct[];
  onRedeemed: (orderRef: string) => void;
}

export function RedeemStoreView({ products, onRedeemed }: RedeemViewProps) {
  const [overview, setOverview] = useState<DynamicsOverview | null>(null);
  const [playerId, setPlayerId] = useState('');
  const [verifiedNick, setVerifiedNick] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [redeemingId, setRedeemingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    const res = await apiFetch<DynamicsOverview>('/api/dynamics/overview');
    if (res.ok) setOverview(res.data);
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const redeemable = products.filter((p) => p.redemption_coins !== null && p.redemption_coins > 0);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setVerifiedNick(null);
    const clean = playerId.replace(/\D+/g, '').trim();
    if (!/^\d{5,16}$/.test(clean)) {
      setErrorMsg('Ingresa un ID numérico válido de Free Fire.');
      playTone('error');
      return;
    }
    setPlayerId(clean);
    setVerifying(true);
    const { ok, data } = await apiFetch<{ valid?: boolean; playerName?: string | null; error?: string }>(
      '/api/recargazo/validate-player',
      {
        method: 'POST',
        body: JSON.stringify({ playerId: clean }),
      }
    );
    setVerifying(false);
    if (!ok || !data.valid || !data.playerName) {
      setErrorMsg(data.error || 'ID no encontrado.');
      playTone('error');
      return;
    }
    setVerifiedNick(data.playerName);
    playTone('success');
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

    playTone('win');
    onRedeemed(data.orderRef);
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Tienda de Canje de Fichas
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Cada canje crea una orden real con origen "canje" y despacho automático a tu ID. Mínimo de canje:{' '}
            <span className="font-mono-num font-semibold text-slate-900 dark:text-white">
              {(overview?.minRedeemCoins || 1500).toLocaleString('es-CO')} Fichas
            </span>
            .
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
          <input
            type="text"
            inputMode="numeric"
            placeholder="Ingresa tu ID Free Fire (ej: 2379867405)"
            value={playerId}
            onChange={(e) => {
              setPlayerId(e.target.value);
              setVerifiedNick(null);
            }}
            className="min-h-[46px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-4 font-mono-num text-sm focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={verifying}
            className="min-h-[46px] rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {verifying ? 'Verificando...' : 'Verificar ID'}
          </button>
        </div>
        {verifiedNick && (
          <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
            Nick confirmado: <span className="font-bold">{verifiedNick}</span>
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {errorMsg}
          </p>
        )}
      </form>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {redeemable.map((product) => {
          const required = product.redemption_coins || 0;
          const balance = overview?.walletBalance || 0;
          const canAfford = balance >= required;
          const missing = Math.max(0, required - balance);
          return (
            <div
              key={product.id}
              className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 flex flex-col justify-between space-y-4"
            >
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{product.region}</p>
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
                <span className="font-mono-num text-lg font-extrabold text-orange-500">
                  {required.toLocaleString('es-CO')} Fichas
                </span>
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
}

export function OrdersAndResultView({ initialOrderRef, onGoCatalog }: OrderResultProps) {
  const [lookupRef, setLookupRef] = useState(initialOrderRef || '');
  const [selectedOrder, setSelectedOrder] = useState<OrderDetail | null>(null);
  const [myOrders, setMyOrders] = useState<OrderDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const celebratedRefsRef = useRef<Set<string>>(new Set());

  const fetchOrder = useCallback(async (ref: string, silent = false) => {
    if (!ref.trim()) return;
    if (!silent) setLoading(true);
    const { ok, data } = await apiFetch<{ order?: OrderDetail }>(`/api/orders/${encodeURIComponent(ref.trim())}`);
    if (!silent) setLoading(false);
    if (ok && data.order) {
      setSelectedOrder(data.order);
    }
  }, []);

  const loadMine = useCallback(async () => {
    const { ok, data } = await apiFetch<{ orders?: OrderDetail[] }>('/api/orders/user/mine');
    if (ok && data.orders) setMyOrders(data.orders);
  }, []);

  useEffect(() => {
    void loadMine();
    if (initialOrderRef) {
      void fetchOrder(initialOrderRef);
    }
  }, [initialOrderRef, fetchOrder, loadMine]);

  // Celebración con confeti cuando la orden seleccionada figura como entregada con éxito
  useEffect(() => {
    if (!selectedOrder || selectedOrder.estado !== 'completed') return;
    if (celebratedRefsRef.current.has(selectedOrder.order_ref)) return;
    celebratedRefsRef.current.add(selectedOrder.order_ref);
    fireDeliveryConfetti();
    playTone('win');
  }, [selectedOrder]);

  // Auto-actualización cada 4s mientras la orden está en espera o entregándose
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Estado de Órdenes
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Consulta tu comprobante, referencia y estado real de entrega.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchOrder(lookupRef);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            placeholder="Buscar referencia BD-..."
            value={lookupRef}
            onChange={(e) => setLookupRef(e.target.value)}
            className="min-h-[44px] rounded-xl border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#11151E] px-3.5 text-xs font-mono-num focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Search className="h-4 w-4" />
            Buscar
          </button>
        </form>
      </div>

      {loading && <div className="h-36 rounded-2xl bg-slate-200 dark:bg-white/[0.06] animate-pulse" />}

      {selectedOrder && (() => {
        const meta = statusMeta(selectedOrder.estado);
        const StatusIcon = meta.Icon;
        const isCompleted = selectedOrder.estado === 'completed';
        return (
          <motion.section
            key={selectedOrder.order_ref}
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 24 }}
            className={`relative overflow-hidden rounded-2xl border p-6 space-y-4 ${
              isCompleted
                ? 'border-emerald-500/45 bg-gradient-to-br from-emerald-500/12 via-white dark:via-[#11151E] to-orange-500/12'
                : 'border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E]'
            }`}
          >
            {isCompleted && (
              <motion.div
                aria-hidden="true"
                initial={{ x: '-120%' }}
                animate={{ x: '240%' }}
                transition={{ duration: 1.6, ease: [0.16, 1, 0.3, 1] }}
                className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/20 to-transparent -skew-x-12"
              />
            )}

            <div className="relative flex flex-wrap items-center justify-between gap-3">
              <div className={`inline-flex items-center gap-2 text-sm font-bold ${meta.tone}`}>
                <StatusIcon className="h-5 w-5" />
                <span>{meta.label}</span>
              </div>

              {isCompleted && (
                <button
                  type="button"
                  onClick={() => {
                    playTone('win');
                    fireDeliveryConfetti();
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-orange-500/35 bg-orange-500/10 px-3 py-1.5 text-xs font-semibold text-orange-600 dark:text-orange-300 hover:bg-orange-500/20 active:scale-[0.98] transition-all"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Celebrar recarga
                </button>
              )}
            </div>

            {isCompleted && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.12, duration: 0.28 }}
                className="relative flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-700 dark:text-emerald-300"
              >
                <span className="inline-flex items-center gap-1 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Pago validado
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="inline-flex items-center gap-1 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Despacho procesado
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="inline-flex items-center gap-1 font-semibold">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Acreditado en ID {selectedOrder.player_id}
                </span>
              </motion.div>
            )}

            <div className="relative grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-slate-100 dark:border-white/[0.06] text-xs">
              <div>
                <p className="text-slate-500">Referencia</p>
                <p className="font-mono-num font-semibold mt-0.5 break-all">{selectedOrder.order_ref}</p>
              </div>
              <div>
                <p className="text-slate-500">Paquete</p>
                <p className="font-semibold mt-0.5">{selectedOrder.product_name}</p>
              </div>
              <div>
                <p className="text-slate-500">Jugador</p>
                <p className="font-semibold mt-0.5">
                  {selectedOrder.nick_verificado} ({selectedOrder.player_id})
                </p>
              </div>
              <div>
                <p className="text-slate-500">Total / Origen</p>
                <p className="font-mono-num font-semibold mt-0.5">
                  {selectedOrder.origen === 'canje' ? 'Canje Fichas' : formatCop(selectedOrder.monto_cop)}
                </p>
              </div>
            </div>

            {selectedOrder.provider_order_id && (
              <p className="relative text-xs font-mono-num text-slate-500">
                ID de despacho proveedor: {selectedOrder.provider_order_id}
              </p>
            )}

            <div className="relative pt-2">
              <button
                type="button"
                onClick={onGoCatalog}
                className="min-h-[44px] rounded-xl bg-orange-500 px-5 py-2 text-xs font-semibold text-white hover:bg-orange-600"
              >
                Hacer otra recarga
              </button>
            </div>
          </motion.section>
        );
      })()}

      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
          Historial de tus órdenes en este navegador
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
                      <td className="py-3 pr-4 font-mono-num font-semibold">{o.order_ref}</td>
                      <td className="py-3 pr-4">{o.product_name}</td>
                      <td className="py-3 pr-4">
                        {o.nick_verificado} · <span className="font-mono-num">{o.player_id}</span>
                      </td>
                      <td className="py-3 pr-4 font-mono-num">
                        {o.origen === 'canje' ? 'Canje' : formatCop(o.monto_cop)}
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
