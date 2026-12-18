import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import confetti from 'canvas-confetti';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Copy,
  Crown,
  Diamond,
  Gift,
  Lock,
} from 'lucide-react';
import type { VipOverview, VipTierId } from '../types';
import { apiFetch, formatCop } from '../utils/api';
import { copyToClipboard } from '../utils/clipboard';
import { playCoinClaimSound, playMinigameWinSound, playTone } from '../utils/sound';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { AccountSyncBanner } from './AccountSyncBanner';
import { VipRouletteArena } from './VipRouletteArena';

interface VipLoyaltyViewProps {
  onGoCatalog: () => void;
  onGoRedeem: () => void;
  onGoDynamics: () => void;
  onVipUpdated?: () => void;
}

const SIMULATOR_PACKS = [
  { label: '110 Diamantes', priceCop: 4000, diamonds: 110 },
  { label: '572 Diamantes', priceCop: 18000, diamonds: 572 },
  { label: '1.166 Diamantes', priceCop: 34000, diamonds: 1166 },
  { label: '2.398 Diamantes', priceCop: 67000, diamonds: 2398 },
  { label: '6.160 Diamantes', priceCop: 171000, diamonds: 6160 },
];

function tierAccentClasses(tierId: VipTierId) {
  switch (tierId) {
    case 'diamond':
      return {
        text: 'text-sky-600 dark:text-sky-300',
        border: 'border-sky-500/40',
        bar: 'bg-sky-500',
        surface: 'bg-sky-500/10',
      };
    case 'platinum':
      return {
        text: 'text-indigo-600 dark:text-indigo-300',
        border: 'border-indigo-500/40',
        bar: 'bg-indigo-500',
        surface: 'bg-indigo-500/10',
      };
    case 'gold':
      return {
        text: 'text-amber-600 dark:text-amber-300',
        border: 'border-amber-500/40',
        bar: 'bg-amber-500',
        surface: 'bg-amber-500/10',
      };
    case 'silver':
      return {
        text: 'text-slate-600 dark:text-slate-300',
        border: 'border-slate-400/50',
        bar: 'bg-slate-400',
        surface: 'bg-slate-500/10',
      };
    default:
      return {
        text: 'text-orange-600 dark:text-orange-400',
        border: 'border-orange-500/40',
        bar: 'bg-orange-500',
        surface: 'bg-orange-500/10',
      };
  }
}

export function VipLoyaltyView({
  onGoCatalog,
  onGoRedeem,
  onGoDynamics,
  onVipUpdated,
}: VipLoyaltyViewProps) {
  const { authReady, authVersion } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<VipOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [claimingKey, setClaimingKey] = useState<string | null>(null);
  const [selectedSimPackIdx, setSelectedSimPackIdx] = useState(2);
  const [accPlayerId, setAccPlayerId] = useState('');
  const [accPlayerNick, setAccPlayerNick] = useState<string | null>(null);
  const [accLookupLoading, setAccLookupLoading] = useState(false);

  const loadVipOverview = useCallback(async () => {
    const res = await apiFetch<VipOverview>('/api/vip/overview');
    if (res.ok) {
      setData(res.data);
      if (res.data.suggestedPlayerId) {
        setAccPlayerId((prev) => prev || res.data.suggestedPlayerId);
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    void loadVipOverview();
  }, [authReady, authVersion, loadVipOverview]);

  useEffect(() => {
    const clean = accPlayerId.replace(/\D+/g, '').trim();
    if (clean.length < 6 || clean.length > 16) {
      setAccPlayerNick(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setAccLookupLoading(true);
      const res = await apiFetch<{ found?: boolean; playerName?: string | null }>('/api/players/validate', {
        method: 'POST',
        body: JSON.stringify({ brand: 'Free Fire', playerId: clean }),
      });
      if (cancelled) return;
      setAccLookupLoading(false);
      if (res.ok && res.data.found && res.data.playerName) {
        setAccPlayerNick(res.data.playerName);
      } else {
        setAccPlayerNick(null);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [accPlayerId]);

  const handleClaimAccumulated = async () => {
    if (claimingKey) return;
    setClaimingKey('accumulated');
    const cleanPid = accPlayerId.replace(/\D+/g, '').trim();
    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      diamondsAwarded?: number;
      playerId?: string;
      orderRef?: string | null;
      overview?: VipOverview;
      error?: string;
    }>('/api/vip/claim-accumulated', {
      method: 'POST',
      body: JSON.stringify({ playerId: cleanPid || undefined }),
    });
    setClaimingKey(null);

    if (!ok) {
      playTone('error');
      showToast({
        title: 'Recarga acumulada aún no disponible',
        description: res.error || 'No se pudo reclamar el premio acumulado.',
        variant: 'warning',
        dedupeKey: 'vip-accumulated',
      });
      return;
    }

    playCoinClaimSound(100);
    setTimeout(() => playMinigameWinSound(), 180);
    fireCelebration();
    if (res.overview) {
      setData(res.overview);
    } else {
      void loadVipOverview();
    }
    onVipUpdated?.();
    showToast({
      title: `¡Premio reclamado: +${(res.diamondsAwarded || 1000).toLocaleString('es-CO')} Diamantes!`,
      description: res.orderRef
        ? `Orden ${res.orderRef} enviada al ID ${res.playerId}.`
        : 'Acreditado en tu cuenta de jugador.',
      variant: 'success',
      dedupeKey: 'vip-accumulated',
    });
  };

  const fireCelebration = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    confetti({ particleCount: 55, spread: 60, origin: { y: 0.65 } });
  };

  const handleClaimMonthly = async () => {
    if (claimingKey) return;
    setClaimingKey('monthly');
    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      coinsAwarded?: number;
      ticketsAwarded?: number;
      overview?: VipOverview;
      error?: string;
    }>('/api/vip/claim-monthly', { method: 'POST', body: JSON.stringify({}) });
    setClaimingKey(null);

    if (!ok) {
      playTone('error');
      showToast({
        title: 'Cofre mensual no disponible',
        description: res.error || 'No se pudo reclamar el cofre mensual.',
        variant: 'warning',
        dedupeKey: 'vip-claim',
      });
      return;
    }

    playCoinClaimSound(res.coinsAwarded || 60);
    setTimeout(() => playMinigameWinSound(), 180);
    fireCelebration();
    if (res.overview) {
      setData(res.overview);
    } else {
      void loadVipOverview();
    }
    onVipUpdated?.();
    showToast({
      title: `Cofre VIP reclamado: +${res.coinsAwarded || 0} Fichas`,
      description:
        (res.ticketsAwarded || 0) > 0
          ? `También recibiste +${res.ticketsAwarded} tickets para el sorteo activo.`
          : 'Acreditado en tu saldo al instante.',
      variant: 'success',
      dedupeKey: 'vip-claim',
    });
  };

  const handleClaimMilestone = async (tierId: VipTierId) => {
    if (claimingKey) return;
    setClaimingKey(`milestone:${tierId}`);
    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      tierName?: string;
      coinsAwarded?: number;
      ticketsAwarded?: number;
      overview?: VipOverview;
      error?: string;
    }>('/api/vip/claim-milestone', {
      method: 'POST',
      body: JSON.stringify({ tierId }),
    });
    setClaimingKey(null);

    if (!ok) {
      playTone('error');
      showToast({
        title: 'Bono no disponible',
        description: res.error || 'No se pudo reclamar el bono de ascenso.',
        variant: 'warning',
        dedupeKey: 'vip-claim',
      });
      return;
    }

    playCoinClaimSound(res.coinsAwarded || 80);
    setTimeout(() => playMinigameWinSound(), 180);
    fireCelebration();
    if (res.overview) {
      setData(res.overview);
    } else {
      void loadVipOverview();
    }
    onVipUpdated?.();
    showToast({
      title: `Bono Nivel ${res.tierName || ''}: +${res.coinsAwarded || 0} Fichas`,
      description:
        (res.ticketsAwarded || 0) > 0
          ? `Incluye +${res.ticketsAwarded} tickets de sorteo.`
          : 'Recompensa acreditada en tu billetera.',
      variant: 'success',
      dedupeKey: 'vip-claim',
    });
  };

  if (loading || !data) {
    return (
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-10 space-y-6 animate-pulse">
        <div className="h-48 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="h-56 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
          <div className="h-56 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
        </div>
      </div>
    );
  }

  const currentAccent = tierAccentClasses(data.currentTier.id);
  const simPack = SIMULATOR_PACKS[selectedSimPackIdx] || SIMULATOR_PACKS[2];

  return (
    <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-8 sm:py-12 space-y-10">
      <AccountSyncBanner />

      {/* Hero VIP: Estado actual + progreso al siguiente rango */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <p className={`text-xs font-semibold ${currentAccent.text}`}>
              Club VIP BooyahDrop · Fidelización automática por compras y rachas
            </p>
            <div className="flex flex-wrap items-baseline gap-3">
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-950 dark:text-white text-balance">
                Nivel {data.currentTier.name}
              </h1>
              <span className="font-mono-num text-sm font-semibold text-slate-500 dark:text-slate-400">
                {data.vipPoints.toLocaleString('es-CO')} pts VIP
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {data.currentTier.tagline}. Cada compra completada de diamantes o tarjetas de regalo te
              otorga descuentos automáticos, multiplicador de Fichas y bonos exclusivos de ascenso.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                playTone('click');
                onGoCatalog();
              }}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
            >
              Recargar y subir de nivel
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                playTone('click');
                onGoRedeem();
              }}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
            >
              Tienda de Canje
            </button>
          </div>
        </div>

        {/* Barra de progreso hacia siguiente nivel */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {data.nextTier
                ? `Progreso hacia ${data.nextTier.name} (${data.nextTier.minPoints.toLocaleString('es-CO')} pts VIP)`
                : 'Alcanzaste el rango máximo Diamante Elite'}
            </span>
            <span className="font-mono-num text-slate-600 dark:text-slate-400">
              {data.nextTier
                ? `Te faltan ${data.pointsToNextTier.toLocaleString('es-CO')} pts · ${data.progressPct}%`
                : '100% desbloqueado'}
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${data.progressPct}%` }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
              className={`h-full rounded-full ${currentAccent.bar}`}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Cómo sumas puntos: 1 pt por cada $1.000 COP en compras completadas · +15 pts por pedido completado · +5 pts por día de racha.
          </p>
        </div>

        {/* Franja de 4 métricas clave en fila completa */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100 dark:border-white/[0.06]">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Descuento en compras</p>
            <p className="font-mono-num text-2xl font-extrabold text-slate-950 dark:text-white mt-0.5">
              {data.currentTier.purchaseDiscountPct}% OFF
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Diamantes y tarjetas</p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Multiplicador Fichas</p>
            <p className="font-mono-num text-2xl font-extrabold text-orange-500 mt-0.5">
              {data.currentTier.purchaseCoinsMultiplier.toFixed(2).replace(/\.00$/, '.0')}x
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              +{data.currentTier.activityBonusPct}% en racha y juegos
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Ahorro en Canje</p>
            <p className="font-mono-num text-2xl font-extrabold text-blue-600 dark:text-blue-400 mt-0.5">
              {data.currentTier.redeemDiscountPct}% OFF
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Saldo: {data.walletBalance.toLocaleString('es-CO')} Fichas
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Tu historial verificado</p>
            <p className="font-mono-num text-2xl font-extrabold text-slate-950 dark:text-white mt-0.5">
              {data.stats.completedOrders} pedidos
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
              {data.stats.totalDiamonds.toLocaleString('es-CO')} diamantes · {formatCop(data.stats.totalSpentCop)}
            </p>
          </div>
        </div>
      </section>

      {/* Sección 1b: Recarga Acumulada de 3.000 Diamantes -> +1.000 Diamantes gratis */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 sm:p-8 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-semibold text-orange-500">
              Evento de Recarga Acumulada · Meta {data.accumulatedRecharge.targetDiamonds.toLocaleString('es-CO')} Diamantes
            </p>
            <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white flex items-center gap-2.5">
              <Diamond className="h-6 w-6 text-sky-500 shrink-0" />
              <span>
                Acumula 3.000 Diamantes y llévate +1.000 Diamantes más
              </span>
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Todas tus compras completadas de diamantes Free Fire suman hacia la meta de 3.000 Diamantes. Al alcanzarla, reclama un bono adicional de +1.000 Diamantes directo a tu ID.
            </p>
          </div>

          <div className="shrink-0 text-left lg:text-right">
            <p className="text-xs text-slate-500 dark:text-slate-400">Tu acumulado actual</p>
            <p className="font-mono-num text-2xl font-extrabold text-slate-950 dark:text-white">
              {data.accumulatedRecharge.currentDiamonds.toLocaleString('es-CO')} /{' '}
              {data.accumulatedRecharge.targetDiamonds.toLocaleString('es-CO')} D
            </p>
            <p className="text-xs text-sky-600 dark:text-sky-400 font-mono-num font-semibold">
              {data.accumulatedRecharge.claimed
                ? 'Premio +1.000 D reclamado'
                : data.accumulatedRecharge.unlocked
                ? 'Meta alcanzada · Listo para reclamar +1.000 D'
                : `Te faltan ${data.accumulatedRecharge.remainingDiamonds.toLocaleString('es-CO')} Diamantes`}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="h-3 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${data.accumulatedRecharge.progressPct}%` }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
              className="h-full rounded-full bg-sky-500"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num text-slate-500 dark:text-slate-400">
            <span>0 D</span>
            <span>1.500 D (50%)</span>
            <span className="font-bold text-slate-900 dark:text-white">
              3.000 D → Premio +1.000 Diamantes
            </span>
          </div>
        </div>

        {data.accumulatedRecharge.claimed ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Premio de +1.000 Diamantes reclamado por Recarga Acumulada</span>
            </div>
            {data.accumulatedRecharge.orderRef && (
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(data.accumulatedRecharge.orderRef!);
                  if (ok) {
                    playTone('click');
                    showToast({
                      title: 'Orden copiada',
                      description: data.accumulatedRecharge.orderRef!,
                      variant: 'success',
                      dedupeKey: 'copy-order',
                    });
                  }
                }}
                className="inline-flex items-center gap-1.5 font-mono-num font-bold text-emerald-700 dark:text-emerald-300 hover:underline"
              >
                <span>Orden {data.accumulatedRecharge.orderRef}</span>
                <Copy className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-end gap-3 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
            <div className="flex-1 space-y-1.5">
              <label
                htmlFor="vip-acc-player-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                ID de jugador Free Fire para acreditar tus +1.000 Diamantes
              </label>
              <input
                id="vip-acc-player-id"
                type="text"
                inputMode="numeric"
                value={accPlayerId}
                onChange={(e) => setAccPlayerId(e.target.value.replace(/\D+/g, '').slice(0, 16))}
                placeholder="Pega tu ID Free Fire (ej: 2379867405)"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-white/[0.12] bg-slate-50 dark:bg-[#090B10] px-4 text-sm font-mono-num text-slate-900 dark:text-white focus:border-sky-500 focus:outline-none"
              />
              {accLookupLoading && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Buscando nombre del jugador...
                </p>
              )}
              {accPlayerNick && !accLookupLoading && (
                <p className="mt-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  Jugador: <span className="font-bold">{accPlayerNick}</span>
                </p>
              )}
            </div>

            {data.accumulatedRecharge.unlocked ? (
              <button
                type="button"
                disabled={claimingKey === 'accumulated'}
                onClick={() => void handleClaimAccumulated()}
                className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-55 transition-colors whitespace-nowrap shrink-0"
              >
                {claimingKey === 'accumulated'
                  ? 'Acreditando +1.000 D...'
                  : 'Reclamar +1.000 Diamantes'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  onGoCatalog();
                }}
                className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 transition-colors whitespace-nowrap shrink-0"
              >
                Recargar para completar
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </section>

      {/* Sección 1c: Ruletas VIP Exclusivas (> 6.000 Diamantes recargados · Premios hasta 1.000 Diamantes) */}
      <VipRouletteArena
        vipOverview={data}
        onUpdated={(nextOverview) => {
          setData(nextOverview);
          onVipUpdated?.();
        }}
        onGoCatalog={onGoCatalog}
      />

      {/* Sección 2: Recompensas VIP reclamables (Cofre Mensual + Bonos de Ascenso) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Cofre Mensual VIP */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-orange-500">
                Beneficio recurrente · Periodo {data.monthlyReward.period}
              </p>
              <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white mt-1">
                Cofre Mensual VIP
              </h2>
            </div>
            <Gift className="h-6 w-6 text-orange-500 shrink-0" />
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Desde Nivel Plata en adelante recibes cada mes un paquete gratuito de Fichas y boletas
            extra para el sorteo de diamantes.
          </p>

          <div className="py-3 border-y border-slate-100 dark:border-white/[0.06] flex items-center justify-between text-sm">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Recompensa de tu nivel ({data.currentTier.name})</p>
              <p className="font-mono-num text-lg font-extrabold text-slate-950 dark:text-white mt-0.5">
                {data.monthlyReward.eligible
                  ? `+${data.monthlyReward.coins} Fichas · +${data.monthlyReward.tickets} tickets`
                  : 'Disponible desde Nivel Plata (50 pts)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!data.monthlyReward.eligible || data.monthlyReward.claimed || claimingKey === 'monthly'}
            onClick={handleClaimMonthly}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-45 transition-colors"
          >
            {data.monthlyReward.claimed
              ? `Cofre ${data.monthlyReward.period} reclamado`
              : claimingKey === 'monthly'
              ? 'Acreditando...'
              : data.monthlyReward.eligible
              ? `Reclamar +${data.monthlyReward.coins} Fichas ahora`
              : 'Sube a Plata para desbloquear'}
          </button>
        </div>

        {/* Bonos de Ascenso por Nivel */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                Premios por meta alcanzada · 1 vez por rango
              </p>
              <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white mt-1">
                Bonos de Ascenso VIP
              </h2>
            </div>
            <Crown className="h-6 w-6 text-amber-500 shrink-0" />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {data.milestones.map((m) => (
              <div
                key={m.tierId}
                className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-950 dark:text-white">
                      Nivel {m.name}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                      · Meta {m.minPoints} pts
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 font-mono-num">
                    +{m.coins} Fichas · +{m.tickets} tickets de sorteo
                  </p>
                </div>

                {m.claimed ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0">
                    <CheckCircle2 className="h-4 w-4" />
                    Reclamado
                  </span>
                ) : m.claimable ? (
                  <button
                    type="button"
                    disabled={claimingKey === `milestone:${m.tierId}`}
                    onClick={() => handleClaimMilestone(m.tierId)}
                    className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                  >
                    {claimingKey === `milestone:${m.tierId}`
                      ? 'Reclamando...'
                      : `Reclamar +${m.coins} Fichas`}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 font-mono-num whitespace-nowrap shrink-0">
                    <Lock className="h-3.5 w-3.5" />
                    Faltan {Math.max(0, m.minPoints - data.vipPoints).toLocaleString('es-CO')} pts
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Sección 3: Todos los niveles VIP y beneficios exclusivos en Diamantes y Fichas */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              Escalera de Niveles VIP y Beneficios
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Descuentos aplicados automáticamente en checkout, ahorro en canjes y multiplicador real de Fichas.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              playTone('click');
              onGoDynamics();
            }}
            className="text-xs font-semibold text-orange-500 hover:underline whitespace-nowrap shrink-0"
          >
            Ir a racha diaria y minijuegos →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {data.tiers.map((tier) => {
            const isCurrent = tier.id === data.currentTier.id;
            const isUnlocked = data.vipPoints >= tier.minPoints;
            const accent = tierAccentClasses(tier.id);
            return (
              <motion.article
                key={tier.id}
                whileHover={{ y: -3 }}
                transition={{ duration: 0.18 }}
                className={`rounded-2xl border p-6 flex flex-col justify-between space-y-5 bg-white dark:bg-[#11151E] ${
                  isCurrent
                    ? `${accent.border} ring-1 ring-orange-500/30`
                    : 'border-slate-200 dark:border-white/[0.08]'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className={`text-xs font-semibold ${accent.text}`}>
                        {isCurrent ? 'Tu nivel actual' : isUnlocked ? 'Nivel desbloqueado' : `Desde ${tier.minPoints} pts VIP`}
                      </p>
                      <h3 className="font-display text-xl font-bold text-slate-950 dark:text-white mt-0.5">
                        {tier.name}
                      </h3>
                    </div>
                    <Award className={`h-5 w-5 shrink-0 ${accent.text}`} />
                  </div>

                  <div className="grid grid-cols-2 gap-3 py-3 border-y border-slate-100 dark:border-white/[0.06] text-xs">
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Dto. compras</p>
                      <p className="font-mono-num text-base font-bold text-slate-950 dark:text-white mt-0.5">
                        {tier.purchaseDiscountPct}% OFF
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Dto. canje Fichas</p>
                      <p className="font-mono-num text-base font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                        {tier.redeemDiscountPct}% OFF
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Fichas x compra</p>
                      <p className="font-mono-num text-base font-bold text-orange-500 mt-0.5">
                        {tier.purchaseCoinsMultiplier.toFixed(2).replace(/\.00$/, '.0')}x
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Bono racha/juegos</p>
                      <p className="font-mono-num text-base font-bold text-slate-950 dark:text-white mt-0.5">
                        +{tier.activityBonusPct}%
                      </p>
                    </div>
                  </div>

                  <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {tier.perks.map((perk) => (
                      <li key={perk} className="flex items-start gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between text-xs">
                  <span className="font-mono-num text-slate-500 dark:text-slate-400">
                    {tier.minPoints === 0 ? 'Nivel inicial' : `Requisito: ${tier.minPoints} pts VIP`}
                  </span>
                  {tier.extraDailyGameCap > 0 && (
                    <span className="font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                      Tope juegos: {80 + tier.extraDailyGameCap}/día
                    </span>
                  )}
                </div>
              </motion.article>
            );
          })}
        </div>
      </section>

      {/* Sección 4: Calculadora interactiva de ahorro VIP en Diamantes y Fichas */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Calculadora de Ahorro y Fichas VIP
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Elige un paquete de diamantes para comparar cuánto pagas y cuántas Fichas obtienes según tu nivel.
            </p>
          </div>
          <div
            role="group"
            aria-label="Seleccionar paquete para simular beneficio VIP"
            className="flex flex-wrap items-center gap-1.5"
          >
            {SIMULATOR_PACKS.map((p, idx) => (
              <button
                key={p.label}
                type="button"
                aria-pressed={selectedSimPackIdx === idx}
                onClick={() => {
                  playTone('click');
                  setSelectedSimPackIdx(idx);
                }}
                className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  selectedSimPackIdx === idx
                    ? 'bg-orange-500 text-white'
                    : 'bg-slate-100 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">Nivel VIP</th>
                <th className="py-2.5 pr-4 font-semibold">Descuento</th>
                <th className="py-2.5 pr-4 font-semibold">Precio final estimado</th>
                <th className="py-2.5 pr-4 font-semibold">Fichas ganadas</th>
                <th className="py-2.5 font-semibold">Tickets extra sorteo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06] font-mono-num">
              {data.tiers.map((tier) => {
                const discounted =
                  tier.purchaseDiscountPct > 0
                    ? Math.max(
                        1000,
                        Math.round((simPack.priceCop * (1 - tier.purchaseDiscountPct / 100)) / 1000) * 1000
                      )
                    : simPack.priceCop;
                const baseCoins = Math.max(10, Math.floor(discounted / 1000) * 2);
                const earnedCoins = Math.max(10, Math.round(baseCoins * tier.purchaseCoinsMultiplier));
                const isCurrent = tier.id === data.currentTier.id;

                return (
                  <tr
                    key={tier.id}
                    className={isCurrent ? 'bg-orange-500/5 text-slate-950 dark:text-white font-semibold' : ''}
                  >
                    <td className="py-3 pr-4 font-sans">
                      {tier.name} {isCurrent ? '(Tu rango)' : ''}
                    </td>
                    <td className="py-3 pr-4">{tier.purchaseDiscountPct}%</td>
                    <td className="py-3 pr-4">
                      {formatCop(discounted)}
                      {discounted < simPack.priceCop && (
                        <span className="ml-2 text-emerald-600 dark:text-emerald-400">
                          (-{formatCop(simPack.priceCop - discounted)})
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-orange-500 font-bold">
                      +{earnedCoins.toLocaleString('es-CO')} Fichas
                    </td>
                    <td className="py-3">
                      {tier.bonusTicketsPerPurchase > 0
                        ? `+${tier.bonusTicketsPerPurchase} extra por compra`
                        : 'Estándar'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Sección 5: Historial de beneficios VIP reclamados */}
      {data.recentClaims.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
            Historial de Recompensas VIP Reclamadas
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {data.recentClaims.map((c) => (
              <div key={c.claimKey} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {c.claimKey.startsWith('monthly:')
                      ? `Cofre Mensual VIP (${c.claimKey.replace('monthly:', '')})`
                      : `Bono de Ascenso · Nivel ${c.tierId.toUpperCase()}`}
                  </span>
                  <span className="ml-2 text-slate-500 dark:text-slate-400 font-mono-num">
                    {new Date(c.createdAt).toLocaleDateString('es-CO')}
                  </span>
                </div>
                <span className="font-mono-num font-bold text-emerald-600 dark:text-emerald-400">
                  +{c.coinsAwarded} Fichas
                  {c.ticketsAwarded > 0 ? ` · +${c.ticketsAwarded} tickets` : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
