'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BedDouble,
  Bus,
  CalendarDays,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Phone,
  Ticket,
  Trophy,
  UtensilsCrossed,
} from 'lucide-react';
import {
  addDaysToYmd,
  diffYmdDays,
  formatShortIstDate,
  getTodayIstYmd,
} from '@/lib/bookings/client-helpers';
import {
  buildMonthGrid,
  computeItemDaySummary,
  computeStayNightlyAvailability,
  formatMonthTitle,
  type BookingsHubVertical,
  type DirectBookingRequest,
  type ResourceOccupancySlice,
  type UnifiedScheduleItem,
} from '@/components/bookings/bookings-schedule-types';

export interface BookingsMonthCalendarProps {
  items: UnifiedScheduleItem[];
  activeVertical: BookingsHubVertical;
  selectedDate: string;
  stayCheckOut: string;
  onSelectDate: (ymd: string) => void;
  onSelectStayRange: (checkInYmd: string, checkOutYmd: string) => void;
  onJumpToHourly: (ymd: string) => void;
  onDirectBook: (req: DirectBookingRequest) => void;
  occupancyByResource: Map<string, ResourceOccupancySlice[]>;
  nowIst: { ymd: string; hour: number };
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getKindIcon(kind: UnifiedScheduleItem['kind']) {
  switch (kind) {
    case 'turf':
      return <Trophy className="h-4 w-4" aria-hidden="true" />;
    case 'stay':
      return <BedDouble className="h-4 w-4" aria-hidden="true" />;
    case 'bus':
      return <Bus className="h-4 w-4" aria-hidden="true" />;
    case 'vehicle':
      return <Car className="h-4 w-4" aria-hidden="true" />;
    case 'table':
      return <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />;
    case 'event':
      return <Ticket className="h-4 w-4" aria-hidden="true" />;
    default:
      return <CalendarDays className="h-4 w-4" aria-hidden="true" />;
  }
}

export function BookingsMonthCalendar({
  items,
  activeVertical,
  selectedDate,
  stayCheckOut,
  onSelectDate,
  onSelectStayRange,
  onJumpToHourly,
  onDirectBook,
  occupancyByResource,
  nowIst,
}: BookingsMonthCalendarProps) {
  const todayYmd = useMemo(() => getTodayIstYmd(), []);
  const initialParts = selectedDate.split('-').map(Number);
  const [viewYear, setViewYear] = useState<number>(
    initialParts[0] || Number(todayYmd.slice(0, 4))
  );
  const [viewMonth0, setViewMonth0] = useState<number>(
    (initialParts[1] || Number(todayYmd.slice(5, 7))) - 1
  );
  const [pickingStayEnd, setPickingStayEnd] = useState<boolean>(false);

  const isStayRangeActive = activeVertical === 'stays';
  const effectiveCheckOut =
    stayCheckOut > selectedDate ? stayCheckOut : addDaysToYmd(selectedDate, 1);
  const nightsCount = diffYmdDays(selectedDate, effectiveCheckOut);

  const gridCells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth0),
    [viewYear, viewMonth0]
  );

  // Aggregate open-listing counts per day cell
  const dayStatsMap = useMemo(() => {
    const map = new Map<
      string,
      { openItems: number; limitedItems: number; allClosed: boolean }
    >();
    const sampleItems = items.slice(0, 45);
    for (const cell of gridCells) {
      if (cell.isPast) {
        map.set(cell.ymd, { openItems: 0, limitedItems: 0, allClosed: false });
        continue;
      }
      let openItems = 0;
      let limitedItems = 0;
      let closedCount = 0;
      for (const item of sampleItems) {
        const s = computeItemDaySummary(item, cell.ymd, occupancyByResource, nowIst);
        if (s.status === 'open') openItems += 1;
        else if (s.status === 'limited') limitedItems += 1;
        else if (s.status === 'closed') closedCount += 1;
      }
      map.set(cell.ymd, {
        openItems,
        limitedItems,
        allClosed: sampleItems.length > 0 && closedCount === sampleItems.length,
      });
    }
    return map;
  }, [gridCells, items, occupancyByResource, nowIst]);

  const selectedDayItems = useMemo(() => {
    return items
      .map((item) => {
        if (item.kind === 'stay') {
          const stayAvail = computeStayNightlyAvailability(
            item,
            selectedDate,
            effectiveCheckOut,
            occupancyByResource
          );
          return {
            item,
            summary: computeItemDaySummary(item, selectedDate, occupancyByResource, nowIst),
            stayAvail,
          };
        }
        return {
          item,
          summary: computeItemDaySummary(item, selectedDate, occupancyByResource, nowIst),
          stayAvail: null,
        };
      })
      .sort((a, b) => {
        const aOpen = a.summary.status === 'open' || a.summary.status === 'limited' ? 0 : 1;
        const bOpen = b.summary.status === 'open' || b.summary.status === 'limited' ? 0 : 1;
        if (aOpen !== bOpen) return aOpen - bOpen;
        return a.item.sortRank - b.item.sortRank;
      });
  }, [items, selectedDate, effectiveCheckOut, occupancyByResource, nowIst]);

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(viewYear, viewMonth0 + delta, 1));
    setViewYear(dt.getUTCFullYear());
    setViewMonth0(dt.getUTCMonth());
  };

  const handleTapDay = (ymd: string, isPast: boolean) => {
    if (isPast) return;
    if (isStayRangeActive) {
      if (!pickingStayEnd || ymd <= selectedDate) {
        onSelectStayRange(ymd, addDaysToYmd(ymd, 1));
        setPickingStayEnd(true);
      } else {
        onSelectStayRange(selectedDate, ymd);
        setPickingStayEnd(false);
      }
      return;
    }
    onSelectDate(ymd);
  };

  return (
    <div className="space-y-4">
      {/* Month Calendar Card */}
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="inline-flex h-10 w-10 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <h2 className="min-w-[140px] text-center text-sm sm:text-base font-black text-[var(--ps-text)]">
              {formatMonthTitle(viewYear, viewMonth0)}
            </h2>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="inline-flex h-10 w-10 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {isStayRangeActive && (
              <span className="rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-extrabold text-indigo-800 dark:text-indigo-300">
                {pickingStayEnd
                  ? `Check-in ${formatShortIstDate(selectedDate)} · Tap Check-Out`
                  : `${formatShortIstDate(selectedDate)} → ${formatShortIstDate(effectiveCheckOut)} (${nightsCount}n)`}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setViewYear(Number(todayYmd.slice(0, 4)));
                setViewMonth0(Number(todayYmd.slice(5, 7)) - 1);
                onSelectDate(todayYmd);
                setPickingStayEnd(false);
              }}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              Today
            </button>
          </div>
        </div>

        {/* 7-Column Weekday Headers */}
        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAY_LABELS.map((wd) => (
            <div
              key={wd}
              className={`py-1 text-[10px] font-extrabold uppercase tracking-wider ${
                wd === 'Sun'
                  ? 'text-rose-500 dark:text-rose-400'
                  : 'text-[var(--ps-text-muted)]'
              }`}
            >
              {wd}
            </div>
          ))}
        </div>

        {/* 7-Column Date Grid */}
        <div className="grid grid-cols-7 gap-1">
          {gridCells.map((cell) => {
            const stats = dayStatsMap.get(cell.ymd);
            const openTotal = (stats?.openItems || 0) + (stats?.limitedItems || 0);
            const isSelected = cell.ymd === selectedDate;
            const isCheckOut = isStayRangeActive && cell.ymd === effectiveCheckOut;
            const isInStayRange =
              isStayRangeActive &&
              cell.ymd > selectedDate &&
              cell.ymd < effectiveCheckOut;

            return (
              <button
                key={cell.ymd}
                type="button"
                disabled={cell.isPast}
                onClick={() => handleTapDay(cell.ymd, cell.isPast)}
                className={`relative flex min-h-[52px] sm:min-h-[60px] flex-col items-center justify-between rounded-xl border p-1.5 text-center transition-colors ${
                  cell.isPast
                    ? 'border-transparent bg-[var(--ps-surface-alt)]/35 text-[var(--ps-text-muted)]/40 cursor-not-allowed'
                    : isSelected || isCheckOut
                      ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] shadow-xs cursor-pointer'
                      : isInStayRange
                        ? 'border-indigo-500/35 bg-indigo-500/15 text-[var(--ps-text)] cursor-pointer'
                        : cell.inCurrentMonth
                          ? 'border-[var(--ps-border)]/70 bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer'
                          : 'border-transparent bg-[var(--ps-surface-alt)]/45 text-[var(--ps-text-muted)] cursor-pointer'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className={`text-xs font-black leading-none ${
                      cell.isSunday && !isSelected && !isCheckOut && !cell.isPast
                        ? 'text-rose-500 dark:text-rose-400'
                        : ''
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  {cell.isToday && !isSelected && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--ps-accent)]" />
                  )}
                </div>

                {/* Availability Dot Indicator */}
                {!cell.isPast && (
                  <div className="flex items-center gap-0.5">
                    {stats?.allClosed ? (
                      <span className="text-[8px] font-bold uppercase opacity-65">
                        Off
                      </span>
                    ) : openTotal > 0 ? (
                      <>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isSelected || isCheckOut
                              ? 'bg-[var(--btn-primary-fg)]'
                              : (stats?.openItems || 0) > 0
                                ? 'bg-emerald-500'
                                : 'bg-amber-500'
                          }`}
                        />
                        <span className="hidden sm:inline text-[9px] font-extrabold opacity-85">
                          {openTotal}
                        </span>
                      </>
                    ) : (
                      <span className="h-1 w-1 rounded-full bg-[var(--ps-text-muted)]/35" />
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Calendar Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2.5 text-[11px] text-[var(--ps-text-muted)]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Open Slots
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              Limited
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-bold text-rose-500">Sun</span>
              Weekly Off Cue
            </span>
          </div>
          <button
            type="button"
            onClick={() => onJumpToHourly(selectedDate)}
            className="inline-flex items-center gap-1 font-extrabold text-[var(--ps-accent)] hover:underline cursor-pointer"
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Open {formatShortIstDate(selectedDate)} Hourly Grid
          </button>
        </div>
      </div>

      {/* Filtered 1-Tap Booking List Below Calendar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
            {isStayRangeActive
              ? `Stays for ${formatShortIstDate(selectedDate)} → ${formatShortIstDate(effectiveCheckOut)} (${nightsCount} night${nightsCount === 1 ? '' : 's'})`
              : `Available on ${formatShortIstDate(selectedDate)} (${selectedDayItems.length})`}
          </h3>
        </div>

        {selectedDayItems.length === 0 ? (
          <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
            No listings available for this filter on {formatShortIstDate(selectedDate)}.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {selectedDayItems.map(({ item, summary, stayAvail }) => {
              const isOpen =
                summary.status === 'open' || summary.status === 'limited';
              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                        {getKindIcon(item.kind)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <p className="truncate text-sm font-black text-[var(--ps-text)]">
                            {item.title}
                          </p>
                          {item.verified && (
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                          {item.locality} · {item.priceLabel}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${
                        summary.status === 'open'
                          ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : summary.status === 'limited'
                            ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {summary.badgeText}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!item.entitled &&
                    (item.kind === 'turf' || item.kind === 'venue') ? (
                      <button
                        type="button"
                        onClick={() =>
                          onDirectBook({
                            item,
                            dateYmd: selectedDate,
                          })
                        }
                        className="inline-flex flex-1 min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-extrabold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        Call / Enquire
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!isOpen}
                        onClick={() =>
                          onDirectBook({
                            item,
                            dateYmd: selectedDate,
                            checkOutYmd:
                              item.kind === 'stay' ? effectiveCheckOut : null,
                            hour: summary.firstOpenHour,
                            busSchedule:
                              item.kind === 'bus'
                                ? (item.busSchedules || []).find(
                                    (s) => s.travel_date === selectedDate
                                  ) ||
                                  item.busSchedule ||
                                  null
                                : null,
                          })
                        }
                        className={`inline-flex flex-1 min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold transition-colors ${
                          isOpen
                            ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] hover:opacity-95 cursor-pointer'
                            : 'border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] cursor-not-allowed'
                        }`}
                      >
                        {item.kind === 'stay' && stayAvail
                          ? `Book ${nightsCount} Night${nightsCount === 1 ? '' : 's'}`
                          : item.primaryCtaLabel.replace(/\s*→$/, '')}
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}

                    <Link
                      href={item.primaryHref}
                      title="Open listing page"
                      className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default BookingsMonthCalendar;
