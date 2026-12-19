import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Coins,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { apiFetch } from '../utils/api';
import { playTone } from '../utils/sound';

interface AccountSyncBannerProps {
  compact?: boolean;
}

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function AccountSyncBanner({ compact = false }: AccountSyncBannerProps) {
  const {
    authReady,
    profile,
    isAuthenticated,
    walletBalance,
    walletLoaded,
    vipTierName,
    completedOrders,
    signingIn,
    authError,
    mergeSummary,
    dismissMergeSummary,
    clearAuthError,
    signInWithGoogle,
    loginWithEmail,
    updateProfileEmail,
    signOutAll,
  } = useAuth();

  const { showToast } = useToast();
  const [showLegacyModal, setShowLegacyModal] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [linkEmailInput, setLinkEmailInput] = useState('');
  const [linkingEmail, setLinkingEmail] = useState(false);
  const [linkFeedback, setLinkFeedback] = useState<string | null>(null);

  const [showPrefsModal, setShowPrefsModal] = useState(false);
  const [loadingPrefs, setLoadingPrefs] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsDraft, setPrefsDraft] = useState({
    welcomeOptIn: true,
    discountsOptIn: true,
    newsOptIn: true,
  });

  const openEmailPrefs = async () => {
    playTone('click');
    setShowPrefsModal(true);
    setLoadingPrefs(true);
    const res = await apiFetch<{
      ok?: boolean;
      welcomeOptIn?: boolean;
      discountsOptIn?: boolean;
      newsOptIn?: boolean;
    }>('/api/auth/email-preferences');
    setLoadingPrefs(false);
    if (res.ok) {
      setPrefsDraft({
        welcomeOptIn: res.data.welcomeOptIn !== false,
        discountsOptIn: res.data.discountsOptIn !== false,
        newsOptIn: res.data.newsOptIn !== false,
      });
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    const res = await apiFetch<{ ok?: boolean; error?: string }>('/api/auth/email-preferences', {
      method: 'POST',
      body: JSON.stringify(prefsDraft),
    });
    setSavingPrefs(false);
    if (!res.ok) {
      playTone('error');
      showToast({
        title: 'No se pudieron guardar tus alertas',
        description: res.data.error || 'Intenta nuevamente.',
        variant: 'error',
      });
      return;
    }
    playTone('success');
    showToast({
      title: 'Alertas de correo actualizadas',
      description: 'Guardamos tus preferencias de bienvenida, descuentos y novedades.',
      variant: 'success',
      dedupeKey: 'email-prefs-saved',
    });
    setShowPrefsModal(false);
  };

  const handleGoogleSignIn = async () => {
    playTone('click');
    const ok = await signInWithGoogle();
    if (ok) {
      playTone('success');
    } else {
      playTone('error');
    }
  };

  const handleLegacyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await loginWithEmail({ identifier: identifier.trim(), password });
    if (ok) {
      playTone('success');
      setPassword('');
      setShowLegacyModal(false);
    } else {
      playTone('error');
    }
  };

  const handleLinkEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkFeedback(null);
    setLinkingEmail(true);
    const res = await updateProfileEmail({ email: linkEmailInput.trim() });
    setLinkingEmail(false);
    if (!res.ok) {
      playTone('error');
      setLinkFeedback(res.error || 'No se pudo guardar el correo.');
      return;
    }
    playTone('success');
    setLinkEmailInput('');
    setLinkFeedback('Correo guardado: recibirás aviso apenas se acrediten tus diamantes.');
  };

  if (!authReady) {
    return (
      <div className="h-20 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E]" />
    );
  }

  const savedPlayerId = profile?.favoritePlayerId || profile?.playerId || '';
  const formattedFichas = walletBalance.toLocaleString('es-CO');
  const avatarInitial = (profile?.displayName || profile?.email || 'J').slice(0, 1).toUpperCase();

  return (
    <div className="space-y-2.5">
      {isAuthenticated && profile ? (
        <section
          aria-label="Perfil de usuario y sesión activa"
          className="rounded-2xl border border-slate-200/90 dark:border-white/[0.09] bg-white dark:bg-[#11151E] px-5 py-4"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Identidad y correo activo */}
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              {profile.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  className="h-11 w-11 rounded-full object-cover ring-1 ring-slate-200 dark:ring-white/15 shrink-0"
                />
              ) : (
                <div className="h-11 w-11 rounded-full bg-orange-500/12 text-orange-600 dark:text-orange-400 ring-1 ring-orange-500/25 flex items-center justify-center font-display font-bold text-base shrink-0">
                  {avatarInitial}
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-display text-sm sm:text-base font-bold text-slate-950 dark:text-white truncate">
                    {profile.displayName}
                  </span>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    {profile.provider === 'google' ? (
                      <>
                        <GoogleIcon />
                        <span>Sesión Google activa</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        <span>Sesión activa</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  {profile.hasRealEmail ? (
                    <span className="inline-flex items-center gap-1.5 min-w-0 text-slate-600 dark:text-slate-400">
                      <Mail className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                      <span className="shrink-0">Correo activo:</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {profile.email}
                      </span>
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                      Sin correo vinculado para avisos de entrega
                    </span>
                  )}

                  {compact && savedPlayerId && (
                    <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      <span className="mr-2 text-slate-300 dark:text-slate-600" aria-hidden="true">
                        ·
                      </span>
                      ID:{' '}
                      <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                        {savedPlayerId}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Saldo de Fichas acumuladas (visible de inmediato en modo compacto) + acciones */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between lg:justify-end gap-4 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-200/80 dark:border-white/[0.08] shrink-0">
              {compact && (
                <div className="flex items-center gap-3 lg:border-l lg:border-slate-200/80 dark:lg:border-white/[0.08] lg:pl-5 lg:pr-2">
                  <Coins className="h-5 w-5 text-orange-500 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 leading-none">
                      Fichas acumuladas
                    </p>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="font-mono-num text-lg font-extrabold text-slate-950 dark:text-white leading-none">
                        {walletLoaded ? formattedFichas : '—'}
                      </span>
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                        Fichas
                      </span>
                      <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        VIP {vipTierName}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {profile.hasRealEmail && (
                  <button
                    type="button"
                    onClick={() => void openEmailPrefs()}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.12] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Bell className="h-3.5 w-3.5 text-orange-500 shrink-0" />
                    <span>Alertas</span>
                  </button>
                )}
                {profile.provider === 'google' && (
                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={() => void handleGoogleSignIn()}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.12] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                    <span>{signingIn ? 'Abriendo...' : 'Cambiar cuenta'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    playTone('click');
                    void signOutAll();
                  }}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.12] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </div>
          </div>

          {/* Banda ampliada en vistas de perfil / dinámicas / VIP (sin tarjetas anidadas) */}
          {!compact && (
            <div className="mt-4 pt-3.5 border-t border-slate-200/80 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6">
              <div className="flex items-center gap-3">
                <Coins className="h-5 w-5 text-orange-500 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Fichas acumuladas
                  </p>
                  <p className="font-mono-num text-xl font-extrabold text-slate-950 dark:text-white leading-tight mt-0.5">
                    {walletLoaded ? formattedFichas : '—'}{' '}
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Fichas
                    </span>
                  </p>
                </div>
              </div>

              <div className="sm:border-l sm:border-slate-200/80 dark:sm:border-white/[0.08] sm:pl-5 min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Correo de confirmación
                </p>
                <p className="text-sm font-semibold text-slate-950 dark:text-white truncate mt-0.5">
                  {profile.hasRealEmail ? profile.email : 'Pendiente por vincular'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Recibe aviso automático al acreditarse tus recargas
                </p>
              </div>

              <div className="sm:border-l sm:border-slate-200/80 dark:sm:border-white/[0.08] sm:pl-5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Rango e ID guardado
                </p>
                <p className="text-sm font-semibold text-slate-950 dark:text-white mt-0.5">
                  Nivel {vipTierName} ·{' '}
                  <span className="font-mono-num">{completedOrders}</span>{' '}
                  {completedOrders === 1 ? 'recarga' : 'recargas'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                  {savedPlayerId ? `ID Free Fire: ${savedPlayerId}` : 'Tu próximo ID quedará guardado aquí'}
                </p>
              </div>
            </div>
          )}

          {!profile.hasRealEmail && profile.provider !== 'google' && (
            <form
              onSubmit={handleLinkEmail}
              className="mt-3.5 pt-3.5 border-t border-slate-200/80 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center gap-2.5"
            >
              <div className="flex-1">
                <input
                  type="email"
                  required
                  value={linkEmailInput}
                  onChange={(e) => setLinkEmailInput(e.target.value)}
                  placeholder="Agrega tu correo electrónico para avisarte cuando lleguen tus diamantes..."
                  className="min-h-[40px] w-full rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 text-xs text-slate-900 dark:text-white focus:border-orange-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={linkingEmail}
                className="min-h-[40px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {linkingEmail ? 'Guardando...' : 'Activar alertas por correo'}
              </button>
              {linkFeedback && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {linkFeedback}
                </p>
              )}
            </form>
          )}
        </section>
      ) : (
        <section
          aria-label="Iniciar sesión con Google"
          className={`rounded-2xl border border-slate-200/90 dark:border-white/[0.09] bg-white dark:bg-[#11151E] ${
            compact ? 'px-5 py-4' : 'p-5 sm:p-6'
          } flex flex-col lg:flex-row lg:items-center justify-between gap-4`}
        >
          <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
            <div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-[#171C28] flex items-center justify-center shrink-0">
              <GoogleIcon />
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="font-display text-sm sm:text-base font-bold text-slate-950 dark:text-white">
                Elige tu cuenta de Google para respaldar tus Fichas y pedidos
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Selecciona tu correo del dispositivo para guardar tu saldo, nivel VIP e historial, y recibir notificaciones cuando lleguen tus diamantes.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between lg:justify-end gap-4 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-200/80 dark:border-white/[0.08] shrink-0">
            {walletLoaded && (
              <div className="flex items-center gap-2.5 lg:border-l lg:border-slate-200/80 dark:lg:border-white/[0.08] lg:pl-5">
                <Coins className="h-4 w-4 text-orange-500 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 leading-none">
                    En este dispositivo
                  </p>
                  <p className="font-mono-num text-sm font-extrabold text-slate-950 dark:text-white mt-0.5">
                    {formattedFichas} Fichas
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="min-h-[42px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 px-5 py-2 text-xs font-bold hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <GoogleIcon />
                <span>{signingIn ? 'Abriendo selector...' : 'Continuar con Google'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  clearAuthError();
                  setShowLegacyModal(true);
                }}
                className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-orange-500 underline underline-offset-2 whitespace-nowrap"
              >
                Cuenta anterior
              </button>
            </div>
          </div>
        </section>
      )}

      {mergeSummary && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300 flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Progreso guardado en tu Google: +{mergeSummary.mergedFichas.toLocaleString('es-CO')} Fichas y{' '}
            {mergeSummary.mergedOrders} pedidos transferidos.
          </span>
          <button
            type="button"
            onClick={dismissMergeSummary}
            className="text-xs font-semibold underline hover:no-underline whitespace-nowrap"
          >
            Entendido
          </button>
        </div>
      )}

      {authError && !showLegacyModal && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2">
            <UserCheck className="h-4 w-4 shrink-0" />
            {authError}
          </span>
          <button
            type="button"
            onClick={clearAuthError}
            className="font-semibold underline shrink-0 whitespace-nowrap"
          >
            Cerrar
          </button>
        </div>
      )}

      {showLegacyModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-[400px] rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11151E] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                  Entrar con cuenta anterior
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Solo si creaste una cuenta con contraseña antes de activar Google.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLegacyModal(false)}
                aria-label="Cerrar modal"
                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.12] text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleLegacyLogin} className="space-y-3">
              <div>
                <label htmlFor="legacy-identifier" className="block text-xs font-semibold mb-1">
                  Correo electrónico o ID de jugador
                </label>
                <input
                  id="legacy-identifier"
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="tu@correo.com o tu ID"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="legacy-pass" className="block text-xs font-semibold mb-1">
                  Contraseña
                </label>
                <input
                  id="legacy-pass"
                  type="password"
                  required
                  minLength={4}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>

              {authError && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400 font-medium">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={signingIn}
                className="w-full min-h-[44px] rounded-xl bg-orange-500 px-5 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors"
              >
                {signingIn ? 'Verificando...' : 'Entrar a cuenta anterior'}
              </button>
            </form>
          </div>
        </div>
      )}
      {showPrefsModal && profile && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-[420px] rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11151E] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                  Alertas por correo
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                  {profile.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPrefsModal(false)}
                aria-label="Cerrar preferencias"
                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.12] text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {loadingPrefs ? (
              <div className="py-6 text-center text-xs text-slate-500">
                Cargando tus preferencias...
              </div>
            ) : (
              <form onSubmit={handleSavePrefs} className="space-y-3">
                <label className="flex items-start gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] p-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                  <input
                    type="checkbox"
                    checked={prefsDraft.welcomeOptIn}
                    onChange={(e) =>
                      setPrefsDraft((prev) => ({ ...prev, welcomeOptIn: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-orange-500"
                  />
                  <div>
                    <p className="text-xs font-semibold text-slate-950 dark:text-white">
                      Bienvenida e inicio de sesión
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Recibe un correo de bienvenida y aviso cuando entres a tu cuenta.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] p-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                  <input
                    type="checkbox"
                    checked={prefsDraft.discountsOptIn}
                    onChange={(e) =>
                      setPrefsDraft((prev) => ({ ...prev, discountsOptIn: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-orange-500"
                  />
                  <div>
                    <p className="text-xs font-semibold text-slate-950 dark:text-white">
                      Descuentos y cupones
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Recibe promociones especiales y cupones ganados en la ruleta.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] p-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                  <input
                    type="checkbox"
                    checked={prefsDraft.newsOptIn}
                    onChange={(e) =>
                      setPrefsDraft((prev) => ({ ...prev, newsOptIn: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-orange-500"
                  />
                  <div>
                    <p className="text-xs font-semibold text-slate-950 dark:text-white">
                      Novedades y lanzamientos
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Entérate de nuevos juegos, tarjetas de regalo, sorteos y mejoras VIP.
                    </p>
                  </div>
                </label>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Las confirmaciones de entrega de tus compras siempre llegan activas a tu correo.
                </p>

                <button
                  type="submit"
                  disabled={savingPrefs}
                  className="w-full min-h-[42px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors"
                >
                  {savingPrefs ? 'Guardando...' : 'Guardar preferencias'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
