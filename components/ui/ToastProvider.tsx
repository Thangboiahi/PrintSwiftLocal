'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

/**
 * v26a — Global auto-dismissing top toast.
 *
 * Mounted once in `AppShell.tsx`. Any client code (forms, modals, workspaces)
 * calls `showToast({ type, message })`; no React context wiring required.
 * Toasts auto-dismiss after 4s and can be dismissed immediately via `×`.
 */

export type ToastType = 'success' | 'error' | 'info';

export interface ToastInput {
  type?: ToastType;
  message: string;
  /** Auto-dismiss delay in ms (default 4000). */
  durationMs?: number;
}

interface ToastItem extends Required<Pick<ToastInput, 'message'>> {
  id: number;
  type: ToastType;
  durationMs: number;
}

const TOAST_EVENT = 'ddoodle:toast';
const MAX_VISIBLE = 3;
let toastSeq = 0;

export function showToast(input: ToastInput): void {
  if (typeof window === 'undefined') return;
  const message = String(input.message || '').trim();
  if (!message) return;
  toastSeq += 1;
  const detail: ToastItem = {
    id: toastSeq,
    type: input.type || 'info',
    message,
    durationMs: input.durationMs ?? 4000,
  };
  window.dispatchEvent(new CustomEvent<ToastItem>(TOAST_EVENT, { detail }));
}

const TYPE_STYLES: Record<ToastType, { icon: typeof Info; className: string }> = {
  success: {
    icon: CheckCircle2,
    className: 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300',
  },
  error: {
    icon: AlertCircle,
    className: 'border-rose-500/40 text-rose-700 dark:text-rose-300',
  },
  info: {
    icon: Info,
    className: 'border-[var(--ps-border)] text-[var(--ps-text)]',
  },
};

export function ToastProvider() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    const handler = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail;
      if (!item) return;
      setToasts((prev) => [...prev, item].slice(-MAX_VISIBLE));
      const timer = window.setTimeout(() => dismiss(item.id), item.durationMs);
      timers.set(item.id, timer);
    };
    window.addEventListener(TOAST_EVENT, handler);
    return () => {
      window.removeEventListener(TOAST_EVENT, handler);
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
    };
  }, [dismiss]);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      data-testid="global-toast-region"
      className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),0.75rem)] z-[120] flex flex-col items-center gap-2 px-3 sm:items-end sm:pr-4"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const { icon: Icon, className } = TYPE_STYLES[t.type];
          return (
            <motion.div
              key={t.id}
              layout
              role={t.type === 'error' ? 'alert' : 'status'}
              data-testid={`global-toast-${t.type}`}
              initial={{ opacity: 0, y: -12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border bg-[var(--ps-surface)] py-2 pl-3 pr-1 shadow-lg ${className}`}
            >
              <Icon className="mt-2.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="flex-1 py-2 text-xs font-semibold leading-snug text-[var(--ps-text)]">
                {t.message}
              </p>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export default ToastProvider;
