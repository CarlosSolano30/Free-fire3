const MUTE_STORAGE_KEY = 'booyahdrop_sound_muted_v1';
const PREFS_STORAGE_KEY = 'booyahdrop_sound_prefs_v1';

export type SoundProfile = 'arcade' | 'cristal' | 'tactil';

export interface SoundPreferences {
  muted: boolean;
  volume: number; // 0.2 .. 1.0
  profile: SoundProfile;
  uiClicks: boolean;
  minigames: boolean;
  coinClaims: boolean;
  haptics: boolean;
}

const DEFAULT_PREFS: SoundPreferences = {
  muted: false,
  volume: 0.75,
  profile: 'arcade',
  uiClicks: true,
  minigames: true,
  coinClaims: true,
  haptics: true,
};

function loadInitialPrefs(): SoundPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS };
  try {
    const legacyMuted = window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_PREFS, muted: legacyMuted };
    }
    const parsed = JSON.parse(raw) as Partial<SoundPreferences>;
    const profile: SoundProfile =
      parsed.profile === 'cristal' || parsed.profile === 'tactil' || parsed.profile === 'arcade'
        ? parsed.profile
        : DEFAULT_PREFS.profile;
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.min(1, Math.max(0.15, parsed.volume))
        : DEFAULT_PREFS.volume;
    return {
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : legacyMuted,
      volume,
      profile,
      uiClicks: typeof parsed.uiClicks === 'boolean' ? parsed.uiClicks : true,
      minigames: typeof parsed.minigames === 'boolean' ? parsed.minigames : true,
      coinClaims: typeof parsed.coinClaims === 'boolean' ? parsed.coinClaims : true,
      haptics: typeof parsed.haptics === 'boolean' ? parsed.haptics : true,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

let currentPrefs: SoundPreferences = loadInitialPrefs();
const listeners = new Set<(prefs: SoundPreferences) => void>();

let audioCtx: AudioContext | null = null;
let unlockListenerAttached = false;

function persistPrefs(next: SoundPreferences) {
  currentPrefs = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, next.muted ? '1' : '0');
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignorar si localStorage no está disponible
    }
  }
  for (const fn of listeners) {
    fn(currentPrefs);
  }
}

export function getSoundPreferences(): SoundPreferences {
  return currentPrefs;
}

export function subscribeSoundPreferences(listener: (prefs: SoundPreferences) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updateSoundPreferences(patch: Partial<SoundPreferences>): SoundPreferences {
  const next: SoundPreferences = {
    ...currentPrefs,
    ...patch,
    volume:
      typeof patch.volume === 'number' && Number.isFinite(patch.volume)
        ? Math.min(1, Math.max(0.15, patch.volume))
        : currentPrefs.volume,
  };
  persistPrefs(next);
  return next;
}

export function resetSoundPreferences(): SoundPreferences {
  persistPrefs({ ...DEFAULT_PREFS });
  return currentPrefs;
}

export function isSoundMuted(): boolean {
  return currentPrefs.muted;
}

export function setSoundMuted(muted: boolean) {
  updateSoundPreferences({ muted });
}

function triggerHaptic(pattern: number | number[]) {
  if (typeof navigator === 'undefined' || !currentPrefs.haptics || currentPrefs.muted) return;
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignorar en navegadores sin vibración háptica
  }
}

function attachUnlockListeners() {
  if (unlockListenerAttached || typeof window === 'undefined') return;
  unlockListenerAttached = true;

  const unlock = () => {
    if (!audioCtx || currentPrefs.muted) return;
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined' || currentPrefs.muted) return null;
  attachUnlockListeners();

  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      audioCtx = new Ctx();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function profileOsc(base: OscillatorType): OscillatorType {
  if (currentPrefs.profile === 'arcade') {
    if (base === 'sine') return 'triangle';
    return base;
  }
  if (currentPrefs.profile === 'tactil') {
    return base === 'sawtooth' ? 'triangle' : 'sine';
  }
  return base;
}

function profilePitchScale(): number {
  if (currentPrefs.profile === 'cristal') return 1.12;
  if (currentPrefs.profile === 'tactil') return 0.92;
  return 1.0;
}

function scheduleNote(
  ctx: AudioContext,
  opts: {
    freq: number;
    endFreq?: number;
    startOffset: number;
    duration: number;
    type?: OscillatorType;
    peakGain?: number;
    bypassProfile?: boolean;
  }
) {
  const start = ctx.currentTime + opts.startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const scale = opts.bypassProfile ? 1 : profilePitchScale();

  osc.type = opts.bypassProfile ? opts.type || 'sine' : profileOsc(opts.type || 'sine');
  osc.frequency.setValueAtTime(opts.freq * scale, start);
  if (opts.endFreq && opts.endFreq !== opts.freq) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, opts.endFreq * scale),
      start + opts.duration
    );
  }

  const volFactor = currentPrefs.volume / 0.75;
  const peak = Math.min(0.22, (opts.peakGain ?? 0.08) * volFactor);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + opts.duration + 0.025);
}

/**
 * Fanfarria cristalina Web Audio API cuando una recarga Free Fire se completa exitosamente.
 */
export function playRechargeSuccessSound() {
  triggerHaptic([18, 30, 28]);
  const ctx = getContext();
  if (!ctx) return;

  const notes = [
    { freq: 523.25, offset: 0, duration: 0.14, gain: 0.08 },
    { freq: 659.25, offset: 0.08, duration: 0.14, gain: 0.085 },
    { freq: 783.99, offset: 0.16, duration: 0.16, gain: 0.09 },
    { freq: 1046.5, offset: 0.24, duration: 0.36, gain: 0.1 },
  ];

  for (const n of notes) {
    scheduleNote(ctx, {
      freq: n.freq,
      startOffset: n.offset,
      duration: n.duration,
      type: 'triangle',
      peakGain: n.gain,
    });
    scheduleNote(ctx, {
      freq: n.freq * 2,
      startOffset: n.offset + 0.01,
      duration: n.duration * 0.8,
      type: 'sine',
      peakGain: n.gain * 0.25,
    });
  }

  scheduleNote(ctx, {
    freq: 1567.98,
    endFreq: 2093.0,
    startOffset: 0.3,
    duration: 0.28,
    type: 'sine',
    peakGain: 0.035,
  });
}

/**
 * Efecto arcade Web Audio API al ganar en los minijuegos, ruleta, racha o misiones.
 */
export function playMinigameWinSound() {
  if (!currentPrefs.minigames && !currentPrefs.coinClaims) return;
  triggerHaptic([15, 25, 35]);
  const ctx = getContext();
  if (!ctx) return;

  const sequence = [
    { freq: 392.0, offset: 0, duration: 0.09, gain: 0.07 },
    { freq: 493.88, offset: 0.07, duration: 0.09, gain: 0.075 },
    { freq: 587.33, offset: 0.14, duration: 0.1, gain: 0.08 },
    { freq: 783.99, offset: 0.21, duration: 0.28, gain: 0.095 },
    { freq: 1174.66, offset: 0.29, duration: 0.22, gain: 0.05 },
  ];

  for (const step of sequence) {
    scheduleNote(ctx, {
      freq: step.freq,
      startOffset: step.offset,
      duration: step.duration,
      type: 'triangle',
      peakGain: step.gain,
    });
  }

  scheduleNote(ctx, {
    freq: 987.77,
    startOffset: 0.23,
    duration: 0.26,
    type: 'sine',
    peakGain: 0.04,
  });
}

/**
 * Cascada metálica táctil para reclamos de Fichas (racha, cofre VIP, bonos, misiones, premios).
 */
export function playCoinClaimSound(coinsAmount = 20) {
  if (!currentPrefs.coinClaims) return;
  triggerHaptic(coinsAmount >= 40 ? [14, 24, 18, 24, 28] : [14, 22, 20]);
  const ctx = getContext();
  if (!ctx) return;

  const clinks = coinsAmount >= 100 ? 4 : coinsAmount >= 25 ? 3 : 2;
  const baseFreqs = [987.77, 1318.51, 1567.98, 1975.53];

  for (let i = 0; i < clinks; i++) {
    const offset = i * 0.065;
    const freq = baseFreqs[i % baseFreqs.length];
    scheduleNote(ctx, {
      freq,
      endFreq: freq * 1.04,
      startOffset: offset,
      duration: 0.14,
      type: currentPrefs.profile === 'arcade' ? 'square' : 'triangle',
      peakGain: 0.055,
    });
    scheduleNote(ctx, {
      freq: freq * 2,
      startOffset: offset + 0.015,
      duration: 0.18,
      type: 'sine',
      peakGain: 0.035,
    });
  }
}

/**
 * Chime ascendente al iniciar un minijuego.
 */
export function playGameStartSound() {
  if (!currentPrefs.minigames) return;
  triggerHaptic(12);
  const ctx = getContext();
  if (!ctx) return;

  scheduleNote(ctx, { freq: 440, startOffset: 0, duration: 0.07, type: 'triangle', peakGain: 0.065 });
  scheduleNote(ctx, { freq: 554.37, startOffset: 0.06, duration: 0.07, type: 'triangle', peakGain: 0.07 });
  scheduleNote(ctx, { freq: 659.25, startOffset: 0.12, duration: 0.14, type: 'triangle', peakGain: 0.08 });
}

/**
 * Sonido táctil progresivo al raspar casillas (1/3, 2/3, 3/3) en Rasca Táctico.
 */
export function playScratchTileSound(stepIndex = 0) {
  if (!currentPrefs.minigames) return;
  triggerHaptic(10);
  const ctx = getContext();
  if (!ctx) return;

  const base = 420 + stepIndex * 110;
  scheduleNote(ctx, {
    freq: base,
    endFreq: base * 1.38,
    startOffset: 0,
    duration: 0.065,
    type: 'triangle',
    peakGain: 0.065,
  });
  scheduleNote(ctx, {
    freq: base * 1.5,
    startOffset: 0.025,
    duration: 0.05,
    type: 'sine',
    peakGain: 0.035,
  });
}

/**
 * Impacto grave al tocar una mina en Rasca Táctico o agotarse el tiempo.
 */
export function playMineHitSound() {
  if (!currentPrefs.minigames) return;
  triggerHaptic([35, 30, 45]);
  const ctx = getContext();
  if (!ctx) return;

  scheduleNote(ctx, {
    freq: 170,
    endFreq: 58,
    startOffset: 0,
    duration: 0.28,
    type: 'sawtooth',
    peakGain: 0.075,
  });
  scheduleNote(ctx, {
    freq: 130,
    endFreq: 48,
    startOffset: 0.06,
    duration: 0.24,
    type: 'triangle',
    peakGain: 0.06,
  });
}

/**
 * Pop ágil al voltear una carta en Memoria 5x4.
 */
export function playCardFlipSound() {
  if (!currentPrefs.minigames) return;
  triggerHaptic(8);
  const ctx = getContext();
  if (!ctx) return;

  scheduleNote(ctx, {
    freq: 360,
    endFreq: 620,
    startOffset: 0,
    duration: 0.05,
    type: 'sine',
    peakGain: 0.055,
  });
}

/**
 * Efecto sutil cuando se encuentra una pareja en Memoria 5x4.
 */
export function playCardMatchSound() {
  if (!currentPrefs.minigames) return;
  triggerHaptic([12, 18, 16]);
  const ctx = getContext();
  if (!ctx) return;
  scheduleNote(ctx, { freq: 587.33, startOffset: 0, duration: 0.08, type: 'sine', peakGain: 0.065 });
  scheduleNote(ctx, { freq: 880.0, startOffset: 0.06, duration: 0.14, type: 'triangle', peakGain: 0.075 });
}

/**
 * Rebote suave cuando dos cartas de Memoria no coinciden.
 */
export function playCardMismatchSound() {
  if (!currentPrefs.minigames) return;
  triggerHaptic(14);
  const ctx = getContext();
  if (!ctx) return;

  scheduleNote(ctx, { freq: 310, startOffset: 0, duration: 0.07, type: 'triangle', peakGain: 0.045 });
  scheduleNote(ctx, { freq: 245, startOffset: 0.06, duration: 0.1, type: 'triangle', peakGain: 0.045 });
}

/**
 * Pulso táctil al responder cada pregunta en Trivia Contrarreloj.
 */
export function playTriviaStepSound(stepIndex = 0) {
  if (!currentPrefs.minigames) return;
  triggerHaptic(10);
  const ctx = getContext();
  if (!ctx) return;

  const pitches = [523.25, 587.33, 659.25, 783.99, 880];
  const f = pitches[stepIndex % pitches.length];
  scheduleNote(ctx, { freq: f, endFreq: f * 1.15, startOffset: 0, duration: 0.08, type: 'triangle', peakGain: 0.065 });
}

/**
 * Tic de reloj en los últimos segundos de Trivia o Memoria.
 */
export function playTimerTickSound(urgent = false) {
  if (!currentPrefs.minigames) return;
  if (urgent) triggerHaptic(8);
  const ctx = getContext();
  if (!ctx) return;

  scheduleNote(ctx, {
    freq: urgent ? 1040 : 780,
    endFreq: urgent ? 880 : 640,
    startOffset: 0,
    duration: 0.032,
    type: 'sine',
    peakGain: urgent ? 0.045 : 0.028,
  });
}

/**
 * Clic mecánico sutil para el giro de la ruleta.
 */
export function playRouletteTickSound() {
  if (!currentPrefs.minigames) return;
  const ctx = getContext();
  if (!ctx) return;
  scheduleNote(ctx, {
    freq: 740,
    endFreq: 420,
    startOffset: 0,
    duration: 0.025,
    type: 'triangle',
    peakGain: 0.032,
  });
}

export type SoundTone =
  | 'click'
  | 'success'
  | 'win'
  | 'error'
  | 'recharge_complete'
  | 'game_win'
  | 'match'
  | 'spin_tick'
  | 'coin_claim'
  | 'card_flip'
  | 'card_mismatch'
  | 'scratch'
  | 'mine_hit'
  | 'game_start';

export function playTone(type: SoundTone) {
  if (type === 'recharge_complete') {
    playRechargeSuccessSound();
    return;
  }
  if (type === 'win' || type === 'game_win') {
    playMinigameWinSound();
    return;
  }
  if (type === 'match') {
    playCardMatchSound();
    return;
  }
  if (type === 'spin_tick') {
    playRouletteTickSound();
    return;
  }
  if (type === 'coin_claim') {
    playCoinClaimSound(30);
    return;
  }
  if (type === 'card_flip') {
    playCardFlipSound();
    return;
  }
  if (type === 'card_mismatch') {
    playCardMismatchSound();
    return;
  }
  if (type === 'scratch') {
    playScratchTileSound(0);
    return;
  }
  if (type === 'mine_hit') {
    playMineHitSound();
    return;
  }
  if (type === 'game_start') {
    playGameStartSound();
    return;
  }

  if (type === 'click' && !currentPrefs.uiClicks) return;

  const ctx = getContext();
  if (!ctx) return;

  if (type === 'click') {
    scheduleNote(ctx, {
      freq: 520,
      endFreq: 340,
      startOffset: 0,
      duration: 0.048,
      type: 'triangle',
      peakGain: 0.052,
    });
  } else if (type === 'success') {
    triggerHaptic(12);
    scheduleNote(ctx, { freq: 523.25, startOffset: 0, duration: 0.1, type: 'sine', peakGain: 0.075 });
    scheduleNote(ctx, { freq: 659.25, startOffset: 0.08, duration: 0.16, type: 'sine', peakGain: 0.08 });
  } else {
    triggerHaptic(24);
    scheduleNote(ctx, {
      freq: 220,
      endFreq: 155,
      startOffset: 0,
      duration: 0.15,
      type: 'sawtooth',
      peakGain: 0.045,
    });
  }
}
