import { formatClockTime12h, type BusRouteRecord } from '@/lib/bookings/bus-types';

export type FareAdjustmentMode = 'route_default' | 'flat_delta' | 'percent_delta';

export interface DerivedClockResult {
  dateStr: string;
  timeHHMM: string;
  label12h: string;
  dayOffset: number;
}

export interface DerivedTimelineStop {
  stopName: string;
  locality?: string | null;
  kind: 'origin' | 'waypoint' | 'destination';
  offsetMins: number;
  etaDate: string;
  etaTimeHHMM: string;
  etaLabel12h: string;
  dayOffset: number;
  boardingAllowed: boolean;
  droppingAllowed: boolean;
  segmentFareInr: number | null;
}

export interface DerivedRouteTimeline {
  reportingLabel: string;
  departureLabel: string;
  arrivalLabel: string;
  arrivalDate: string;
  arrivalTimeHHMM: string;
  arrivalDayOffset: number;
  stops: DerivedTimelineStop[];
  effectiveBaseFare: number;
  minFare: number;
  maxFare: number;
  fareRangeLabel: string;
  seatCount: number;
}

export function getTodayIstYmd(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function addDaysYmd(baseYmd: string, days: number): string {
  const d = new Date(`${baseYmd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return baseYmd;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetweenInclusive(startYmd: string, endYmd: string): number {
  const s = new Date(`${startYmd}T00:00:00Z`);
  const e = new Date(`${endYmd}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
  return Math.floor((e.getTime() - s.getTime()) / 86400000) + 1;
}

export function formatDurationCompact(mins?: number | null): string {
  const m = Math.max(0, Math.round(Number(mins || 0)));
  if (m === 0) return 'Duration unset';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}m`;
}

export function adjustFareValue(
  amount: number,
  mode: FareAdjustmentMode = 'route_default',
  value = 0
): number {
  const base = Number.isFinite(amount) ? amount : 0;
  const delta = Number.isFinite(value) ? value : 0;
  let adjusted = base;
  if (mode === 'flat_delta') {
    adjusted = base + delta;
  } else if (mode === 'percent_delta') {
    adjusted = base * (1 + delta / 100);
  }
  return Math.max(0, Math.round(adjusted));
}

export function addMinutesToClock(
  dateStr: string,
  timeHHMM: string,
  mins: number
): DerivedClockResult {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getTodayIstYmd();
  const [rawH, rawM] = (timeHHMM || '06:30').slice(0, 5).split(':').map(Number);
  const h = Number.isFinite(rawH) ? rawH : 6;
  const m = Number.isFinite(rawM) ? rawM : 30;
  const offset = Number.isFinite(mins) ? Math.round(mins) : 0;

  const totalMins = h * 60 + m + offset;
  const dayOffset = Math.floor(totalMins / 1440);
  const modMins = ((totalMins % 1440) + 1440) % 1440;
  const outH = Math.floor(modMins / 60);
  const outM = modMins % 60;
  const outTime = `${String(outH).padStart(2, '0')}:${String(outM).padStart(2, '0')}`;
  const outDate = dayOffset === 0 ? cleanDate : addDaysYmd(cleanDate, dayOffset);

  return {
    dateStr: outDate,
    timeHHMM: outTime,
    label12h: formatClockTime12h(outTime),
    dayOffset,
  };
}

/** True active seat count for a route (NEVER falls back to parent vehicle's total_seats when matrix exists). */
export function getEffectiveRouteSeatCount(route?: BusRouteRecord | null): number {
  if (!route) return 0;
  if (
    route.seat_pricing_mode !== 'per_person' &&
    Array.isArray(route.seat_matrix_json) &&
    route.seat_matrix_json.length > 0
  ) {
    const active = route.seat_matrix_json.filter((c) => c.cell_type === 'seat').length;
    if (active > 0) return active;
  }
  return Math.max(0, Number(route.total_seats || 0));
}

export function getRouteFareRange(
  route?: BusRouteRecord | null,
  fareMode: FareAdjustmentMode = 'route_default',
  fareValue = 0
): {
  minFare: number;
  maxFare: number;
  label: string;
  stopsFromInr: number | null;
  fullLabel: string;
} {
  if (!route) {
    return { minFare: 0, maxFare: 0, label: '₹0', stopsFromInr: null, fullLabel: '₹0' };
  }
  const base = adjustFareValue(Number(route.base_fare_inr || 0), fareMode, fareValue);

  const seatPrices: number[] = [];
  if (
    route.seat_pricing_mode !== 'per_person' &&
    Array.isArray(route.seat_matrix_json) &&
    route.seat_matrix_json.length > 0
  ) {
    for (const cell of route.seat_matrix_json) {
      if (cell.cell_type !== 'seat') continue;
      const rawCell = Number(cell.price_inr);
      if (Number.isFinite(rawCell) && rawCell > 0) {
        seatPrices.push(adjustFareValue(rawCell, fareMode, fareValue));
      } else if (base > 0) {
        seatPrices.push(base);
      }
    }
  }

  let minFare = base;
  let maxFare = base;
  if (seatPrices.length > 0) {
    minFare = Math.min(...seatPrices);
    maxFare = Math.max(...seatPrices);
  }

  const label =
    minFare === maxFare
      ? route.seat_pricing_mode === 'per_person'
        ? `₹${minFare.toLocaleString('en-IN')}/seat`
        : `₹${minFare.toLocaleString('en-IN')}`
      : `₹${minFare.toLocaleString('en-IN')}–₹${maxFare.toLocaleString('en-IN')}`;

  // Track short-hop waypoint segment fares separately so they never pollute cabin seat fare range
  let stopsFromInr: number | null = null;
  if (Array.isArray(route.waypoints)) {
    const segPrices: number[] = [];
    for (const wp of route.waypoints) {
      const seg = Number(wp.segment_fare_from_origin_inr ?? 0);
      if (Number.isFinite(seg) && seg > 0) {
        segPrices.push(adjustFareValue(seg, fareMode, fareValue));
      }
    }
    if (segPrices.length > 0) {
      const minSeg = Math.min(...segPrices);
      if (minSeg < minFare) {
        stopsFromInr = minSeg;
      }
    }
  }

  const fullLabel =
    stopsFromInr !== null
      ? `Seats ${label} · Stops from ₹${stopsFromInr.toLocaleString('en-IN')}`
      : label;

  return {
    minFare,
    maxFare,
    label,
    stopsFromInr,
    fullLabel,
  };
}

export function deriveRouteTimeline(
  route: BusRouteRecord | null | undefined,
  dateStr: string,
  departureHHMM: string,
  bufferMins = 0,
  fareMode: FareAdjustmentMode = 'route_default',
  fareValue = 0
): DerivedRouteTimeline {
  const safeBuffer = Math.max(-120, Math.min(360, Math.round(Number(bufferMins || 0))));
  const durationMins = Math.max(15, Math.round(Number(route?.estimated_duration_mins || 120)));
  const reportingMins = Math.max(0, Math.round(Number(route?.reporting_time_mins ?? 30)));
  const depClock = addMinutesToClock(dateStr, departureHHMM, 0);
  const reportClock = addMinutesToClock(dateStr, departureHHMM, -reportingMins);
  const arrClock = addMinutesToClock(dateStr, departureHHMM, Math.max(0, durationMins + safeBuffer));
  const fareInfo = getRouteFareRange(route, fareMode, fareValue);
  const effectiveBaseFare = adjustFareValue(Number(route?.base_fare_inr || 0), fareMode, fareValue);

  const stops: DerivedTimelineStop[] = [];
  if (route) {
    stops.push({
      stopName: route.origin_city,
      kind: 'origin',
      offsetMins: 0,
      etaDate: depClock.dateStr,
      etaTimeHHMM: depClock.timeHHMM,
      etaLabel12h: depClock.label12h,
      dayOffset: 0,
      boardingAllowed: true,
      droppingAllowed: false,
      segmentFareInr: 0,
    });

    if (Array.isArray(route.waypoints)) {
      for (const wp of route.waypoints) {
        const off = Math.max(0, Math.round(Number(wp.offset_mins || 0)) + safeBuffer);
        const c = addMinutesToClock(dateStr, departureHHMM, off);
        stops.push({
          stopName: wp.stop_name,
          locality: wp.locality ?? null,
          kind: 'waypoint',
          offsetMins: off,
          etaDate: c.dateStr,
          etaTimeHHMM: c.timeHHMM,
          etaLabel12h: c.label12h,
          dayOffset: c.dayOffset,
          boardingAllowed: wp.boarding_allowed !== false,
          droppingAllowed: wp.dropping_allowed !== false,
          segmentFareInr:
            wp.segment_fare_from_origin_inr !== null &&
            wp.segment_fare_from_origin_inr !== undefined &&
            Number.isFinite(Number(wp.segment_fare_from_origin_inr))
              ? adjustFareValue(Number(wp.segment_fare_from_origin_inr), fareMode, fareValue)
              : null,
        });
      }
    }

    stops.push({
      stopName: route.destination_city,
      kind: 'destination',
      offsetMins: Math.max(0, durationMins + safeBuffer),
      etaDate: arrClock.dateStr,
      etaTimeHHMM: arrClock.timeHHMM,
      etaLabel12h: arrClock.label12h,
      dayOffset: arrClock.dayOffset,
      boardingAllowed: false,
      droppingAllowed: true,
      segmentFareInr: effectiveBaseFare,
    });
  }

  return {
    reportingLabel: reportClock.label12h,
    departureLabel: depClock.label12h,
    arrivalLabel: arrClock.label12h,
    arrivalDate: arrClock.dateStr,
    arrivalTimeHHMM: arrClock.timeHHMM,
    arrivalDayOffset: arrClock.dayOffset,
    stops,
    effectiveBaseFare,
    minFare: fareInfo.minFare,
    maxFare: fareInfo.maxFare,
    fareRangeLabel: fareInfo.label,
    seatCount: getEffectiveRouteSeatCount(route),
  };
}

export function isDepartureInPastIst(dateStr: string, timeHHMM: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{2}:\d{2}/.test(timeHHMM)) return false;
  const iso = `${dateStr}T${timeHHMM.slice(0, 5)}:00+05:30`;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return false;
  return ts <= Date.now();
}
