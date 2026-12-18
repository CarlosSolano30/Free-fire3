import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import confetti from 'canvas-confetti';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Diamond,
  Lock,
} from 'lucide-react';
import type { VipOverview, VipRouletteSegment, VipWheelType } from '../types';
import { apiFetch } from '../utils/api';
import { copyToClipboard } from '../utils/clipboard';
import {
  playCoinClaimSound,
  playGameStartSound,
  playMinigameWinSound,
  playRouletteTickSound,
  playTone,
} from '../utils/sound';
import { useToast } from '../contexts/ToastContext';

interface VipRouletteArenaProps {
  vipOverview: VipOverview;
  onUpdated: (nextOverview: VipOverview) => void;
  onGoCatalog: () => void;
  compact?: boolean;
}

function formatRemainingTime(iso: string | null): string | null {
  if (!iso) return null;
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return null;
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  const mins = Math.ceil((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `${days}d ${remHours}h`;
  }
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function getWheelOrigin(el: HTMLElement | null): { x: number; y: number } {
  if (!el || typeof window === 'undefined') return { x: 0.5, y: 0.55 };
  const rect = el.getBoundingClientRect();
  return {
    x: Math.min(0.9, Math.max(0.1, (rect.left + rect.width / 2) / window.innerWidth)),
    y: Math.min(0.9, Math.max(0.1, (rect.top + rect.height / 2) / window.innerHeight)),
  };
}

function fireAdvancedVipConfetti(
  tier: 'coins' | 'diamonds' | 'jackpot',
  wheelEl: HTMLElement | null,
  registerTimer: (id: number) => void
) {
  if (typeof window === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const origin = getWheelOrigin(wheelEl);
  const diamondColors = ['#38BDF8', '#0EA5E9', '#E0F2FE', '#FFFFFF', '#F59E0B'];
  const coinColors = ['#F59E0B', '#F97316', '#FDE047', '#FFFFFF'];

  if (tier === 'coins') {
    confetti({
      particleCount: 55,
      spread: 68,
      startVelocity: 34,
      origin,
      colors: coinColors,
    });
    const t1 = window.setTimeout(() => {
      confetti({
        particleCount: 28,
        angle: 60,
        spread: 50,
        origin: { x: Math.max(0.08, origin.x - 0.16), y: origin.y + 0.04 },
        colors: coinColors,
      });
      confetti({
        particleCount: 28,
        angle: 120,
        spread: 50,
        origin: { x: Math.min(0.92, origin.x + 0.16), y: origin.y + 0.04 },
        colors: coinColors,
      });
    }, 180);
    registerTimer(t1);
    return;
  }

  if (tier === 'diamonds') {
    confetti({
      particleCount: 70,
      spread: 80,
      startVelocity: 38,
      origin,
      shapes: ['star', 'circle'],
      colors: diamondColors,
      scalar: 1.05,
    });
    const t1 = window.setTimeout(() => {
      confetti({
        particleCount: 40,
        angle: 65,
        spread: 55,
        startVelocity: 42,
        origin: { x: Math.max(0.06, origin.x - 0.18), y: origin.y + 0.05 },
        shapes: ['star', 'circle'],
        colors: diamondColors,
      });
      confetti({
        particleCount: 40,
        angle: 115,
        spread: 55,
        startVelocity: 42,
        origin: { x: Math.min(0.94, origin.x + 0.18), y: origin.y + 0.05 },
        shapes: ['star', 'circle'],
        colors: diamondColors,
      });
    }, 210);
    registerTimer(t1);
    return;
  }

  // Jackpot 1.000 Diamantes: secuencia multicapa
  confetti({
    particleCount: 105,
    spread: 100,
    startVelocity: 45,
    origin,
    shapes: ['star', 'circle'],
    colors: diamondColors,
    scalar: 1.15,
  });

  const t1 = window.setTimeout(() => {
    confetti({
      particleCount: 55,
      angle: 55,
      spread: 60,
      startVelocity: 48,
      origin: { x: 0.12, y: 0.72 },
      shapes: ['star', 'circle'],
      colors: diamondColors,
    });
    confetti({
      particleCount: 55,
      angle: 125,
      spread: 60,
      startVelocity: 48,
      origin: { x: 0.88, y: 0.72 },
      shapes: ['star', 'circle'],
      colors: diamondColors,
    });
  }, 220);

  const t2 = window.setTimeout(() => {
    confetti({
      particleCount: 65,
      spread: 120,
      startVelocity: 30,
      gravity: 0.75,
      ticks: 220,
      origin: { x: origin.x, y: Math.max(0.15, origin.y - 0.15) },
      shapes: ['star'],
      colors: ['#38BDF8', '#FDE047', '#FFFFFF'],
    });
  }, 520);

  registerTimer(t1);
  registerTimer(t2);
}

export function VipRouletteArena({
  vipOverview,
  onUpdated,
  onGoCatalog,
  compact = false,
}: VipRouletteArenaProps) {
  const { showToast } = useToast();
  const [wheelType, setWheelType] = useState<VipWheelType>('weekly');
  const [spinning, setSpinning] = useState(false);
  const [wheelRotation, setWheelRotation] = useState(0);
  const [winningIndex, setWinningIndex] = useState<number | null>(null);
  const [clapperTick, setClapperTick] = useState(0);
  const [hoverTilt, setHoverTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });
  const [resultText, setResultText] = useState<string | null>(null);
  const [playerIdInput, setPlayerIdInput] = useState(vipOverview.suggestedPlayerId || '');
  const [playerNick, setPlayerNick] = useState<string | null>(null);
  const [nickLoading, setNickLoading] = useState(false);
  const [deliveringId, setDeliveringId] = useState<string | null>(null);

  const wheelStageRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<number[]>([]);

  const registerTimer = (id: number) => {
    timersRef.current.push(id);
  };

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!playerIdInput && vipOverview.suggestedPlayerId) {
      setPlayerIdInput(vipOverview.suggestedPlayerId);
    }
  }, [vipOverview.suggestedPlayerId, playerIdInput]);

  useEffect(() => {
    const clean = playerIdInput.replace(/\D+/g, '').trim();
    if (clean.length < 6 || clean.length > 16) {
      setPlayerNick(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setNickLoading(true);
      const res = await apiFetch<{ found?: boolean; playerName?: string | null }>('/api/players/validate', {
        method: 'POST',
        body: JSON.stringify({ brand: 'Free Fire', playerId: clean }),
      });
      if (cancelled) return;
      setNickLoading(false);
      if (res.ok && res.data.found && res.data.playerName) {
        setPlayerNick(res.data.playerName);
      } else {
        setPlayerNick(null);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [playerIdInput]);

  const { vipRoulettes, walletBalance, diamondRewards } = vipOverview;
  const segments: VipRouletteSegment[] =
    wheelType === 'elite' ? vipRoulettes.eliteSegments : vipRoulettes.weeklySegments;

  const activeCooldown =
    wheelType === 'elite' ? vipRoulettes.eliteCooldownUntil : vipRoulettes.weeklyCooldownUntil;
  const cooldownLabel = formatRemainingTime(activeCooldown);
  const insufficientCoins =
    wheelType === 'elite' && walletBalance < vipRoulettes.eliteSpinCostCoins;
  const unlockProgressPct = Math.min(
    100,
    Math.round((vipRoulettes.currentDiamonds / (vipRoulettes.minDiamondsRequired + 1)) * 100)
  );

  const pendingDiamondRewards = diamondRewards.filter((r) => r.status === 'pending_player_id');
  const rouletteRewards = diamondRewards.filter((r) => r.source.startsWith('vip_roulette_'));

  const handleWheelPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (spinning) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setHoverTilt({ rx: -ny * 10, ry: nx * 12 });
  };

  const handleWheelPointerLeave = () => {
    setHoverTilt({ rx: 0, ry: 0 });
  };

  const handleSpin = async () => {
    if (spinning || !vipRoulettes.unlocked) return;
    setResultText(null);
    setWinningIndex(null);
    setSpinning(true);
    playGameStartSound();

    const cleanPid = playerIdInput.replace(/\D+/g, '').trim();
    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      selectedIndex?: number;
      prize?: VipRouletteSegment;
      coinsAwarded?: number;
      diamondsAwarded?: number;
      prizeOrderRef?: string | null;
      rewardStatus?: string | null;
      overview?: VipOverview;
      error?: string;
    }>('/api/vip/roulette/spin', {
      method: 'POST',
      body: JSON.stringify({
        wheelType,
        playerId: cleanPid || undefined,
      }),
    });

    if (!ok || res.selectedIndex === undefined || !res.prize) {
      setSpinning(false);
      playTone('error');
      showToast({
        title: 'No se pudo girar la Ruleta VIP',
        description: res.error || 'Verifica los requisitos para continuar.',
        variant: 'warning',
        dedupeKey: 'vip-roulette',
      });
      return;
    }

    const segCount = segments.length || 6;
    const segmentAngle = 360 / segCount;
    const targetMod = (360 - res.selectedIndex * segmentAngle - segmentAngle / 2 + 360) % 360;
    setWheelRotation((prev) => {
      const currentMod = ((prev % 360) + 360) % 360;
      const deltaMod = (targetMod - currentMod + 360) % 360;
      return prev + 360 * 6 + deltaMod;
    });

    // Tics mecánicos desacelerando que mueven la lengüeta superior + sonido táctil
    const tickOffsets = [80, 165, 260, 370, 495, 640, 805, 995, 1210, 1455, 1735, 2055, 2410];
    tickOffsets.forEach((ms, idx) => {
      const id = window.setTimeout(() => {
        playRouletteTickSound();
        setClapperTick((c) => c + 1 + (idx % 2));
      }, ms);
      registerTimer(id);
    });

    const settleId = window.setTimeout(() => {
      setSpinning(false);
      setWinningIndex(res.selectedIndex ?? null);
      playMinigameWinSound();

      if (res.coinsAwarded && res.coinsAwarded > 0) {
        const soundId = window.setTimeout(() => playCoinClaimSound(res.coinsAwarded), 200);
        registerTimer(soundId);
        fireAdvancedVipConfetti('coins', wheelStageRef.current, registerTimer);
      } else if (res.diamondsAwarded && res.diamondsAwarded > 0) {
        const soundId = window.setTimeout(() => playCoinClaimSound(100), 200);
        registerTimer(soundId);
        fireAdvancedVipConfetti(
          res.diamondsAwarded >= 1000 ? 'jackpot' : 'diamonds',
          wheelStageRef.current,
          registerTimer
        );
      }

      if (res.diamondsAwarded && res.diamondsAwarded > 0) {
        if (res.rewardStatus === 'pending_player_id') {
          setResultText(
            `¡Ganaste ${res.diamondsAwarded.toLocaleString('es-CO')} Diamantes! Ingresa tu ID de Free Fire abajo para acreditarlos.`
          );
          showToast({
            title: `¡Premio VIP: ${res.diamondsAwarded.toLocaleString('es-CO')} Diamantes!`,
            description: 'Ingresa tu ID de jugador para despachar tu recarga ahora.',
            variant: 'success',
            dedupeKey: 'vip-roulette',
          });
        } else {
          setResultText(
            `¡Ganaste ${res.diamondsAwarded.toLocaleString('es-CO')} Diamantes! Orden ${res.prizeOrderRef || ''} procesada.`
          );
          showToast({
            title: `¡Premio VIP: +${res.diamondsAwarded.toLocaleString('es-CO')} Diamantes!`,
            description: res.prizeOrderRef
              ? `Orden ${res.prizeOrderRef} despachada a tu ID.`
              : 'Premio registrado en tu historial VIP.',
            variant: 'success',
            dedupeKey: 'vip-roulette',
          });
        }
      } else {
        setResultText(`Ganaste ${res.prize?.label} · Acreditado en tu billetera.`);
        showToast({
          title: `Premio VIP: ${res.prize?.label}`,
          description: 'Acreditado en tu saldo de Fichas al instante.',
          variant: 'success',
          dedupeKey: 'vip-roulette',
        });
      }

      if (res.overview) {
        onUpdated(res.overview);
      }
    }, 2850);
    registerTimer(settleId);
  };

  const handleDeliverPending = async (rewardId: string) => {
    const cleanPid = playerIdInput.replace(/\D+/g, '').trim();
    if (!/^\d{5,16}$/.test(cleanPid)) {
      playTone('error');
      showToast({
        title: 'ID de jugador requerido',
        description: 'Ingresa tu ID numérico de Free Fire (5 a 16 dígitos).',
        variant: 'warning',
        dedupeKey: 'vip-deliver',
      });
      return;
    }

    setDeliveringId(rewardId);
    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      diamondsAwarded?: number;
      orderRef?: string | null;
      overview?: VipOverview;
      error?: string;
    }>(`/api/vip/rewards/${encodeURIComponent(rewardId)}/deliver`, {
      method: 'POST',
      body: JSON.stringify({ playerId: cleanPid }),
    });
    setDeliveringId(null);

    if (!ok) {
      playTone('error');
      showToast({
        title: 'No se pudo acreditar',
        description: res.error || 'Intenta nuevamente.',
        variant: 'error',
        dedupeKey: 'vip-deliver',
      });
      return;
    }

    playCoinClaimSound(100);
    const sTimer = window.setTimeout(() => playMinigameWinSound(), 180);
    registerTimer(sTimer);
    fireAdvancedVipConfetti(
      (res.diamondsAwarded || 0) >= 1000 ? 'jackpot' : 'diamonds',
      wheelStageRef.current,
      registerTimer
    );

    if (res.overview) {
      onUpdated(res.overview);
    }
    showToast({
      title: `+${(res.diamondsAwarded || 0).toLocaleString('es-CO')} Diamantes enviados`,
      description: res.orderRef ? `Orden ${res.orderRef} procesada al ID ${cleanPid}.` : undefined,
      variant: 'success',
      dedupeKey: 'vip-deliver',
    });
  };

  const detentPins = Array.from({ length: 18 }).map((_, i) => {
    const angle = (i * 2 * Math.PI) / 18 - Math.PI / 2;
    return {
      cx: 100 + 93.5 * Math.cos(angle),
      cy: 100 + 93.5 * Math.sin(angle),
      isAccent: i % 3 === 0,
    };
  });

  const stageRotateX = spinning ? 17 : 8 + hoverTilt.rx;
  const stageRotateY = spinning ? 0 : hoverTilt.ry;

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 sm:p-8 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-sky-600 dark:text-sky-400">
            Exclusivo miembros VIP · Más de 6.000 Diamantes recargados · Premios hasta 1.000 Diamantes
          </p>
          <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white flex items-center gap-2.5">
            <Crown className="h-6 w-6 text-amber-500 shrink-0" />
            <span>Ruletas VIP Diamante</span>
          </h2>
        </div>

        {/* Selector de Ruleta VIP */}
        <div
          role="tablist"
          aria-label="Seleccionar ruleta VIP"
          className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-[#090B10] p-1 border border-slate-200 dark:border-white/[0.08] self-start lg:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={wheelType === 'weekly'}
            onClick={() => {
              playTone('click');
              setWheelType('weekly');
              setWinningIndex(null);
              setResultText(null);
            }}
            className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              wheelType === 'weekly'
                ? 'bg-white dark:bg-[#171C28] text-slate-950 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            VIP Semanal Gratis
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={wheelType === 'elite'}
            onClick={() => {
              playTone('click');
              setWheelType('elite');
              setWinningIndex(null);
              setResultText(null);
            }}
            className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              wheelType === 'elite'
                ? 'bg-white dark:bg-[#171C28] text-slate-950 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            VIP Elite ({vipRoulettes.eliteSpinCostCoins} F)
          </button>
        </div>
      </div>

      {/* Estado de requisito > 6.000 diamantes */}
      {!vipRoulettes.unlocked && (
        <div className="rounded-xl border border-amber-500/30 bg-slate-50 dark:bg-[#090B10] p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <Lock className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-950 dark:text-white">
                  Desbloqueo automático al superar 6.000 Diamantes recargados
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 font-mono-num">
                  Acumulado actual: {vipRoulettes.currentDiamonds.toLocaleString('es-CO')} / 6.001 Diamantes · Faltan{' '}
                  {vipRoulettes.remainingDiamondsToUnlock.toLocaleString('es-CO')} Diamantes
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                playTone('click');
                onGoCatalog();
              }}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 transition-colors whitespace-nowrap shrink-0"
            >
              Recargar diamantes
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
            <div
              style={{ width: `${unlockProgressPct}%` }}
              className="h-full rounded-full bg-amber-500 transition-all duration-500"
            />
          </div>
        </div>
      )}

      <div className={`grid grid-cols-1 ${compact ? 'lg:grid-cols-12' : 'lg:grid-cols-12'} gap-8 items-center`}>
        {/* Escenario 3D de la Ruleta VIP */}
        <div className="lg:col-span-5 flex flex-col items-center space-y-4">
          <div
            ref={wheelStageRef}
            onPointerMove={handleWheelPointerMove}
            onPointerLeave={handleWheelPointerLeave}
            style={{ perspective: '1050px' }}
            className="relative mx-auto w-72 h-72 sm:w-[300px] sm:h-[300px] flex items-center justify-center select-none"
          >
            {/* Resplandor ambiental sobre el escenario */}
            <motion.div
              aria-hidden="true"
              animate={{
                opacity: spinning ? 0.85 : winningIndex !== null ? 0.95 : 0.45,
                scale: spinning ? 1.06 : 1,
              }}
              transition={{ duration: 0.4 }}
              className={`pointer-events-none absolute inset-4 rounded-full blur-2xl ${
                wheelType === 'elite'
                  ? 'bg-radial from-indigo-500/35 via-sky-500/20 to-transparent'
                  : 'bg-radial from-sky-500/35 via-orange-500/15 to-transparent'
              }`}
            />

            {/* Sombra proyectada en la base del escenario 3D */}
            <motion.div
              aria-hidden="true"
              animate={{
                scaleX: spinning ? 0.94 : 0.88,
                opacity: spinning ? 0.55 : 0.35,
              }}
              transition={{ duration: 0.4 }}
              className="pointer-events-none absolute -bottom-2 left-1/2 -translate-x-1/2 w-52 h-6 rounded-full bg-black/60 blur-md"
            />

            {/* Contenedor con inclinación 3D (compositor transform) */}
            <motion.div
              animate={{
                rotateX: stageRotateX,
                rotateY: stageRotateY,
                scale: spinning ? 1.03 : 1,
              }}
              transition={{
                duration: spinning ? 0.55 : 0.25,
                ease: [0.16, 1, 0.3, 1],
              }}
              style={{ transformStyle: 'preserve-3d' }}
              className="relative w-64 h-64 sm:w-[272px] sm:h-[272px] flex items-center justify-center"
            >
              {/* Anillo trasero de grosor 3D para sensación física de disco */}
              <div
                aria-hidden="true"
                style={{ transform: 'translateZ(-10px)' }}
                className="absolute inset-0 rounded-full bg-slate-900 dark:bg-slate-950 border-2 border-sky-500/25 shadow-2xl"
              />

              {/* Lengüeta superior con rebote mecánico sincronizado a los tics */}
              <motion.div
                key={`clapper-${clapperTick}`}
                initial={{ rotate: spinning ? -22 : 0 }}
                animate={{ rotate: 0 }}
                transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                style={{ transformOrigin: '50% 4px', transform: 'translateZ(18px)' }}
                className="absolute -top-3 left-1/2 -translate-x-1/2 z-20 drop-shadow-[0_4px_10px_rgba(56,189,248,0.55)]"
              >
                <svg width="26" height="32" viewBox="0 0 26 32" aria-hidden="true">
                  <path
                    d="M13 30 L3 7 C2.2 4.5 4 2 6.8 2 L19.2 2 C22 2 23.8 4.5 23 7 Z"
                    fill="#38BDF8"
                    stroke="#090B10"
                    strokeWidth="2"
                  />
                  <circle cx="13" cy="8" r="2.8" fill="#090B10" />
                </svg>
              </motion.div>

              {/* Disco giratorio de alta definición */}
              <motion.svg
                viewBox="0 0 200 200"
                animate={{ rotate: wheelRotation }}
                transition={{ duration: 2.8, ease: [0.12, 0.85, 0.2, 1] }}
                style={{ transform: 'translateZ(4px)' }}
                className="w-full h-full rounded-full drop-shadow-[0_14px_26px_rgba(0,0,0,0.55)]"
              >
                <defs>
                  <linearGradient id="vipRimGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#38BDF8" />
                    <stop offset="50%" stopColor="#1E293B" />
                    <stop offset="100%" stopColor="#F97316" />
                  </linearGradient>
                  <radialGradient id="vipGlossOverlay" cx="35%" cy="28%" r="65%">
                    <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
                    <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.04" />
                    <stop offset="100%" stopColor="#000000" stopOpacity="0.28" />
                  </radialGradient>
                  <radialGradient id="vipHubGrad" cx="40%" cy="35%" r="65%">
                    <stop offset="0%" stopColor="#1E293B" />
                    <stop offset="100%" stopColor="#090B10" />
                  </radialGradient>
                </defs>

                {/* Bisel metálico exterior */}
                <circle cx="100" cy="100" r="98" fill="#0B1120" stroke="url(#vipRimGrad)" strokeWidth="4" />

                {/* Sectores de premio */}
                {segments.map((seg, i) => {
                  const n = segments.length;
                  const startAngle = (i * 2 * Math.PI) / n - Math.PI / 2;
                  const endAngle = ((i + 1) * 2 * Math.PI) / n - Math.PI / 2;
                  const x1 = 100 + 89 * Math.cos(startAngle);
                  const y1 = 100 + 89 * Math.sin(startAngle);
                  const x2 = 100 + 89 * Math.cos(endAngle);
                  const y2 = 100 + 89 * Math.sin(endAngle);
                  const midAngle = (startAngle + endAngle) / 2;
                  const tx = 100 + 56 * Math.cos(midAngle);
                  const ty = 100 + 56 * Math.sin(midAngle);
                  const fills =
                    wheelType === 'elite'
                      ? ['#171C28', '#0284C7', '#1E293B', '#4F46E5', '#0F172A', '#EA580C']
                      : ['#0F172A', '#0369A1', '#171C28', '#2563EB', '#1E293B', '#EA580C'];
                  const isWinner = winningIndex === i && !spinning;
                  return (
                    <g key={seg.id}>
                      <path
                        d={`M100,100 L${x1},${y1} A89,89 0 0,1 ${x2},${y2} Z`}
                        fill={fills[i % fills.length]}
                        stroke={isWinner ? '#FDE047' : '#090B10'}
                        strokeWidth={isWinner ? '2.4' : '1.4'}
                      />
                      {isWinner && (
                        <path
                          d={`M100,100 L${x1},${y1} A89,89 0 0,1 ${x2},${y2} Z`}
                          fill="#FFFFFF"
                          fillOpacity="0.14"
                        />
                      )}
                      <text
                        x={tx}
                        y={ty}
                        fill="#FFFFFF"
                        fontSize="7.6"
                        fontWeight="700"
                        textAnchor="middle"
                        dominantBaseline="middle"
                        transform={`rotate(${(midAngle * 180) / Math.PI + 90}, ${tx}, ${ty})`}
                      >
                        {seg.label}
                      </text>
                    </g>
                  );
                })}

                {/* Pines del bisel exterior */}
                {detentPins.map((pin, idx) => (
                  <circle
                    key={idx}
                    cx={pin.cx}
                    cy={pin.cy}
                    r={pin.isAccent ? 2.1 : 1.5}
                    fill={pin.isAccent ? '#F59E0B' : '#94A3B8'}
                  />
                ))}

                {/* Reflejo especular 3D */}
                <circle cx="100" cy="100" r="89" fill="url(#vipGlossOverlay)" pointerEvents="none" />

                {/* Medallón central */}
                <circle cx="100" cy="100" r="19" fill="url(#vipHubGrad)" stroke="#38BDF8" strokeWidth="2.5" />
                <polygon
                  points="100,90 107,100 100,110 93,100"
                  fill="#38BDF8"
                  stroke="#E0F2FE"
                  strokeWidth="1"
                />
              </motion.svg>
            </motion.div>
          </div>

          {resultText && (
            <motion.p
              initial={{ opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="w-full rounded-xl border border-sky-500/30 bg-slate-100 dark:bg-[#171C28] px-4 py-2.5 text-xs font-semibold text-center text-slate-900 dark:text-white"
            >
              {resultText}
            </motion.p>
          )}
        </div>

        {/* Detalle, ID destino, tabla de premios y botón de giro */}
        <div className="lg:col-span-7 space-y-5">
          <div className="space-y-1">
            <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
              {wheelType === 'weekly'
                ? 'Ruleta VIP Semanal (1 giro gratis cada 7 días)'
                : `Ruleta VIP Elite High-Roller (${vipRoulettes.eliteSpinCostCoins} Fichas por giro)`}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {wheelType === 'weekly'
                ? 'Todos los sectores tienen premio garantizado: Fichas extra o paquetes directos desde 110 hasta 1.000 Diamantes.'
                : 'Mayor probabilidad en los sectores de Diamantes (110, 341, 572 y 1.000 Diamantes) cada 30 minutos usando tus Fichas.'}
            </p>
          </div>

          {/* Tabla compacta de premios de la ruleta activa */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {segments.map((seg, idx) => {
              const isWinner = winningIndex === idx && !spinning;
              return (
                <div
                  key={seg.id}
                  className={`rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                    isWinner
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 ring-1 ring-emerald-500/40'
                      : seg.value === 1000 && seg.type === 'diamonds'
                      ? 'border-orange-500/50 bg-orange-500/10 text-orange-700 dark:text-orange-300'
                      : seg.type === 'diamonds'
                      ? 'border-sky-500/30 bg-sky-500/5 text-slate-900 dark:text-slate-100'
                      : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <p className="font-bold flex items-center gap-1.5">
                    {seg.type === 'diamonds' && <Diamond className="h-3.5 w-3.5 text-sky-400 shrink-0" />}
                    <span>{seg.label}</span>
                  </p>
                  <p className="text-[11px] opacity-75 font-mono-num mt-0.5">
                    {seg.type === 'diamonds' ? 'Despacho directo a ID' : 'Saldo en Fichas'}
                  </p>
                </div>
              );
            })}
          </div>

          {/* ID Free Fire para acreditación automática de premios de diamantes */}
          <div className="space-y-2">
            <label
              htmlFor="vip-roulette-player-id"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              ID de jugador Free Fire para recibir premios en Diamantes
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                id="vip-roulette-player-id"
                type="text"
                inputMode="numeric"
                value={playerIdInput}
                onChange={(e) => setPlayerIdInput(e.target.value.replace(/\D+/g, '').slice(0, 16))}
                placeholder="Pega tu ID Free Fire (ej: 2379867405)"
                className="flex-1 min-h-[46px] rounded-xl border border-slate-300 dark:border-white/[0.12] bg-slate-50 dark:bg-[#090B10] px-4 text-sm font-mono-num text-slate-900 dark:text-white focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={
                  spinning ||
                  !vipRoulettes.unlocked ||
                  Boolean(cooldownLabel) ||
                  insufficientCoins
                }
                onClick={handleSpin}
                className="min-h-[46px] rounded-xl bg-sky-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                {spinning
                  ? 'Girando ruleta VIP...'
                  : !vipRoulettes.unlocked
                  ? 'Requiere > 6.000 Diamantes'
                  : cooldownLabel
                  ? `Disponible en ${cooldownLabel}`
                  : wheelType === 'elite'
                  ? insufficientCoins
                    ? `Faltan ${vipRoulettes.eliteSpinCostCoins - walletBalance} F`
                    : `Girar por ${vipRoulettes.eliteSpinCostCoins} Fichas`
                  : 'Girar Ruleta VIP gratis'}
              </button>
            </div>
            {nickLoading && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Buscando nombre del jugador...
              </p>
            )}
            {playerNick && !nickLoading && (
              <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                Jugador confirmado: <span className="font-bold">{playerNick}</span>
              </p>
            )}
            {vipRoulettes.unlocked && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {wheelType === 'weekly'
                    ? `Giro VIP semanal gratuito · Tu saldo actual: ${walletBalance.toLocaleString('es-CO')} Fichas`
                    : `Tu saldo actual: ${walletBalance.toLocaleString('es-CO')} Fichas · Cooldown 30 min`}
                </span>
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Premios de diamantes pendientes de asignar ID */}
      {pendingDiamondRewards.length > 0 && (
        <div className="pt-4 border-t border-slate-100 dark:border-white/[0.06] space-y-3">
          <p className="text-xs font-bold text-amber-600 dark:text-amber-300">
            Premios en Diamantes pendientes por acreditar a tu ID
          </p>
          <div className="space-y-2">
            {pendingDiamondRewards.map((rw) => (
              <div
                key={rw.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs"
              >
                <div>
                  <p className="font-bold text-slate-950 dark:text-white font-mono-num">
                    +{rw.diamonds.toLocaleString('es-CO')} Diamantes Free Fire
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">
                    Ganado el {new Date(rw.createdAt).toLocaleDateString('es-CO')} · Ingresa tu ID arriba y acredita.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={deliveringId === rw.id}
                  onClick={() => void handleDeliverPending(rw.id)}
                  className="min-h-[38px] rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {deliveringId === rw.id ? 'Enviando...' : 'Acreditar a mi ID'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Historial breve de premios ganados en ruletas VIP */}
      {rouletteRewards.length > 0 && (
        <div className="pt-4 border-t border-slate-100 dark:border-white/[0.06] space-y-2.5">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
            Últimos premios de Diamantes en Ruletas VIP
          </p>
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {rouletteRewards.slice(0, 5).map((rw) => (
              <div key={rw.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span className="font-bold text-slate-950 dark:text-white font-mono-num">
                    +{rw.diamonds.toLocaleString('es-CO')} Diamantes
                  </span>
                  {rw.playerId && (
                    <span className="text-slate-500 dark:text-slate-400 font-mono-num">
                      · ID {rw.playerId}
                    </span>
                  )}
                </div>
                {rw.orderRef && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyToClipboard(rw.orderRef!);
                      if (ok) {
                        playTone('click');
                        showToast({
                          title: 'Número de orden copiado',
                          description: rw.orderRef!,
                          variant: 'success',
                          dedupeKey: 'copy-order',
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1 font-mono-num font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    <span>{rw.orderRef}</span>
                    <Copy className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
