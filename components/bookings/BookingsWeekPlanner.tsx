'use client';

import React, { useMemo, useState } from 'react';
import {
  BedDouble,
  Bus,
  CalendarDays,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Ticket,
  Trophy,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import { addDaysToYmd, getTodayIstYmd } from '@/lib/bookings/client-helpers';
import {
  buildWeekYmds,
  computeItemDaySummary,
  type DayAvailabilitySummary,
  type DirectBookingRequest,
  type ResourceOccupancySlice,
  type UnifiedScheduleItem,
} from '@/components/bookings/bookings-schedule-types';

export interface BookingsWeekPlannerProps {
  items: UnifiedScheduleItem[];
  selectedDate: string;
  onChangeDate: (ymd: string) => void;
  onJumpToHourly: (ymd: string) => void;
  onDirectBook: (req: DirectBookingRequest) => void;
  occupancyByResource: Map<string, ResourceOccupancySlice[]>;
  nowIst: { ymd: string; hour: number };
}

function getKindIcon(kind: UnifiedScheduleItem['kind']) {
  switch (kind) {
    case 'turf':
      return <Trophy className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'stay':
      return <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'bus':
      return <Bus className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'vehicle':
      return <Car className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'table':
      return <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'event':
      return <Ticket className="h-3.5 w-3.5" aria-hidden="true" />;
    default:
      return <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

function getStatusClasses(status: DayAvailabilitySummary['status']): string {
  switch (status) {
    case 'open':
      return 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 hover:border-emerald-500 hover:bg-emerald-500/20 cursor-pointer';
    case 'limited':
      return 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300 hover:border-amber-500 hover:bg-amber-500/20 cursor-pointer';
    case 'full':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 cursor-not-allowed';
    case 'past':
      return 'border-[var(--ps-border)]/50 bg-[var(--ps-surface-alt)]/40 text-[var(--ps-text-muted)]/55 cursor-not-allowed';
    default:
      return 'border-[var(--ps-border)]/60 bg-[var(--ps-bg)]/60 text-[var(--ps-text-muted)]/65 cursor-not-allowed';
  }
}

function formatDayHeader(ymd: string): { dow: string; day: string; month: string } {
  const dt = new Date(`${ymd}T06:00:00+05:30`);
  return {
    dow: dt.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }),
    day: ymd.slice(8, 10),
    month: dt.toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' }),
  };
}

export function BookingsWeekPlanner({
  items,
  selectedDate,
  onChangeDate,
  onJumpToHourly,
  onDirectBook,
  occupancyByResource,
  nowIst,
}: BookingsWeekPlannerProps) {
  const todayYmd = useMemo(() => getTodayIstYmd(), []);
  const [tapAction, setTapAction] = useState<'book' | 'hourly'>('book');

  const weekYmds = useMemo(() => buildWeekYmds(selectedDate), [selectedDate]);
  const weekRangeLabel = useMemo(() => {
    const start = formatDayHeader(weekYmds[0]);
    const end = formatDayHeader(weekYmds[6]);
    return `${start.day} ${start.month} – ${end.day} ${end.month}`;
  }, [weekYmds]);

  const rows = useMemo(
    () =>
      items.map((item) => ({
        item,
        days: weekYmds.map((ymd) =>
          computeItemDaySummary(item, ymd, occupancyByResource, nowIst)
        ),
      })),
    [items, weekYmds, occupancyByResource, nowIst]
  );

  const handleCellClick = (
    item: UnifiedScheduleItem,
    summary: DayAvailabilitySummary
  ) => {
    if (summary.status === 'past' || summary.status === 'closed' || summary.status === 'full') {
      return;
    }
    if (tapAction === 'hourly') {
      onJumpToHourly(summary.ymd);
      return;
    }
    onDirectBook({
      item,
      dateYmd: summary.ymd,
      checkOutYmd: item.kind === 'stay' ? addDaysToYmd(summary.ymd, 1) : null,
      hour: summary.firstOpenHour,
      busSchedule:
        item.kind === 'bus'
          ? (item.busSchedules || []).find((s) => s.travel_date === summary.ymd) ||
            item.busSchedule ||
            null
          : null,
    });
  };

  return (
    <div className="space-y-3">
      {/* Week Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChangeDate(addDaysToYmd(selectedDate, -7))}
            aria-label="Previous week"
            className="inline-flex h-10 w-10 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="px-2 text-xs sm:text-sm font-black text-[var(--ps-text)]">
            {weekRangeLabel}
          </span>
          <button
            type="button"
            onClick={() => onChangeDate(addDaysToYmd(selectedDate, 7))}
            aria-label="Next week"
            className="inline-flex h-10 w-10 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onChangeDate(todayYmd)}
            className="ml-1 inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
          >
            This Week
          </button>
        </div>

        {/* Tap Behavior Toggle: Tap → Book vs Tap → Hourly */}
        <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5">
          <button
            type="button"
            onClick={() => setTapAction('book')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold transition-colors cursor-pointer ${
              tapAction === 'book'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            Tap to Book
          </button>
          <button
            type="button"
            onClick={() => setTapAction('hourly')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold transition-colors cursor-pointer ${
              tapAction === 'hourly'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Tap → Hourly
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center">
          <p className="text-sm font-black text-[var(--ps-text)]">
            No scheduled listings in this view
          </p>
        </div>
      ) : (
        <>
          {/* DESKTOP 7-DAY MATRIX */}
          <div className="hidden md:block rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden">
            <div className="overflow-x-auto overscroll-contain">
              <div className="min-w-[820px]">
                <div className="grid grid-cols-[240px_repeat(7,minmax(84px,1fr))] border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/80">
                  <div className="sticky left-0 z-10 flex items-center border-r border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3.5 py-2.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Listing ({rows.length})
                  </div>
                  {weekYmds.map((ymd) => {
                    const hdr = formatDayHeader(ymd);
                    const isToday = ymd === todayYmd;
                    const isSelected = ymd === selectedDate;
                    return (
                      <button
                        key={ymd}
                        type="button"
                        onClick={() => onChangeDate(ymd)}
                        className={`flex flex-col items-center justify-center border-r border-[var(--ps-border)]/50 px-2 py-2 text-center last:border-r-0 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--btn-primary-bg)]/10 text-[var(--ps-text)]'
                            : 'hover:bg-[var(--ps-surface)]'
                        }`}
                      >
                        <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          {hdr.dow}
                        </span>
                        <span
                          className={`mt-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-black ${
                            isToday
                              ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                              : 'text-[var(--ps-text)]'
                          }`}
                        >
                          {hdr.day}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="divide-y divide-[var(--ps-border)]">
                  {rows.map(({ item, days }) => (
                    <div
                      key={item.id}
                      className="grid grid-cols-[240px_repeat(7,minmax(84px,1fr))] items-stretch hover:bg-[var(--ps-surface-alt)]/30"
                    >
                      <div className="sticky left-0 z-10 flex flex-col justify-center border-r border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                            {getKindIcon(item.kind)}
                          </span>
                          <p className="truncate text-xs font-black text-[var(--ps-text)]">
                            {item.title}
                          </p>
                          {item.verified && (
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--ps-text-muted)]">
                          {item.locality} · {item.priceLabel}
                        </p>
                      </div>

                      {days.map((summary) => {
                        const clickable =
                          summary.status === 'open' || summary.status === 'limited';
                        return (
                          <div
                            key={summary.ymd}
                            className="flex items-center justify-center border-r border-[var(--ps-border)]/45 p-1.5 last:border-r-0"
                          >
                            <button
                              type="button"
                              disabled={!clickable}
                              onClick={() => handleCellClick(item, summary)}
                              className={`flex min-h-[48px] w-full flex-col items-center justify-center rounded-xl border px-1.5 py-1 text-center transition-colors ${getStatusClasses(
                                summary.status
                              )}`}
                            >
                              <span className="text-[11px] font-extrabold leading-tight">
                                {summary.badgeText}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* MOBILE COMPACT 7-DAY CARDS (<md) */}
          <div className="md:hidden space-y-2.5">
            {rows.map(({ item, days }) => (
              <article
                key={item.id}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                    {getKindIcon(item.kind)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-black text-[var(--ps-text)]">
                      {item.title}
                    </p>
                    <p className="truncate text-[11px] text-[var(--ps-text-muted)]">
                      {item.locality} · {item.priceLabel}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {days.map((summary) => {
                    const hdr = formatDayHeader(summary.ymd);
                    const clickable =
                      summary.status === 'open' || summary.status === 'limited';
                    return (
                      <button
                        key={summary.ymd}
                        type="button"
                        disabled={!clickable}
                        onClick={() => handleCellClick(item, summary)}
                        className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl border px-0.5 py-1 text-center transition-colors ${getStatusClasses(
                          summary.status
                        )}`}
                      >
                        <span className="text-[9px] font-bold uppercase opacity-80">
                          {hdr.dow.slice(0, 2)}
                        </span>
                        <span className="text-xs font-black leading-tight">
                          {hdr.day}
                        </span>
                        <span className="text-[8px] font-extrabold truncate max-w-full leading-tight">
                          {summary.status === 'open'
                            ? `${summary.openCount}`
                            : summary.status === 'limited'
                              ? 'Low'
                              : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export default BookingsWeekPlanner;
