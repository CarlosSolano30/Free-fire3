import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import confetti from 'canvas-confetti';
import {
  CheckCircle2,
  Clock,
  Coins,
  Crown,
  ExternalLink,
  Flame,
  Lock,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  Ticket,
  Trophy,
} from 'lucide-react';
import type { DynamicsOverview, VipOverview } from '../types';
import { GENERATED_IMAGES } from '../styles/tokens';
import { apiFetch, formatCop } from '../utils/api';
import {
  playCardFlipSound,
  playCardMatchSound,
  playCardMismatchSound,
  playCoinClaimSound,
  playGameStartSound,
  playMineHitSound,
  playMinigameWinSound,
  playRouletteTickSound,
  playScratchTileSound,
  playTimerTickSound,
  playTone,
  playTriviaStepSound,
} from '../utils/sound';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { AccountSyncBanner } from './AccountSyncBanner';
import { SoundCustomizer } from './SoundCustomizer';
import { VipRouletteArena } from './VipRouletteArena';

interface DynamicsHubProps {
  onGoCatalog?: () => void;
  onGoRedeem: () => void;
  onGoVip?: () => void;
  onGoSupportRaffle: () => void;
}

interface TriviaQuestionClient {
  id: string;
  question: string;
  options: string[];
}

export function DynamicsHub({ onGoCatalog, onGoRedeem, onGoVip, onGoSupportRaffle }: DynamicsHubProps) {
  const { authReady, authVersion } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<DynamicsOverview | null>(null);
  const [vipData, setVipData] = useState<VipOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Ruleta state
  const [spinning, setSpinning] = useState(false);
  const [wheelRotation, setWheelRotation] = useState(0);
  const [rouletteResult, setRouletteResult] = useState<string | null>(null);

  // Minijuegos state
  const [activeGame, setActiveGame] = useState<'none' | 'scratch' | 'trivia' | 'memory'>('none');
  const [gameNonce, setGameNonce] = useState<string | null>(null);
  const [gameSeed, setGameSeed] = useState<string | null>(null);
  const resolvingRef = useRef(false);
  const minigamesSectionRef = useRef<HTMLElement | null>(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isExpandedArena, setIsExpandedArena] = useState(false);
  const [showAudioPanel, setShowAudioPanel] = useState(false);
  const isMinigamesFullscreen = isNativeFullscreen || isExpandedArena;

  // Scratch 3x3 state
  const [pickedIndices, setPickedIndices] = useState<number[]>([]);
  const [scratchGrid, setScratchGrid] = useState<number[] | null>(null);

  // Trivia 3-question blitz state
  const [triviaQuestions, setTriviaQuestions] = useState<TriviaQuestionClient[]>([]);
  const [triviaIndex, setTriviaIndex] = useState(0);
  const [triviaAnswers, setTriviaAnswers] = useState<number[]>([]);
  const triviaAnswersRef = useRef<number[]>([]);
  const [triviaSecondsLeft, setTriviaSecondsLeft] = useState(0);

  // Memory 4x4 state
  const [memoryDeck, setMemoryDeck] = useState<string[]>([]);
  const [flippedIndices, setFlippedIndices] = useState<number[]>([]);
  const [matchedIndices, setMatchedIndices] = useState<number[]>([]);
  const [memoryMoves, setMemoryMoves] = useState(0);
  const [memorySecondsLeft, setMemorySecondsLeft] = useState(0);

  // Social / TikTok missions state
  const [socialProofs, setSocialProofs] = useState<Record<string, string>>({});
  const [visitInfo, setVisitInfo] = useState<Record<string, { visitToken: string; openedAt: string }>>({});
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [claimingMissionId, setClaimingMissionId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    const [res, vipRes] = await Promise.all([
      apiFetch<DynamicsOverview>('/api/dynamics/overview'),
      apiFetch<VipOverview>('/api/vip/overview'),
    ]);
    if (res.ok) {
      setData(res.data);
      if (res.data.linkVisits) {
        setVisitInfo((prev) => ({ ...res.data.linkVisits, ...prev }));
      }
    }
    if (vipRes.ok) {
      setVipData(vipRes.data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    void loadOverview();
  }, [authReady, authVersion, loadOverview]);

  // Refresca el reloj cada segundo mientras haya algún enlace TikTok en espera de 3s
  useEffect(() => {
    const hasPendingWait = Object.values(visitInfo).some((v) => {
      const elapsed = nowTick - new Date(v.openedAt).getTime();
      return elapsed >= 0 && elapsed < 3500;
    });
    if (!hasPendingWait) return;
    const t = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(t);
  }, [visitInfo, nowTick]);

  useEffect(() => {
    const onFsChange = () => {
      const active = document.fullscreenElement === minigamesSectionRef.current;
      setIsNativeFullscreen(active);
      if (!active) {
        setIsExpandedArena(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!isExpandedArena) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        playTone('click');
        setIsExpandedArena(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isExpandedArena]);

  const handleToggleMinigamesFullscreen = async () => {
    playTone('click');
    const target = minigamesSectionRef.current;
    if (isNativeFullscreen) {
      try {
        await document.exitFullscreen();
      } catch {
        setIsNativeFullscreen(false);
      }
      setIsExpandedArena(false);
      showToast({
        title: 'Saliste de pantalla completa',
        variant: 'info',
        durationMs: 2000,
        dedupeKey: 'minigame-fs',
      });
      return;
    }
    if (isExpandedArena) {
      setIsExpandedArena(false);
      showToast({
        title: 'Saliste de pantalla completa',
        variant: 'info',
        durationMs: 2000,
        dedupeKey: 'minigame-fs',
      });
      return;
    }

    if (target && document.fullscreenEnabled && typeof target.requestFullscreen === 'function') {
      try {
        await target.requestFullscreen();
        setIsNativeFullscreen(true);
        showToast({
          title: 'Modo pantalla completa activado',
          description: 'Presiona Esc para salir cuando termines.',
          variant: 'info',
          durationMs: 2400,
          dedupeKey: 'minigame-fs',
        });
        return;
      } catch {
        // Fallback automático a vista expandida inmersiva en iframes o navegadores restringidos
      }
    }
    setIsExpandedArena(true);
    showToast({
      title: 'Modo pantalla completa activado',
      description: 'Presiona Esc para salir cuando termines.',
      variant: 'info',
      durationMs: 2400,
      dedupeKey: 'minigame-fs',
    });
  };

  const fireWinConfetti = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    confetti({ particleCount: 55, spread: 60, origin: { y: 0.65 } });
  };

  const handleResolveGame = useCallback(
    async (submission: {
      answerIndex?: number;
      answers?: number[];
      moves?: number;
      indices?: number[];
    }) => {
      if (!gameNonce || resolvingRef.current) return;
      resolvingRef.current = true;
      const currentNonce = gameNonce;

      const { ok, data: res } = await apiFetch<{
        ok: boolean;
        won?: boolean;
        coinsAwarded?: number;
        detail?: {
          grid?: number[];
          hitMine?: boolean;
          expired?: boolean;
          correctCount?: number;
          total?: number;
          moves?: number;
        };
        error?: string;
      }>('/api/dynamics/game/resolve', {
        method: 'POST',
        body: JSON.stringify({ nonce: currentNonce, ...submission }),
      });

      resolvingRef.current = false;

      if (!ok) {
        const msg = res.error || 'Error validando partida en servidor.';
        setErrorMsg(msg);
        playTone('error');
        showToast({ title: 'No se pudo validar la partida', description: msg, variant: 'error' });
        return;
      }

      if (res.detail?.grid) {
        setScratchGrid(res.detail.grid);
      }

      if (res.won && (res.coinsAwarded || 0) > 0) {
        playMinigameWinSound();
        setTimeout(() => playCoinClaimSound(res.coinsAwarded || 30), 220);
        fireWinConfetti();
        setStatusMsg(`Reto superado y verificado: ganaste +${res.coinsAwarded} Fichas.`);
        showToast({
          title: `+${res.coinsAwarded} Fichas ganadas`,
          description: 'Reto superado y acreditado en tu saldo.',
          variant: 'success',
          dedupeKey: 'dynamics-claim',
        });
      } else if ((res.coinsAwarded || 0) > 0) {
        playCoinClaimSound(res.coinsAwarded || 10);
        setStatusMsg(
          `Buen intento: sumaste +${res.coinsAwarded} Fichas parciales (requiere ronda perfecta para misión).`
        );
        showToast({
          title: `+${res.coinsAwarded} Fichas acreditadas`,
          description: 'Premio parcial por tu desempeño en la ronda.',
          variant: 'success',
          dedupeKey: 'dynamics-claim',
        });
      } else if (res.detail?.hitMine) {
        playMineHitSound();
        setStatusMsg('Tocaste una mina en el tablero 3x3. Sin premio esta ronda.');
        showToast({
          title: 'Tocaste una mina',
          description: 'Sin premio de Fichas en esta ronda.',
          variant: 'warning',
          dedupeKey: 'dynamics-claim',
        });
      } else if (res.detail?.expired) {
        playMineHitSound();
        setStatusMsg('Se agotó el tiempo del servidor. ¡Intenta más rápido en la próxima ronda!');
        showToast({
          title: 'Tiempo agotado',
          description: 'Vuelve a intentarlo para ganar Fichas.',
          variant: 'warning',
          dedupeKey: 'dynamics-claim',
        });
      } else {
        playTone('click');
        setStatusMsg('Partida finalizada sin premio de Fichas esta vez.');
        showToast({
          title: 'Partida finalizada',
          description: 'Intenta otra ronda para ganar Fichas.',
          variant: 'info',
          dedupeKey: 'dynamics-claim',
        });
      }

      setGameNonce(null);
      void loadOverview();
    },
    [gameNonce, loadOverview, showToast]
  );

  // Temporizador contrarreloj para Trivia (22s)
  useEffect(() => {
    if (activeGame !== 'trivia' || !gameNonce) return;
    const timer = setInterval(() => {
      setTriviaSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          void handleResolveGame({ answers: triviaAnswersRef.current });
          return 0;
        }
        if (prev <= 6) {
          playTimerTickSound(prev <= 4);
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [activeGame, gameNonce, handleResolveGame]);

  // Temporizador contrarreloj para Memoria (38s)
  useEffect(() => {
    if (activeGame !== 'memory' || !gameNonce) return;
    const timer = setInterval(() => {
      setMemorySecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          void handleResolveGame({ moves: 999 });
          return 0;
        }
        if (prev <= 6) {
          playTimerTickSound(prev <= 4);
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [activeGame, gameNonce, handleResolveGame]);

  const handleSpinRoulette = async () => {
    if (spinning) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setRouletteResult(null);
    setSpinning(true);
    playTone('click');

    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      selectedIndex?: number;
      prize?: { label: string; type: string; value: number };
      coinsAwarded?: number;
      error?: string;
    }>('/api/dynamics/roulette/spin', {
      method: 'POST',
      body: JSON.stringify({}),
    });

    if (!ok || res.selectedIndex === undefined || !res.prize) {
      const msg = res.error || 'No se pudo girar la ruleta.';
      setSpinning(false);
      setErrorMsg(msg);
      playTone('error');
      showToast({ title: 'No se pudo girar la ruleta', description: msg, variant: 'error' });
      return;
    }

    const segmentAngle = 360 / (data?.rouletteSegments.length || 6);
    const targetDeg = 360 * 5 + (360 - res.selectedIndex * segmentAngle - segmentAngle / 2);
    setWheelRotation((prev) => prev + targetDeg);

    // Tics rítmicos de ruleta desacelerando con Web Audio API
    const tickOffsets = [90, 190, 300, 430, 580, 760, 970, 1220, 1520, 1880];
    tickOffsets.forEach((ms) => {
      setTimeout(() => playRouletteTickSound(), ms);
    });

    setTimeout(() => {
      setSpinning(false);
      if (res.prize?.type !== 'nothing') {
        playMinigameWinSound();
        if (res.coinsAwarded && res.coinsAwarded > 0) {
          setTimeout(() => playCoinClaimSound(res.coinsAwarded), 220);
        }
        fireWinConfetti();
        showToast({
          title: `Premio de ruleta: ${res.prize?.label}`,
          description: res.coinsAwarded ? `+${res.coinsAwarded} Fichas acreditadas.` : undefined,
          variant: 'success',
          dedupeKey: 'dynamics-claim',
        });
      } else {
        playTone('click');
        showToast({
          title: 'Sin premio en este giro',
          description: 'Vuelve mañana para otro giro gratis.',
          variant: 'info',
          dedupeKey: 'dynamics-claim',
        });
      }
      setRouletteResult(
        res.prize?.type === 'nothing'
          ? 'Hoy no cayó premio, ¡vuelve mañana por otro giro gratis!'
          : `Premio servidor: ${res.prize?.label}${res.coinsAwarded ? ` (+${res.coinsAwarded} Fichas acreditadas)` : ''}`
      );
      void loadOverview();
    }, 2400);
  };

  const handleClaimStreak = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      diasConsecutivos?: number;
      coinsAwarded?: number;
      error?: string;
    }>('/api/dynamics/streak/claim', { method: 'POST' });

    if (!ok) {
      const msg = res.error || 'No se pudo reclamar la racha.';
      setErrorMsg(msg);
      playTone('error');
      showToast({ title: 'No se pudo reclamar la racha', description: msg, variant: 'error' });
      return;
    }
    playCoinClaimSound(res.coinsAwarded || 15);
    setTimeout(() => playMinigameWinSound(), 140);
    fireWinConfetti();
    setStatusMsg(`Racha día ${res.diasConsecutivos}: +${res.coinsAwarded} Fichas acreditadas.`);
    showToast({
      title: `Racha reclamada: +${res.coinsAwarded} Fichas`,
      description: `Llevas ${res.diasConsecutivos} días consecutivos.`,
      variant: 'success',
      dedupeKey: 'dynamics-claim',
    });
    void loadOverview();
  };

  const handleStartGame = async (juego: 'scratch' | 'trivia' | 'memory') => {
    setErrorMsg(null);
    setStatusMsg(null);
    resolvingRef.current = false;

    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      nonce?: string;
      semilla?: string;
      clientChallenge?: {
        timeLimitSec?: number;
        questions?: TriviaQuestionClient[];
        deck?: string[];
      };
      error?: string;
    }>('/api/dynamics/game/start', {
      method: 'POST',
      body: JSON.stringify({ juego }),
    });

    if (!ok || !res.nonce) {
      const msg = res.error || 'No se pudo iniciar el minijuego.';
      setErrorMsg(msg);
      playTone('error');
      showToast({ title: 'No se pudo iniciar el minijuego', description: msg, variant: 'error' });
      return;
    }

    setGameNonce(res.nonce);
    setGameSeed(res.semilla || null);
    setActiveGame(juego);
    playGameStartSound();

    if (juego === 'scratch') {
      setPickedIndices([]);
      setScratchGrid(null);
    } else if (juego === 'trivia' && res.clientChallenge?.questions) {
      setTriviaQuestions(res.clientChallenge.questions);
      setTriviaIndex(0);
      setTriviaAnswers([]);
      triviaAnswersRef.current = [];
      setTriviaSecondsLeft(res.clientChallenge.timeLimitSec || 22);
    } else if (juego === 'memory' && res.clientChallenge?.deck) {
      setMemoryDeck(res.clientChallenge.deck);
      setFlippedIndices([]);
      setMatchedIndices([]);
      setMemoryMoves(0);
      setMemorySecondsLeft(res.clientChallenge.timeLimitSec || 38);
    }
  };

  const handleScratchTile = (idx: number) => {
    if (!gameNonce || pickedIndices.includes(idx) || pickedIndices.length >= 3) return;
    playScratchTileSound(pickedIndices.length);
    const next = [...pickedIndices, idx];
    setPickedIndices(next);
    if (next.length === 3) {
      void handleResolveGame({ indices: next });
    }
  };

  const handleTriviaOption = (optionIdx: number) => {
    if (!gameNonce || resolvingRef.current) return;
    playTriviaStepSound(triviaIndex);
    const nextAnswers = [...triviaAnswers, optionIdx];
    setTriviaAnswers(nextAnswers);
    triviaAnswersRef.current = nextAnswers;
    if (triviaIndex + 1 < triviaQuestions.length) {
      setTriviaIndex(triviaIndex + 1);
    } else {
      void handleResolveGame({ answers: nextAnswers });
    }
  };

  const handleMemoryFlip = (idx: number) => {
    if (
      !gameNonce ||
      flippedIndices.includes(idx) ||
      matchedIndices.includes(idx) ||
      flippedIndices.length >= 2
    ) {
      return;
    }
    playCardFlipSound();
    const nextFlipped = [...flippedIndices, idx];
    setFlippedIndices(nextFlipped);

    if (nextFlipped.length === 2) {
      const nextMoves = memoryMoves + 1;
      setMemoryMoves(nextMoves);
      const [a, b] = nextFlipped;
      if (memoryDeck[a] === memoryDeck[b]) {
        const nextMatched = [...matchedIndices, a, b];
        setMatchedIndices(nextMatched);
        setFlippedIndices([]);
        if (nextMatched.length === memoryDeck.length) {
          void handleResolveGame({ moves: nextMoves });
        } else {
          playCardMatchSound();
        }
      } else {
        setTimeout(() => {
          playCardMismatchSound();
          setFlippedIndices([]);
        }, 520);
      }
    }
  };

  const handleFreeRaffle = async () => {
    setErrorMsg(null);
    const { ok, data: res } = await apiFetch<{ ok: boolean; message?: string; error?: string }>(
      '/api/dynamics/raffle/free-entry',
      { method: 'POST' }
    );
    if (!ok) {
      const msg = res.error || 'No se pudo registrar el ticket.';
      setErrorMsg(msg);
      playTone('error');
      showToast({ title: 'No se pudo registrar el ticket', description: msg, variant: 'error' });
      return;
    }
    playCoinClaimSound(15);
    setStatusMsg(res.message || 'Ticket sin compra registrado.');
    showToast({
      title: 'Ticket gratis registrado',
      description: res.message || 'Ya participas en el sorteo activo.',
      variant: 'success',
      dedupeKey: 'dynamics-claim',
    });
    void loadOverview();
  };

  const handleOpenMissionLink = async (missionId: string) => {
    setErrorMsg(null);
    const { ok, data: res } = await apiFetch<{
      ok: boolean;
      visitToken?: string;
      openedAt?: string;
    }>('/api/dynamics/mission/visit', {
      method: 'POST',
      body: JSON.stringify({ missionId }),
    });
    if (ok && res.visitToken && res.openedAt) {
      setVisitInfo((prev) => ({
        ...prev,
        [missionId]: { visitToken: res.visitToken!, openedAt: res.openedAt! },
      }));
      setNowTick(Date.now());
    }
  };

  const handleSocialMission = async (missionId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const isTikTok = missionId === 'm-follow-tiktok' || missionId === 'm-tiktok-engage';
    const visit = visitInfo[missionId];

    if (isTikTok && !visit) {
      const msg = 'Primero haz clic en "1. Abrir TikTok @free.fire.diamon7" para habilitar la verificación de enlace.';
      setErrorMsg(msg);
      playTone('error');
      showToast({ title: 'Abre primero el enlace de TikTok', description: msg, variant: 'warning' });
      return;
    }

    const proof = (socialProofs[missionId] || '').trim();
    if (!proof) {
      const msg =
        missionId === 'm-invite-friend'
          ? 'Ingresa el ID de Free Fire de tu amigo para validar la invitación.'
          : 'Ingresa tu @usuario o el enlace de tu perfil TikTok para completar la verificación.';
      setErrorMsg(msg);
      playTone('error');
      showToast({ title: 'Falta tu dato de verificación', description: msg, variant: 'warning' });
      return;
    }

    setClaimingMissionId(missionId);
    const { ok, data: res } = await apiFetch<{ ok: boolean; error?: string }>(
      '/api/dynamics/mission/social',
      {
        method: 'POST',
        body: JSON.stringify({
          missionId,
          proof,
          visitToken: visit?.visitToken || '',
        }),
      }
    );
    setClaimingMissionId(null);

    if (!ok) {
      const msg = res.error || 'No se pudo validar la misión.';
      setErrorMsg(msg);
      playTone('error');
      showToast({ title: 'Error al validar misión', description: msg, variant: 'error' });
      return;
    }

    playCoinClaimSound(40);
    setTimeout(() => playMinigameWinSound(), 160);
    fireWinConfetti();
    setStatusMsg('Enlace y misión verificados: Fichas acreditadas en tu libro mayor.');
    showToast({
      title: 'Misión verificada',
      description: 'Fichas acreditadas en tu saldo.',
      variant: 'success',
      dedupeKey: 'dynamics-claim',
    });
    void loadOverview();
  };

  if (loading || !data) {
    return (
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-10 space-y-6 animate-pulse">
        <div className="h-28 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
          <div className="h-72 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
        </div>
      </div>
    );
  }

  const segments = data.rouletteSegments;
  const rouletteCooldown = data.cooldowns.roulette;
  const completedMissionsCount = data.missions.filter((m) => m.completada === 1).length;

  const formatCooldownMins = (iso: string | null | undefined) => {
    if (!iso) return null;
    const diffMs = new Date(iso).getTime() - Date.now();
    if (diffMs <= 0) return null;
    return `${Math.ceil(diffMs / 60000)}m`;
  };

  return (
    <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-8 sm:py-12 space-y-10">
      <AccountSyncBanner />

      {/* Cabecera de Fichas y Presupuesto */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Libro mayor verificable · Moneda interna
          </p>
          <h1 className="font-display text-3xl font-extrabold text-slate-950 dark:text-white flex items-center gap-3">
            <Coins className="h-7 w-7 text-orange-500" />
            <span className="font-mono-num">{data.walletBalance.toLocaleString('es-CO')}</span> Fichas
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Mínimo de canje:{' '}
            <span className="font-mono-num font-semibold">
              {data.minRedeemCoins.toLocaleString('es-CO')}
            </span>{' '}
            Fichas ·{' '}
            {data.vipSummary && data.vipSummary.activityBonusPct > 0
              ? `Nivel ${data.vipSummary.tierName} (+${data.vipSummary.activityBonusPct}% extra en racha/juegos)`
              : data.activeDiscountPct > 0
              ? `Tienes ${data.activeDiscountPct}% de descuento activo para tu próxima compra`
              : 'Supera retos diarios y misiones para canjear paquetes'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onGoVip && (
            <button
              type="button"
              onClick={() => {
                playTone('click');
                onGoVip();
              }}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
            >
              <Crown className="h-4 w-4" />
              {data.vipSummary ? `VIP ${data.vipSummary.tierName}` : 'Club VIP'}
            </button>
          )}

          <button
            type="button"
            onClick={handleClaimStreak}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/[0.04]"
          >
            <Flame className="h-4 w-4 text-orange-500" />
            Racha día {data.streak.dias_consecutivos}/7
          </button>

          <button
            type="button"
            onClick={() => {
              playTone('click');
              onGoRedeem();
            }}
            className="min-h-[44px] rounded-xl bg-orange-500 px-5 py-2.5 text-xs font-semibold text-white hover:bg-orange-600"
          >
            Ir a tienda de canje
          </button>
        </div>
      </section>

      {!data.budget.dinamicasActivas && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-5 py-4 text-sm text-amber-800 dark:text-amber-200 flex items-center gap-3"
        >
          <Lock className="h-5 w-5 shrink-0" />
          <span>
            Las dinámicas de Fichas están pausadas temporalmente porque se alcanzó el tope de presupuesto de premios (
            {data.budget.topePctVentas}% de ventas). Tus Fichas acumuladas siguen seguras para canjear.
          </span>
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

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Ruleta + Minijuegos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Ruleta Diaria Gratis */}
        <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-5">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Ruleta Diaria Gratis
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              1 giro cada 24 horas · Resultado calculado y firmado en el servidor
            </p>
          </div>

          <div className="relative mx-auto w-60 h-60 flex items-center justify-center">
            <div className="absolute -top-2 left-1/2 -translate-x-1/2 z-10 w-0 h-0 border-l-[10px] border-r-[10px] border-t-[16px] border-l-transparent border-r-transparent border-t-orange-500" />
            <motion.svg
              viewBox="0 0 200 200"
              animate={{ rotate: wheelRotation }}
              transition={{ duration: 2.3, ease: [0.16, 1, 0.3, 1] }}
              className="w-full h-full rounded-full border-4 border-slate-800 dark:border-white/20"
            >
              {segments.map((seg, i) => {
                const n = segments.length;
                const startAngle = (i * 2 * Math.PI) / n - Math.PI / 2;
                const endAngle = ((i + 1) * 2 * Math.PI) / n - Math.PI / 2;
                const x1 = 100 + 96 * Math.cos(startAngle);
                const y1 = 100 + 96 * Math.sin(startAngle);
                const x2 = 100 + 96 * Math.cos(endAngle);
                const y2 = 100 + 96 * Math.sin(endAngle);
                const midAngle = (startAngle + endAngle) / 2;
                const tx = 100 + 58 * Math.cos(midAngle);
                const ty = 100 + 58 * Math.sin(midAngle);
                const fills = ['#171C28', '#2563EB', '#1E293B', '#F97316', '#0F172A', '#EA580C'];
                return (
                  <g key={seg.id}>
                    <path
                      d={`M100,100 L${x1},${y1} A96,96 0 0,1 ${x2},${y2} Z`}
                      fill={fills[i % fills.length]}
                      stroke="#090B10"
                      strokeWidth="1.5"
                    />
                    <text
                      x={tx}
                      y={ty}
                      fill="#FFFFFF"
                      fontSize="8.5"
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
              <circle cx="100" cy="100" r="14" fill="#090B10" stroke="#F97316" strokeWidth="3" />
            </motion.svg>
          </div>

          {rouletteResult && (
            <p className="rounded-xl bg-slate-100 dark:bg-[#171C28] px-4 py-2.5 text-xs font-semibold text-center text-slate-900 dark:text-white">
              {rouletteResult}
            </p>
          )}

          <button
            type="button"
            disabled={spinning || Boolean(rouletteCooldown) || !data.budget.dinamicasActivas}
            onClick={handleSpinRoulette}
            className="w-full min-h-[48px] rounded-xl bg-orange-500 px-5 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50 transition-colors"
          >
            {spinning
              ? 'Girando ruleta...'
              : rouletteCooldown
              ? 'Giro usado hoy (vuelve en 24h)'
              : 'Girar ruleta gratis'}
          </button>
        </section>

        {/* Minijuegos RNG Servidor */}
        <section
          ref={minigamesSectionRef}
          aria-label="Retos Free Fire (Modo Competitivo)"
          className={
            isMinigamesFullscreen
              ? 'fixed inset-0 z-50 overflow-y-auto bg-slate-50 dark:bg-[#090B10] p-4 sm:p-8 flex flex-col justify-center'
              : 'lg:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-6'
          }
        >
          <div
            className={
              isMinigamesFullscreen
                ? 'mx-auto w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11151E] p-5 sm:p-8 space-y-6 shadow-2xl'
                : 'space-y-6'
            }
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-950 dark:text-white">
                  Retos Free Fire (Modo Competitivo)
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Semilla, cronómetro y premios validados en servidor · Cooldown 30 min por juego · Tope 80 Fichas/día
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isMinigamesFullscreen && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-[#171C28] px-3 py-2 text-xs font-mono-num font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
                    <Coins className="h-3.5 w-3.5 text-orange-500" />
                    {data.walletBalance.toLocaleString('es-CO')} F
                  </span>
                )}
                <button
                  type="button"
                  aria-expanded={showAudioPanel}
                  onClick={() => {
                    playTone('click');
                    setShowAudioPanel((v) => !v);
                  }}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    showAudioPanel
                      ? 'border-blue-500 bg-blue-600 text-white'
                      : 'border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#171C28] text-slate-800 dark:text-slate-100 hover:border-blue-500'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Audio táctil</span>
                </button>
                <button
                  type="button"
                  aria-pressed={isMinigamesFullscreen}
                  aria-label={
                    isMinigamesFullscreen
                      ? 'Salir de pantalla completa de minijuegos'
                      : 'Ver minijuegos en pantalla completa'
                  }
                  onClick={() => void handleToggleMinigamesFullscreen()}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                    isMinigamesFullscreen
                      ? 'border-orange-500 bg-orange-500 text-white hover:bg-orange-600'
                      : 'border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#171C28] text-slate-800 dark:text-slate-100 hover:border-orange-500 hover:text-orange-500'
                  }`}
                >
                  {isMinigamesFullscreen ? (
                    <>
                      <Minimize2 className="h-4 w-4" />
                      <span>Salir de pantalla completa</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-4 w-4" />
                      <span>Pantalla completa</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {showAudioPanel && (
              <SoundCustomizer compact onClose={() => setShowAudioPanel(false)} />
            )}

            {isMinigamesFullscreen && errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-300"
              >
                {errorMsg}
              </div>
            )}

            {isMinigamesFullscreen && statusMsg && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{statusMsg}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { id: 'scratch' as const, title: 'Rasca Táctico 3x3', desc: '4 minas ocultas · Hasta +49 F' },
                { id: 'trivia' as const, title: 'Trivia Contrarreloj', desc: '5/5 en 22s · +25 Fichas' },
                { id: 'memory' as const, title: 'Memoria 5x4', desc: '10 pares ≤16 movs (38s) · +30 F' },
              ].map((g) => {
                const minsLeft = formatCooldownMins(data.cooldowns[g.id]);
                return (
                  <button
                    key={g.id}
                    type="button"
                    disabled={!data.budget.dinamicasActivas || Boolean(minsLeft)}
                    onClick={() => handleStartGame(g.id)}
                    className={`min-h-[86px] rounded-xl border p-4 text-left transition-colors ${
                      activeGame === g.id
                        ? 'border-orange-500 bg-orange-500/10'
                        : 'border-slate-200 dark:border-white/[0.08] hover:border-blue-500/60'
                    } disabled:opacity-50`}
                  >
                    <p className="text-sm font-bold text-slate-950 dark:text-white">{g.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 font-mono-num">
                      {minsLeft ? `Espera ${minsLeft}` : g.desc}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Rasca Táctico 3x3 */}
            {activeGame === 'scratch' && (
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">
                    Elige 3 casillas de 9 ({pickedIndices.length}/3) · ¡Hay 4 minas ocultas!
                  </span>
                  {gameSeed && <span className="font-mono-num text-slate-500">Seed: {gameSeed.slice(0, 10)}</span>}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {Array.from({ length: 9 }).map((_, idx) => {
                    const isPicked = pickedIndices.includes(idx);
                    const revealedVal = scratchGrid ? scratchGrid[idx] : null;
                    const isMine = revealedVal !== null && revealedVal < 0;
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={Boolean(scratchGrid) || isPicked || !gameNonce}
                        onClick={() => handleScratchTile(idx)}
                        className={`${
                          isMinigamesFullscreen ? 'min-h-[88px] text-base' : 'min-h-[64px] text-sm'
                        } rounded-xl border font-mono-num font-bold transition-all ${
                          revealedVal !== null
                            ? isMine
                              ? isPicked
                                ? 'border-red-500 bg-red-500/20 text-red-500'
                                : 'border-red-500/30 bg-red-500/10 text-red-400/70'
                              : isPicked
                              ? 'border-emerald-500 bg-emerald-500/20 text-emerald-500'
                              : 'border-slate-300/60 dark:border-white/[0.08] bg-slate-100 dark:bg-[#11151E] text-slate-400'
                            : isPicked
                            ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                            : 'border-slate-300 dark:border-white/[0.12] bg-slate-200 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:border-orange-500'
                        }`}
                      >
                        {revealedVal !== null
                          ? isMine
                            ? 'MINA'
                            : `+${revealedVal} F`
                          : isPicked
                          ? 'Elegida'
                          : 'Raspar'}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Trivia Contrarreloj 5 preguntas */}
            {activeGame === 'trivia' && triviaQuestions.length > 0 && triviaQuestions[triviaIndex] && (
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono-num font-semibold text-blue-600 dark:text-blue-400">
                    Pregunta {triviaIndex + 1} de {triviaQuestions.length} · Meta 5/5 (sin margen de error)
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono-num font-bold ${
                      triviaSecondsLeft <= 7 ? 'text-red-500' : 'text-orange-500'
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {triviaSecondsLeft}s
                  </span>
                </div>
                <p className={`${isMinigamesFullscreen ? 'text-base sm:text-lg' : 'text-sm'} font-semibold text-slate-950 dark:text-white`}>
                  {triviaQuestions[triviaIndex].question}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {triviaQuestions[triviaIndex].options.map((opt, idx) => (
                    <button
                      key={opt}
                      type="button"
                      disabled={!gameNonce}
                      onClick={() => handleTriviaOption(idx)}
                      className={`${
                        isMinigamesFullscreen ? 'min-h-[54px] text-sm' : 'min-h-[44px] text-xs'
                      } rounded-xl border border-slate-300 dark:border-white/[0.12] px-4 py-2 text-left font-semibold hover:border-orange-500 hover:bg-orange-500/10 disabled:opacity-50 transition-colors`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Memoria 5x4 (20 cartas) */}
            {activeGame === 'memory' && memoryDeck.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">
                    10 parejas · Meta ≤ 16 movs (20 máx.)
                  </span>
                  <div className="flex items-center gap-3 font-mono-num">
                    <span className={memoryMoves > 16 ? 'text-amber-500 font-bold' : ''}>
                      Movs: {memoryMoves}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        memorySecondsLeft <= 10 ? 'text-red-500' : 'text-orange-500'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      {memorySecondsLeft}s
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-5 gap-2.5">
                  {memoryDeck.map((card, idx) => {
                    const visible = flippedIndices.includes(idx) || matchedIndices.includes(idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={!gameNonce}
                        onClick={() => handleMemoryFlip(idx)}
                        className={`${
                          isMinigamesFullscreen ? 'min-h-[68px] text-xs sm:text-sm' : 'min-h-[48px] text-[11px]'
                        } rounded-xl border font-bold transition-all ${
                          matchedIndices.includes(idx)
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-500'
                            : visible
                            ? 'border-blue-500 bg-blue-500/15 text-blue-400'
                            : 'border-slate-300 dark:border-white/[0.12] bg-slate-200 dark:bg-[#171C28] text-slate-500'
                        }`}
                      >
                        {visible ? card : '?'}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Ruletas VIP Exclusivas (> 6.000 Diamantes recargados · Premios hasta 1.000 Diamantes) */}
      {vipData && (
        <VipRouletteArena
          compact
          vipOverview={vipData}
          onUpdated={(nextVip) => {
            setVipData(nextVip);
            void loadOverview();
          }}
          onGoCatalog={() => {
            if (onGoCatalog) {
              onGoCatalog();
            } else if (onGoVip) {
              onGoVip();
            }
          }}
        />
      )}

      {/* Misiones + Ranking + Sorteo Semanal */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Misiones y Tareas */}
        <section className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                Misiones y Desafíos
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tareas sociales verificadas en TikTok y progresión por habilidad
              </p>
            </div>
            <span className="font-mono-num text-xs font-bold text-orange-500">
              {completedMissionsCount}/{data.missions.length} completadas
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {data.missions.map((m) => {
              const isSocial =
                m.tipo === 'follow_tiktok' ||
                m.tipo === 'tiktok_engage' ||
                m.tipo === 'invite_friend';
              const isTikTok = m.tipo === 'follow_tiktok' || m.tipo === 'tiktok_engage';
              const pct = Math.min(100, Math.round((m.progreso / Math.max(1, m.meta)) * 100));

              return (
                <div key={m.id} className="py-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-slate-950 dark:text-white">{m.titulo}</p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{m.descripcion}</p>
                      <p className="text-[11px] font-mono-num text-orange-500 pt-0.5">
                        +{m.recompensa_fichas} Fichas · Progreso {m.progreso}/{m.meta}
                      </p>
                    </div>

                    {m.completada === 1 ? (
                      <span className="text-xs font-semibold text-emerald-500 shrink-0">Completada</span>
                    ) : !isSocial ? (
                      <span className="text-xs text-slate-500 shrink-0">Automática</span>
                    ) : null}
                  </div>

                  {m.meta > 1 && m.completada === 0 && (
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full bg-orange-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}

                  {m.completada === 0 && isSocial && (
                    <div className="space-y-2 pt-1">
                      {isTikTok && m.action_url && (() => {
                        const visit = visitInfo[m.id];
                        const elapsed = visit ? nowTick - new Date(visit.openedAt).getTime() : 0;
                        const waitSecs = visit && elapsed < 3000 ? Math.ceil((3000 - Math.max(0, elapsed)) / 1000) : 0;
                        const linkVerified = Boolean(visit) && waitSecs === 0;
                        return (
                          <a
                            href={m.action_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => void handleOpenMissionLink(m.id)}
                            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                              linkVerified
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'border-slate-300 dark:border-white/[0.14] text-slate-900 dark:text-white hover:border-orange-500 hover:text-orange-500'
                            }`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            {linkVerified
                              ? 'Enlace abierto · Paso 2: verifica tu @usuario o link'
                              : waitSecs > 0
                              ? `Enlace registrado · Espera ${waitSecs}s en TikTok...`
                              : '1. Abrir TikTok @free.fire.diamon7'}
                          </a>
                        );
                      })()}

                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={socialProofs[m.id] || ''}
                          onChange={(e) =>
                            setSocialProofs((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          placeholder={
                            isTikTok
                              ? 'Tu @usuario o enlace (tiktok.com/@tu_usuario)'
                              : 'ID Free Fire de tu amigo (ej: 2379867405)'
                          }
                          className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-white/[0.12] bg-slate-50 dark:bg-[#090B10] px-3 py-2 text-xs text-slate-950 dark:text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={
                            claimingMissionId === m.id ||
                            (isTikTok &&
                              (!visitInfo[m.id] ||
                                nowTick - new Date(visitInfo[m.id].openedAt).getTime() < 3000))
                          }
                          onClick={() => handleSocialMission(m.id)}
                          className="min-h-[40px] rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 shrink-0"
                        >
                          {claimingMissionId === m.id ? 'Verificando...' : 'Verificar enlace'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Ranking + Sorteo Semanal */}
        <section className="lg:col-span-6 space-y-6">
          {data.raffle && (
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] overflow-hidden grid grid-cols-1 sm:grid-cols-12">
              <div className="sm:col-span-5 bg-[#090B10] min-h-[180px]">
                <img
                  src={GENERATED_IMAGES.raffleTrophy}
                  alt="Trofeo del sorteo semanal BooyahDrop"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="sm:col-span-7 p-6 space-y-3">
                <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                  Sorteo semanal · Semilla pública verificable
                </p>
                <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                  {data.raffle.titulo}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  1 ticket por cada {formatCop(data.raffle.ticket_amount_cop)} comprados. Tus tickets:{' '}
                  <span className="font-mono-num font-bold text-orange-500">{data.raffle.userTickets}</span> (de{' '}
                  <span className="font-mono-num">{data.raffle.totalTickets}</span> totales).
                </p>
                <p className="text-[11px] font-mono-num text-slate-500 break-all">
                  Semilla: {data.raffle.semilla_publica}
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={data.raffle.hasFreeEntry}
                    onClick={handleFreeRaffle}
                    className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Ticket className="h-4 w-4" />
                    {data.raffle.hasFreeEntry ? 'Ticket gratis reclamado' : 'Participar sin compra'}
                  </button>
                  <button
                    type="button"
                    onClick={onGoSupportRaffle}
                    className="min-h-[42px] rounded-xl border border-slate-300 dark:border-white/[0.14] px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                  >
                    Ver reglamento
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Ranking semanal */}
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white flex items-center gap-2">
                <Trophy className="h-5 w-5 text-orange-500" />
                Ranking Semanal de Fichas (Premio Top 3)
              </h2>
              <span className="text-xs text-slate-500">Top 3 gana diamantes</span>
            </div>

            {data.ranking.length === 0 ? (
              <p className="text-xs text-slate-500">Aún no hay puntaje registrado esta semana.</p>
            ) : (
              <div className="space-y-2">
                {data.ranking.map((r) => (
                  <div
                    key={`${r.rank}-${r.alias}`}
                    className="flex items-center justify-between rounded-xl border border-slate-100 dark:border-white/[0.06] px-4 py-2.5 text-sm"
                  >
                    <span className="font-semibold">
                      #{r.rank} · {r.alias}
                    </span>
                    <span className="font-mono-num font-bold text-orange-500">
                      {r.fichas.toLocaleString('es-CO')} Fichas
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
