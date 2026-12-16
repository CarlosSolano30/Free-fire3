import React, { useState } from 'react';
import { CheckCircle2, Gamepad2, LogIn, LogOut, ShieldCheck, UserCheck, UserPlus, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { playTone } from '../utils/sound';

interface AccountSyncBannerProps {
  compact?: boolean;
}

export function AccountSyncBanner({ compact = false }: AccountSyncBannerProps) {
  const {
    authReady,
    profile,
    isAuthenticated,
    signingIn,
    authError,
    mergeSummary,
    dismissMergeSummary,
    clearAuthError,
    registerWithPlayerId,
    loginWithPlayerId,
    signOutAll,
  } = useAuth();

  const [modalMode, setModalMode] = useState<'login' | 'register' | null>(null);
  const [playerId, setPlayerId] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');

  const openModal = (mode: 'login' | 'register') => {
    playTone('click');
    clearAuthError();
    setModalMode(mode);
  };

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalMode) return;
    let ok = false;
    if (modalMode === 'register') {
      ok = await registerWithPlayerId({
        playerId,
        password,
        displayName: displayName.trim() || undefined,
      });
    } else {
      ok = await loginWithPlayerId({ playerId, password });
    }
    if (ok) {
      playTone('success');
      setPassword('');
      setModalMode(null);
    } else {
      playTone('error');
    }
  };

  if (!authReady) {
    return (
      <div className="h-16 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] animate-pulse" />
    );
  }

  return (
    <div className="space-y-2.5">
      {isAuthenticated && profile ? (
        <div
          className={`rounded-2xl border border-emerald-500/30 bg-white dark:bg-[#11151E] ${
            compact ? 'px-5 py-4' : 'p-5 sm:p-6'
          } flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-display font-bold text-base shrink-0">
              {(profile.displayName || 'J').slice(0, 1).toUpperCase()}
            </div>

            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-950 dark:text-white">
                <span className="truncate">{profile.displayName}</span>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Cuenta conectada por ID
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                ID Free Fire:{' '}
                <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-200">
                  {profile.playerId || profile.favoritePlayerId}
                </span>
                {' · '}Tus Fichas, rachas e historial permanecen guardados con tu ID
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playTone('click');
              void signOutAll();
            }}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="h-4 w-4" />
            Cerrar sesión
          </button>
        </div>
      ) : (
        <div
          className={`rounded-2xl border border-blue-500/30 bg-white dark:bg-[#11151E] ${
            compact ? 'px-5 py-4' : 'p-5 sm:p-6'
          } flex flex-col lg:flex-row lg:items-center justify-between gap-4`}
        >
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="h-10 w-10 rounded-xl bg-orange-500/12 text-orange-500 flex items-center justify-center shrink-0">
              <Gamepad2 className="h-5 w-5" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-bold text-slate-950 dark:text-white">
                Inicia sesión o crea tu cuenta con tu ID de Free Fire
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Solo necesitas tu ID numérico y una clave para guardar tus Fichas, rachas, descuentos e historial en cualquier dispositivo.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openModal('login')}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#171C28] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-orange-500/50 transition-colors whitespace-nowrap"
            >
              <LogIn className="h-4 w-4 text-orange-500" />
              Iniciar sesión
            </button>

            <button
              type="button"
              onClick={() => openModal('register')}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 transition-colors whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4" />
              Crear cuenta
            </button>
          </div>
        </div>
      )}

      {mergeSummary && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300 flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Progreso vinculado a tu ID: +{mergeSummary.mergedFichas.toLocaleString('es-CO')} Fichas y{' '}
            {mergeSummary.mergedOrders} órdenes transferidas.
          </span>
          <button
            type="button"
            onClick={dismissMergeSummary}
            className="text-xs font-semibold underline hover:no-underline"
          >
            Entendido
          </button>
        </div>
      )}

      {authError && !modalMode && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-600 dark:text-red-300 flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2">
            <UserCheck className="h-4 w-4 shrink-0" />
            {authError}
          </span>
          <button type="button" onClick={clearAuthError} className="font-semibold underline shrink-0">
            Cerrar
          </button>
        </div>
      )}

      {/* Modal de Iniciar Sesión / Crear Cuenta por ID de Free Fire */}
      {modalMode && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-[430px] rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11151E] p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                  {modalMode === 'register' ? 'Crear cuenta por ID' : 'Iniciar sesión por ID'}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {modalMode === 'register'
                    ? 'Detectaremos tu nick automáticamente y guardaremos tus Fichas e historial.'
                    : 'Ingresa tu ID de Free Fire y tu contraseña para recuperar tu progreso.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Cerrar modal"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.12] text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-[#090B10] p-1">
              <button
                type="button"
                onClick={() => {
                  clearAuthError();
                  setModalMode('login');
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  modalMode === 'login'
                    ? 'bg-white dark:bg-[#171C28] text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Iniciar sesión
              </button>
              <button
                type="button"
                onClick={() => {
                  clearAuthError();
                  setModalMode('register');
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  modalMode === 'register'
                    ? 'bg-white dark:bg-[#171C28] text-slate-950 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Crear cuenta
              </button>
            </div>

            <form onSubmit={handleSubmitModal} className="space-y-3.5">
              <div>
                <label htmlFor="acct-ffid" className="block text-xs font-semibold mb-1">
                  ID de Free Fire (solo números)
                </label>
                <input
                  id="acct-ffid"
                  type="text"
                  inputMode="numeric"
                  required
                  minLength={5}
                  maxLength={16}
                  value={playerId}
                  onChange={(e) => setPlayerId(e.target.value.replace(/\D+/g, ''))}
                  placeholder="Ej: 2379867405"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-sm font-mono-num focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="acct-pass" className="block text-xs font-semibold mb-1">
                  Contraseña o PIN
                </label>
                <input
                  id="acct-pass"
                  type="password"
                  required
                  minLength={4}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 4 caracteres"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              {modalMode === 'register' && (
                <div>
                  <label htmlFor="acct-name" className="block text-xs font-semibold mb-1">
                    Alias o apodo <span className="text-slate-400 font-normal">(opcional — detectamos tu nick)</span>
                  </label>
                  <input
                    id="acct-name"
                    type="text"
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Si lo dejas vacío usamos tu nick real"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-sm focus:border-orange-500 focus:outline-none"
                  />
                </div>
              )}

              {authError && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400 font-medium">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={signingIn}
                className="w-full min-h-[46px] rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors"
              >
                {signingIn
                  ? 'Procesando...'
                  : modalMode === 'register'
                  ? 'Crear cuenta con mi ID'
                  : 'Entrar con mi ID'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
