'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { useModalLock } from '@/hooks/useModalLock';
import {
  addDaysToYmd,
  diffYmdDays,
  formatShortIstDate,
  getTodayIstYmd,
} from '@/lib/bookings/client-helpers';
import {
  buildMonthGrid,
  computeItemDaySummary,
  formatMonthTitle,
  formatShortRangeDates,
  type DayAvailabilitySummary,
  type ResourceOccupancySlice,
  type UnifiedScheduleItem,
} from '@/components/bookings/bookings-schedule-types';

export type BookingsDatePickerMode = 'single' | 'range' | 'venue_calendar';

export interface BookingsDatePickerModalProps {
  open: boolean;
  mode: BookingsDatePickerMode;
  selectedDate: string;
  checkOutDate?: string;
  venueItem?: UnifiedScheduleItem | null;
  venueResourceId?: string | null;
  occupancyByResource?: Map<string, ResourceOccupancySlice[]>;
  nowIst?: { ymd: string; hour: number };
  title?: string;
  zIndexClass?: string;
  onClose: () => void;
  onSelectDate: (ymd: string) => void;
  onSelectRange?: (checkInYmd: string, checkOutYmd: string) => void;
  onPickVenueDate?: (item: UnifiedScheduleItem, ymd: string, resourceId?: string | null) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function BookingsDatePickerModal({
  open,
  mode,
  selectedDate,
  checkOutDate,
  venueItem = null,
  venueResourceId = null,
  occupancyByResource,
  nowIst,
  title,
  zIndexClass = 'z-[98]',
  onClose,
  onSelectDate,
  onSelectRange,
  onPickVenueDate,
}: BookingsDatePickerModalProps) {
  useModalLock(open, onClose);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const todayYmd = useMemo(() => getTodayIstYmd(), []);
  const effectiveNow = useMemo(
    () => nowIst ?? { ymd: todayYmd, hour: 9 },
    [nowIst, todayYmd]
  );

  const [viewYear, setViewYear] = useState<number>(() => {
    const parts = (selectedDate || todayYmd).split('-').map(Number);
    return parts[0] || Number(todayYmd.slice(0, 4));
  });
  const [viewMonth0, setViewMonth0] = useState<number>(() => {
    const parts = (selectedDate || todayYmd).split('-').map(Number);
    return (parts[1] || Number(todayYmd.slice(5, 7))) - 1;
  });

  // Draft state for range mode
  const [draftCheckIn, setDraftCheckIn] = useState<string>(selectedDate);
  const [draftCheckOut, setDraftCheckOut] = useState<string>(
    checkOutDate && checkOutDate > selectedDate
      ? checkOutDate
      : addDaysToYmd(selectedDate, 1)
  );
  const [pickingEnd, setPickingEnd] = useState<boolean>(false);

  // Sync draft state when opening
  useEffect(() => {
    if (!open) return;
    const anchor = selectedDate || todayYmd;
    const parts = anchor.split('-').map(Number);
    if (parts[0] && parts[1]) {
      setViewYear(parts[0]);
      setViewMonth0(parts[1] - 1);
    }
    setDraftCheckIn(anchor);
    setDraftCheckOut(
      checkOutDate && checkOutDate > anchor ? checkOutDate : addDaysToYmd(anchor, 1)
    );
    setPickingEnd(false);
  }, [open, selectedDate, checkOutDate, todayYmd]);

  const gridCells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth0),
    [viewYear, viewMonth0]
  );

  const venueDayMap = useMemo(() => {
    const map = new Map<string, DayAvailabilitySummary>();
    if (mode !== 'venue_calendar' || !venueItem || !occupancyByResource) {
      return map;
    }
    for (const cell of gridCells) {
      if (cell.isPast) continue;
      map.set(
        cell.ymd,
        computeItemDaySummary(
          venueItem,
          cell.ymd,
          occupancyByResource,
          effectiveNow,
          venueResourceId
        )
      );
    }
    return map;
  }, [mode, venueItem, occupancyByResource, gridCells, effectiveNow, venueResourceId]);

  const goPrevMonth = () => {
    if (viewMonth0 === 0) {
      setViewYear((y) => y - 1);
      setViewMonth0(11);
    } else {
      setViewMonth0((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth0 === 11) {
      setViewYear((y) => y + 1);
      setViewMonth0(0);
    } else {
      setViewMonth0((m) => m + 1);
    }
  };

  const handleCellClick = (ymd: string, isPast: boolean) => {
    if (isPast) return;

    if (mode === 'single') {
      onSelectDate(ymd);
      onClose();
      return;
    }

    if (mode === 'range') {
      if (!pickingEnd || ymd <= draftCheckIn) {
        setDraftCheckIn(ymd);
        setDraftCheckOut(addDaysToYmd(ymd, 1));
        setPickingEnd(true);
      } else {
        setDraftCheckOut(ymd);
        setPickingEnd(false);
      }
      return;
    }

    if (mode === 'venue_calendar' && venueItem) {
      const summary = venueDayMap.get(ymd);
      if (summary && (summary.status === 'closed' || summary.status === 'full')) {
        return;
      }
      onSelectDate(ymd);
      if (onPickVenueDate) {
        onPickVenueDate(venueItem, ymd, venueResourceId);
      }
      onClose();
    }
  };

  const nights = diffYmdDays(draftCheckIn, draftCheckOut);

  const modalHeading =
    title ||
    (mode === 'range'
      ? 'Select Stay Dates'
      : mode === 'venue_calendar' && venueItem
      ? venueItem.title
      : 'Jump to Date');

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className={`fixed inset-0 ${zIndexClass} flex items-end justify-center sm:items-center sm:p-4`}
          role="dialog"
          aria-modal="true"
          aria-label={modalHeading}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/55 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-2xl sm:rounded-3xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-surface-alt)] text-[var(--ps-text)]">
                  <CalendarDays className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-black tracking-tight text-[var(--ps-text)]">
                    {modalHeading}
                  </h2>
                  <p className="truncate text-[11px] font-medium text-[var(--ps-text-muted)]">
                    {mode === 'range'
                      ? pickingEnd
                        ? 'Now tap your check-out date'
                        : `${formatShortRangeDates(draftCheckIn, draftCheckOut)} · ${nights} night${nights === 1 ? '' : 's'}`
                      : mode === 'venue_calendar'
                      ? 'Tap any open date to view & book'
                      : `Selected: ${formatShortIstDate(selectedDate)}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close calendar"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] transition hover:opacity-80"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3.5">
              {/* Month Navigator */}
              <div className="mb-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  aria-label="Previous month"
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] transition hover:border-[var(--ps-text)]/30"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-extrabold text-[var(--ps-text)]">
                    {formatMonthTitle(viewYear, viewMonth0)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const parts = todayYmd.split('-').map(Number);
                      setViewYear(parts[0]);
                      setViewMonth0(parts[1] - 1);
                      if (mode === 'single') {
                        onSelectDate(todayYmd);
                        onClose();
                      }
                    }}
                    className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-text)]/30"
                  >
                    Today
                  </button>
                </div>
                <button
                  type="button"
                  onClick={goNextMonth}
                  aria-label="Next month"
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] transition hover:border-[var(--ps-text)]/30"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {/* Weekday Headers */}
              <div className="mb-1.5 grid grid-cols-7 gap-1 text-center">
                {WEEKDAYS.map((wd) => (
                  <span
                    key={wd}
                    className="py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]"
                  >
                    {wd}
                  </span>
                ))}
              </div>

              {/* Calendar Grid */}
              <div className="grid grid-cols-7 gap-1">
                {gridCells.map((cell) => {
                  const venueSummary =
                    mode === 'venue_calendar' ? venueDayMap.get(cell.ymd) : undefined;
                  const isUnavailable =
                    cell.isPast ||
                    (mode === 'venue_calendar' &&
                      venueSummary &&
                      (venueSummary.status === 'closed' || venueSummary.status === 'full'));

                  const isSingleSelected =
                    (mode === 'single' || mode === 'venue_calendar') &&
                    cell.ymd === selectedDate;
                  const isRangeStart = mode === 'range' && cell.ymd === draftCheckIn;
                  const isRangeEnd = mode === 'range' && cell.ymd === draftCheckOut;
                  const isInRange =
                    mode === 'range' &&
                    cell.ymd > draftCheckIn &&
                    cell.ymd < draftCheckOut;

                  const isPrimary = isSingleSelected || isRangeStart || isRangeEnd;

                  return (
                    <button
                      key={cell.ymd}
                      type="button"
                      disabled={Boolean(isUnavailable)}
                      onClick={() => handleCellClick(cell.ymd, cell.isPast)}
                      className={`relative flex min-h-[46px] flex-col items-center justify-center rounded-xl border text-xs font-bold transition ${
                        !cell.inCurrentMonth ? 'opacity-35' : ''
                      } ${
                        isPrimary
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-sm'
                          : isInRange
                          ? 'border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/12 text-[var(--ps-text)]'
                          : isUnavailable
                          ? 'cursor-not-allowed border-transparent bg-[var(--ps-surface-alt)]/50 text-[var(--ps-text-muted)]/50'
                          : cell.isToday
                          ? 'border-[var(--ps-accent)]/55 bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                          : 'border-[var(--ps-border)]/70 bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35 hover:bg-[var(--ps-surface-alt)]'
                      }`}
                    >
                      <span
                        className={
                          venueSummary?.status === 'full' ? 'line-through opacity-60' : ''
                        }
                      >
                        {cell.dayNum}
                      </span>

                      {mode === 'venue_calendar' && !cell.isPast && venueSummary && (
                        <span className="mt-0.5 flex items-center gap-0.5 text-[9px] font-semibold leading-none">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isPrimary
                                ? 'bg-[var(--ps-accent-fg)]'
                                : venueSummary.status === 'open'
                                ? 'bg-emerald-500'
                                : venueSummary.status === 'limited'
                                ? 'bg-amber-500'
                                : venueSummary.status === 'full'
                                ? 'bg-rose-500'
                                : 'bg-[var(--ps-text-muted)]/40'
                            }`}
                          />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Compact legend only for venue calendar */}
              {mode === 'venue_calendar' && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-3 border-t border-[var(--ps-border)] pt-3 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    Open
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    Limited
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-rose-500" />
                    Full
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[var(--ps-text-muted)]/40" />
                    Off
                  </span>
                </div>
              )}
            </div>

            {/* Footer for Range Mode */}
            {mode === 'range' && (
              <div className="flex items-center justify-between gap-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Check-in → Check-out
                  </div>
                  <div className="truncate text-sm font-black text-[var(--ps-text)]">
                    {formatShortRangeDates(draftCheckIn, draftCheckOut)} ({nights}n)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectRange?.(draftCheckIn, draftCheckOut);
                    onClose();
                  }}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-sm transition hover:opacity-90"
                >
                  Apply Dates
                </button>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
