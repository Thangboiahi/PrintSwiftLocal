'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Clock, X } from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';
import { formatClockTime12h } from '@/lib/bookings/bus-types';

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTES_5 = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const;

function parseHHMM(raw: string): { hour12: number; minute: number; period: 'AM' | 'PM' } {
  const [rawH, rawM] = (raw || '06:30').slice(0, 5).split(':').map(Number);
  const h24 = Number.isFinite(rawH) ? ((rawH % 24) + 24) % 24 : 6;
  const m = Number.isFinite(rawM) ? Math.max(0, Math.min(59, rawM)) : 30;
  const snappedMin = Math.round(m / 5) * 5;
  const finalMin = snappedMin === 60 ? 55 : snappedMin;
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute: finalMin, period };
}

function toHHMM(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  let h24 = hour12 % 12;
  if (period === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export interface CustomTimePickerProps {
  value: string;
  onChange: (hhmm: string) => void;
  label?: string;
  disabled?: boolean;
  testId?: string;
  /** Optional externally-controlled open state for inline chip triggers */
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  title?: string;
}

/**
 * 5-minute precision portal time picker (Hour 1-12, Min 00..55, AM/PM).
 * Stacks cleanly above FormModal (`z-[95]`) at `z-[115]`/`z-[116]` with capture-phase Escape.
 */
export function CustomTimePicker({
  value,
  onChange,
  label,
  disabled = false,
  testId,
  isOpen: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  title = 'Pick Departure Time',
}: CustomTimePickerProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;

  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };

  const initial = parseHHMM(value);
  const [hour12, setHour12] = useState<number>(initial.hour12);
  const [minute, setMinute] = useState<number>(initial.minute);
  const [period, setPeriod] = useState<'AM' | 'PM'>(initial.period);

  useModalLock(open, () => setOpen(false));

  useEffect(() => {
    if (open) {
      const parsed = parseHHMM(value);
      setHour12(parsed.hour12);
      setMinute(parsed.minute);
      setPeriod(parsed.period);
    }
  }, [open, value]);

  // Capture-phase Escape closes ONLY this picker, leaving parent FormModal open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  });

  const handleConfirm = () => {
    onChange(toHHMM(hour12, minute, period));
    setOpen(false);
  };

  return (
    <>
      {!hideTrigger && (
        <div className="w-full">
          {label && (
            <label className="mb-1 block text-xs font-bold text-[var(--ps-text-muted)]">
              {label}
            </label>
          )}
          <button
            type="button"
            disabled={disabled}
            data-testid={testId}
            onClick={() => setOpen(true)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
              <span>{value ? formatClockTime12h(value) : 'Select time'}</span>
            </span>
            <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">Edit</span>
          </button>
        </div>
      )}

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                key="custom-time-picker-root"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="fixed inset-0 z-[116] flex items-end sm:items-center justify-center p-0 sm:p-4"
                role="dialog"
                aria-modal="true"
                aria-label={title}
                data-testid={testId ? `${testId}-dialog` : 'custom-time-picker-dialog'}
              >
                <div
                  onClick={() => setOpen(false)}
                  className="fixed inset-0 z-[115] bg-black/55 backdrop-blur-xs"
                />
                <motion.div
                  initial={{ opacity: 0, y: 16, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.98 }}
                  transition={{ duration: 0.12 }}
                  onClick={(e) => e.stopPropagation()}
                  className="relative z-[116] w-full max-w-sm rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden overscroll-contain"
                >
                  <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-4 py-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold text-[var(--ps-text)]">{title}</h3>
                      <p className="text-[11px] font-semibold text-[var(--ps-accent)] tabular-nums">
                        {formatClockTime12h(toHHMM(hour12, minute, period))}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="Close time picker"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="p-4 space-y-4 max-h-[68dvh] overflow-y-auto overscroll-contain">
                    {/* AM / PM */}
                    <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-1">
                      {(['AM', 'PM'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          data-testid={`time-picker-period-${p}`}
                          onClick={() => setPeriod(p)}
                          className={`min-h-[44px] rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                            period === p
                              ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-xs'
                              : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>

                    {/* Hour Grid */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Hour
                      </div>
                      <div className="grid grid-cols-6 gap-1.5">
                        {HOURS_12.map((h) => (
                          <button
                            key={h}
                            type="button"
                            data-testid={`time-picker-hour-${h}`}
                            onClick={() => setHour12(h)}
                            className={`min-h-[44px] rounded-xl border text-xs font-extrabold tabular-nums transition-colors cursor-pointer ${
                              hour12 === h
                                ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                            }`}
                          >
                            {h}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 5-Minute Grid */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Minute (5-min steps)
                      </div>
                      <div className="grid grid-cols-6 gap-1.5">
                        {MINUTES_5.map((m) => (
                          <button
                            key={m}
                            type="button"
                            data-testid={`time-picker-min-${String(m).padStart(2, '0')}`}
                            onClick={() => setMinute(m)}
                            className={`min-h-[44px] rounded-xl border text-xs font-extrabold tabular-nums transition-colors cursor-pointer ${
                              minute === m
                                ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                            }`}
                          >
                            {String(m).padStart(2, '0')}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))]">
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="time-picker-apply-btn"
                      onClick={handleConfirm}
                      className="min-h-[44px] rounded-xl bg-theme-primary px-5 text-xs font-extrabold text-[hsl(var(--color-primary-foreground))] shadow-sm cursor-pointer"
                    >
                      Set {formatClockTime12h(toHHMM(hour12, minute, period))}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
