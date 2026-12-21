'use client';

import {
  addDaysToYmd,
  getTodayIstYmd,
} from '@/lib/bookings/client-helpers';
import { resolveHourlySlotRate } from '@/lib/bookings/pricing-engine';
import type { BusScheduleRecord } from '@/lib/bookings/bus-types';
import type { PaymentPolicyMode, SlotPricingRule } from '@/lib/bookings/types';

export type BookingsHubVertical =
  | 'all'
  | 'turfs'
  | 'stays'
  | 'travel'
  | 'halls'
  | 'tables'
  | 'events';

export type BookingCapabilityUnit =
  | 'hourly'
  | 'half_day'
  | 'full_day'
  | 'nightly'
  | 'monthly'
  | 'seat'
  | 'table_slot'
  | 'ticket';

export type ScheduleItemKind =
  | 'turf'
  | 'stay'
  | 'bus'
  | 'vehicle'
  | 'hall'
  | 'table'
  | 'event';

/** Preserved for backward compatibility with auxiliary calendar/timeline modules */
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

export type TravelModeFilter = 'all' | 'scheduled' | 'charter';
export type HallDurationFilter = 'any' | 'half_day' | 'full_day';
export type EventsHorizonFilter = 'upcoming' | 'this_week' | 'this_month';
export type TableMealBand = 'any' | 'lunch' | 'dinner' | 'custom';

export type ResourceSubtype =
  | 'turf'
  | 'court'
  | 'study_hall'
  | 'hall'
  | 'room'
  | 'desk';

export interface RecurrencePassRules {
  weekly_discount_pct?: number;
  monthly_pass_inr?: number;
  monthly_shift_hours?: number;
}

export type RecurrenceFrequency =
  | 'once'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'custom';

export interface RecurringPreviewOccurrence {
  date: string;
  weekday: number;
  status: 'available' | 'conflict' | 'off_day' | 'blackout';
  reason: string | null;
  hours: number[];
  price_inr: number;
  units_remaining: number;
}

export interface RecurringPreviewSummary {
  total_requested: number;
  available_count: number;
  conflict_count: number;
  off_day_count: number;
  base_total_inr: number;
  pass_discount_inr: number;
  final_total_inr: number;
  pricing_mode: 'standard' | 'weekly_discount' | 'monthly_pass';
}

export interface RecurringPreviewResponse {
  ok: boolean;
  occurrences: RecurringPreviewOccurrence[];
  summary: RecurringPreviewSummary;
  taken_seats: string[];
}

export interface DeskSeatCell {
  key: string;
  label: string;
  zone?: string | null;
  rowIndex: number;
  colIndex: number;
  isGap: boolean;
  isDisabled: boolean;
}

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
  closed_weekdays?: number[];
  blackout_dates: string[];
  slot_pricing_rules?: SlotPricingRule[];
  allowed_booking_units?: string[];
  half_day_rate_inr?: number | null;
  full_day_rate_inr?: number | null;
  payment_policy_mode?: PaymentPolicyMode | null;
  sport_type?: string | null;
  is_active: boolean;
  supports_recurrence?: boolean;
  recurrence_pass_rules?: RecurrencePassRules | null;
  seat_matrix_json?: unknown;
  seat_pricing_mode?: 'pool' | 'per_desk' | null;
  seat_matrix_rows?: number | null;
  seat_matrix_cols?: number | null;
  floor_label?: string | null;
  room_name?: string | null;
  desk_amenities?: string[] | null;
  daily_rate_inr?: number | null;
  weekly_rate_inr?: number | null;
  monthly_rate_inr?: number | null;
  resource_subtype?: ResourceSubtype | null;
}

export interface ResourceOccupancySlice {
  resource_id: string;
  start_at: string;
  end_at: string;
  units_booked: number;
  booking_status: string;
  booked_seat_labels?: string[];
}

export interface UnifiedScheduleItem {
  id: string;
  entityId: string;
  kind: ScheduleItemKind;
  verticalGroup: Exclude<BookingsHubVertical, 'all'>;
  bookingUnits: BookingCapabilityUnit[];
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
  travelMode?: 'scheduled' | 'charter';
  charterHourlyRate?: number | null;
  charterDailyRate?: number | null;
  nightlyRateInr?: number | null;
  monthlyRateInr?: number | null;
  hasVirtualTour?: boolean;
  virtualTourHref?: string | null;
  primaryCtaLabel: string;
  primaryHref: string;
  mapFocusHref: string | null;
  pickNDropHref: string | null;
  shareUrl: string;
  eventDateYmd?: string | null;
  eventHour?: number | null;
  eventTimeLabel?: string | null;
  eventEntryLabel?: string | null;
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

export interface HallPeriodSlot {
  id: 'morning_half' | 'evening_half' | 'full_day';
  label: string;
  timeRange: string;
  status: 'available' | 'booked' | 'closed' | 'past';
  rateInr: number | null;
  resourceId: string | null;
  startHour: number;
}

export interface TableTimeSlot {
  hour: number;
  minute: number;
  label: string;
  isPrime: boolean;
  status: 'available' | 'past';
}

export interface NextOpenOpportunity {
  dateYmd: string;
  hour: number | null;
  shortLabel: string;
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
  slotHours?: number[] | null;
  minute?: number | null;
  guests?: number | null;
  period?: BookingCapabilityUnit | 'morning_half' | 'evening_half' | null;
  resourceId?: string | null;
  seatLabel?: string | null;
  busSchedule?: BusScheduleRecord | null;
  openRecurring?: boolean;
}

export interface RollingDateChip {
  ymd: string;
  weekdayShort: string;
  dayNum: string;
  topLabel: string;
  isToday: boolean;
  isTomorrow: boolean;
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
  { band: 'all', label: 'Any Time (6 AM–11 PM)', shortLabel: 'Any', startHour: 6, endHour: 23 },
  { band: 'morning', label: 'Morning (6 AM–12 PM)', shortLabel: 'Morning', startHour: 6, endHour: 11 },
  { band: 'afternoon', label: 'Afternoon (12–5 PM)', shortLabel: 'Afternoon', startHour: 12, endHour: 16 },
  { band: 'evening', label: 'Evening (5–9 PM)', shortLabel: 'Evening', startHour: 17, endHour: 20 },
  { band: 'night', label: 'Night (9–11 PM)', shortLabel: 'Night', startHour: 21, endHour: 23 },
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

export function formatHour12Full(hour: number, minute = 0): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const m = String(Math.max(0, Math.min(59, Math.floor(minute)))).padStart(2, '0');
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${period}`;
}

export function formatHourCompact(hour: number): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h === 0) return '12a';
  if (h < 12) return `${h}a`;
  if (h === 12) return '12p';
  return `${h - 12}p`;
}

export function formatCompactInr(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount) || amount <= 0) return '';
  const rounded = Math.round(amount);
  if (rounded >= 1000) {
    const k = rounded / 1000;
    const formatted = Number.isInteger(k) ? String(k) : k.toFixed(1).replace(/\.0$/, '');
    return `₹${formatted}k`;
  }
  return `₹${rounded.toLocaleString('en-IN')}`;
}

export function formatShortRangeDates(checkInYmd: string, checkOutYmd: string): string {
  const d1 = new Date(`${checkInYmd}T06:00:00+05:30`);
  const d2 = new Date(`${checkOutYmd}T06:00:00+05:30`);
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) {
    return `${checkInYmd} – ${checkOutYmd}`;
  }
  const day1 = d1.toLocaleDateString('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' });
  const mon1 = d1.toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' });
  const day2 = d2.toLocaleDateString('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' });
  const mon2 = d2.toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' });
  if (mon1 === mon2) {
    return `${day1}–${day2} ${mon1}`;
  }
  return `${day1} ${mon1}–${day2} ${mon2}`;
}

export function formatTimeWindowChip(filter: TimeWindowFilter): string {
  if (filter.band === 'all') return 'Any';
  if (filter.band === 'morning') return 'Morning';
  if (filter.band === 'afternoon') return 'Afternoon';
  if (filter.band === 'evening') return 'Evening';
  if (filter.band === 'night') return 'Night';
  if (filter.startHour === filter.endHour) {
    return formatHour12Short(filter.startHour);
  }
  return `${formatHourCompact(filter.startHour)}–${formatHourCompact(filter.endHour)}`;
}

export function getIstDayOfWeek(ymd: string): number {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
}

export function getMondayOfWeekYmd(ymd: string): string {
  const dow = getIstDayOfWeek(ymd);
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  return addDaysToYmd(ymd, offsetToMon);
}

export function buildWeekYmds(anchorYmd: string): string[] {
  const mon = getMondayOfWeekYmd(anchorYmd);
  return Array.from({ length: 7 }, (_, i) => addDaysToYmd(mon, i));
}

export function buildRollingDateStrip(
  todayYmd: string,
  selectedYmd: string,
  daysCount = 7
): RollingDateChip[] {
  const tomorrowYmd = addDaysToYmd(todayYmd, 1);
  // If user jumped to a future date beyond the rolling 7 days, anchor strip around it
  const maxDefaultYmd = addDaysToYmd(todayYmd, daysCount - 1);
  const startYmd =
    selectedYmd > maxDefaultYmd
      ? addDaysToYmd(selectedYmd, -1)
      : selectedYmd < todayYmd
      ? todayYmd
      : todayYmd;

  return Array.from({ length: daysCount }, (_, i) => {
    const ymd = addDaysToYmd(startYmd, i);
    const dt = new Date(`${ymd}T06:00:00+05:30`);
    const weekdayShort = Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' });
    const dayNum = String(Number(ymd.slice(8, 10)) || '');
    const isToday = ymd === todayYmd;
    const isTomorrow = ymd === tomorrowYmd;
    return {
      ymd,
      weekdayShort,
      dayNum,
      topLabel: isToday ? 'Today' : `${weekdayShort} ${dayNum}`,
      isToday,
      isTomorrow,
    };
  });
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
  const firstDow = firstOfMonth.getUTCDay();
  const leadingOffset = firstDow === 0 ? 6 : firstDow - 1;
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

function getSlotIstIntervalMs(
  ymd: string,
  startHour: number,
  durationHours = 1
): { startMs: number; endMs: number } {
  const pad = String(Math.max(0, Math.min(23, Math.floor(startHour)))).padStart(2, '0');
  const startMs = Date.parse(`${ymd}T${pad}:00:00+05:30`);
  return { startMs, endMs: startMs + durationHours * 3_600_000 };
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

export function isResourceClosedOnDate(res: ListingResourceSummary, ymd: string): boolean {
  const dow = getIstDayOfWeek(ymd);
  if (Array.isArray(res.weekly_off_days) && res.weekly_off_days.includes(dow)) {
    return true;
  }
  if (Array.isArray(res.closed_weekdays) && res.closed_weekdays.includes(dow)) {
    return true;
  }
  if (Array.isArray(res.blackout_dates) && res.blackout_dates.includes(ymd)) {
    return true;
  }
  return false;
}

function filterActiveResources(
  item: UnifiedScheduleItem,
  resourceId?: string | null
): ListingResourceSummary[] {
  const active = item.resources.filter((r) => r.is_active !== false);
  if (resourceId) {
    const found = active.filter((r) => r.id === resourceId);
    if (found.length > 0) return found;
  }
  return active;
}

export function computeStayNightlyAvailability(
  item: UnifiedScheduleItem,
  checkInYmd: string,
  checkOutYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>,
  resourceId?: string | null
): StayNightlyAvailability {
  const activeResources = filterActiveResources(item, resourceId);
  if (activeResources.length === 0) {
    const rate =
      item.nightlyRateInr ??
      (item.numericPrice < 999999 ? item.numericPrice : null);
    return {
      remainingRooms: item.entitled ? 1 : 0,
      totalRooms: 1,
      ratePerNight: rate,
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

export function computeHallPeriodSlots(
  item: UnifiedScheduleItem,
  dateYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>,
  nowIst: { ymd: string; hour: number },
  resourceId?: string | null
): HallPeriodSlot[] {
  const isPastDay = dateYmd < nowIst.ymd;
  const isToday = dateYmd === nowIst.ymd;
  const activeResources = filterActiveResources(item, resourceId);

  const halfDayRes =
    activeResources.find((r) => r.booking_unit === 'half_day') || activeResources[0] || null;
  const fullDayRes =
    activeResources.find((r) => r.booking_unit === 'full_day') || activeResources[0] || null;

  const fallbackRate = item.numericPrice < 999999 ? item.numericPrice : null;

  const periods: Array<{
    id: 'morning_half' | 'evening_half' | 'full_day';
    label: string;
    timeRange: string;
    startHour: number;
    durationHours: number;
    targetRes: ListingResourceSummary | null;
    rateMultiplier: number;
  }> = [
    {
      id: 'morning_half',
      label: 'Morning',
      timeRange: '8 AM–1 PM',
      startHour: 8,
      durationHours: 5,
      targetRes: halfDayRes,
      rateMultiplier: halfDayRes?.booking_unit === 'full_day' ? 0.6 : 1,
    },
    {
      id: 'evening_half',
      label: 'Evening',
      timeRange: '3 PM–9 PM',
      startHour: 15,
      durationHours: 6,
      targetRes: halfDayRes,
      rateMultiplier: halfDayRes?.booking_unit === 'full_day' ? 0.65 : 1,
    },
    {
      id: 'full_day',
      label: 'Full Day',
      timeRange: '8 AM–9 PM',
      startHour: 8,
      durationHours: 13,
      targetRes: fullDayRes,
      rateMultiplier: fullDayRes?.booking_unit === 'half_day' ? 1.75 : 1,
    },
  ];

  return periods.map((p) => {
    const isPastPeriod = isPastDay || (isToday && nowIst.hour >= p.startHour + 2);
    if (isPastPeriod) {
      return {
        id: p.id,
        label: p.label,
        timeRange: p.timeRange,
        status: 'past',
        rateInr: null,
        resourceId: p.targetRes?.id ?? null,
        startHour: p.startHour,
      };
    }

    if (activeResources.length === 0) {
      return {
        id: p.id,
        label: p.label,
        timeRange: p.timeRange,
        status: 'available',
        rateInr:
          fallbackRate !== null ? Math.round(fallbackRate * p.rateMultiplier) : null,
        resourceId: null,
        startHour: p.startHour,
      };
    }

    const res = p.targetRes || activeResources[0];
    if (isResourceClosedOnDate(res, dateYmd)) {
      return {
        id: p.id,
        label: p.label,
        timeRange: p.timeRange,
        status: 'closed',
        rateInr: null,
        resourceId: res.id,
        startHour: p.startHour,
      };
    }

    const { startMs, endMs } = getSlotIstIntervalMs(dateYmd, p.startHour, p.durationHours);
    const units = Math.max(1, Number(res.total_units || 1));
    const slices = occupancyByResource.get(res.id) || [];
    const booked = countBookedUnitsInInterval(slices, startMs, endMs);

    if (booked >= units) {
      return {
        id: p.id,
        label: p.label,
        timeRange: p.timeRange,
        status: 'booked',
        rateInr: null,
        resourceId: res.id,
        startHour: p.startHour,
      };
    }

    const baseRate = res.base_rate_inr > 0 ? res.base_rate_inr : fallbackRate;
    const explicitPeriodRate =
      p.id === 'morning_half' || p.id === 'evening_half'
        ? res.half_day_rate_inr && res.half_day_rate_inr > 0
          ? res.half_day_rate_inr
          : null
        : p.id === 'full_day'
          ? res.full_day_rate_inr && res.full_day_rate_inr > 0
            ? res.full_day_rate_inr
            : null
          : null;
    return {
      id: p.id,
      label: p.label,
      timeRange: p.timeRange,
      status: 'available',
      rateInr:
        explicitPeriodRate !== null
          ? Math.round(explicitPeriodRate)
          : baseRate
            ? Math.round(baseRate * p.rateMultiplier)
            : null,
      resourceId: res.id,
      startHour: p.startHour,
    };
  });
}

export function computeTableHalfHourSlots(
  dateYmd: string,
  nowIst: { ymd: string; hour: number; minute?: number },
  mealBand: TableMealBand = 'any',
  customHour?: number | null
): TableTimeSlot[] {
  const isPastDay = dateYmd < nowIst.ymd;
  const isToday = dateYmd === nowIst.ymd;
  const nowMinutes = nowIst.hour * 60 + (nowIst.minute ?? 0);

  const lunchSlots: Array<[number, number]> = [
    [12, 0],
    [12, 30],
    [13, 0],
    [13, 30],
    [14, 0],
    [14, 30],
  ];
  const dinnerSlots: Array<[number, number]> = [
    [18, 30],
    [19, 0],
    [19, 30],
    [20, 0],
    [20, 30],
    [21, 0],
    [21, 30],
  ];

  let pairs: Array<[number, number]>;
  if (mealBand === 'lunch') {
    pairs = lunchSlots;
  } else if (mealBand === 'dinner') {
    pairs = dinnerSlots;
  } else if (mealBand === 'custom' && typeof customHour === 'number') {
    const h = Math.max(11, Math.min(22, Math.floor(customHour)));
    pairs = [
      [h, 0],
      [h, 30],
      ...(h < 22 ? ([[h + 1, 0], [h + 1, 30]] as Array<[number, number]>) : []),
    ];
  } else {
    pairs = [...lunchSlots, ...dinnerSlots];
  }

  return pairs.map(([hour, minute]) => {
    const slotMin = hour * 60 + minute;
    const isPast = isPastDay || (isToday && slotMin <= nowMinutes + 15);
    const isPrime =
      (hour === 13 && minute === 0) ||
      (hour === 19 && minute === 30) ||
      (hour === 20 && minute === 0);
    return {
      hour,
      minute,
      label: formatHour12Full(hour, minute),
      isPrime,
      status: isPast ? 'past' : 'available',
    };
  });
}

export function computeItemHourlyCells(
  item: UnifiedScheduleItem,
  dateYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>,
  nowIst: { ymd: string; hour: number },
  resourceId?: string | null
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
            ? `${seatsLeft} seats · ₹${Math.round(sch.fare_inr).toLocaleString('en-IN')}`
            : `${seatsLeft} seats`,
        isPeak: false,
        busSchedule: sch,
      };
    });
  }

  // 2. Scheduled Vehicles & Charters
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

  // 3. Restaurant Table Reservations
  if (item.kind === 'table') {
    return TIMELINE_HOURS.map((hour) => {
      const isPastHour = isPastDay || (isToday && hour <= nowIst.hour);
      const isOpen = (hour >= 12 && hour <= 14) || (hour >= 18 && hour <= 21);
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
    const evtHour = item.eventHour ?? 18;
    return TIMELINE_HOURS.map((hour) => {
      if (!matchDay || hour !== evtHour) {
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
        rateInr: item.numericPrice < 999999 ? item.numericPrice : 0,
        remainingUnits: null,
        label: 'Ticket',
        isPeak: false,
      };
    });
  }

  // 5. Turfs & Halls (live resource hours + real occupancy slices)
  const activeResources = filterActiveResources(item, resourceId);
  if (activeResources.length === 0) {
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
        label: fallbackRate ? formatCompactInr(fallbackRate) : 'Open',
        isPeak: hour >= 18 && hour <= 21,
      };
    });
  }

  return TIMELINE_HOURS.map((hour) => {
    const isPastHour = isPastDay || (isToday && hour <= nowIst.hour);
    const { startMs, endMs } = getSlotIstIntervalMs(dateYmd, hour, 1);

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

      const dow = getIstDayOfWeek(dateYmd);
      const resolved = resolveHourlySlotRate(
        {
          base_rate_inr: Number(res.base_rate_inr || 0),
          base_hourly_rate_inr: Number(res.base_rate_inr || 0),
          peak_rate_inr: res.peak_rate_inr ?? null,
          peak_hourly_rate_inr: res.peak_rate_inr ?? null,
          peak_start_hour: res.peak_start_hour ?? null,
          peak_end_hour: res.peak_end_hour ?? closeH,
          slot_pricing_rules: res.slot_pricing_rules ?? [],
        },
        hour,
        dow
      );
      const rate = resolved.rateInr;
      const hourIsPeak = resolved.isPeak;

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
        bestRate && bestRate > 0 ? formatCompactInr(bestRate) : 'Open',
      isPeak,
      resourceId: bestResourceId,
    };
  });
}

export function findNextOpenOpportunity(
  item: UnifiedScheduleItem,
  fromDateYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>,
  nowIst: { ymd: string; hour: number },
  resourceId?: string | null
): NextOpenOpportunity | null {
  for (let offset = 1; offset <= 14; offset += 1) {
    const candidateYmd = addDaysToYmd(fromDateYmd, offset);
    const summary = computeItemDaySummary(
      item,
      candidateYmd,
      occupancyByResource,
      nowIst,
      resourceId
    );
    if (summary.status === 'open' || summary.status === 'limited') {
      const dt = new Date(`${candidateYmd}T06:00:00+05:30`);
      const dayLabel = Number.isNaN(dt.getTime())
        ? candidateYmd
        : dt.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' });
      const timePart =
        summary.firstOpenHour !== null ? ` ${formatHour12Full(summary.firstOpenHour, 0)}` : '';
      return {
        dateYmd: candidateYmd,
        hour: summary.firstOpenHour,
        shortLabel: `${dayLabel}${timePart}`,
      };
    }
  }
  return null;
}

export function computeItemDaySummary(
  item: UnifiedScheduleItem,
  dateYmd: string,
  occupancyByResource: Map<string, ResourceOccupancySlice[]>,
  nowIst: { ymd: string; hour: number },
  resourceId?: string | null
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
      occupancyByResource,
      resourceId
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
      badgeText: `${stayAvail.remainingRooms} left`,
      firstOpenHour: 14,
    };
  }

  if (item.kind === 'hall') {
    const periods = computeHallPeriodSlots(item, dateYmd, occupancyByResource, nowIst, resourceId);
    const openPeriods = periods.filter((p) => p.status === 'available');
    const nonClosed = periods.filter((p) => p.status !== 'closed' && p.status !== 'past');
    if (nonClosed.length === 0) {
      return {
        ymd: dateYmd,
        status: 'closed',
        openCount: 0,
        totalCount: 0,
        badgeText: 'Closed',
        firstOpenHour: null,
      };
    }
    if (openPeriods.length === 0) {
      return {
        ymd: dateYmd,
        status: 'full',
        openCount: 0,
        totalCount: nonClosed.length,
        badgeText: 'Booked',
        firstOpenHour: null,
      };
    }
    return {
      ymd: dateYmd,
      status: openPeriods.length === 1 ? 'limited' : 'open',
      openCount: openPeriods.length,
      totalCount: nonClosed.length,
      badgeText: openPeriods.length === 3 ? 'All day' : `${openPeriods.length} open`,
      firstOpenHour: openPeriods[0]?.startHour ?? 8,
    };
  }

  const cells = computeItemHourlyCells(item, dateYmd, occupancyByResource, nowIst, resourceId);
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
      badgeText: item.kind === 'bus' ? 'No trip' : 'Closed',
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
      badgeText: 'Tickets',
      firstOpenHour: openCells[0]?.hour ?? 18,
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

export function isDateWithinEventsHorizon(
  eventDateYmd: string | null | undefined,
  horizon: EventsHorizonFilter,
  todayYmd: string
): boolean {
  if (!eventDateYmd) return true;
  if (eventDateYmd < todayYmd) return false;
  if (horizon === 'upcoming') return true;
  if (horizon === 'this_week') {
    return eventDateYmd <= addDaysToYmd(todayYmd, 7);
  }
  return eventDateYmd <= addDaysToYmd(todayYmd, 31);
}

const STUDY_HALL_NAME_PATTERN =
  /\b(study\s*hall|reading\s*room|library|study\s*cabin|desk|workstation|co-?study|exam\s*hall)\b/i;

export function parseRecurrencePassRules(raw: unknown): RecurrencePassRules | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const weekly = Number(obj.weekly_discount_pct ?? 0);
  const monthly = Number(obj.monthly_pass_inr ?? 0);
  const shiftHours = Number(obj.monthly_shift_hours ?? 0);
  const out: RecurrencePassRules = {};
  if (Number.isFinite(weekly) && weekly > 0) out.weekly_discount_pct = weekly;
  if (Number.isFinite(monthly) && monthly > 0) out.monthly_pass_inr = monthly;
  if (Number.isFinite(shiftHours) && shiftHours > 0) {
    out.monthly_shift_hours = shiftHours;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function isStudyHallResource(res: ListingResourceSummary): boolean {
  if (res.resource_subtype === 'study_hall' || res.resource_subtype === 'desk') {
    return true;
  }
  if (res.seat_matrix_json != null) {
    const parsed = extractNormalizedDeskSeats(res.seat_matrix_json);
    if (parsed.seats.length > 0) return true;
  }
  return STUDY_HALL_NAME_PATTERN.test(res.name || '');
}

export function hasStudyHallResources(item: UnifiedScheduleItem): boolean {
  if (item.resources.some((r) => r.is_active !== false && isStudyHallResource(r))) {
    return true;
  }
  return STUDY_HALL_NAME_PATTERN.test(`${item.title} ${item.categoryPill}`);
}

export function isContiguousHours(hours: number[]): boolean {
  if (hours.length <= 1) return true;
  const sorted = Array.from(new Set(hours)).sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] !== sorted[i - 1] + 1) return false;
  }
  return true;
}

export function splitHoursIntoRuns(hours: number[]): Array<{ start: number; end: number }> {
  const sorted = Array.from(
    new Set(
      hours
        .map((h) => Math.floor(h))
        .filter((h) => Number.isFinite(h) && h >= 0 && h <= 23)
    )
  ).sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const runs: Array<{ start: number; end: number }> = [];
  let runStart = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      runs.push({ start: runStart, end: prev + 1 });
      runStart = sorted[i];
      prev = sorted[i];
    }
  }
  runs.push({ start: runStart, end: prev + 1 });
  return runs;
}

export function formatSlotHoursSummary(
  hours: number[],
  compact = false
): string {
  const runs = splitHoursIntoRuns(hours);
  if (runs.length === 0) return '';
  if (runs.length === 1) {
    const r = runs[0];
    if (compact) {
      return `${formatHourCompact(r.start)}–${formatHourCompact(r.end)}`;
    }
    return `${formatHour12Full(r.start, 0)} – ${formatHour12Full(r.end, 0)}`;
  }
  return runs
    .map((r) => `${formatHour12Short(r.start)}–${formatHour12Short(r.end)}`)
    .join(', ');
}

const GAP_SEAT_TYPES = new Set(['aisle', 'gap', 'empty', 'driver', 'walkway', 'blank']);

function parseDeskSeatEntry(
  entry: unknown,
  rowIndex: number,
  colIndex: number
): DeskSeatCell | null {
  if (entry == null) {
    return {
      key: `gap-${rowIndex}-${colIndex}`,
      label: '',
      zone: null,
      rowIndex,
      colIndex,
      isGap: true,
      isDisabled: true,
    };
  }
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    if (!trimmed || GAP_SEAT_TYPES.has(trimmed.toLowerCase())) {
      return {
        key: `gap-${rowIndex}-${colIndex}`,
        label: '',
        zone: null,
        rowIndex,
        colIndex,
        isGap: true,
        isDisabled: true,
      };
    }
    return {
      key: `${rowIndex}-${colIndex}-${trimmed}`,
      label: trimmed,
      zone: null,
      rowIndex,
      colIndex,
      isGap: false,
      isDisabled: false,
    };
  }
  if (typeof entry === 'object' && !Array.isArray(entry)) {
    const obj = entry as Record<string, unknown>;
    const rawType = String(obj.type ?? '').trim().toLowerCase();
    const rawLabel = String(
      obj.label ?? obj.seat_label ?? obj.code ?? obj.id ?? ''
    ).trim();
    const isGap = !rawLabel || GAP_SEAT_TYPES.has(rawType);
    const isBlocked =
      obj.is_blocked === true ||
      obj.disabled === true ||
      obj.is_disabled === true ||
      rawType === 'blocked';
    const zone =
      typeof obj.zone === 'string' && obj.zone.trim()
        ? obj.zone.trim()
        : typeof obj.tag === 'string' && obj.tag.trim()
        ? obj.tag.trim()
        : null;
    if (isGap) {
      return {
        key: `gap-${rowIndex}-${colIndex}`,
        label: '',
        zone: null,
        rowIndex,
        colIndex,
        isGap: true,
        isDisabled: true,
      };
    }
    return {
      key: `${rowIndex}-${colIndex}-${rawLabel}`,
      label: rawLabel,
      zone,
      rowIndex,
      colIndex,
      isGap: false,
      isDisabled: isBlocked,
    };
  }
  return null;
}

export function extractNormalizedDeskSeats(seatMatrixJson: unknown): {
  rows: DeskSeatCell[][];
  seats: DeskSeatCell[];
} {
  if (!seatMatrixJson) return { rows: [], seats: [] };

  let source: unknown = seatMatrixJson;
  if (typeof source === 'object' && !Array.isArray(source)) {
    const obj = source as Record<string, unknown>;
    if (Array.isArray(obj.rows)) {
      source = obj.rows;
    } else if (Array.isArray(obj.seats)) {
      source = obj.seats;
    } else if (Array.isArray(obj.cells)) {
      source = obj.cells;
    } else {
      return { rows: [], seats: [] };
    }
  }

  if (!Array.isArray(source) || source.length === 0) {
    return { rows: [], seats: [] };
  }

  const rows: DeskSeatCell[][] = [];
  const seats: DeskSeatCell[] = [];
  const seenLabels = new Set<string>();

  const is2D = Array.isArray(source[0]);

  if (is2D) {
    (source as unknown[]).forEach((rowRaw, rIdx) => {
      if (!Array.isArray(rowRaw)) return;
      const parsedRow: DeskSeatCell[] = [];
      rowRaw.forEach((cellRaw, cIdx) => {
        const cell = parseDeskSeatEntry(cellRaw, rIdx, cIdx);
        if (!cell) return;
        parsedRow.push(cell);
        if (!cell.isGap && !seenLabels.has(cell.label.toLowerCase())) {
          seenLabels.add(cell.label.toLowerCase());
          seats.push(cell);
        }
      });
      if (parsedRow.length > 0) rows.push(parsedRow);
    });
  } else {
    // Flat array of strings or objects — group into rows of 4 for compact display
    const flatParsed: DeskSeatCell[] = [];
    source.forEach((entry, idx) => {
      const cell = parseDeskSeatEntry(entry, Math.floor(idx / 4), idx % 4);
      if (!cell || cell.isGap) return;
      if (!seenLabels.has(cell.label.toLowerCase())) {
        seenLabels.add(cell.label.toLowerCase());
        flatParsed.push(cell);
        seats.push(cell);
      }
    });
    for (let i = 0; i < flatParsed.length; i += 4) {
      rows.push(flatParsed.slice(i, i + 4));
    }
  }

  return { rows, seats };
}

