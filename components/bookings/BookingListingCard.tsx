'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Armchair,
  ArrowRight,
  BedDouble,
  Bookmark,
  Building2,
  Bus,
  CalendarDays,
  Car,
  CheckCircle2,
  ChevronRight,
  Clock,
  MapPin,
  Navigation,
  Package,
  Phone,
  Sparkles,
  Star,
  Ticket,
  Trophy,
  UtensilsCrossed,
  View,
} from 'lucide-react';
import { ShareButton } from '@/components/ui/ShareButton';
import { SlotRangePicker } from '@/components/bookings/SlotRangePicker';
import {
  addDaysToYmd,
  diffYmdDays,
  formatShortIstDate,
} from '@/lib/bookings/client-helpers';
import { formatClockTime12h } from '@/lib/bookings/bus-types';
import {
  computeHallPeriodSlots,
  computeItemHourlyCells,
  computeStayNightlyAvailability,
  computeTableHalfHourSlots,
  extractNormalizedDeskSeats,
  findNextOpenOpportunity,
  formatCompactInr,
  formatShortRangeDates,
  type BookingCapabilityUnit,
  type DirectBookingRequest,
  type HallDurationFilter,
  type ResourceOccupancySlice,
  type TableMealBand,
  type TimeWindowFilter,
  type UnifiedScheduleItem,
} from '@/components/bookings/bookings-schedule-types';

export interface BookingListingCardProps {
  item: UnifiedScheduleItem;
  selectedDate: string;
  stayCheckOut: string;
  guestsCount: number;
  timeWindow: TimeWindowFilter;
  hallDuration: HallDurationFilter;
  tableMealBand: TableMealBand;
  tableCustomHour: number | null;
  occupancyByResource: Map<string, ResourceOccupancySlice[]>;
  nowIst: { ymd: string; hour: number; minute: number };
  isSaved: boolean;
  onToggleSave: (item: UnifiedScheduleItem) => void;
  onDirectBook: (req: DirectBookingRequest) => void;
  onJumpToDate: (ymd: string) => void;
  onOpenVenueCalendar: (item: UnifiedScheduleItem, resourceId?: string | null) => void;
}

const UNIT_PILL_LABELS: Record<BookingCapabilityUnit, string> = {
  hourly: 'Hourly',
  half_day: 'Half-Day',
  full_day: 'Full Day',
  nightly: 'Nightly',
  monthly: 'Monthly',
  seat: 'Seat',
  table_slot: 'Table',
  ticket: 'Ticket',
};

function getVerticalIcon(kind: UnifiedScheduleItem['kind']) {
  switch (kind) {
    case 'turf':
      return <Trophy className="h-4 w-4" aria-hidden="true" />;
    case 'stay':
      return <BedDouble className="h-4 w-4" aria-hidden="true" />;
    case 'bus':
      return <Bus className="h-4 w-4" aria-hidden="true" />;
    case 'vehicle':
      return <Car className="h-4 w-4" aria-hidden="true" />;
    case 'hall':
      return <Building2 className="h-4 w-4" aria-hidden="true" />;
    case 'table':
      return <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />;
    case 'event':
      return <Ticket className="h-4 w-4" aria-hidden="true" />;
  }
}

export function BookingListingCard({
  item,
  selectedDate,
  stayCheckOut,
  guestsCount,
  timeWindow,
  hallDuration,
  tableMealBand,
  tableCustomHour,
  occupancyByResource,
  nowIst,
  isSaved,
  onToggleSave,
  onDirectBook,
  onJumpToDate,
  onOpenVenueCalendar,
}: BookingListingCardProps) {
  const activeResources = useMemo(
    () => item.resources.filter((r) => r.is_active !== false),
    [item.resources]
  );

  const [selectedResourceId, setSelectedResourceId] = useState<string | null>(
    activeResources.length >= 2 ? activeResources[0].id : null
  );

  // Determine switchable period units for hybrid listings or hybrid courts (v40x)
  const switchableUnits = useMemo(() => {
    const selectedRes =
      (selectedResourceId
        ? activeResources.find((r) => r.id === selectedResourceId)
        : activeResources[0]) || null;
    const resUnits = Array.isArray(selectedRes?.allowed_booking_units)
      ? (selectedRes!.allowed_booking_units as BookingCapabilityUnit[]).filter(
          (u) => u === 'hourly' || u === 'half_day' || u === 'full_day'
        )
      : [];
    const uniq = Array.from(new Set([...item.bookingUnits, ...resUnits]));
    return uniq.length >= 2 ? uniq : [];
  }, [item.bookingUnits, activeResources, selectedResourceId]);

  const [selectedUnit, setSelectedUnit] = useState<BookingCapabilityUnit>(
    item.bookingUnits[0] || 'hourly'
  );

  const activeResource = useMemo(() => {
    if (!selectedResourceId) return activeResources[0] || null;
    return activeResources.find((r) => r.id === selectedResourceId) || activeResources[0] || null;
  }, [activeResources, selectedResourceId]);

  // If the user switched to a specific resource, infer its unit when applicable
  const effectiveUnit: BookingCapabilityUnit = useMemo(() => {
    if (switchableUnits.length >= 2) {
      return selectedUnit;
    }
    if (activeResource) {
      const u = activeResource.booking_unit;
      if (u === 'nightly') return 'nightly';
      if (u === 'half_day') return 'half_day';
      if (u === 'full_day') return 'full_day';
      if (u === 'hourly' || u === 'slot') return 'hourly';
    }
    return item.bookingUnits[0] || 'hourly';
  }, [switchableUnits.length, selectedUnit, activeResource, item.bookingUnits]);

  const showVenueCalendarIcon =
    item.kind === 'turf' ||
    item.kind === 'hall' ||
    item.kind === 'stay' ||
    (item.kind === 'vehicle' && item.travelMode === 'charter');

  const safeCheckOut =
    stayCheckOut > selectedDate ? stayCheckOut : addDaysToYmd(selectedDate, 1);
  const nights = diffYmdDays(selectedDate, safeCheckOut);

  const [selectedHours, setSelectedHours] = useState<number[]>([]);

  useEffect(() => {
    setSelectedHours([]);
  }, [selectedDate, selectedResourceId, effectiveUnit]);

  const parsedDeskSeats = useMemo(
    () => extractNormalizedDeskSeats(activeResource?.seat_matrix_json),
    [activeResource]
  );
  const hasNumberedSeats = parsedDeskSeats.seats.length > 0;
  const monthlyPassInr =
    activeResource?.recurrence_pass_rules?.monthly_pass_inr ??
    activeResource?.monthly_rate_inr ??
    null;

  // Live computations per widget kind
  const hourlyCells = useMemo(() => {
    if (
      item.kind !== 'turf' &&
      !(item.kind === 'hall' && effectiveUnit === 'hourly')
    ) {
      return [];
    }
    return computeItemHourlyCells(
      item,
      selectedDate,
      occupancyByResource,
      nowIst,
      activeResources.length >= 2 ? selectedResourceId : null
    );
  }, [
    item,
    effectiveUnit,
    selectedDate,
    occupancyByResource,
    nowIst,
    activeResources.length,
    selectedResourceId,
  ]);

  // Operational cells for SlotRangePicker (keeps in-window Booked slots visible as drag obstacles)
  const interactiveSlotCells = useMemo(() => {
    if (hourlyCells.length === 0) return [];
    return hourlyCells.filter((c) => {
      if (c.status === 'past' || c.status === 'closed') return false;
      if (timeWindow.band !== 'all') {
        if (c.hour < timeWindow.startHour || c.hour > timeWindow.endHour) return false;
      }
      return true;
    });
  }, [hourlyCells, timeWindow]);

  const visibleHourlyPills = useMemo(() => {
    return interactiveSlotCells.filter(
      (c) => c.status === 'available' || c.status === 'limited'
    );
  }, [interactiveSlotCells]);

  const nextOpenOpportunity = useMemo(() => {
    if (
      (item.kind === 'turf' || (item.kind === 'hall' && effectiveUnit === 'hourly')) &&
      item.entitled &&
      visibleHourlyPills.length === 0
    ) {
      return findNextOpenOpportunity(
        item,
        selectedDate,
        occupancyByResource,
        nowIst,
        activeResources.length >= 2 ? selectedResourceId : null
      );
    }
    if (item.kind === 'bus') {
      const dayTrips = (item.busSchedules || (item.busSchedule ? [item.busSchedule] : [])).filter(
        (s) => s.travel_date === selectedDate && Number(s.available_seats_count ?? s.total_seats ?? 0) > 0
      );
      if (dayTrips.length === 0) {
        return findNextOpenOpportunity(item, selectedDate, occupancyByResource, nowIst);
      }
    }
    return null;
  }, [
    item,
    effectiveUnit,
    visibleHourlyPills.length,
    selectedDate,
    occupancyByResource,
    nowIst,
    activeResources.length,
    selectedResourceId,
  ]);

  const stayAvail = useMemo(() => {
    if (item.kind !== 'stay') return null;
    return computeStayNightlyAvailability(
      item,
      selectedDate,
      safeCheckOut,
      occupancyByResource,
      activeResources.length >= 2 ? selectedResourceId : null
    );
  }, [
    item,
    selectedDate,
    safeCheckOut,
    occupancyByResource,
    activeResources.length,
    selectedResourceId,
  ]);

  const hallPeriods = useMemo(() => {
    if (item.kind !== 'hall') return [];
    const all = computeHallPeriodSlots(
      item,
      selectedDate,
      occupancyByResource,
      nowIst,
      activeResources.length >= 2 ? selectedResourceId : null
    );
    if (hallDuration === 'half_day') {
      return all.filter((p) => p.id !== 'full_day');
    }
    if (hallDuration === 'full_day') {
      return all.filter((p) => p.id === 'full_day');
    }
    return all;
  }, [
    item,
    selectedDate,
    occupancyByResource,
    nowIst,
    activeResources.length,
    selectedResourceId,
    hallDuration,
  ]);

  const tableSlots = useMemo(() => {
    if (item.kind !== 'table') return [];
    return computeTableHalfHourSlots(
      selectedDate,
      nowIst,
      tableMealBand,
      tableCustomHour
    ).filter((s) => s.status === 'available');
  }, [item.kind, selectedDate, nowIst, tableMealBand, tableCustomHour]);

  const allUpcomingBusDepartures = useMemo(() => {
    if (item.kind !== 'bus' && !(item.kind === 'vehicle' && item.travelMode === 'scheduled')) {
      return [];
    }
    const list = item.busSchedules || (item.busSchedule ? [item.busSchedule] : []);
    return [...list]
      .filter((s) => s.travel_date >= nowIst.ymd)
      .sort((a, b) => {
        const dCmp = (a.travel_date || '').localeCompare(b.travel_date || '');
        if (dCmp !== 0) return dCmp;
        return (a.departure_time || '').localeCompare(b.departure_time || '');
      });
  }, [item.kind, item.travelMode, item.busSchedules, item.busSchedule, nowIst.ymd]);

  const dayBusDepartures = useMemo(() => {
    return allUpcomingBusDepartures.filter((s) => s.travel_date === selectedDate);
  }, [allUpcomingBusDepartures, selectedDate]);

  const nextUpcomingDeparture = useMemo(() => {
    const withSeats = allUpcomingBusDepartures.find(
      (s) => Number(s.available_seats_count ?? s.total_seats ?? 0) > 0
    );
    return withSeats || allUpcomingBusDepartures[0] || null;
  }, [allUpcomingBusDepartures]);

  const vehicleFixedRoutes = useMemo(() => {
    if (item.kind !== 'vehicle' || item.travelMode !== 'scheduled') return [];
    const raw = item.vehicleRaw || {};
    if (!Array.isArray(raw.fixed_routes)) return [];
    return raw.fixed_routes as Array<{
      origin?: string;
      destination?: string;
      departure_time?: string;
      fare_inr?: number;
    }>;
  }, [item.kind, item.travelMode, item.vehicleRaw]);

  const isClosedToday = useMemo(() => {
    if (hourlyCells.length === 0) return false;
    return hourlyCells.every((c) => c.status === 'closed' || c.status === 'past');
  }, [hourlyCells]);

  const renderAvailabilityWidget = () => {
    // 0. Unentitled fallback for resource-based verticals (Turf, Stay, Hall)
    const requiresResourceEntitlement =
      item.kind === 'turf' || item.kind === 'stay' || item.kind === 'hall';
    if (requiresResourceEntitlement && !item.entitled) {
      return (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/70 px-3 py-2">
          <div className="min-w-0">
            <span className="block truncate text-xs font-bold text-[var(--ps-text)]">
              Direct enquiry &amp; offline booking
            </span>
            {item.priceLabel && (
              <span className="block truncate text-[11px] font-medium text-[var(--ps-text-muted)]">
                {item.priceLabel}
              </span>
            )}
          </div>
          {item.phone ? (
            <a
              href={`tel:${item.phone}`}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] transition hover:opacity-90"
            >
              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
              Call / Enquire
            </a>
          ) : (
            <Link
              href={item.primaryHref}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] transition hover:opacity-90"
            >
              Enquire
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      );
    }

    // 1. TURFS (Hourly horizontal slot pills, hybrid half-day/full-day pill, or smart Next Open jump)
    if (item.kind === 'turf' || (item.kind === 'hall' && effectiveUnit === 'hourly')) {
      if (effectiveUnit === 'half_day' || effectiveUnit === 'full_day') {
        const rate =
          effectiveUnit === 'half_day'
            ? activeResource?.half_day_rate_inr ?? activeResource?.base_rate_inr ?? null
            : activeResource?.full_day_rate_inr ?? activeResource?.base_rate_inr ?? null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[var(--ps-text)]">
                {effectiveUnit === 'half_day' ? 'Half-Day Tournament Block' : 'Full-Day Venue Rental'}
              </p>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                {rate ? `₹${Math.round(Number(rate)).toLocaleString('en-IN')} flat` : 'Custom quote'} · {formatShortIstDate(selectedDate)}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onDirectBook({
                  item,
                  dateYmd: selectedDate,
                  period: effectiveUnit,
                  resourceId: activeResource?.id ?? null,
                })
              }
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] cursor-pointer"
            >
              <span>Book {effectiveUnit === 'half_day' ? 'Half-Day' : 'Full Day'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      }

      if (visibleHourlyPills.length === 0) {
        const dayWord = selectedDate === nowIst.ymd ? 'today' : formatShortIstDate(selectedDate);
        const weekdayFull = (() => {
          const dt = new Date(`${selectedDate}T06:00:00+05:30`);
          return Number.isNaN(dt.getTime())
            ? dayWord
            : dt.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' });
        })();
        const prefix = isClosedToday
          ? `Closed ${weekdayFull}`
          : timeWindow.band !== 'all'
          ? `No slots in window`
          : `Fully booked ${dayWord}`;
        if (nextOpenOpportunity) {
          return (
            <button
              type="button"
              onClick={() => onJumpToDate(nextOpenOpportunity.dateYmd)}
              className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2 text-left text-xs font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
            >
              <span className="truncate">
                {prefix} ·{' '}
                <span className="text-[var(--ps-accent)]">
                  Next open {nextOpenOpportunity.shortLabel}
                </span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            </button>
          );
        }
        return (
          <button
            type="button"
            onClick={() => onOpenVenueCalendar(item, activeResource?.id ?? null)}
            className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2 text-left text-xs font-bold text-[var(--ps-text-muted)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)]"
          >
            <span className="truncate">{prefix} · Check calendar</span>
            <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          </button>
        );
      }

      return (
        <SlotRangePicker
          cells={interactiveSlotCells}
          selectedHours={selectedHours}
          onChangeHours={setSelectedHours}
          totalUnits={activeResource?.total_units ?? 1}
          hasNumberedSeats={hasNumberedSeats}
          showFloatingBar
          showHint
          layout="rail"
          ctaLabel={hasNumberedSeats ? 'Pick Desk' : 'Book Now'}
          onConfirmBook={(hours) => {
            if (hours.length === 0) return;
            onDirectBook({
              item,
              dateYmd: selectedDate,
              hour: hours[0],
              slotHours: hours,
              period: 'hourly',
              resourceId:
                interactiveSlotCells.find((c) => c.hour === hours[0])
                  ?.resourceId ??
                activeResource?.id ??
                null,
            });
          }}
        />
      );
    }

    // 2. STAYS (Nightly / Monthly inventory bar + Select Room CTA)
    if (item.kind === 'stay') {
      const isMonthlyMode = effectiveUnit === 'monthly';
      const displayRate = isMonthlyMode
        ? (activeResource?.monthly_rate_inr && activeResource.monthly_rate_inr > 0
            ? activeResource.monthly_rate_inr
            : item.monthlyRateInr ??
              (activeResource?.base_rate_inr && activeResource.booking_unit === 'monthly'
                ? activeResource.base_rate_inr
                : stayAvail?.ratePerNight
                  ? Math.round(stayAvail.ratePerNight * 24)
                  : null))
        : stayAvail?.ratePerNight ?? item.nightlyRateInr ?? null;

      if (!isMonthlyMode && stayAvail && (!stayAvail.isAvailable || stayAvail.isClosed)) {
        return (
          <button
            type="button"
            onClick={() => onOpenVenueCalendar(item, activeResource?.id ?? null)}
            className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2 text-left text-xs font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
          >
            <span className="truncate">
              {stayAvail.isClosed ? 'Closed' : 'Sold out'} for{' '}
              {formatShortRangeDates(selectedDate, safeCheckOut)} · Check open dates
            </span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" />
          </button>
        );
      }

      const roomsLeft = stayAvail?.remainingRooms ?? 1;
      return (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 px-3 py-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className="text-sm font-black text-[var(--ps-text)]">
                {displayRate
                  ? `₹${Math.round(displayRate).toLocaleString('en-IN')}`
                  : item.priceLabel}
              </span>
              {displayRate && (
                <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  {isMonthlyMode ? '/mo' : '/nt'}
                </span>
              )}
              {!isMonthlyMode && nights > 1 && displayRate && (
                <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
                  · ₹{Math.round(displayRate * nights).toLocaleString('en-IN')} total
                </span>
              )}
            </div>
            <div className="truncate text-[11px] font-semibold text-[var(--ps-text-muted)]">
              {isMonthlyMode
                ? `${roomsLeft} unit${roomsLeft === 1 ? '' : 's'} available · Monthly stay`
                : `${roomsLeft} room${roomsLeft === 1 ? '' : 's'} left · ${formatShortRangeDates(selectedDate, safeCheckOut)}`}
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onDirectBook({
                item,
                dateYmd: selectedDate,
                checkOutYmd: isMonthlyMode ? addDaysToYmd(selectedDate, 30) : safeCheckOut,
                guests: guestsCount,
                period: isMonthlyMode ? 'monthly' : 'nightly',
                resourceId: activeResource?.id ?? null,
              })
            }
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-sm transition hover:opacity-90 active:scale-[0.98]"
          >
            Select Room
          </button>
        </div>
      );
    }

    // 3. TRAVEL — SCHEDULED BUSES & PER-SEAT SCHEDULED VEHICLES
    if (
      item.kind === 'bus' ||
      (item.kind === 'vehicle' && item.travelMode === 'scheduled')
    ) {
      const activeDeps = dayBusDepartures.filter(
        (s) => Number(s.available_seats_count ?? s.total_seats ?? 0) > 0
      );

      // 3A. Selected date has live departures -> show tappable departure time chips right on the card
      if (activeDeps.length > 0) {
        return (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--ps-text-muted)]">
              <span className="truncate">
                {activeDeps.length} departure{activeDeps.length === 1 ? '' : 's'} on{' '}
                {formatShortIstDate(selectedDate)}
              </span>
              {item.numericPrice > 0 && item.numericPrice < 999999 && (
                <span className="shrink-0 font-extrabold text-[var(--ps-text)] tabular-nums">
                  From ₹{Math.round(item.numericPrice).toLocaleString('en-IN')}/
                  {activeDeps[0]?.seat_pricing_mode === 'per_person' ? 'person' : 'seat'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {activeDeps.map((dep) => {
                const seatsLeft = Number(dep.available_seats_count ?? dep.total_seats ?? 0);
                const depLabel = formatClockTime12h(dep.departure_time);
                const fareInr = Number(dep.fare_inr || dep.route?.base_fare_inr || 0);
                return (
                  <button
                    key={dep.id}
                    type="button"
                    onClick={() =>
                      onDirectBook({
                        item,
                        dateYmd: dep.travel_date,
                        period: 'seat',
                        busSchedule: dep,
                      })
                    }
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-1.5 text-xs font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] active:scale-[0.98] cursor-pointer"
                  >
                    <span>{depLabel}</span>
                    <span className="opacity-50" aria-hidden="true">·</span>
                    <span className="font-bold opacity-85 tabular-nums">
                      {seatsLeft} open
                    </span>
                    {fareInr > 0 && (
                      <>
                        <span className="opacity-50" aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          ₹{Math.round(fareInr).toLocaleString('en-IN')}
                        </span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }

      // 3B. No departures on selectedDate, but upcoming departures exist on future dates -> show Next departure + live corridor + real fare + open seats + Select Seats
      if (nextUpcomingDeparture) {
        const seatsLeft = Number(
          nextUpcomingDeparture.available_seats_count ??
            nextUpcomingDeparture.total_seats ??
            0
        );
        const nextFare = Number(
          nextUpcomingDeparture.fare_inr ||
            nextUpcomingDeparture.route?.base_fare_inr ||
            (item.numericPrice < 999999 ? item.numericPrice : 0)
        );
        const fareSuffix =
          nextUpcomingDeparture.seat_pricing_mode === 'per_person' ? 'person' : 'seat';
        const nextDateHuman = formatShortIstDate(nextUpcomingDeparture.travel_date);
        const nextTimeHuman = formatClockTime12h(nextUpcomingDeparture.departure_time);
        const nextCorridor =
          nextUpcomingDeparture.route?.origin_city &&
          nextUpcomingDeparture.route?.destination_city
            ? `${nextUpcomingDeparture.route.origin_city} → ${nextUpcomingDeparture.route.destination_city}`
            : item.routeLine;

        return (
          <div className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 px-3 py-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="inline-flex max-w-full items-center gap-1 text-xs font-extrabold text-[var(--ps-text)]">
                <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                <span className="truncate">
                  Next departure: {nextDateHuman} · {nextTimeHuman}
                </span>
              </div>
              {nextCorridor && nextCorridor !== item.routeLine && (
                <div className="truncate text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  {nextCorridor}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                {nextFare > 0 && (
                  <span className="font-extrabold text-[var(--ps-text)] tabular-nums">
                    From ₹{Math.round(nextFare).toLocaleString('en-IN')}/{fareSuffix}
                  </span>
                )}
                {nextFare > 0 && seatsLeft > 0 && (
                  <span aria-hidden="true" className="opacity-50">·</span>
                )}
                <span className="tabular-nums">
                  {seatsLeft > 0 ? `${seatsLeft} seats open` : 'Waitlist / Full'}
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={seatsLeft <= 0}
              onClick={() =>
                onDirectBook({
                  item,
                  dateYmd: nextUpcomingDeparture.travel_date,
                  period: 'seat',
                  busSchedule: nextUpcomingDeparture,
                })
              }
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-sm transition hover:opacity-90 active:scale-[0.98] disabled:opacity-45 cursor-pointer"
            >
              <span>Select Seats</span>
            </button>
          </div>
        );
      }

      // 3C. Legacy fixed_routes JSONB on a scheduled vehicle without bus_schedules
      if (item.kind === 'vehicle' && vehicleFixedRoutes.length > 0) {
        return (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {vehicleFixedRoutes.slice(0, 6).map((fr, idx) => {
              const depStr = fr.departure_time
                ? formatClockTime12h(fr.departure_time)
                : 'Daily';
              const fare = Number(fr.fare_inr || (item.numericPrice < 999999 ? item.numericPrice : 0));
              return (
                <button
                  key={`${depStr}-${idx}`}
                  type="button"
                  onClick={() =>
                    onDirectBook({
                      item,
                      dateYmd: selectedDate,
                      period: 'seat',
                    })
                  }
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-1.5 text-xs font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  <span>{depStr}</span>
                  {fare > 0 && fare < 999999 && (
                    <>
                      <span className="opacity-50" aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        ₹{Math.round(fare).toLocaleString('en-IN')}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        );
      }

      // 3D. Scheduled vehicle genuinely has 0 published departures yet -> NEVER render Quote on Request / Private charter / Book Charter
      const knownSeatFare =
        item.numericPrice > 0 && item.numericPrice < 999999 ? item.numericPrice : null;
      return (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/70 px-3 py-2.5">
          <div className="min-w-0 space-y-0.5">
            <div className="truncate text-xs font-extrabold text-[var(--ps-text)]">
              No upcoming departures
            </div>
            <div className="truncate text-[11px] font-semibold text-[var(--ps-text-muted)]">
              {knownSeatFare
                ? `From ₹${Math.round(knownSeatFare).toLocaleString('en-IN')}/seat · Schedule updates soon`
                : 'Published departures will appear here'}
            </div>
          </div>
          <Link
            href={item.primaryHref}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]"
          >
            <span>View Route</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      );
    }

    // 4. TRAVEL — PRIVATE VEHICLE CHARTERS (strictly non-scheduled charters only)
    if (item.kind === 'vehicle') {
      const isHourlyCharter = effectiveUnit === 'hourly';
      const charterRate = isHourlyCharter
        ? item.charterHourlyRate ?? (item.numericPrice < 999999 ? item.numericPrice : null)
        : item.charterDailyRate ?? (item.numericPrice < 999999 ? item.numericPrice : null);
      const unitSuffix = isHourlyCharter ? '/hr' : '/day';

      return (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-1">
              <span className="text-sm font-black text-[var(--ps-text)] tabular-nums">
                {charterRate
                  ? `₹${Math.round(charterRate).toLocaleString('en-IN')}`
                  : item.priceLabel}
              </span>
              {charterRate && (
                <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  {unitSuffix}
                </span>
              )}
            </div>
            <div className="truncate text-[11px] font-semibold text-[var(--ps-text-muted)]">
              Private charter · {formatShortIstDate(selectedDate)}
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onDirectBook({
                item,
                dateYmd: selectedDate,
                period: isHourlyCharter ? 'hourly' : 'full_day',
              })
            }
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-sm transition hover:opacity-90 active:scale-[0.98] cursor-pointer"
          >
            Book Charter
          </button>
        </div>
      );
    }

    // 5. HALLS (3 crisp period pills: Morning / Evening / Full Day + Check Month)
    if (item.kind === 'hall') {
      return (
        <div className="flex items-center gap-1.5">
          <div className="grid flex-1 grid-cols-3 gap-1.5">
            {hallPeriods.map((slot) => {
              const isOpen = slot.status === 'available';
              return (
                <button
                  key={slot.id}
                  type="button"
                  disabled={!isOpen}
                  onClick={() =>
                    onDirectBook({
                      item,
                      dateYmd: selectedDate,
                      hour: slot.startHour,
                      period: slot.id,
                      resourceId: slot.resourceId ?? activeResource?.id ?? null,
                    })
                  }
                  className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition ${
                    isOpen
                      ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] active:scale-[0.98]'
                      : 'cursor-not-allowed border-transparent bg-[var(--ps-surface-alt)]/45 text-[var(--ps-text-muted)]/60'
                  }`}
                >
                  <span className="text-[11px] font-extrabold leading-tight">
                    {slot.label}
                  </span>
                  <span className="mt-0.5 text-[10px] font-bold opacity-80">
                    {isOpen
                      ? slot.rateInr
                        ? formatCompactInr(slot.rateInr)
                        : 'Open'
                      : slot.status === 'booked'
                      ? 'Booked'
                      : slot.status === 'closed'
                      ? 'Off'
                      : 'Past'}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => onOpenVenueCalendar(item, activeResource?.id ?? null)}
            title="Check Month Availability"
            aria-label={`Check month calendar for ${item.title}`}
            className="flex h-[44px] w-[44px] shrink-0 flex-col items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      );
    }

    // 6. TABLES (Horizontal tappable 30-min dining pills)
    if (item.kind === 'table') {
      if (tableSlots.length === 0) {
        const tomorrow = addDaysToYmd(selectedDate, 1);
        return (
          <button
            type="button"
            onClick={() => onJumpToDate(tomorrow)}
            className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-2 text-left text-xs font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
          >
            <span className="truncate">
              No dining times left ·{' '}
              <span className="text-[var(--ps-accent)]">
                Book {formatShortIstDate(tomorrow)} 12:00 PM
              </span>
            </span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
          </button>
        );
      }

      return (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tableSlots.map((slot) => (
            <button
              key={`${slot.hour}:${slot.minute}`}
              type="button"
              onClick={() =>
                onDirectBook({
                  item,
                  dateYmd: selectedDate,
                  hour: slot.hour,
                  minute: slot.minute,
                  guests: guestsCount,
                  period: 'table_slot',
                })
              }
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 py-1.5 text-xs font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:bg-[var(--ps-accent)] hover:text-[var(--ps-accent-fg)] active:scale-[0.98]"
            >
              <Clock className="h-3 w-3 opacity-65" aria-hidden="true" />
              <span>{slot.label}</span>
            </button>
          ))}
        </div>
      );
    }

    // 7. EVENTS (Event date/time badge + ticket price + Get Tickets CTA — never hourly!)
    const eventDateBadge = item.eventDateYmd
      ? `${formatShortIstDate(item.eventDateYmd)}${
          item.eventTimeLabel ? ` · ${item.eventTimeLabel}` : ''
        }`
      : item.scheduleLine || 'Upcoming Event';
    const ticketPriceLabel =
      item.eventEntryLabel ||
      (item.numericPrice > 0 && item.numericPrice < 999999
        ? `From ₹${Math.round(item.numericPrice).toLocaleString('en-IN')}`
        : 'Open Entry');

    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 px-3 py-2">
        <div className="min-w-0">
          <div className="inline-flex max-w-full items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
            <CalendarDays className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
            <span className="truncate">{eventDateBadge}</span>
          </div>
          <div className="mt-0.5 truncate text-[11px] font-bold text-[var(--ps-text-muted)]">
            {ticketPriceLabel}
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            onDirectBook({
              item,
              dateYmd: item.eventDateYmd || selectedDate,
              hour: item.eventHour ?? 18,
              period: 'ticket',
            })
          }
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-sm transition hover:opacity-90 active:scale-[0.98]"
        >
          <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
          Get Tickets
        </button>
      </div>
    );
  };

  return (
    <article className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 text-[var(--ps-text)] shadow-sm transition hover:border-[var(--ps-text)]/25">
      {/* Top Row: Thumbnail + Core Identity + Quick Actions */}
      <div className="flex items-start gap-3">
        <Link
          href={item.primaryHref}
          className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]"
        >
          {item.thumbnailUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.thumbnailUrl}
                alt={item.title}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </>
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[var(--ps-text-muted)]">
              {getVerticalIcon(item.kind)}
            </div>
          )}
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[var(--ps-text-muted)]">
              <span className="truncate">{item.categoryPill}</span>
            </span>
            {item.verified && (
              <CheckCircle2
                className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]"
                aria-label="Verified"
              />
            )}
            {item.reviewCount > 0 && item.rating > 0 ? (
              <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-[var(--ps-text)] tabular-nums">
                <Star className="h-3 w-3 fill-current" aria-hidden="true" />
                {item.rating.toFixed(1)}
              </span>
            ) : (
              <span className="ml-auto inline-flex shrink-0 items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                New
              </span>
            )}
          </div>

          <Link
            href={item.primaryHref}
            className="mt-1 block truncate text-sm font-black tracking-tight text-[var(--ps-text)] hover:underline"
          >
            {item.title}
          </Link>

          <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[var(--ps-text-muted)]">
            <MapPin className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
            <span className="truncate">{item.routeLine || item.locality}</span>
          </div>

          {(monthlyPassInr || activeResource?.daily_rate_inr || hasNumberedSeats || (activeResource && activeResource.total_units > 1 && (item.kind === 'turf' || effectiveUnit === 'hourly'))) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {activeResource?.daily_rate_inr && activeResource.daily_rate_inr > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-text)]">
                  Day Pass · ₹{Math.round(activeResource.daily_rate_inr).toLocaleString('en-IN')}/day
                </span>
              )}
              {monthlyPassInr && item.entitled && (
                <button
                  type="button"
                  onClick={() =>
                    onDirectBook({
                      item,
                      dateYmd: selectedDate,
                      hour: visibleHourlyPills[0]?.hour ?? activeResource?.open_hour ?? 6,
                      slotHours:
                        selectedHours.length > 0
                          ? selectedHours
                          : visibleHourlyPills[0]
                          ? [visibleHourlyPills[0].hour]
                          : undefined,
                      period: 'hourly',
                      resourceId: activeResource?.id ?? null,
                      openRecurring: true,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-accent)] transition hover:opacity-90 cursor-pointer"
                >
                  <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                  Monthly Pass · ₹{Math.round(monthlyPassInr).toLocaleString('en-IN')}/mo
                </button>
              )}
              {hasNumberedSeats && (
                <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                  <Armchair className="h-2.5 w-2.5" aria-hidden="true" />
                  {parsedDeskSeats.seats.length} desks
                </span>
              )}
              {Array.isArray(activeResource?.desk_amenities) &&
                activeResource.desk_amenities.slice(0, 4).map((am) => (
                  <span
                    key={am}
                    className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-semibold capitalize text-[var(--ps-text-muted)]"
                  >
                    {am.replace(/_/g, ' ')}
                  </span>
                ))}
              {!hasNumberedSeats &&
                activeResource &&
                activeResource.total_units > 1 &&
                (item.kind === 'turf' || effectiveUnit === 'hourly') && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                    {activeResource.total_units} seats/units
                  </span>
                )}
            </div>
          )}
        </div>

        {/* Right Quick Controls: Per-venue Calendar (when applicable) + Bookmark */}
        <div className="flex shrink-0 items-center gap-1">
          {showVenueCalendarIcon && item.kind !== 'hall' && (
            <button
              type="button"
              onClick={() => onOpenVenueCalendar(item, activeResource?.id ?? null)}
              aria-label={`View month availability for ${item.title}`}
              title="Inspect Month Availability"
              className="flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleSave(item)}
            aria-label={isSaved ? 'Remove from saved' : 'Save listing'}
            className={`flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl border transition cursor-pointer ${
              isSaved
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Bookmark
              className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Inline Hybrid Multi-Resource / Multi-Period Switcher */}
      {(activeResources.length >= 2 || switchableUnits.length >= 2) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {activeResources.length >= 2 && (
            <div className="flex max-w-full items-center gap-1 overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {activeResources.map((res) => {
                const isActive = (selectedResourceId ?? activeResources[0]?.id) === res.id;
                return (
                  <button
                    key={res.id}
                    type="button"
                    onClick={() => setSelectedResourceId(res.id)}
                    className={`min-h-[40px] shrink-0 rounded-lg border px-3 text-[11px] font-bold transition cursor-pointer ${
                      isActive
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {res.floor_label && res.room_name
                      ? `${res.floor_label} · ${res.room_name}`
                      : res.floor_label
                        ? `${res.floor_label} · ${res.name}`
                        : res.name}
                  </button>
                );
              })}
            </div>
          )}

          {switchableUnits.length >= 2 && (
            <div className="inline-flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5">
              {switchableUnits.map((unit) => {
                const isActive = effectiveUnit === unit;
                return (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => setSelectedUnit(unit)}
                    className={`min-h-[28px] rounded-md px-2 text-[11px] font-extrabold transition ${
                      isActive
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    {UNIT_PILL_LABELS[unit]}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Native Per-Vertical Interactive Availability Widget */}
      <div>{renderAvailabilityWidget()}</div>

      {/* Compact Action Footer: Directions, Pick N Drop, 360° (if present), Share icon, Details */}
      <div className="flex items-center justify-between gap-1.5 border-t border-[var(--ps-border)]/75 pt-2.5">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {item.mapFocusHref && (
            <Link
              href={item.mapFocusHref}
              className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
            >
              <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Directions</span>
            </Link>
          )}
          {item.pickNDropHref && (
            <Link
              href={item.pickNDropHref}
              className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
            >
              <Package className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Pick N Drop</span>
            </Link>
          )}
          {item.hasVirtualTour && item.virtualTourHref && (
            <Link
              href={item.virtualTourHref}
              className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)]"
            >
              <View className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>360°</span>
            </Link>
          )}
          <ShareButton
            title={item.title}
            url={item.shareUrl}
            locality={item.locality}
            priceLabel={item.priceLabel}
            compact
            className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px]"
          />
        </div>

        <Link
          href={item.primaryHref}
          className="inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]"
        >
          <span>Details</span>
          <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
