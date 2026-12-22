'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarPlus, CheckCircle2, Loader2, X } from 'lucide-react';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { toast } from '@/components/ui/ToastProvider';
import { useModalLock } from '@/hooks/useModalLock';
import { supabase } from '@/lib/supabase/client';

const WEEKDAYS: Array<{ id: number; label: string }> = [
  { id: 0, label: 'S' },
  { id: 1, label: 'M' },
  { id: 2, label: 'T' },
  { id: 3, label: 'W' },
  { id: 4, label: 'T' },
  { id: 5, label: 'F' },
  { id: 6, label: 'S' },
];

function addDaysYmd(baseYmd: string, days: number): string {
  const d = new Date(`${baseYmd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function BulkScheduleGeneratorModal({
  open,
  routeId,
  routeName,
  hasReturnRoute,
  defaultFareInr,
  onClose,
  onGenerated,
}: {
  open: boolean;
  routeId: string;
  routeName: string;
  hasReturnRoute: boolean;
  defaultFareInr?: number | null;
  onClose: () => void;
  onGenerated?: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(addDaysYmd(today, 13));
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [depTime, setDepTime] = useState('06:30');
  const [fareInr, setFareInr] = useState(defaultFareInr ? String(defaultFareInr) : '');
  const [includeReturn, setIncludeReturn] = useState(hasReturnRoute);
  const [retDepTime, setRetDepTime] = useState('14:00');
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);

  useModalLock(open, () => !busy && onClose());

  useEffect(() => {
    if (!open) return;
    setSummary(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  const toggleDay = (id: number) => {
    setWeekdays((prev) =>
      prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id].sort()
    );
  };

  const applyPreset = (days: number) => {
    const s = startDate || today;
    setEndDate(addDaysYmd(s, days - 1));
  };

  const handleGenerate = async () => {
    if (!routeId || !startDate || !endDate || weekdays.length === 0) {
      toast.error('Select a valid date range and at least one weekday.');
      return;
    }
    setBusy(true);
    setSummary(null);
    try {
      const { data, error } = await supabase.rpc('generate_recurring_bus_schedules', {
        p_route_id: routeId,
        p_start_date: startDate,
        p_end_date: endDate,
        p_weekdays: weekdays,
        p_departure_time: depTime,
        p_fare_inr: fareInr ? Math.max(0, Number(fareInr)) : null,
        p_include_return_leg: includeReturn && hasReturnRoute,
        p_return_departure_time: includeReturn && hasReturnRoute ? retDepTime : null,
      });
      if (error) {
        toast.error(error.message || 'Could not generate schedules.');
        return;
      }
      const r = (data || {}) as { total_created?: number; total_skipped?: number };
      const msg = `Generated ${r.total_created ?? 0} departures · ${r.total_skipped ?? 0} already existed`;
      setSummary(msg);
      toast.success(msg);
      onGenerated?.();
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bulk Generate Departures"
          data-testid="bulk-schedule-generator-modal"
          className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !busy && onClose()}
            className="absolute inset-0 bg-slate-950/60 backdrop-blur-xs"
          />
          <motion.div
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="relative z-10 w-full max-w-md max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold truncate flex items-center gap-1.5">
                  <CalendarPlus className="h-4 w-4 text-[var(--ps-accent)]" />
                  <span>Bulk Generate Departures</span>
                </h3>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {routeName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !busy && onClose()}
                aria-label="Close"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-[var(--ps-surface-alt)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3.5">
              {/* Quick Presets */}
              <div className="flex flex-wrap gap-1.5">
                {[7, 14, 30].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => applyPreset(d)}
                    data-testid={`bulk-preset-${d}d`}
                    className="min-h-[38px] rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                  >
                    Next {d}d
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <CustomDateTimeInput
                  id="bulk-start-date"
                  label="Start Date"
                  mode="date"
                  value={startDate}
                  onChange={setStartDate}
                />
                <CustomDateTimeInput
                  id="bulk-end-date"
                  label="End Date"
                  mode="date"
                  value={endDate}
                  onChange={setEndDate}
                />
              </div>

              {/* Weekday Chips */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-[var(--ps-text)]">
                  Operating Days
                </span>
                <div className="grid grid-cols-7 gap-1">
                  {WEEKDAYS.map((w) => {
                    const active = weekdays.includes(w.id);
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => toggleDay(w.id)}
                        data-testid={`bulk-weekday-${w.id}`}
                        className={`min-h-[42px] rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                          active
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text)]">
                    Departure Time
                  </label>
                  <input
                    type="time"
                    value={depTime}
                    onChange={(e) => setDepTime(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text)]">
                    Fare Override (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={fareInr}
                    onChange={(e) => setFareInr(e.target.value)}
                    placeholder="Route default"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                  />
                </div>
              </div>

              {hasReturnRoute && (
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/8 p-3 space-y-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeReturn}
                    onClick={() => setIncludeReturn((v) => !v)}
                    data-testid="bulk-include-return-toggle"
                    className="flex min-h-[40px] w-full items-center justify-between gap-2 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                  >
                    <span>Also generate Return Leg</span>
                    <span className={`h-6 w-11 rounded-full p-0.5 transition-colors ${includeReturn ? 'bg-indigo-600' : 'bg-[var(--ps-border)]'}`}>
                      <span className={`block h-5 w-5 rounded-full bg-white transition-transform ${includeReturn ? 'translate-x-5' : ''}`} />
                    </span>
                  </button>
                  {includeReturn && (
                    <input
                      type="time"
                      value={retDepTime}
                      onChange={(e) => setRetDepTime(e.target.value)}
                      className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                    />
                  )}
                </div>
              )}

              {summary && (
                <div
                  data-testid="bulk-generate-summary"
                  className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{summary}</span>
                </div>
              )}
            </div>

            <div className="border-t border-[var(--ps-border)] p-3 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={busy || weekdays.length === 0}
                onClick={() => void handleGenerate()}
                data-testid="bulk-generate-submit"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))] disabled:opacity-60 cursor-pointer"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />}
                <span>Generate</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
