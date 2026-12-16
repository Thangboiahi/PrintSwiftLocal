'use client';

import {
  addDaysToYmd,
  getTodayIstYmd,
} from '@/lib/bookings/client-helpers';
import type { BusScheduleRecord } from '@/lib/bookings/bus-types';

export type BookingsHubVertical =
  | 'all'
  | 'turfs_venues'
  | 'stays'
  | 'bus_vehicles'
  | 'tables'
  | 'events';

export type BookingsViewMode = 'hourly' | 'week' | 'month' | 'list';

export type ClockTimeBand =
  | 'all'
  | 'morning'
  | 'afternoon'
  | 'evening'
  | 'night'
  | 'custom';

export interface TimeWindowFilter {
  band: ClockTimeBand;
  startHour: number; // inclusive 6..23
  endHour: number;   // inclusive 6..23
}

export type VehicleSubTypeFilter =
  | 'all'
  | 'cruiser_sumo'
  | 'cab_sedan'
  | 'mini_van'
  | 'two_wheeler';

export interface ListingResourceSummary {
  id: string;
  listing_id: string;
  name: string;
  booking_unit: string;
  base_rate_inr: number;
  peak_rate_inr: number | null;
  peak_start_hour: number | null;
  peak_end_hour: number | null;
  open_hour: number;
  close_hour: number;
  total_units: number;
  advance_percent: number;
  weekly_off_days: number[];
  blackout_dates: string[];
  is_active: boolean;
}

export interface ResourceOccupancySlice {
  resource_id: string;
  start_at: string;
  end_at: string;
  units_booked: number;
  booking_status: string;
}

export interface UnifiedScheduleItem {
  id: string;
  entityId: string;
  kind: 'turf' | 'venue' | 'stay' | 'bus' | 'vehicle' | 'table' | 'event' | 'visit';
  verticalGroup: Exclude<BookingsHubVertical, 'all'>;
  title: string;
  isSample: boolean;
  categoryPill: string;
  locality: string;
  routeLine: string | null;
  priceLabel: string;
  numericPrice: number;
  scheduleLine: string;
  rating: number;
  reviewCount: number;
  verified: boolean;
  thumbnailUrl: string | null;
  phone: string | null;
  hubId: string | null;
  entitled: boolean;
  hasResources: boolean;
  resources: ListingResourceSummary[];
  busSchedule?: BusScheduleRecord | null;
  busSchedules?: BusScheduleRecord[];
  vehicleRaw?: Record<string, unknown> | null;
  vehicleSubType?: VehicleSubTypeFilter;
  hasVirtualTour?: boolean;
  virtualTourHref?: string | null;
  primaryCtaLabel: string;
  primaryHref: string;
  mapFocusHref: string | null;
  pickNDropHref: string | null;
  shareUrl: string;
  eventDateYmd?: string | null;
  eventHour?: number | null;
  dateTimestamp?: number | null;
  sortRank: number;
}

export type HourlyCellStatus =
  | 'available'
  | 'limited'
  | 'booked'
  | 'closed'
  | 'past'
  | 'departure'
  | 'event';

export interface HourlySlotCell {
  hour: number;
  status: HourlyCellStatus;
  rateInr: number | null;
  remainingUnits: number | null;
  label: string;
  isPeak: boolean;
  busSchedule?: BusScheduleRecord | null;
  resourceId?: string | null;
}

export interface DayAvailabilitySummary {
  ymd: string;
  status: 'open' | 'limited' | 'full' | 'closed' | 'past';
  openCount: number;
  totalCount: number;
  badgeText: string;
  firstOpenHour: number | null;
}

export interface StayNightlyAvailability {
  remainingRooms: number;
  totalRooms: number;
  ratePerNight: number | null;
  isAvailable: boolean;
  isClosed: boolean;
}

export interface MyScheduleStripItem {
  id: string;
  kind: 'resource' | 'bus' | 'table';
  title: string;
  subtitle: string;
  whenLabel: string;
  status: string;
  code: string;
  href: string;
}

export interface DirectBookingRequest {
  item: UnifiedScheduleItem;
  dateYmd: string;
  checkOutYmd?: string | null;
  hour?: number | null;
  resourceId?: string | null;
  busSchedule?: BusScheduleRecord | null;
}

export const TIMELINE_HOURS: readonly number[] = [
  6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
];

export const CLOCK_BAND_PRESETS: ReadonlyArray<{
  band: Exclude<ClockTimeBand, 'custom'>;
  label: string;
  shortLabel: string;
  startHour: number;
  endHour: number;
}> = [
  { band: 'all', label: 'Any Time (6 AM–11 PM)', shortLabel: 'Any Time', startHour: 6, endHour: 23 },
  { band: 'morning', label: 'Morning (6 AM–12 PM)', shortLabel: 'Morning', startHour: 6, endHour: 11 },
  { band: 'afternoon', label: 'Afternoon (12–5 PM)', shortLabel: 'Afternoon', startHour: 12, endHour: 16 },
  { band: 'evening', label: 'Evening (5–9 PM)', shortLabel: 'Evening', startHour: 17, endHour: 20 },
  { band: 'night', label: 'Late (9–11 PM)', shortLabel: 'Late', startHour: 21, endHour: 23 },
];

export function getCurrentIstNow(): {
  ymd: string;
  hour: number;
  minute: number;
  decimalHour: number;
} {
  const ist = new Date(Date.now() + 330 * 60 * 1000);
  const yy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  return {
    ymd: `${yy}-${mm}-${dd}`,
    hour,
    minute,
    decimalHour: hour + minute / 60,
  };
}

export function formatHour12Short(hour: number): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

export function formatHourCompact(hour: number): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h === 0) return '12a';
  if (h < 12) return `${h}a`;
  if (h === 12) return '12p';
  return `${h - 12}p`;
}

export function formatTimeWindowChip(filter: TimeWindowFilter): string {
  if (filter.band === 'all') return 'Any Time';
  if (filter.band === 'morning') return 'Morning · 6a–12p';
  if (filter.band === 'afternoon') return 'Afternoon · 12p–5p';
  if (filter.band === 'evening') return 'Evening · 5p–9p';
  if (filter.band === 'night') return 'Late · 9p–11p';
  if (filter.startHour === filter.endHour) {
    return `${formatHour12Short(filter.startHour)} slot`;
  }
  return `${formatHourCompact(filter.startHour)}–${formatHourCompact(filter.endHour)}`;
}

export function getIstDayOfWeek(ymd: string): number {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
}

export function getMondayOfWeekYmd(ymd: string): string {
  const dow = getIstDayOfWeek(ymd); // 0=Sun..6=Sat
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  return addDaysToYmd(ymd, offsetToMon);
}

export function buildWeekYmds(anchorYmd: string): string[] {
  const mon = getMondayOfWeekYmd(anchorYmd);
  return Array.from({ length: 7 }, (_, i) => addDaysToYmd(mon, i));
}

export function formatNavigatorDate(ymd: string): string {
  const dt = new Date(`${ymd}T06:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return ymd;
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

export function formatMonthTitle(year: number, monthIndex0: number): string {
  const dt = new Date(Date.UTC(year, monthIndex0, 15));
  return dt.toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export interface MonthCalendarCell {
  ymd: string;
  dayNum: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isPast: boolean;
  isSunday: boolean;
}

export function buildMonthGrid(year: number, monthIndex0: number): MonthCalendarCell[] {
  const todayYmd = getTodayIstYmd();
  const firstOfMonth = new Date(Date.UTC(year, monthIndex0, 1));
  const firstDow = firstOfMonth.getUTCDay(); // 0=Sun..6=Sat
  const leadingOffset = firstDow === 0 ? 6 : firstDow - 1; // Mon-first grid
  const firstYmd = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}-01`;
  const gridStartYmd = addDaysToYmd(firstYmd, -leadingOffset);

  const cells: MonthCalendarCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const ymd = addDaysToYmd(gridStartYmd, i);
    const parts = ymd.split('-').map(Number);
    const inCurrentMonth = parts[0] === year && parts[1] - 1 === monthIndex0;
    const dow = getIstDayOfWeek(ymd);
    cells.push({
      ymd,
      dayNum: parts[2] || 1,
      inCurrentMonth,
      isToday: ymd === todayYmd,
      isPast: ymd < todayYmd,
      isSunday: dow === 0,
    });
  }
  return cells;
}

export function parseClockTimeHour(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const m = trimmed.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const mer = (m[3] || '').toUpperCase();
  if (mer === 'PM' && h < 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  if (!Number.isFinite(h) || h < 0 || h > 23) return null;
  return h;
}

function getSlotIstIntervalMs(ymd: string, hour: number): { startMs: number; endMs: number } {
  const pad = String(Math.max(0, Math.min(23, Math.floor(hour)))).padStart(2, '0');
  const startMs = Date.parse(`${ymd}T${pad}:00:00+05:30`);
  return { startMs, endMs: startMs + 3_600_000 };
}

function countBookedUnitsInInterval(
  slices: ResourceOccupancySlice[],
  startMs: number,
  endMs: number
): number {
  let total = 0;
  for (const s of slices) {
    const sStart = Date.parse(s.start_at);
    const sEnd = Date.parse(s.end_at);
    if (Number.isNaN(sStart) || Number.isNaN(sEnd)) continue;
    if (sStart < endMs && sEnd > startMs) {
      total += Math.max(1, Number(s.units_booked || 1));
    }
  }
  return total;
}

function isResourceClosedOnDate(res: ListingResourceSummary, ymd: string): boolean {
  const dow = getIstDayOfWeek(ymd);
  if (Array.isArray(res.weekly_off_days) && res.weekly_off_days.includes(dow)) {
    return true;
  }
  if (Array.isArray(res.blackout_dates) && res.blackout_dates.includes(ymd)) {
    return true;
  }
  return false;
}

export function computeStayNightlyAvailability(
  item: UnifiedScheduleItem,
  checkInYmd: string,
  checkOutYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>
): StayNightlyAvailability {
  const activeResources = item.resources.filter((r) => r.is_active !== false);
  if (activeResources.length === 0) {
    return {
      remainingRooms: item.entitled ? 1 : 0,
      totalRooms: 1,
      ratePerNight: item.numericPrice < 999999 ? item.numericPrice : null,
      isAvailable: item.entitled,
      isClosed: false,
    };
  }

  const startMs = Date.parse(`${checkInYmd}T14:00:00+05:30`);
  const safeCheckOut = checkOutYmd > checkInYmd ? checkOutYmd : addDaysToYmd(checkInYmd, 1);
  const endMs = Date.parse(`${safeCheckOut}T11:00:00+05:30`);

  let totalRooms = 0;
  let remainingRooms = 0;
  let minRate: number | null = null;
  let allClosed = true;

  for (const res of activeResources) {
    const units = Math.max(1, Number(res.total_units || 1));
    totalRooms += units;
    const closed = isResourceClosedOnDate(res, checkInYmd);
    if (!closed) {
      allClosed = false;
      const slices = occupancyByResource.get(res.id) || [];
      const booked = countBookedUnitsInInterval(slices, startMs, endMs);
      const rem = Math.max(0, units - booked);
      remainingRooms += rem;
      if (rem > 0 && res.base_rate_inr > 0) {
        if (minRate === null || res.base_rate_inr < minRate) {
          minRate = res.base_rate_inr;
        }
      }
    }
  }

  if (minRate === null) {
    const validRates = activeResources.map((r) => r.base_rate_inr).filter((n) => n > 0);
    if (validRates.length > 0) minRate = Math.min(...validRates);
  }

  return {
    remainingRooms,
    totalRooms,
    ratePerNight: minRate,
    isAvailable: !allClosed && remainingRooms > 0,
    isClosed: allClosed,
  };
}

export function computeItemHourlyCells(
  item: UnifiedScheduleItem,
  dateYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>,
  nowIst: { ymd: string; hour: number }
): HourlySlotCell[] {
  const isPastDay = dateYmd < nowIst.ymd;
  const isToday = dateYmd === nowIst.ymd;

  // 1. Inter-City Bus departures pinned to exact departure hours on selected date
  if (item.kind === 'bus') {
    const schedules = item.busSchedules || (item.busSchedule ? [item.busSchedule] : []);
    const daySchedules = schedules.filter((s) => s.travel_date === dateYmd);
    const byHour = new Map<number, BusScheduleRecord>();
    for (const sch of daySchedules) {
      const h = parseClockTimeHour(sch.departure_time);
      if (h !== null && !byHour.has(h)) {
        byHour.set(h, sch);
      }
    }

    return TIMELINE_HOURS.map((hour) => {
      const sch = byHour.get(hour);
      if (!sch) {
        return {
          hour,
          status: 'closed',
          rateInr: null,
          remainingUnits: null,
          label: '—',
          isPeak: false,
        };
      }
      const isPastHour = isPastDay || (isToday && hour < nowIst.hour);
      const seatsLeft = Number(sch.available_seats_count ?? sch.total_seats ?? 0);
      if (isPastHour) {
        return {
          hour,
          status: 'past',
          rateInr: sch.fare_inr,
          remainingUnits: seatsLeft,
          label: 'Departed',
          isPeak: false,
          busSchedule: sch,
        };
      }
      if (seatsLeft <= 0) {
        return {
          hour,
          status: 'booked',
          rateInr: sch.fare_inr,
          remainingUnits: 0,
          label: 'Full',
          isPeak: false,
          busSchedule: sch,
        };
      }
      return {
        hour,
        status: 'departure',
        rateInr: sch.fare_inr,
        remainingUnits: seatsLeft,
        label:
          sch.fare_inr > 0
            ? `${seatsLeft}st · ₹${Math.round(sch.fare_inr).toLocaleString('en-IN')}`
            : `${seatsLeft} seats`,
        isPeak: false,
        busSchedule: sch,
      };
    });
  }

  // 2. Scheduled Vehicles (fixed routes or charter hours 6 AM–9 PM)
  if (item.kind === 'vehicle') {
    const raw = item.vehicleRaw || {};
    const fixedRoutes = Array.isArray(raw.fixed_routes)
      ? (raw.fixed_routes as Array<{ departure_time?: string; fare_inr?: number }>)
      : [];
    const fixedHours = new Set<number>();
    for (const fr of fixedRoutes) {
      const h = parseClockTimeHour(fr.departure_time);
      if (h !== null) fixedHours.add(h);
    }
    const baseRate = item.numericPrice < 999999 ? item.numericPrice : null;

    return TIMELINE_HOURS.map((hour) => {
      const isPastHour = isPastDay || (isToday && hour <= nowIst.hour);
      if (fixedHours.size > 0) {
        if (!fixedHours.has(hour)) {
          return {
            hour,
            status: 'closed',
            rateInr: null,
            remainingUnits: null,
            label: '—',
            isPeak: false,
          };
        }
        return {
          hour,
          status: isPastHour ? 'past' : 'departure',
          rateInr: baseRate,
          remainingUnits: Number(raw.total_seats ?? 4),
          label: isPastHour ? 'Past' : 'Departs',
          isPeak: false,
        };
      }
      const inWindow = hour >= 6 && hour <= 20;
      if (!inWindow) {
        return {
          hour,
          status: 'closed',
          rateInr: null,
          remainingUnits: null,
          label: 'Off',
          isPeak: false,
        };
      }
      return {
        hour,
        status: isPastHour ? 'past' : 'available',
        rateInr: baseRate,
        remainingUnits: 1,
        label: isPastHour ? 'Past' : 'Charter',
        isPeak: false,
      };
    });
  }

  // 3. Restaurant Table Reservations (Lunch 11–15, Dinner 18–22)
  if (item.kind === 'table') {
    return TIMELINE_HOURS.map((hour) => {
      const isPastHour = isPastDay || (isToday && hour <= nowIst.hour);
      const isOpen = (hour >= 11 && hour <= 15) || (hour >= 18 && hour <= 22);
      if (!isOpen) {
        return {
          hour,
          status: 'closed',
          rateInr: null,
          remainingUnits: null,
          label: 'Closed',
          isPeak: false,
        };
      }
      if (isPastHour) {
        return {
          hour,
          status: 'past',
          rateInr: 0,
          remainingUnits: 0,
          label: 'Past',
          isPeak: false,
        };
      }
      const isPrime = hour === 13 || hour === 19 || hour === 20;
      return {
        hour,
        status: 'available',
        rateInr: 0,
        remainingUnits: null,
        label: 'Free Hold',
        isPeak: isPrime,
      };
    });
  }

  // 4. Community Events
  if (item.kind === 'event') {
    const matchDay = !item.eventDateYmd || item.eventDateYmd === dateYmd;
    const evtHour = item.eventHour ?? 17;
    return TIMELINE_HOURS.map((hour) => {
      if (!matchDay || hour < evtHour || hour > Math.min(22, evtHour + 2)) {
        return {
          hour,
          status: 'closed',
          rateInr: null,
          remainingUnits: null,
          label: '—',
          isPeak: false,
        };
      }
      const isPastHour = isPastDay || (isToday && hour < nowIst.hour);
      return {
        hour,
        status: isPastHour ? 'past' : 'event',
        rateInr: 0,
        remainingUnits: null,
        label: hour === evtHour ? 'RSVP' : 'Live',
        isPeak: false,
      };
    });
  }

  // 5. Property Site Visits
  if (item.kind === 'visit') {
    return TIMELINE_HOURS.map((hour) => {
      const isPastHour = isPastDay || (isToday && hour <= nowIst.hour);
      const open = hour >= 9 && hour <= 17;
      if (!open) {
        return {
          hour,
          status: 'closed',
          rateInr: null,
          remainingUnits: null,
          label: 'Closed',
          isPeak: false,
        };
      }
      return {
        hour,
        status: isPastHour ? 'past' : 'available',
        rateInr: 0,
        remainingUnits: 1,
        label: isPastHour ? 'Past' : 'Visit',
        isPeak: false,
      };
    });
  }

  // 6. Turfs, Venues & Resources (live resource hours + real occupancy slices)
  const activeResources = item.resources.filter((r) => r.is_active !== false);
  if (activeResources.length === 0) {
    // Fallback open hours (6 AM – 10 PM) for un-resourced enquiry venues
    const fallbackRate = item.numericPrice < 999999 ? item.numericPrice : null;
    return TIMELINE_HOURS.map((hour) => {
      const isPastHour = isPastDay || (isToday && hour <= nowIst.hour);
      const open = hour >= 6 && hour <= 21;
      if (!open) {
        return {
          hour,
          status: 'closed',
          rateInr: null,
          remainingUnits: null,
          label: 'Closed',
          isPeak: false,
        };
      }
      return {
        hour,
        status: isPastHour ? 'past' : 'available',
        rateInr: fallbackRate,
        remainingUnits: 1,
        label: fallbackRate ? `₹${Math.round(fallbackRate)}` : 'Enquire',
        isPeak: hour >= 18 && hour <= 21,
      };
    });
  }

  return TIMELINE_HOURS.map((hour) => {
    const isPastHour = isPastDay || (isToday && hour <= nowIst.hour);
    const { startMs, endMs } = getSlotIstIntervalMs(dateYmd, hour);

    let totalUnitsForHour = 0;
    let remainingForHour = 0;
    let bestRate: number | null = null;
    let bestResourceId: string | null = null;
    let isPeak = false;

    for (const res of activeResources) {
      if (isResourceClosedOnDate(res, dateYmd)) continue;
      const openH = Number.isFinite(res.open_hour) ? res.open_hour : 6;
      const closeH = Number.isFinite(res.close_hour) ? res.close_hour : 22;
      if (hour < openH || hour >= closeH) continue;

      const units = Math.max(1, Number(res.total_units || 1));
      totalUnitsForHour += units;

      const slices = occupancyByResource.get(res.id) || [];
      const booked = countBookedUnitsInInterval(slices, startMs, endMs);
      const rem = Math.max(0, units - booked);
      remainingForHour += rem;

      const peakStart = res.peak_start_hour;
      const peakEnd = res.peak_end_hour ?? closeH;
      const hourIsPeak =
        typeof peakStart === 'number' &&
        hour >= peakStart &&
        hour < peakEnd &&
        typeof res.peak_rate_inr === 'number' &&
        res.peak_rate_inr > 0;
      const rate = hourIsPeak ? Number(res.peak_rate_inr) : Number(res.base_rate_inr || 0);

      if (rem > 0 && (bestRate === null || rate < bestRate)) {
        bestRate = rate;
        bestResourceId = res.id;
        isPeak = hourIsPeak;
      }
    }

    if (totalUnitsForHour === 0) {
      return {
        hour,
        status: 'closed',
        rateInr: null,
        remainingUnits: 0,
        label: 'Off',
        isPeak: false,
      };
    }

    if (isPastHour) {
      return {
        hour,
        status: 'past',
        rateInr: bestRate,
        remainingUnits: 0,
        label: 'Past',
        isPeak: false,
      };
    }

    if (remainingForHour <= 0) {
      return {
        hour,
        status: 'booked',
        rateInr: null,
        remainingUnits: 0,
        label: 'Booked',
        isPeak: false,
      };
    }

    const limited = totalUnitsForHour > 1 && remainingForHour === 1;
    return {
      hour,
      status: limited ? 'limited' : 'available',
      rateInr: bestRate,
      remainingUnits: remainingForHour,
      label:
        bestRate && bestRate > 0
          ? `₹${Math.round(bestRate).toLocaleString('en-IN')}`
          : 'Open',
      isPeak,
      resourceId: bestResourceId,
    };
  });
}

export function computeItemDaySummary(
  item: UnifiedScheduleItem,
  dateYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>,
  nowIst: { ymd: string; hour: number }
): DayAvailabilitySummary {
  if (dateYmd < nowIst.ymd) {
    return {
      ymd: dateYmd,
      status: 'past',
      openCount: 0,
      totalCount: 0,
      badgeText: 'Past',
      firstOpenHour: null,
    };
  }

  if (item.kind === 'stay') {
    const stayAvail = computeStayNightlyAvailability(
      item,
      dateYmd,
      addDaysToYmd(dateYmd, 1),
      occupancyByResource
    );
    if (stayAvail.isClosed) {
      return {
        ymd: dateYmd,
        status: 'closed',
        openCount: 0,
        totalCount: stayAvail.totalRooms,
        badgeText: 'Closed',
        firstOpenHour: null,
      };
    }
    if (stayAvail.remainingRooms <= 0) {
      return {
        ymd: dateYmd,
        status: 'full',
        openCount: 0,
        totalCount: stayAvail.totalRooms,
        badgeText: 'Sold out',
        firstOpenHour: null,
      };
    }
    const isLimited = stayAvail.remainingRooms <= 2 && stayAvail.totalRooms > 2;
    return {
      ymd: dateYmd,
      status: isLimited ? 'limited' : 'open',
      openCount: stayAvail.remainingRooms,
      totalCount: stayAvail.totalRooms,
      badgeText: `${stayAvail.remainingRooms} rm${stayAvail.remainingRooms === 1 ? '' : 's'}`,
      firstOpenHour: 14,
    };
  }

  const cells = computeItemHourlyCells(item, dateYmd, occupancyByResource, nowIst);
  const openCells = cells.filter(
    (c) =>
      c.status === 'available' ||
      c.status === 'limited' ||
      c.status === 'departure' ||
      c.status === 'event'
  );
  const bookableTotal = cells.filter(
    (c) => c.status !== 'closed' && c.status !== 'past'
  ).length;

  if (bookableTotal === 0) {
    return {
      ymd: dateYmd,
      status: 'closed',
      openCount: 0,
      totalCount: 0,
      badgeText: item.kind === 'bus' ? 'No trip' : 'Off',
      firstOpenHour: null,
    };
  }

  if (openCells.length === 0) {
    return {
      ymd: dateYmd,
      status: 'full',
      openCount: 0,
      totalCount: bookableTotal,
      badgeText: 'Full',
      firstOpenHour: null,
    };
  }

  if (item.kind === 'bus') {
    const totalSeats = openCells.reduce((acc, c) => acc + (c.remainingUnits || 0), 0);
    return {
      ymd: dateYmd,
      status: totalSeats <= 4 ? 'limited' : 'open',
      openCount: openCells.length,
      totalCount: bookableTotal,
      badgeText: `${openCells.length} dep · ${totalSeats}st`,
      firstOpenHour: openCells[0]?.hour ?? null,
    };
  }

  if (item.kind === 'event') {
    return {
      ymd: dateYmd,
      status: 'open',
      openCount: 1,
      totalCount: 1,
      badgeText: 'RSVP',
      firstOpenHour: openCells[0]?.hour ?? 17,
    };
  }

  const ratio = openCells.length / Math.max(1, bookableTotal);
  return {
    ymd: dateYmd,
    status: ratio <= 0.3 ? 'limited' : 'open',
    openCount: openCells.length,
    totalCount: bookableTotal,
    badgeText: `${openCells.length} open`,
    firstOpenHour: openCells[0]?.hour ?? null,
  };
}
