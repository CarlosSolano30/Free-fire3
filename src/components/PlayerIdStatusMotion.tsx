import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, CheckCircle2, Loader2, Search, ShieldAlert } from 'lucide-react';

interface VerifyIdButtonLabelProps {
  verifying: boolean;
  verified: boolean;
  idleLabel?: string;
  loadingLabel?: string;
  verifiedLabel?: string;
}

export function VerifyIdButtonLabel({
  verifying,
  verified,
  idleLabel = 'Verificar ID',
  loadingLabel = 'Verificando...',
  verifiedLabel = 'Verificado',
}: VerifyIdButtonLabelProps) {
  const mode = verifying ? 'loading' : verified ? 'verified' : 'idle';

  return (
    <AnimatePresence mode="wait" initial={false}>
      {mode === 'loading' && (
        <motion.span
          key="verify-loading"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -5 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="inline-flex items-center justify-center gap-2"
        >
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          <span>{loadingLabel}</span>
        </motion.span>
      )}

      {mode === 'verified' && (
        <motion.span
          key="verify-verified"
          initial={{ opacity: 0, scale: 0.88 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.92 }}
          transition={{ type: 'spring', stiffness: 460, damping: 28 }}
          className="inline-flex items-center justify-center gap-1.5"
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{verifiedLabel}</span>
        </motion.span>
      )}

      {mode === 'idle' && (
        <motion.span
          key="verify-idle"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -5 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="inline-flex items-center justify-center gap-1.5"
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span>{idleLabel}</span>
        </motion.span>
      )}
    </AnimatePresence>
  );
}

interface PlayerIdInputAdornmentProps {
  verifying: boolean;
  verified: boolean;
  hasError: boolean;
}

export function PlayerIdInputAdornment({
  verifying,
  verified,
  hasError,
}: PlayerIdInputAdornmentProps) {
  const state = verifying ? 'loading' : hasError ? 'error' : verified ? 'verified' : 'none';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center"
    >
      <AnimatePresence mode="wait" initial={false}>
        {state === 'loading' && (
          <motion.span
            key="adorn-loading"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.16 }}
            className="text-blue-500"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
          </motion.span>
        )}

        {state === 'verified' && (
          <motion.span
            key="adorn-verified"
            initial={{ opacity: 0, scale: 0.5, rotate: -14 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ type: 'spring', stiffness: 520, damping: 22 }}
            className="text-emerald-500"
          >
            <CheckCircle2 className="h-4 w-4" />
          </motion.span>
        )}

        {state === 'error' && (
          <motion.span
            key="adorn-error"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.18 }}
            className="text-red-500"
          >
            <ShieldAlert className="h-4 w-4" />
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

interface PlayerIdLoadingCardProps {
  label?: string;
  compact?: boolean;
}

export function PlayerIdLoadingCard({
  label = 'Consultando el nombre del jugador para este ID...',
  compact = false,
}: PlayerIdLoadingCardProps) {
  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, y: 8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.985 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className={`relative overflow-hidden rounded-2xl border border-blue-500/25 bg-blue-500/[0.06] dark:bg-blue-500/[0.08] ${
        compact ? 'px-4 py-3' : 'p-5'
      }`}
    >
      {/* Barrido luminoso horizontal sutil (composited x transform) */}
      <motion.div
        aria-hidden="true"
        initial={{ x: '-100%' }}
        animate={{ x: '200%' }}
        transition={{ repeat: Infinity, duration: 1.45, ease: 'linear' }}
        className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-blue-400/15 to-transparent"
      />

      <div className="relative z-10 flex items-center gap-3">
        <div
          className={`${
            compact ? 'h-8 w-8' : 'h-10 w-10'
          } rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0`}
        >
          <Loader2 className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} animate-spin`} />
        </div>
        <div className="flex-1 min-w-0 space-y-2">
          <p className="text-xs font-semibold text-blue-700 dark:text-blue-300 truncate">
            {label}
          </p>
          <div className="flex items-center gap-2">
            <motion.span
              animate={{ opacity: [0.45, 0.9, 0.45] }}
              transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut' }}
              className="h-2.5 w-32 rounded-full bg-blue-500/25 dark:bg-blue-400/25"
            />
            <motion.span
              animate={{ opacity: [0.35, 0.8, 0.35] }}
              transition={{ repeat: Infinity, duration: 1.2, delay: 0.18, ease: 'easeInOut' }}
              className="h-2.5 w-16 rounded-full bg-blue-500/20 dark:bg-blue-400/20"
            />
          </div>
        </div>
      </div>
    </motion.div>
  );
}

interface PlayerIdErrorBannerProps {
  message: string;
  compact?: boolean;
}

export function PlayerIdErrorBanner({ message, compact = false }: PlayerIdErrorBannerProps) {
  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 6, x: 0 }}
      animate={{ opacity: 1, y: 0, x: [0, -6, 6, -4, 3, 0] }}
      exit={{ opacity: 0, y: -4, scale: 0.985 }}
      transition={{
        opacity: { duration: 0.2 },
        y: { duration: 0.2 },
        x: { duration: 0.38, ease: 'easeOut' },
      }}
      className={`rounded-xl border border-red-500/30 bg-red-500/10 ${
        compact ? 'px-3.5 py-2.5 text-xs' : 'px-4 py-3 text-sm'
      } text-red-600 dark:text-red-300 flex items-start gap-2.5`}
    >
      <ShieldAlert className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} shrink-0 mt-0.5`} />
      <span>{message}</span>
    </motion.div>
  );
}

export function PlayerIdVerifiedCheck() {
  return (
    <motion.span
      initial={{ scale: 0.4, opacity: 0, rotate: -18 }}
      animate={{ scale: 1, opacity: 1, rotate: 0 }}
      transition={{ type: 'spring', stiffness: 520, damping: 20 }}
      className="inline-flex shrink-0 text-emerald-600 dark:text-emerald-400"
    >
      <CheckCircle2 className="h-4 w-4" />
    </motion.span>
  );
}
