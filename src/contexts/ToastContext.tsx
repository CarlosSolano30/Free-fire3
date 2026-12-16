import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
  dedupeKey?: string;
}

interface ToastItem extends Required<Pick<ToastInput, 'title' | 'variant'>> {
  id: string;
  description?: string;
  dedupeKey?: string;
}

interface ToastContextValue {
  showToast: (input: ToastInput) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const VARIANT_STYLES: Record<
  ToastVariant,
  {
    container: string;
    iconColor: string;
    bar: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  success: {
    container:
      'border-emerald-500/40 bg-white/95 dark:bg-[#11151E]/95 text-slate-950 dark:text-white shadow-xl shadow-emerald-500/10',
    iconColor: 'text-emerald-500',
    bar: 'bg-emerald-500',
    Icon: CheckCircle2,
  },
  info: {
    container:
      'border-blue-500/35 bg-white/95 dark:bg-[#11151E]/95 text-slate-950 dark:text-white shadow-xl shadow-blue-500/10',
    iconColor: 'text-blue-500',
    bar: 'bg-blue-500',
    Icon: Info,
  },
  warning: {
    container:
      'border-amber-500/40 bg-white/95 dark:bg-[#11151E]/95 text-slate-950 dark:text-white shadow-xl shadow-amber-500/10',
    iconColor: 'text-amber-500',
    bar: 'bg-amber-500',
    Icon: AlertTriangle,
  },
  error: {
    container:
      'border-red-500/40 bg-white/95 dark:bg-[#11151E]/95 text-slate-950 dark:text-white shadow-xl shadow-red-500/10',
    iconColor: 'text-red-500',
    bar: 'bg-red-500',
    Icon: XCircle,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({ title, description, variant = 'success', durationMs = 2800, dedupeKey }: ToastInput) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setToasts((prev) => {
        const filtered = dedupeKey
          ? prev.filter((t) => {
              if (t.dedupeKey === dedupeKey) {
                const oldTimer = timersRef.current.get(t.id);
                if (oldTimer) {
                  clearTimeout(oldTimer);
                  timersRef.current.delete(t.id);
                }
                return false;
              }
              return true;
            })
          : prev;

        const next = [...filtered, { id, title, description, variant, dedupeKey }];
        if (next.length > 4) {
          const evicted = next.slice(0, next.length - 4);
          for (const item of evicted) {
            const oldTimer = timersRef.current.get(item.id);
            if (oldTimer) {
              clearTimeout(oldTimer);
              timersRef.current.delete(item.id);
            }
          }
          return next.slice(-4);
        }
        return next;
      });

      const timer = setTimeout(() => {
        dismissToast(id);
      }, Math.max(1200, durationMs));
      timersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}

      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed top-20 right-4 left-4 sm:left-auto sm:right-6 z-[60] flex flex-col items-stretch sm:items-end gap-2.5 sm:w-full sm:max-w-sm"
      >
        <AnimatePresence initial={false} mode="popLayout">
          {toasts.map((toast) => {
            const style = VARIANT_STYLES[toast.variant];
            const Icon = style.Icon;
            return (
              <motion.div
                key={toast.id}
                layout
                role={toast.variant === 'error' ? 'alert' : 'status'}
                initial={{ opacity: 0, y: -14, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.94 }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                className={`pointer-events-auto relative overflow-hidden rounded-xl border backdrop-blur-md px-3.5 py-3 flex items-start gap-3 ${style.container}`}
              >
                <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${style.iconColor}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold leading-snug">{toast.title}</p>
                  {toast.description && (
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      {toast.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Cerrar notificación"
                  onClick={() => dismissToast(toast.id)}
                  className="p-1 -mr-1 -mt-0.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      showToast: () => {},
      dismissToast: () => {},
    };
  }
  return ctx;
}
