'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BedDouble,
  Bus,
  CalendarDays,
  Car,
  CheckCircle2,
  Compass,
  ExternalLink,
  MapPin,
  Navigation,
  Phone,
  Sparkles,
  Ticket,
  Trophy,
  UtensilsCrossed,
  View,
} from 'lucide-react';
import { addDaysToYmd, formatShortIstDate } from '@/lib/bookings/client-helpers';
import {
  TIMELINE_HOURS,
  computeItemHourlyCells,
  computeStayNightlyAvailability,
  formatHour12Short,
  formatHourCompact,
  type DirectBookingRequest,
  type HourlySlotCell,
  type ResourceOccupancySlice,
  type TimeWindowFilter,
  type UnifiedScheduleItem,
} from '@/components/bookings/bookings-schedule-types';

export interface BookingsHourlyTimelineProps {
  items: UnifiedScheduleItem[];
  selectedDate: string;
  stayCheckOut: string;
  timeWindow: TimeWindowFilter;
  occupancyByResource: Map<string, ResourceOccupancySlice[]>;
  nowIst: { ymd: string; hour: number; minute: number; decimalHour: number };
  onSelectSlot: (req: DirectBookingRequest) => void;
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

function getCellClass(cell: HourlySlotCell, inWindow: boolean): string {
  const dim = inWindow ? '' : 'opacity-45';
  switch (cell.status) {
    case 'available':
      return `${dim} border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 hover:border-emerald-500 hover:bg-emerald-500/20 cursor-pointer`;
    case 'limited':
      return `${dim} border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300 hover:border-amber-500 hover:bg-amber-500/20 cursor-pointer`;
    case 'departure':
      return `${dim} border-sky-500/40 bg-sky-500/12 text-sky-800 dark:text-sky-300 hover:border-sky-500 hover:bg-sky-500/20 cursor-pointer`;
    case 'event':
      return `${dim} border-violet-500/40 bg-violet-500/12 text-violet-800 dark:text-violet-300 hover:border-violet-500 hover:bg-violet-500/20 cursor-pointer`;
    case 'booked':
      return `${dim} border-[var(--ps-border)] bg-[repeating-linear-gradient(-45deg,var(--ps-surface-alt),var(--ps-surface-alt)_4px,transparent_4px,transparent_8px)] text-[var(--ps-text-muted)] cursor-not-allowed`;
    case 'past':
      return `${dim} border-[var(--ps-border)]/50 bg-[var(--ps-surface-alt)]/40 text-[var(--ps-text-muted)]/60 cursor-not-allowed`;
    default:
      return `${dim} border-[var(--ps-border)]/45 bg-[var(--ps-bg)]/60 text-[var(--ps-text-muted)]/55 cursor-not-allowed`;
  }
}

function isCellClickable(cell: HourlySlotCell): boolean {
  return (
    cell.status === 'available' ||
    cell.status === 'limited' ||
    cell.status === 'departure' ||
    cell.status === 'event'
  );
}

export function BookingsHourlyTimeline({
  items,
  selectedDate,
  stayCheckOut,
  timeWindow,
  occupancyByResource,
  nowIst,
  onSelectSlot,
}: BookingsHourlyTimelineProps) {
  const effectiveCheckOut =
    stayCheckOut > selectedDate ? stayCheckOut : addDaysToYmd(selectedDate, 1);

  const visibleHours = useMemo(() => {
    if (timeWindow.band === 'all') return TIMELINE_HOURS;
    return TIMELINE_HOURS.filter(
      (h) => h >= timeWindow.startHour && h <= timeWindow.endHour
    );
  }, [timeWindow]);

  const activeHours = visibleHours.length > 0 ? visibleHours : TIMELINE_HOURS;

  const showNowLine =
    selectedDate === nowIst.ymd &&
    nowIst.decimalHour >= activeHours[0] &&
    nowIst.decimalHour <= activeHours[activeHours.length - 1] + 1;

  const nowPercent = useMemo(() => {
    if (!showNowLine) return 0;
    const minH = activeHours[0];
    const span = Math.max(1, activeHours.length);
    return Math.max(0, Math.min(100, ((nowIst.decimalHour - minH) / span) * 100));
  }, [showNowLine, activeHours, nowIst.decimalHour]);

  const rows = useMemo(
    () =>
      items.map((item) => {
        if (item.kind === 'stay') {
          return {
            item,
            stayAvail: computeStayNightlyAvailability(
              item,
              selectedDate,
              effectiveCheckOut,
              occupancyByResource
            ),
            cells: [] as HourlySlotCell[],
          };
        }
        return {
          item,
          stayAvail: null,
          cells: computeItemHourlyCells(
            item,
            selectedDate,
            occupancyByResource,
            nowIst
          ),
        };
      }),
    [items, selectedDate, effectiveCheckOut, occupancyByResource, nowIst]
  );

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-2">
        <p className="text-sm font-black text-[var(--ps-text)]">
          No open slots match your filters
        </p>
        <p className="text-xs text-[var(--ps-text-muted)]">
          Try switching the date, clearing the clock window, or choosing All verticals.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--ps-text-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/75" />
            Available (Tap to Book)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-500/80" />
            Limited
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sky-500/80" />
            Departure
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-[var(--ps-border)] bg-[repeating-linear-gradient(-45deg,var(--ps-surface-alt),var(--ps-surface-alt)_3px,transparent_3px,transparent_6px)]" />
            Booked / Off
          </span>
        </div>
        <span className="font-semibold text-[var(--ps-text)]">
          {formatShortIstDate(selectedDate)}
        </span>
      </div>

      {/* DESKTOP TIMELINE MATRIX (md+) */}
      <div className="hidden md:block rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden">
        <div className="overflow-x-auto overscroll-contain">
          <div
            className="min-w-[820px]"
            style={{
              width: `${Math.max(820, 260 + activeHours.length * 64)}px`,
            }}
          >
            {/* Axis Header */}
            <div className="flex border-b border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/80">
              <div className="sticky left-0 z-20 flex w-[260px] shrink-0 items-center justify-between border-r border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3.5 py-2.5">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Venue / Ride / Stay ({rows.length})
                </span>
              </div>
              <div className="relative flex flex-1">
                {activeHours.map((hour) => (
                  <div
                    key={hour}
                    className="flex-1 min-w-[60px] border-r border-[var(--ps-border)]/50 px-1 py-2.5 text-center text-[11px] font-extrabold text-[var(--ps-text-muted)] last:border-r-0"
                  >
                    {formatHour12Short(hour)}
                  </div>
                ))}
                {showNowLine && (
                  <div
                    style={{ left: `${nowPercent}%` }}
                    className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-rose-500"
                  >
                    <span className="absolute -top-0.5 -translate-x-1/2 rounded bg-rose-500 px-1 py-0.5 text-[9px] font-black uppercase text-white shadow-xs">
                      Now
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Listing Rows */}
            <div className="divide-y divide-[var(--ps-border)]">
              {rows.map(({ item, stayAvail, cells }) => {
                const cellByHour = new Map(cells.map((c) => [c.hour, c]));
                return (
                  <div
                    key={item.id}
                    className="flex items-stretch hover:bg-[var(--ps-surface-alt)]/35 transition-colors"
                  >
                    {/* Sticky Left Identity Column */}
                    <div className="sticky left-0 z-10 flex w-[260px] shrink-0 flex-col justify-between gap-1.5 border-r border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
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

                      <div className="flex items-center gap-1">
                        {item.mapFocusHref && (
                          <Link
                            href={item.mapFocusHref}
                            title="View on Map"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 text-[10px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                          >
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            Map
                          </Link>
                        )}
                        {item.hasVirtualTour && item.virtualTourHref && (
                          <Link
                            href={item.virtualTourHref}
                            title="360° Virtual Tour"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 text-[10px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                          >
                            <View className="h-3 w-3" aria-hidden="true" />
                            360°
                          </Link>
                        )}
                        {item.pickNDropHref && (
                          <Link
                            href={item.pickNDropHref}
                            title="Book Pick N Drop Ride"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 text-[10px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                          >
                            <Navigation className="h-3 w-3" aria-hidden="true" />
                            Ride
                          </Link>
                        )}
                        <Link
                          href={item.primaryHref}
                          title="Open Full Page"
                          className="ml-auto inline-flex h-7 items-center gap-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 text-[10px] font-bold text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>

                    {/* Right Timeline Cells OR Full-Day Nightly Stay Bar */}
                    <div className="relative flex flex-1 items-center p-1.5">
                      {showNowLine && (
                        <div
                          style={{ left: `${nowPercent}%` }}
                          className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-rose-500/70"
                        />
                      )}

                      {item.kind === 'stay' && stayAvail ? (
                        <button
                          type="button"
                          onClick={() =>
                            onSelectSlot({
                              item,
                              dateYmd: selectedDate,
                              checkOutYmd: effectiveCheckOut,
                            })
                          }
                          className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2 text-left transition-colors cursor-pointer ${
                            stayAvail.isAvailable
                              ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-900 dark:text-indigo-200 hover:border-indigo-500 hover:bg-indigo-500/18'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <BedDouble className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span className="truncate text-xs font-extrabold">
                              Nightly Stay · {formatShortIstDate(selectedDate)} →{' '}
                              {formatShortIstDate(effectiveCheckOut)}
                            </span>
                            <span className="rounded-md bg-[var(--ps-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)] border border-[var(--ps-border)]">
                              {stayAvail.isClosed
                                ? 'Closed'
                                : stayAvail.remainingRooms > 0
                                  ? `${stayAvail.remainingRooms} room${stayAvail.remainingRooms === 1 ? '' : 's'} left`
                                  : 'Sold Out'}
                            </span>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--btn-primary-bg)] px-3 py-1.5 text-[11px] font-extrabold text-[var(--btn-primary-fg)]">
                            {stayAvail.ratePerNight
                              ? `₹${Math.round(stayAvail.ratePerNight).toLocaleString('en-IN')}/night`
                              : 'Book Stay'}
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </span>
                        </button>
                      ) : !item.entitled &&
                        (item.kind === 'turf' || item.kind === 'venue') ? (
                        <button
                          type="button"
                          onClick={() =>
                            onSelectSlot({
                              item,
                              dateYmd: selectedDate,
                            })
                          }
                          className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 px-3.5 py-2 text-left hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                            Direct booking not active yet — tap to call or enquire about slots
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1.5 text-[11px] font-extrabold text-[var(--ps-text)]">
                            <Phone className="h-3 w-3" aria-hidden="true" />
                            Call / Enquire
                          </span>
                        </button>
                      ) : (
                        <div className="flex flex-1 gap-1">
                          {activeHours.map((hour) => {
                            const cell = cellByHour.get(hour) || {
                              hour,
                              status: 'closed' as const,
                              rateInr: null,
                              remainingUnits: null,
                              label: '—',
                              isPeak: false,
                            };
                            const clickable = isCellClickable(cell);
                            const inWin =
                              timeWindow.band === 'all' ||
                              (hour >= timeWindow.startHour &&
                                hour <= timeWindow.endHour);

                            return (
                              <button
                                key={hour}
                                type="button"
                                disabled={!clickable}
                                onClick={() => {
                                  if (!clickable) return;
                                  onSelectSlot({
                                    item,
                                    dateYmd: selectedDate,
                                    hour,
                                    resourceId: cell.resourceId || null,
                                    busSchedule: cell.busSchedule || null,
                                  });
                                }}
                                title={`${item.title} · ${formatHour12Short(hour)} · ${cell.label}`}
                                className={`flex-1 min-w-[56px] min-h-[48px] rounded-lg border px-1 py-1 flex flex-col items-center justify-center text-center transition-colors ${getCellClass(
                                  cell,
                                  inWin
                                )}`}
                              >
                                <span className="text-[10px] font-extrabold leading-tight truncate max-w-full">
                                  {cell.label}
                                </span>
                                {cell.isPeak && clickable && (
                                  <span className="text-[8px] font-bold uppercase tracking-wide opacity-80">
                                    Peak
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* MOBILE STACKED TIMELINE CARDS (<md) */}
      <div className="md:hidden space-y-2.5">
        {rows.map(({ item, stayAvail, cells }) => {
          const filteredCells = cells.filter((c) => activeHours.includes(c.hour));
          const openCount = filteredCells.filter(isCellClickable).length;

          return (
            <article
              key={item.id}
              className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 space-y-2.5"
            >
              {/* Top Identity Row */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
                    {getKindIcon(item.kind)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <h3 className="truncate text-sm font-black text-[var(--ps-text)]">
                        {item.title}
                      </h3>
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
                <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-text)]">
                  {item.kind === 'stay'
                    ? stayAvail?.remainingRooms
                      ? `${stayAvail.remainingRooms} rm`
                      : 'Stay'
                    : `${openCount} open`}
                </span>
              </div>

              {/* Mobile Slot Strip or Stay Nightly Bar */}
              {item.kind === 'stay' && stayAvail ? (
                <button
                  type="button"
                  onClick={() =>
                    onSelectSlot({
                      item,
                      dateYmd: selectedDate,
                      checkOutYmd: effectiveCheckOut,
                    })
                  }
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 py-2 text-left text-indigo-900 dark:text-indigo-200 cursor-pointer"
                >
                  <span className="text-xs font-extrabold truncate">
                    {formatShortIstDate(selectedDate)} →{' '}
                    {formatShortIstDate(effectiveCheckOut)}
                  </span>
                  <span className="shrink-0 rounded-lg bg-[var(--btn-primary-bg)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--btn-primary-fg)]">
                    Book Room →
                  </span>
                </button>
              ) : !item.entitled &&
                (item.kind === 'turf' || item.kind === 'venue') ? (
                <button
                  type="button"
                  onClick={() => onSelectSlot({ item, dateYmd: selectedDate })}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-3 py-2 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                >
                  <span>Direct phone enquiry</span>
                  <span className="inline-flex items-center gap-1 text-[var(--ps-accent)] font-extrabold">
                    <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                    Call / Enquire
                  </span>
                </button>
              ) : (
                <div className="flex gap-1.5 overflow-x-auto overscroll-contain pb-1 no-scrollbar">
                  {filteredCells.map((cell) => {
                    const clickable = isCellClickable(cell);
                    const isNowHour =
                      selectedDate === nowIst.ymd && cell.hour === nowIst.hour;
                    return (
                      <button
                        key={cell.hour}
                        type="button"
                        disabled={!clickable}
                        onClick={() => {
                          if (!clickable) return;
                          onSelectSlot({
                            item,
                            dateYmd: selectedDate,
                            hour: cell.hour,
                            resourceId: cell.resourceId || null,
                            busSchedule: cell.busSchedule || null,
                          });
                        }}
                        className={`relative shrink-0 min-w-[66px] min-h-[46px] rounded-xl border px-2 py-1.5 flex flex-col items-center justify-center text-center transition-colors ${getCellClass(
                          cell,
                          true
                        )} ${isNowHour ? 'ring-2 ring-rose-500/70' : ''}`}
                      >
                        <span className="text-[10px] font-extrabold leading-tight">
                          {formatHourCompact(cell.hour)}
                        </span>
                        <span className="text-[10px] font-bold leading-tight truncate max-w-[60px]">
                          {cell.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Compact Quick Links Footer */}
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--ps-border)]/70 pt-2">
                {item.mapFocusHref && (
                  <Link
                    href={item.mapFocusHref}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-text-muted)]"
                  >
                    <Compass className="h-3 w-3" aria-hidden="true" />
                    Map
                  </Link>
                )}
                {item.hasVirtualTour && item.virtualTourHref && (
                  <Link
                    href={item.virtualTourHref}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-text-muted)]"
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    360°
                  </Link>
                )}
                {item.pickNDropHref && (
                  <Link
                    href={item.pickNDropHref}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-text-muted)]"
                  >
                    <Navigation className="h-3 w-3" aria-hidden="true" />
                    Ride
                  </Link>
                )}
                <Link
                  href={item.primaryHref}
                  className="ml-auto inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-text)]"
                >
                  Details
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export default BookingsHourlyTimeline;
