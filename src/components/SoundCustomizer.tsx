import React, { useEffect, useState } from 'react';
import {
  Coins,
  Gamepad2,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  getSoundPreferences,
  playCardMatchSound,
  playCoinClaimSound,
  playGameStartSound,
  playTone,
  resetSoundPreferences,
  subscribeSoundPreferences,
  updateSoundPreferences,
  type SoundPreferences,
  type SoundProfile,
} from '../utils/sound';
import { useToast } from '../contexts/ToastContext';

export function useSoundPreferences(): SoundPreferences {
  const [prefs, setPrefs] = useState<SoundPreferences>(() => getSoundPreferences());
  useEffect(() => subscribeSoundPreferences(setPrefs), []);
  return prefs;
}

interface SoundCustomizerProps {
  onClose?: () => void;
  compact?: boolean;
}

const PROFILES: Array<{ id: SoundProfile; label: string; hint: string }> = [
  { id: 'arcade', label: 'Arcade', hint: 'Chiptune dinámico y monedas brillantes' },
  { id: 'cristal', label: 'Cristal', hint: 'Armónicos claros y campanas suaves' },
  { id: 'tactil', label: 'Táctil', hint: 'Pulsos minimalistas y secos' },
];

export function SoundCustomizer({ onClose, compact = false }: SoundCustomizerProps) {
  const prefs = useSoundPreferences();
  const { showToast } = useToast();

  const handleProfileChange = (profile: SoundProfile) => {
    updateSoundPreferences({ profile, muted: false });
    playCoinClaimSound(35);
    showToast({
      title: `Perfil de audio: ${PROFILES.find((p) => p.id === profile)?.label || profile}`,
      variant: 'info',
      durationMs: 2000,
      dedupeKey: 'sound-prefs',
    });
  };

  const handleToggleMuted = () => {
    const nextMuted = !prefs.muted;
    updateSoundPreferences({ muted: nextMuted });
    if (!nextMuted) {
      playTone('success');
    }
    showToast({
      title: nextMuted ? 'Sonido silenciado' : 'Sonido activado',
      variant: 'info',
      durationMs: 2000,
      dedupeKey: 'sound-prefs',
    });
  };

  const handleReset = () => {
    resetSoundPreferences();
    playTone('success');
    showToast({
      title: 'Preferencias de audio restablecidas',
      variant: 'info',
      durationMs: 2000,
      dedupeKey: 'sound-prefs',
    });
  };

  return (
    <div
      className={`rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] ${
        compact ? 'p-4 space-y-4' : 'p-5 sm:p-6 space-y-5'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <SlidersHorizontal className="h-5 w-5 text-orange-500 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
              Personalizar audio y vibración táctil
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Ajusta volumen, timbre y efectos para minijuegos y reclamos de Fichas.
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de audio"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Volumen + Silenciar */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center pt-1 border-t border-slate-100 dark:border-white/[0.06]">
        <div className="sm:col-span-4">
          <button
            type="button"
            onClick={handleToggleMuted}
            className={`w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              prefs.muted
                ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {prefs.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span>{prefs.muted ? 'Audio silenciado' : 'Audio activo'}</span>
          </button>
        </div>

        <div className="sm:col-span-8 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="bd-sound-volume" className="font-semibold text-slate-700 dark:text-slate-300">
              Volumen maestro
            </label>
            <span className="font-mono-num font-bold text-orange-500">
              {Math.round(prefs.volume * 100)}%
            </span>
          </div>
          <input
            id="bd-sound-volume"
            type="range"
            min={15}
            max={100}
            step={5}
            value={Math.round(prefs.volume * 100)}
            disabled={prefs.muted}
            onChange={(e) => {
              const nextVol = Number(e.target.value) / 100;
              updateSoundPreferences({ volume: nextVol });
            }}
            onPointerUp={() => {
              if (!prefs.muted) playTone('click');
            }}
            className="w-full accent-orange-500 cursor-pointer disabled:opacity-45"
          />
        </div>
      </div>

      {/* Perfil de sonido */}
      <div className="space-y-2">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          Estilo de efectos
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {PROFILES.map((p) => {
            const active = prefs.profile === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleProfileChange(p.id)}
                className={`min-h-[44px] rounded-xl border p-3 text-left transition-colors ${
                  active
                    ? 'border-orange-500 bg-orange-500/10 text-slate-950 dark:text-white'
                    : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-700 dark:text-slate-300 hover:border-orange-500/50'
                }`}
              >
                <p className="text-xs font-bold">{p.label}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{p.hint}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Categorías personalizables */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {(
          [
            {
              key: 'minigames',
              label: 'Minijuegos y ruleta',
              desc: 'Cartas, raspa, minas, trivia y ticks',
            },
            {
              key: 'coinClaims',
              label: 'Reclamos de Fichas',
              desc: 'Cascada de monedas al cobrar recompensas',
            },
            {
              key: 'uiClicks',
              label: 'Clics de navegación',
              desc: 'Filtros, botones y pestañas del sitio',
            },
            {
              key: 'haptics',
              label: 'Vibración háptica',
              desc: 'Pulso táctil en móviles compatibles',
            },
          ] as const
        ).map((item) => {
          const checked = prefs[item.key];
          return (
            <label
              key={item.key}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-3.5 py-2.5 cursor-pointer"
            >
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">{item.label}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => {
                  const val = e.target.checked;
                  updateSoundPreferences({ [item.key]: val });
                  if (val && !prefs.muted) {
                    if (item.key === 'coinClaims') {
                      playCoinClaimSound(30);
                    } else if (item.key === 'minigames') {
                      playCardMatchSound();
                    } else {
                      playTone('click');
                    }
                  }
                }}
                className="h-4 w-4 accent-orange-500 shrink-0"
              />
            </label>
          );
        })}
      </div>

      {/* Pruebas rápidas + Restablecer */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={prefs.muted}
            onClick={() => playCoinClaimSound(60)}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Coins className="h-3.5 w-3.5" />
            Probar monedas
          </button>
          <button
            type="button"
            disabled={prefs.muted}
            onClick={() => {
              playGameStartSound();
              setTimeout(() => playCardMatchSound(), 190);
            }}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Gamepad2 className="h-3.5 w-3.5" />
            Probar minijuego
          </button>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Restablecer
        </button>
      </div>
    </div>
  );
}
