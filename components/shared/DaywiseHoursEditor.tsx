'use client';

import React, { useMemo } from 'react';
import { Clock, Copy, Sparkles } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import {
  DAY_META,
  DAY_ORDER,
  DAYWISE_HOUR_PRESETS,
  DAYWISE_TIME_OPTIONS,
  normalizeDaywiseHours,
  summarizeDaywiseHours,
  type DayKey,
  type DaywiseHoursMap,
  type FullDaywiseHours,
} from '@/lib/hours/daywise';

export interface DaywiseHoursEditorProps {
  value: DaywiseHoursMap | null | undefined;
  fallbackText?: string | null;
  onChange: (next: FullDaywiseHours, summaryText: string) => void;
  compact?: boolean;
  label?: string;
  helperText?: string;
}

export function DaywiseHoursEditor({
  value,
  fallbackText,
  onChange,
  compact = false,
  label = 'Daywise Opening Hours',
  helperText = 'Set exact open/close timings per day (IST) so visitors see live Open Now status.',
}: DaywiseHoursEditorProps) {
  const schedule = useMemo(
    () => normalizeDaywiseHours(value, fallbackText),
    [value, fallbackText]
  );

  const summary = useMemo(() => summarizeDaywiseHours(schedule), [schedule]);

  const emit = (next: FullDaywiseHours) => {
    onChange(next, summarizeDaywiseHours(next));
  };

  const handleApplyPreset = (presetId: (typeof DAYWISE_HOUR_PRESETS)[number]['id']) => {
    const preset = DAYWISE_HOUR_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    emit(preset.build());
  };

  const handleCopyMonToTueSat = () => {
    const mon = schedule.mon;
    const next: FullDaywiseHours = {
      ...schedule,
      tue: { ...mon },
      wed: { ...mon },
      thu: { ...mon },
      fri: { ...mon },
      sat: { ...mon },
    };
    emit(next);
  };

  const updateDay = (
    day: DayKey,
    patch: Partial<{ closed: boolean; open: string; close: string; is24h?: boolean }>
  ) => {
    const prev = schedule[day];
    const merged = {
      ...prev,
      ...patch,
    };
    if (patch.open || patch.close) {
      merged.is24h = merged.open === '00:00' && merged.close === '23:59';
    }
    emit({
      ...schedule,
      [day]: merged,
    });
  };

  return (
    <div
      data-testid="daywise-hours-editor"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
            <Clock className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
            <span>{label}</span>
          </div>
          {helperText && (
            <p className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
              {helperText}
            </p>
          )}
        </div>
        <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
          {summary}
        </span>
      </div>

      {/* Quick Presets + 1-Tap Copy Mon -> Tue-Sat */}
      <div className="flex flex-wrap items-center gap-1.5">
        {DAYWISE_HOUR_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => handleApplyPreset(preset.id)}
            className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:bg-[var(--ps-surface-alt)] transition-colors cursor-pointer"
          >
            <Sparkles className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
            <span>{preset.label}</span>
          </button>
        ))}

        <button
          type="button"
          onClick={handleCopyMonToTueSat}
          data-testid="copy-mon-to-tue-sat-btn"
          className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/18 transition-colors cursor-pointer"
        >
          <Copy className="h-3 w-3 shrink-0" />
          <span>Copy Mon to Tue–Sat</span>
        </button>
      </div>

      {/* Per-Day Rows (MON - SUN) */}
      <div className="divide-y divide-[var(--ps-border)]/70 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
        {DAY_ORDER.map((dayKey) => {
          const entry = schedule[dayKey];
          const meta = DAY_META[dayKey];
          return (
            <div
              key={dayKey}
              data-testid={`daywise-row-${dayKey}`}
              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 ${
                compact ? 'py-2' : 'py-2.5'
              }`}
            >
              <div className="flex items-center justify-between sm:justify-start gap-3 sm:w-36 shrink-0">
                <span className="w-10 text-xs font-extrabold tracking-wide text-[var(--ps-text)]">
                  {meta.shortLabel}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!entry.closed}
                  aria-label={`${meta.fullLabel} ${entry.closed ? 'Closed' : 'Open'}`}
                  onClick={() => updateDay(dayKey, { closed: !entry.closed })}
                  className={`min-h-[36px] min-w-[74px] inline-flex items-center justify-center rounded-xl border px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                    entry.closed
                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      : 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {entry.closed ? 'Closed' : 'Open'}
                </button>
              </div>

              {entry.closed ? (
                <div className="flex-1 text-xs italic text-[var(--ps-text-muted)] sm:text-right">
                  Closed on {meta.fullLabel}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 flex-1 sm:max-w-[340px]">
                  <CustomSelect
                    label={`${meta.fullLabel} Opening Time`}
                    value={entry.open}
                    onChange={(nextOpen) => updateDay(dayKey, { open: nextOpen })}
                    options={DAYWISE_TIME_OPTIONS}
                    placeholder="Opens"
                    searchable
                    triggerClassName="!min-h-[40px] !py-1.5 !px-2.5 !text-xs !bg-[var(--ps-surface)]"
                  />
                  <CustomSelect
                    label={`${meta.fullLabel} Closing Time`}
                    value={entry.close}
                    onChange={(nextClose) => updateDay(dayKey, { close: nextClose })}
                    options={DAYWISE_TIME_OPTIONS}
                    placeholder="Closes"
                    searchable
                    triggerClassName="!min-h-[40px] !py-1.5 !px-2.5 !text-xs !bg-[var(--ps-surface)]"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default DaywiseHoursEditor;
