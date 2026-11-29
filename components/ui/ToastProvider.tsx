'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

/**
 * v26a → v28a — Universal auto-dismissing floating alert.
 *
 * Mounted once in `AppShell.tsx` and the SINGLE feedback channel for every
 * Create / Update / Toggle / Delete operation app-wide. Any client code calls
 * `showToast({ type, message })` (or the `toast.success(...)` shorthands, or the
 * `useToastNotice()` setter in `lib/hooks/useToastNotice.ts`); no React context
 * wiring required.
 *
 * - Fixed, floating (`z-[9999]`): top-center on phones, top-right on `sm+`.
 *   It never participates in layout, so feedback never pushes content down.
 * - `success` / `error` / `warning` / `info` styling, framer-motion enter/exit.
 * - Auto-dismiss after 4s (errors 4.5s), hover/focus pauses, manual `×`.
 * - Identical messages fired within 1.2s are collapsed into one toast.
 */

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastInput {
  type?: ToastType;
  message: string;
  /** Optional bold first line. */
  title?: string;
  /** Auto-dismiss delay in ms (default 4000, errors 4500). */
  durationMs?: number;
}

interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  title: string | null;
  durationMs: number;
}

const TOAST_EVENT = 'ddoodle:toast';
const MAX_VISIBLE = 4;
const DEDUPE_WINDOW_MS = 1200;
let toastSeq = 0;
let lastToastKey = '';
let lastToastAt = 0;

export function normalizeToastType(raw: unknown): ToastType {
  const t = String(raw || '').toLowerCase();
  if (t === 'success' || t === 'ok' || t === 'saved' || t === 'done') return 'success';
  if (t === 'error' || t === 'err' || t === 'danger' || t === 'fail' || t === 'failed') return 'error';
  if (t === 'warning' || t === 'warn' || t === 'caution') return 'warning';
  return 'info';
}

export function showToast(input: ToastInput): void {
  if (typeof window === 'undefined') return;
  const message = String(input.message || '').trim();
  if (!message) return;
  const type = normalizeToastType(input.type);
  const key = `${type}:${message}`;
  const now = window.performance?.now?.() ?? 0;
  if (key === lastToastKey && now - lastToastAt < DEDUPE_WINDOW_MS) return;
  lastToastKey = key;
  lastToastAt = now;

  toastSeq += 1;
  const detail: ToastItem = {
    id: toastSeq,
    type,
    message,
    title: input.title?.trim() || null,
    durationMs: input.durationMs ?? (type === 'error' ? 4500 : 4000),
  };
  window.dispatchEvent(new CustomEvent<ToastItem>(TOAST_EVENT, { detail }));
}

/** Shorthands: `toast.success('Saved')`, `toast.error(err)` … */
export const toast = {
  success: (message: string, title?: string) => showToast({ type: 'success', message, title }),
  error: (message: unknown, title?: string) =>
    showToast({
      type: 'error',
      message:
        message instanceof Error
          ? message.message
          : typeof message === 'string'
            ? message
            : 'Something went wrong. Please try again.',
      title,
    }),
  warning: (message: string, title?: string) => showToast({ type: 'warning', message, title }),
  info: (message: string, title?: string) => showToast({ type: 'info', message, title }),
};

const TYPE_STYLES: Record<
  ToastType,
  { icon: typeof Info; accent: string; iconClass: string; bar: string }
> = {
  success: {
    icon: CheckCircle2,
    accent: 'border-emerald-500/50',
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
  },
  error: {
    icon: AlertCircle,
    accent: 'border-rose-500/50',
    iconClass: 'text-rose-600 dark:text-rose-400',
    bar: 'bg-rose-500',
  },
  warning: {
    icon: AlertTriangle,
    accent: 'border-amber-500/50',
    iconClass: 'text-amber-600 dark:text-amber-400',
    bar: 'bg-amber-500',
  },
  info: {
    icon: Info,
    accent: 'border-sky-500/40',
    iconClass: 'text-sky-600 dark:text-sky-400',
    bar: 'bg-sky-500',
  },
};

export function ToastProvider() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<number, number>>(new Map());

  const clearTimer = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      clearTimer(id);
    },
    [clearTimer]
  );

  const schedule = useCallback(
    (item: ToastItem) => {
      clearTimer(item.id);
      const timer = window.setTimeout(() => dismiss(item.id), item.durationMs);
      timersRef.current.set(item.id, timer);
    },
    [clearTimer, dismiss]
  );

  useEffect(() => {
    const timers = timersRef.current;
    const handler = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail;
      if (!item) return;
      setToasts((prev) => {
        const next = [...prev, item];
        // Drop the oldest beyond the visible cap (and its timer)
        while (next.length > MAX_VISIBLE) {
          const dropped = next.shift();
          if (dropped) clearTimer(dropped.id);
        }
        return next;
      });
      schedule(item);
    };
    window.addEventListener(TOAST_EVENT, handler);
    return () => {
      window.removeEventListener(TOAST_EVENT, handler);
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
    };
  }, [clearTimer, schedule]);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      data-testid="global-toast-region"
      className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),0.75rem)] z-[9999] flex flex-col items-center gap-2 px-3 sm:inset-x-auto sm:right-4 sm:items-end sm:px-0"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const { icon: Icon, accent, iconClass, bar } = TYPE_STYLES[t.type];
          return (
            <motion.div
              key={t.id}
              layout
              role={t.type === 'error' || t.type === 'warning' ? 'alert' : 'status'}
              data-testid={`global-toast-${t.type}`}
              initial={{ opacity: 0, y: -16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.96, transition: { duration: 0.16 } }}
              transition={{ type: 'spring', stiffness: 520, damping: 34 }}
              onMouseEnter={() => clearTimer(t.id)}
              onMouseLeave={() => schedule(t)}
              onFocus={() => clearTimer(t.id)}
              onBlur={() => schedule(t)}
              className={`pointer-events-auto relative flex w-full max-w-sm items-start gap-2.5 overflow-hidden rounded-xl border bg-[var(--ps-surface)] py-1.5 pl-3 pr-1 shadow-xl shadow-black/10 sm:w-[22rem] ${accent}`}
            >
              <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${bar}`} />
              <Icon className={`mt-3 h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
              <div className="min-w-0 flex-1 py-2">
                {t.title && (
                  <p className="text-xs font-bold leading-snug text-[var(--ps-text)]">{t.title}</p>
                )}
                <p className="break-words text-xs font-semibold leading-snug text-[var(--ps-text)]">
                  {t.message}
                </p>
              </div>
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
