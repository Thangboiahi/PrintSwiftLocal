'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Clock, RotateCcw, Sun, Sunrise, Sunset, Moon, X } from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import {
  CLOCK_BAND_PRESETS,
  TIMELINE_HOURS,
  formatHour12Short,
  formatHourCompact,
  formatTimeWindowChip,
  type ClockTimeBand,
  type TimeWindowFilter,
} from '@/components/bookings/bookings-schedule-types';

export interface BookingsClockFilterPopoverProps {
  value: TimeWindowFilter;
  onChange: (next: TimeWindowFilter) => void;
  /** Map of hour (6..23) -> number of listings with open slots at that hour */
  openCountsByHour: Map<number, number>;
  className?: string;
}

const DIAL_RADIUS = 72;
const DIAL_CENTER = 96;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function getBandIcon(band: Exclude<ClockTimeBand, 'custom'>) {
  switch (band) {
    case 'morning':
      return <Sunrise className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'afternoon':
      return <Sun className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'evening':
      return <Sunset className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'night':
      return <Moon className="h-3.5 w-3.5" aria-hidden="true" />;
    default:
      return <Clock className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

export function BookingsClockFilterPopover({
  value,
  onChange,
  openCountsByHour,
  className = '',
}: BookingsClockFilterPopoverProps) {
  const isHydrated = useHydrated();
  const [isOpen, setIsOpen] = useState(false);
  const [meridiem, setMeridiem] = useState<'AM' | 'PM'>(
    value.startHour >= 12 ? 'PM' : 'AM'
  );
  const [rangeAnchor, setRangeAnchor] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useModalLock(isOpen, () => setIsOpen(false));

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const activeChipLabel = useMemo(() => formatTimeWindowChip(value), [value]);
  const isFiltered = value.band !== 'all';

  // 12 radial positions for the current AM/PM dial
  const dialHours = useMemo(() => {
    if (meridiem === 'AM') {
      // Show 6 AM..11 AM active on dial, other AM hours muted
      return [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((face, idx) => {
        const hour24 = face === 12 ? 0 : face;
        const angle = idx * 30;
        const enabled = hour24 >= 6 && hour24 <= 11;
        return { face, hour24, angle, enabled };
      });
    }
    // PM: 12 PM .. 11 PM (all bookable hours 12..23)
    return [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((face, idx) => {
      const hour24 = face === 12 ? 12 : face + 12;
      const angle = idx * 30;
      const enabled = hour24 >= 12 && hour24 <= 23;
      return { face, hour24, angle, enabled };
    });
  }, [meridiem]);

  const handleSelectBand = (
    band: Exclude<ClockTimeBand, 'custom'>,
    startHour: number,
    endHour: number
  ) => {
    setRangeAnchor(null);
    onChange({ band, startHour, endHour });
    if (startHour >= 12) setMeridiem('PM');
    else setMeridiem('AM');
  };

  const handleSelectHour = (hour24: number) => {
    if (rangeAnchor === null || value.band !== 'custom') {
      setRangeAnchor(hour24);
      onChange({ band: 'custom', startHour: hour24, endHour: hour24 });
      return;
    }
    const low = Math.min(rangeAnchor, hour24);
    const high = Math.max(rangeAnchor, hour24);
    setRangeAnchor(null);
    onChange({ band: 'custom', startHour: low, endHour: high });
  };

  const handleReset = () => {
    setRangeAnchor(null);
    onChange({ band: 'all', startHour: 6, endHour: 23 });
  };

  const selectedHandAngle = useMemo(() => {
    const targetHour = value.startHour;
    const match = dialHours.find((d) => d.hour24 === targetHour);
    return match ? match.angle : null;
  }, [dialHours, value.startHour]);

  const panelBody = (
    <div className="space-y-3.5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-black text-[var(--ps-text)]">
            <Clock className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
            <span>Time Window &amp; Clock Filter</span>
          </div>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            {rangeAnchor !== null
              ? `Starting at ${formatHour12Short(rangeAnchor)} — tap a 2nd hour to set range`
              : 'Pick a quick band or tap any hour on the clock dial'}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {isFiltered && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Close clock filter"
            className="inline-flex h-10 w-10 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Quick Time Bands */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
        {CLOCK_BAND_PRESETS.map((preset) => {
          const active = value.band === preset.band;
          return (
            <button
              key={preset.band}
              type="button"
              onClick={() =>
                handleSelectBand(preset.band, preset.startHour, preset.endHour)
              }
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                active
                  ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
              }`}
            >
              {getBandIcon(preset.band)}
              <span className="truncate">{preset.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Interactive Radial Clock Dial + AM/PM Switcher */}
      <div className="flex flex-col sm:flex-row items-center gap-4 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 p-3.5">
        <div className="flex flex-col items-center gap-2 shrink-0">
          {/* AM / PM toggle */}
          <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
            {(['AM', 'PM'] as const).map((period) => {
              const active = meridiem === period;
              return (
                <button
                  key={period}
                  type="button"
                  onClick={() => setMeridiem(period)}
                  className={`min-h-[36px] rounded-lg px-3.5 text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {period}
                </button>
              );
            })}
          </div>

          {/* Radial 12-hour Clock Face */}
          <div className="relative h-48 w-48 select-none">
            <svg
              viewBox="0 0 192 192"
              className="h-full w-full"
              aria-hidden="true"
            >
              <circle
                cx={DIAL_CENTER}
                cy={DIAL_CENTER}
                r={88}
                className="fill-[var(--ps-surface)] stroke-[var(--ps-border)]"
                strokeWidth="1.5"
              />
              {selectedHandAngle !== null && (
                <>
                  <line
                    x1={DIAL_CENTER}
                    y1={DIAL_CENTER}
                    x2={
                      polarToCartesian(
                        DIAL_CENTER,
                        DIAL_CENTER,
                        DIAL_RADIUS - 16,
                        selectedHandAngle
                      ).x
                    }
                    y2={
                      polarToCartesian(
                        DIAL_CENTER,
                        DIAL_CENTER,
                        DIAL_RADIUS - 16,
                        selectedHandAngle
                      ).y
                    }
                    className="stroke-[var(--ps-accent)]"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <circle
                    cx={DIAL_CENTER}
                    cy={DIAL_CENTER}
                    r={4}
                    className="fill-[var(--ps-accent)]"
                  />
                </>
              )}
              {selectedHandAngle === null && (
                <circle
                  cx={DIAL_CENTER}
                  cy={DIAL_CENTER}
                  r={3}
                  className="fill-[var(--ps-border)]"
                />
              )}
            </svg>

            {dialHours.map(({ face, hour24, angle, enabled }) => {
              const pt = polarToCartesian(DIAL_CENTER, DIAL_CENTER, DIAL_RADIUS, angle);
              const inSelection =
                value.band !== 'all' &&
                hour24 >= value.startHour &&
                hour24 <= value.endHour;
              const openCount = openCountsByHour.get(hour24) || 0;
              return (
                <button
                  key={`${meridiem}-${face}`}
                  type="button"
                  disabled={!enabled}
                  onClick={() => handleSelectHour(hour24)}
                  style={{
                    left: `${(pt.x / 192) * 100}%`,
                    top: `${(pt.y / 192) * 100}%`,
                  }}
                  title={
                    enabled
                      ? `${formatHour12Short(hour24)} · ${openCount} open`
                      : 'Outside 6 AM–11 PM schedule window'
                  }
                  className={`absolute -translate-x-1/2 -translate-y-1/2 flex h-9 w-9 flex-col items-center justify-center rounded-full text-[11px] font-extrabold transition-all ${
                    !enabled
                      ? 'text-[var(--ps-text-muted)]/30 cursor-not-allowed'
                      : inSelection
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-sm scale-105 cursor-pointer'
                        : 'bg-[var(--ps-bg)] text-[var(--ps-text)] border border-[var(--ps-border)] hover:border-[var(--ps-accent)] cursor-pointer'
                  }`}
                >
                  <span className="leading-none">{face}</span>
                  {enabled && openCount > 0 && (
                    <span
                      className={`mt-0.5 h-1 w-1 rounded-full ${
                        inSelection ? 'bg-[var(--btn-primary-fg)]' : 'bg-emerald-500'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* 6 AM – 11 PM Hour Scrubber with live open-slot counts */}
        <div className="w-full min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold text-[var(--ps-text-muted)]">
            <span>Quick Hour Scrubber (6 AM – 11 PM)</span>
            <span className="text-[var(--ps-text)] font-extrabold">
              {activeChipLabel}
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            {TIMELINE_HOURS.map((hour) => {
              const count = openCountsByHour.get(hour) || 0;
              const inRange =
                value.band !== 'all' &&
                hour >= value.startHour &&
                hour <= value.endHour;
              return (
                <button
                  key={hour}
                  type="button"
                  onClick={() => handleSelectHour(hour)}
                  className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-1.5 py-1 text-center transition-colors cursor-pointer ${
                    inRange
                      ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                      : count > 0
                        ? 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                        : 'border-[var(--ps-border)]/70 bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  <span className="text-[11px] font-extrabold leading-tight">
                    {formatHourCompact(hour)}
                  </span>
                  <span
                    className={`text-[9px] font-bold leading-tight ${
                      inRange
                        ? 'text-[var(--btn-primary-fg)]/85'
                        : count > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[var(--ps-text-muted)]/70'
                    }`}
                  >
                    {count > 0 ? `${count} open` : '—'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Apply Footer */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-[var(--ps-text-muted)]">
          Showing listings with open slots in{' '}
          <strong className="text-[var(--ps-text)]">{activeChipLabel}</strong>
        </span>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95 cursor-pointer"
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          Apply
        </button>
      </div>
    </div>
  );

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-testid="bookings-clock-filter-trigger"
        className={`inline-flex h-11 min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
          isFiltered
            ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
        }`}
      >
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{activeChipLabel}</span>
      </button>

      {isHydrated &&
        createPortal(
          <AnimatePresence>
            {isOpen && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Time Window and Clock Filter"
                className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden overscroll-none"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setIsOpen(false)}
                  className="fixed inset-0 bg-black/55 backdrop-blur-xs touch-none"
                />
                <motion.div
                  initial={{ opacity: 0, y: 24, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 24, scale: 0.98 }}
                  transition={{ duration: 0.16 }}
                  onClick={(e) => e.stopPropagation()}
                  className="relative z-10 w-full max-w-2xl max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-2xl"
                >
                  {panelBody}
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}

export default BookingsClockFilterPopover;
