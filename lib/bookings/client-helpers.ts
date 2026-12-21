// =============================================================================
// Phase 73-C: Client-Safe Booking & Hotel Display Helpers
// =============================================================================

import type { BookingUnit, HotelStayType } from '@/lib/bookings/types';

export const BOOKING_UNIT_SHORT_LABELS: Record<BookingUnit, string> = {
  hourly: 'hr',
  slot: 'slot',
  daily: 'day',
  half_day: 'half-day',
  full_day: 'day',
  weekly: 'week',
  monthly: 'month',
  nightly: 'night',
};

export const BOOKING_UNIT_FULL_LABELS: Record<BookingUnit, string> = {
  hourly: 'Per Hour',
  slot: 'Per Slot',
  daily: 'Per Day',
  half_day: 'Half-Day',
  full_day: 'Full Day',
  weekly: 'Per Week',
  monthly: 'Per Month',
  nightly: 'Per Night',
};

export const HOTEL_STAY_TYPE_LABELS: Record<HotelStayType, string> = {
  hotel: 'Hotel',
  homestay: 'Homestay',
  guest_house: 'Guest House',
  lodge: 'Lodge',
  resort: 'Resort',
  pg_hostel: 'PG / Hostel',
};

export const HOTEL_AMENITY_LABELS: Record<string, string> = {
  wifi: 'Wi-Fi',
  hot_water: 'Hot Water',
  parking: 'Parking',
  power_backup: 'Power Backup',
  ac: 'AC',
  heater: 'Room Heater',
  in_house_kitchen: 'In-House Kitchen',
  early_checkin: 'Early Check-In',
};

export function getBookingUnitShortLabel(unit?: string | null): string {
  if (!unit) return 'slot';
  return (
    BOOKING_UNIT_SHORT_LABELS[unit as BookingUnit] ||
    unit.replace(/_/g, ' ')
  );
}

export function getHotelStayTypeLabel(stayType?: string | null): string {
  if (!stayType) return 'Hotel';
  return (
    HOTEL_STAY_TYPE_LABELS[stayType as HotelStayType] ||
    stayType.replace(/_/g, ' ')
  );
}

export function getAmenityLabel(key: string): string {
  return HOTEL_AMENITY_LABELS[key] || key.replace(/_/g, ' ');
}

export function formatBookingInr(amount: number): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

export function getTodayIstYmd(): string {
  const istNow = new Date(Date.now() + 330 * 60 * 1000);
  const yy = istNow.getUTCFullYear();
  const mm = String(istNow.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(istNow.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function addDaysToYmd(ymd: string, daysToAdd: number): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return getTodayIstYmd();
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + daysToAdd));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffYmdDays(startYmd: string, endYmd: string): number {
  const sParts = startYmd.split('-').map(Number);
  const eParts = endYmd.split('-').map(Number);
  if (sParts.length !== 3 || eParts.length !== 3) return 1;
  const sMs = Date.UTC(sParts[0], sParts[1] - 1, sParts[2]);
  const eMs = Date.UTC(eParts[0], eParts[1] - 1, eParts[2]);
  return Math.max(1, Math.round((eMs - sMs) / 86_400_000));
}

export function formatShortIstDate(isoOrYmd: string): string {
  if (!isoOrYmd) return '';
  const dt = /^\d{4}-\d{2}-\d{2}$/.test(isoOrYmd)
    ? new Date(`${isoOrYmd}T06:00:00+05:30`)
    : new Date(isoOrYmd);
  if (Number.isNaN(dt.getTime())) return isoOrYmd;
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    weekday: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

export function formatIstDateTime(iso: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

const FIXED_PUBLIC_HOLIDAYS_MM_DD: Record<string, string> = {
  '01-01': "New Year's Day",
  '01-21': 'Manipur Statehood Day',
  '01-26': 'Republic Day',
  '08-15': 'Independence Day',
  '10-02': 'Gandhi Jayanti',
  '11-01': 'Kut Festival (Manipur)',
  '12-25': 'Christmas Day',
};

function computeGoodFridayYmd(year: number): string {
  // Anonymous Gregorian Easter Sunday algorithm, then subtract 2 days for Good Friday
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const dt = new Date(Date.UTC(year, month - 1, day - 2));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getPublicHolidayName(ymd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const year = Number(ymd.slice(0, 4));
  const mmDd = ymd.slice(5);
  if (FIXED_PUBLIC_HOLIDAYS_MM_DD[mmDd]) {
    return FIXED_PUBLIC_HOLIDAYS_MM_DD[mmDd];
  }
  if (Number.isFinite(year) && ymd === computeGoodFridayYmd(year)) {
    return 'Good Friday';
  }
  return null;
}

export interface BookingCalendarDay {
  ymd: string;
  weekdayShort: string;
  dayNumber: string;
  monthShort: string;
  isToday: boolean;
  isSunday: boolean;
  holidayName: string | null;
}

export function buildConsecutiveIstDateStrip(
  startYmd: string = getTodayIstYmd(),
  count = 21
): BookingCalendarDay[] {
  const safeStart = /^\d{4}-\d{2}-\d{2}$/.test(startYmd)
    ? startYmd
    : getTodayIstYmd();
  const todayIst = getTodayIstYmd();
  const days: BookingCalendarDay[] = [];

  for (let i = 0; i < count; i += 1) {
    const ymd = addDaysToYmd(safeStart, i);
    const dt = new Date(`${ymd}T06:00:00+05:30`);
    const weekdayShort = dt.toLocaleDateString('en-IN', {
      weekday: 'short',
      timeZone: 'Asia/Kolkata',
    });
    const dayNumber = ymd.slice(8, 10);
    const monthShort = dt.toLocaleDateString('en-IN', {
      month: 'short',
      timeZone: 'Asia/Kolkata',
    });
    const parts = ymd.split('-').map(Number);
    const utcDay = new Date(
      Date.UTC(parts[0], parts[1] - 1, parts[2])
    ).getUTCDay();
    const isSunday = utcDay === 0;
    const holidayName = getPublicHolidayName(ymd);

    days.push({
      ymd,
      weekdayShort,
      dayNumber,
      monthShort,
      isToday: ymd === todayIst,
      isSunday,
      holidayName,
    });
  }

  return days;
}

// Availability API response shapes matching GET /api/bookings/availability
export interface ApiSlotAvailability {
  startAt: string;
  endAt: string;
  label: string;
  totalUnits: number;
  bookedUnits: number;
  remainingUnits: number;
  rateInr: number;
  isPeak: boolean;
  bandLabel?: string | null;
  isPast: boolean;
  isClosed?: boolean;
  isAvailable: boolean;
}

export interface ApiResourceAvailability {
  isClosed?: boolean;
  closedReason?: string | null;
  resourceId: string;
  resourceName: string;
  resourceVertical: 'booking_venue' | 'hotel_stay';
  bookingUnit: BookingUnit;
  date?: string;
  startAt?: string;
  endAt?: string;
  totalUnits: number;
  bookedUnits?: number;
  remainingUnits?: number;
  baseRateInr: number;
  peakRateInr?: number | null;
  peakStartHour?: number | null;
  advancePercent: number;
  availableSlotsCount?: number;
  isAvailable: boolean;
  durationCount?: number;
  durationLabel?: string;
  estimatedTotalInr?: number;
  slots?: ApiSlotAvailability[];
}

export interface ApiAvailabilityResponse {
  listingId: string;
  hubId: string;
  vertical: 'booking_venue' | 'hotel_stay';
  hasBookingEntitlement: boolean;
  isAcceptingBookings: boolean;
  checkInTime?: string;
  checkOutTime?: string;
  slots?: ApiSlotAvailability[];
  resources: ApiResourceAvailability[];
  error?: string;
}
