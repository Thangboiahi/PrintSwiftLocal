'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { useHydrated } from '@/hooks/useHydrated';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BedDouble,
  Bookmark,
  Bus,
  Calendar,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Home,
  Info,
  MapPin,
  Megaphone,
  MessageCircle,
  Minus,
  Navigation,
  Plus,
  Route,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Breadcrumbs } from '@/components/navigation/Breadcrumbs';
import { CrossHubBanner } from '@/components/hub/CrossHubBanner';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ModulePausedGuard } from '@/components/shared/ModulePausedGuard';
import { PanoramaViewer360 } from '@/components/verticals/Panorama360Viewer';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import {
  PhoneInput,
  isValidCountryPhone,
  normalizePhoneToE164,
} from '@/components/ui/PhoneInput';
import { useShare } from '@/components/ui/ShareSheetModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import {
  buildGoogleMapsDirectionsUrl,
  buildInAppDirectionsUrl,
} from '@/lib/map/directions';
import { DynamicListingLocationMap } from '@/components/maps/ListingLocationMapDynamic';
import { setAppStatus } from '@/lib/hooks/useAppStatus';
import { useSavedInterests } from '@/lib/hooks/useSavedInterests';
import { trackAppEvent } from '@/lib/analytics/track';
import { mapDuplicateUtrError } from '@/lib/mediator/types';
import {
  fetchPaymentPolicyForScope,
  type PaymentFeaturePolicyRow,
} from '@/lib/payments/resolver';
import type {
  PaymentIntentRecord,
  VehicleAvailabilityBlockRecord,
  VehicleBookingRecord,
  VehicleFixedRoute,
  VehicleListingRecord,
} from '@/lib/payments/types';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import type { PanoramaScene } from '@/lib/types';
import { buildContextualWhatsAppUrl } from '@/lib/utils/whatsapp';
import { BusSeatBookingModal } from '@/components/verticals/bookings/BusSeatBookingModal';
import {
  BUS_VEHICLE_CATEGORY_LABELS,
  buildOrderedRouteStops,
  formatClockTime12h,
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  normalizeSeatMatrix,
  type BusRouteRecord,
  type BusScheduleRecord,
  type BusVehicleCategory,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import { getTodayIstYmd } from '@/lib/bookings/client-helpers';

export interface VehicleBookedWindow {
  id: string;
  start_time: string;
  end_time: string;
  booking_mode: 'full_vehicle' | 'per_seat';
  seats_booked: number;
  status: string;
}

export interface VehicleDetailOwnerMeta {
  ownerName: string;
  driverName: string | null;
  phone: string | null;
  vehicleTypeName: string;
  vehicleTypeSlug: string | null;
  categoryName?: string | null;
  subcategoryName?: string | null;
  standName?: string | null;
  standAddress?: string | null;
  standLat?: number | null;
  standLng?: number | null;
  counterListingId?: string | null;
  counterListingTitle?: string | null;
}

export interface VehicleReviewItem {
  id: string;
  authorName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

interface VehicleDetailClientProps {
  vehicle: VehicleListingRecord;
  meta: VehicleDetailOwnerMeta;
  initialBlocks: VehicleAvailabilityBlockRecord[];
  initialBookedWindows: VehicleBookedWindow[];
  initialBusRoutes?: BusRouteRecord[];
  initialBusSchedules?: BusScheduleRecord[];
  initialReviews?: VehicleReviewItem[];
}

interface TimelineStopRow {
  key: string;
  stopName: string;
  locality: string | null;
  timeLabel: string | null;
  dayOffset: number;
  kind: 'origin' | 'waypoint' | 'destination';
  boardingAllowed: boolean;
  droppingAllowed: boolean;
  fareFromOriginInr: number | null;
}

// =============================================================================
// Formatting & Domain Helpers
// =============================================================================

function cleanOperatorName(raw: string | null | undefined): string {
  const s = (raw || '').trim();
  if (!s) return '';
  return s
    .replace(
      /\s*\((?:[^)]*(?:mini\s*van|alto|eeco|bike|scooter|scooty|auto|rickshaw|sedan|suv|omni|pickup|truck|van|car|taxi|cab|sumo|bolero|winger|bus|coach|tempo|ev|two[- ]?wheeler|three[- ]?wheeler|four[- ]?wheeler)[^)]*)\)\s*/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCityToken(s: string | null | undefined): string {
  return String(s || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function shortCityName(s: string | null | undefined): string {
  const raw = String(s || '').trim();
  if (!raw) return '';
  // Prefer concise name inside parentheses only if known Lamka alias, else primary token
  if (/churachandpur\s*\(\s*lamka\s*\)/i.test(raw)) return 'Lamka';
  return raw.replace(/\s*\([^)]*\)\s*/g, '').trim() || raw;
}

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseYmdAsIstDate(ymd: string): Date | null {
  const clean = String(ymd || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const d = new Date(`${clean}T00:00:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatHumanDateChip(ymd: string): { primary: string; sub: string | null } {
  const d = parseYmdAsIstDate(ymd);
  if (!d) return { primary: ymd, sub: null };
  const todayYmd = getTodayIstYmd();
  const formatted = d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
  if (ymd.slice(0, 10) === todayYmd) {
    return { primary: 'Today', sub: formatted.replace(/^[^,]+,\s*/, '') };
  }
  const todayDate = parseYmdAsIstDate(todayYmd);
  if (todayDate) {
    const diffDays = Math.round((d.getTime() - todayDate.getTime()) / 86400000);
    if (diffDays === 1) {
      return { primary: 'Tomorrow', sub: formatted.replace(/^[^,]+,\s*/, '') };
    }
  }
  return { primary: formatted, sub: null };
}

function formatHumanDateFull(ymd: string): string {
  const d = parseYmdAsIstDate(ymd);
  if (!d) return ymd;
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function parseTimeToMins(t: string | null | undefined): number | null {
  if (!t) return null;
  const m = String(t).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

function formatMinsAs12h(totalMins: number): string {
  const norm = ((totalMins % 1440) + 1440) % 1440;
  const hh = Math.floor(norm / 60);
  const mm = norm % 60;
  const period = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${period}`;
}

function formatDurationLabel(mins: number | null | undefined): string | null {
  const n = Math.round(Number(mins || 0));
  if (!Number.isFinite(n) || n <= 0) return null;
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function getTripTimingSummary(sched: BusScheduleRecord): {
  depLabel: string;
  arrLabel: string | null;
  dayOffset: number;
  durationLabel: string | null;
} {
  const depMins = parseTimeToMins(sched.departure_time);
  const arrMins = parseTimeToMins(sched.arrival_time);
  const routeDur = Number(sched.route?.estimated_duration_mins || 0);
  const depLabel = formatClockTime12h(sched.departure_time);

  let dayOffset = 0;
  let arrLabel: string | null = sched.arrival_time
    ? formatClockTime12h(sched.arrival_time)
    : null;
  let effectiveDuration = routeDur > 0 ? routeDur : 0;

  if (depMins !== null && routeDur > 0) {
    dayOffset = Math.floor((depMins + routeDur) / 1440);
    if (!arrLabel) {
      arrLabel = formatMinsAs12h(depMins + routeDur);
    }
  } else if (depMins !== null && arrMins !== null) {
    if (arrMins <= depMins) {
      dayOffset = 1;
      effectiveDuration = 1440 - depMins + arrMins;
    } else {
      effectiveDuration = arrMins - depMins;
    }
  }

  return {
    depLabel,
    arrLabel,
    dayOffset,
    durationLabel: formatDurationLabel(effectiveDuration),
  };
}

function buildScheduleTimelineStops(sched: BusScheduleRecord): TimelineStopRow[] {
  if (Array.isArray(sched.stops_snapshot) && sched.stops_snapshot.length > 0) {
    return sched.stops_snapshot.map((st, idx) => ({
      key: `${sched.id}-snap-${idx}-${st.stop_name}`,
      stopName: shortCityName(st.stop_name) || st.stop_name,
      locality: st.locality || null,
      timeLabel: st.eta_time ? formatClockTime12h(st.eta_time) : null,
      dayOffset: Math.max(0, Number(st.day_offset || 0)),
      kind: st.kind,
      boardingAllowed: st.boarding_allowed !== false,
      droppingAllowed: st.dropping_allowed !== false,
      fareFromOriginInr:
        st.segment_fare_from_origin_inr != null
          ? Number(st.segment_fare_from_origin_inr)
          : null,
    }));
  }

  if (!sched.route) return [];
  const depMins = parseTimeToMins(sched.departure_time);
  const ordered = buildOrderedRouteStops(
    {
      ...sched.route,
      base_fare_inr: sched.fare_inr || sched.route.base_fare_inr,
    },
    sched.departure_time
  );
  return ordered.map((st, idx) => {
    const dayOffset =
      depMins !== null && st.offset_mins > 0
        ? Math.floor((depMins + st.offset_mins) / 1440)
        : 0;
    const computedTime =
      depMins !== null
        ? formatMinsAs12h(depMins + st.offset_mins)
        : st.estimated_time_label || null;
    return {
      key: `${sched.id}-ord-${idx}-${st.stop_name}`,
      stopName: shortCityName(st.stop_name) || st.stop_name,
      locality: st.locality || null,
      timeLabel:
        st.kind === 'destination' && sched.arrival_time
          ? formatClockTime12h(sched.arrival_time)
          : computedTime,
      dayOffset,
      kind: st.kind,
      boardingAllowed: st.boarding_allowed,
      droppingAllowed: st.dropping_allowed,
      fareFromOriginInr: st.segment_fare_from_origin_inr,
    };
  });
}

function formatDateRangeShort(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 'Selected window';
  }
  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();

  const dateOpts: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  };
  const timeOpts: Intl.DateTimeFormatOptions = {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  };

  if (sameDay) {
    return `${start.toLocaleDateString('en-IN', dateOpts)} · ${start.toLocaleTimeString(
      'en-IN',
      timeOpts
    )} – ${end.toLocaleTimeString('en-IN', timeOpts)}`;
  }
  return `${start.toLocaleDateString('en-IN', dateOpts)} ${start.toLocaleTimeString(
    'en-IN',
    timeOpts
  )} to ${end.toLocaleDateString('en-IN', dateOpts)} ${end.toLocaleTimeString(
    'en-IN',
    timeOpts
  )}`;
}

function formatBlockReason(reason: string | null | undefined): string {
  const r = String(reason || '').toLowerCase();
  if (r === 'offline_booking') return 'Offline booking';
  if (r === 'maintenance') return 'Maintenance';
  if (r === 'personal') return 'Unavailable';
  return 'Blocked';
}

function hydrateBusRouteClient(
  rt: Record<string, unknown>,
  vehicle: VehicleListingRecord
): BusRouteRecord {
  const baseFare = Number(rt.base_fare_inr ?? 0);
  const rawMode = String(rt.seat_pricing_mode || 'per_seat').toLowerCase();
  const pricingMode: SeatPricingMode =
    rawMode === 'per_person' ? 'per_person' : 'per_seat';
  const matrixSnap = normalizeSeatMatrix(rt.seat_matrix_json, baseFare);
  return {
    id: String(rt.id),
    listing_id: rt.listing_id ? String(rt.listing_id) : null,
    vehicle_listing_id: rt.vehicle_listing_id
      ? String(rt.vehicle_listing_id)
      : vehicle.id,
    hub_id: rt.hub_id ? String(rt.hub_id) : vehicle.origin_hub_id || null,
    route_name: String(rt.route_name || vehicle.title),
    origin_city: String(rt.origin_city || 'Churachandpur (Lamka)'),
    destination_city: String(rt.destination_city || ''),
    boarding_points: normalizeBusRoutePoints(rt.boarding_points),
    dropping_points: normalizeBusRoutePoints(rt.dropping_points),
    waypoints: normalizeBusRouteWaypoints(rt.waypoints),
    corridor_stops: Array.isArray(rt.corridor_stops)
      ? (rt.corridor_stops as unknown[]).map(String)
      : [],
    supports_reverse_leg: Boolean(rt.supports_reverse_leg),
    return_route_id: rt.return_route_id ? String(rt.return_route_id) : null,
    vehicle_category: String(
      rt.vehicle_category || 'ac_bus'
    ) as BusVehicleCategory,
    seat_layout: String(
      rt.seat_layout || '2x2_32'
    ) as BusRouteRecord['seat_layout'],
    seat_pricing_mode: pricingMode,
    seat_matrix_rows: Number(rt.seat_matrix_rows ?? 8),
    seat_matrix_cols: Number(rt.seat_matrix_cols ?? 5),
    seat_matrix_json: matrixSnap,
    total_seats: Number(rt.total_seats ?? vehicle.total_seats ?? 10),
    base_fare_inr: baseFare,
    estimated_duration_mins: rt.estimated_duration_mins
      ? Number(rt.estimated_duration_mins)
      : null,
    amenities: Array.isArray(rt.amenities)
      ? (rt.amenities as unknown[]).map((a) => String(a))
      : [],
    is_active: rt.is_active !== false,
    listing_title: vehicle.title,
    listing_locality: vehicle.stand_locality,
    listing_verified: Boolean(vehicle.is_verified),
    vehicle_title: vehicle.title,
    vehicle_stand_locality: vehicle.stand_locality,
    vehicle_verified: Boolean(vehicle.is_verified),
    // v42m independent doorstep pickup & drop-off policy
    custom_pickup_enabled: Boolean(rt.custom_pickup_enabled),
    custom_pickup_fee_inr: Number(rt.custom_pickup_fee_inr ?? 0),
    custom_pickup_fee_mode:
      rt.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
    custom_pickup_radius_km:
      rt.custom_pickup_radius_km != null
        ? Number(rt.custom_pickup_radius_km)
        : null,
    custom_pickup_area_note:
      typeof rt.custom_pickup_area_note === 'string'
        ? rt.custom_pickup_area_note
        : null,
    custom_dropoff_enabled: Boolean(rt.custom_dropoff_enabled),
    custom_dropoff_fee_inr: Number(rt.custom_dropoff_fee_inr ?? 0),
    custom_dropoff_fee_mode:
      rt.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
    custom_dropoff_radius_km:
      rt.custom_dropoff_radius_km != null
        ? Number(rt.custom_dropoff_radius_km)
        : null,
    custom_dropoff_area_note:
      typeof rt.custom_dropoff_area_note === 'string'
        ? rt.custom_dropoff_area_note
        : null,
  };
}

function formatDoorstepFeeNote(
  feeInr: number | undefined,
  mode: 'per_booking' | 'per_seat' | undefined
): string {
  const amt = Math.round(Number(feeInr || 0));
  if (amt <= 0) return 'Included';
  return `+₹${amt.toLocaleString('en-IN')}${mode === 'per_seat' ? '/seat' : ''}`;
}

// =============================================================================
// Sub-component: Scheduled Departure Card with Vertical Stop Timeline
// =============================================================================

function DepartureTripCard({
  schedule,
  onSelectSeats,
}: {
  schedule: BusScheduleRecord;
  onSelectSeats: (sched: BusScheduleRecord) => void;
}) {
  const [expandedStops, setExpandedStops] = useState(false);
  const avail = schedule.available_seats_count ?? schedule.total_seats;
  const isFull = avail <= 0;
  const timing = getTripTimingSummary(schedule);
  const allStops = useMemo(() => buildScheduleTimelineStops(schedule), [schedule]);
  const hasManyStops = allStops.length > 4;
  const visibleStops =
    expandedStops || !hasManyStops
      ? allStops
      : [allStops[0], allStops[1], allStops[allStops.length - 1]];
  const hiddenCount = hasManyStops && !expandedStops ? allStops.length - 3 : 0;

  const hasPickup = Boolean(schedule.custom_pickup_enabled ?? schedule.route?.custom_pickup_enabled);
  const pickupFee = schedule.custom_pickup_fee_inr ?? schedule.route?.custom_pickup_fee_inr ?? 0;
  const pickupMode = schedule.custom_pickup_fee_mode ?? schedule.route?.custom_pickup_fee_mode;
  const hasDrop = Boolean(schedule.custom_dropoff_enabled ?? schedule.route?.custom_dropoff_enabled);
  const dropFee = schedule.custom_dropoff_fee_inr ?? schedule.route?.custom_dropoff_fee_inr ?? 0;
  const dropMode = schedule.custom_dropoff_fee_mode ?? schedule.route?.custom_dropoff_fee_mode;

  const cleanedTripDriver = schedule.driver_name
    ? cleanOperatorName(schedule.driver_name)
    : '';

  return (
    <article
      data-testid={`vehicle-departure-card-${schedule.id}`}
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 sm:p-4 space-y-3 transition-colors hover:border-[var(--ps-accent)]/45"
    >
      {/* Top Row: Time Window, Overnight +1d badge, Fare & Availability */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
              {formatHumanDateFull(schedule.travel_date)}
            </span>
            {timing.durationLabel && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ps-text-muted)]">
                <Clock className="h-3 w-3 shrink-0" />
                <span>{timing.durationLabel}</span>
              </span>
            )}
            {schedule.status === 'boarding' && (
              <span className="inline-flex items-center rounded-md border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]">
                Boarding Now
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-2 text-[var(--ps-text)]">
            <span className="text-base sm:text-lg font-extrabold tabular-nums">
              {timing.depLabel}
            </span>
            {timing.arrLabel && (
              <>
                <span className="text-xs font-medium text-[var(--ps-text-muted)]">
                  to
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-base sm:text-lg font-extrabold tabular-nums">
                    {timing.arrLabel}
                  </span>
                  {timing.dayOffset > 0 && (
                    <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[var(--ps-text)]">
                      +{timing.dayOffset}d
                    </span>
                  )}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="text-left sm:text-right shrink-0 space-y-0.5">
          <p className="text-base sm:text-lg font-extrabold tabular-nums text-[var(--ps-text)]">
            From ₹{Math.round(Number(schedule.fare_inr || 0)).toLocaleString('en-IN')}
            <span className="text-[11px] font-medium text-[var(--ps-text-muted)]">
              /seat
            </span>
          </p>
          <p
            className={`text-[11px] font-semibold tabular-nums ${
              isFull
                ? 'text-[var(--ps-text-muted)]'
                : 'text-[var(--ps-accent)]'
            }`}
          >
            {isFull
              ? 'Sold out'
              : `${avail} ${avail === 1 ? 'seat' : 'seats'} left`}
          </p>
        </div>
      </div>

      {/* Crisp Vertical Stop Timeline (zero dangling arrows) */}
      {visibleStops.length >= 2 && (
        <div className="relative pl-5 space-y-0">
          {/* Continuous vertical rail */}
          <div
            aria-hidden="true"
            className="absolute left-[7px] top-2.5 bottom-2.5 w-[1.5px] bg-[var(--ps-border)]"
          />
          {visibleStops.map((st, idx) => {
            const isOrigin = st.kind === 'origin';
            const isDest = st.kind === 'destination';
            const showHiddenToggleAfter = idx === 1 && hiddenCount > 0;
            return (
              <React.Fragment key={st.key}>
                <div className="relative flex items-start justify-between gap-2 py-1">
                  <span
                    aria-hidden="true"
                    className={`absolute -left-5 top-[9px] h-2.5 w-2.5 rounded-full border-2 ${
                      isOrigin
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]'
                        : isDest
                          ? 'border-[var(--ps-text)] bg-[var(--ps-text)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                    }`}
                  />
                  <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    {st.timeLabel && (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums text-[var(--ps-text)]">
                        <span>{st.timeLabel}</span>
                        {st.dayOffset > 0 && (
                          <span className="rounded bg-[var(--ps-surface-alt)] px-1 text-[9px] font-bold text-[var(--ps-text-muted)]">
                            +{st.dayOffset}d
                          </span>
                        )}
                      </span>
                    )}
                    <span
                      className={`text-xs ${
                        isOrigin || isDest
                          ? 'font-bold text-[var(--ps-text)]'
                          : 'font-medium text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {st.stopName}
                    </span>
                    {st.locality &&
                      normalizeCityToken(st.locality) !==
                        normalizeCityToken(st.stopName) && (
                        <span className="text-[11px] text-[var(--ps-text-muted)]">
                          {st.locality}
                        </span>
                      )}
                    {!isOrigin && !isDest && (!st.boardingAllowed || !st.droppingAllowed) && (
                      <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0 text-[9px] font-semibold text-[var(--ps-text-muted)]">
                        {st.droppingAllowed ? 'Drop only' : 'Pickup only'}
                      </span>
                    )}
                  </div>
                  {!isOrigin &&
                    st.fareFromOriginInr != null &&
                    st.fareFromOriginInr > 0 && (
                      <span className="shrink-0 text-[11px] font-bold tabular-nums text-[var(--ps-text-muted)]">
                        ₹{Math.round(st.fareFromOriginInr).toLocaleString('en-IN')}
                      </span>
                    )}
                </div>

                {showHiddenToggleAfter && (
                  <div className="relative py-1">
                    <button
                      type="button"
                      onClick={() => setExpandedStops(true)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                      <span>
                        Show {hiddenCount} more stop{hiddenCount === 1 ? '' : 's'}
                      </span>
                    </button>
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {hasManyStops && expandedStops && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setExpandedStops(false)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
              >
                <ChevronUp className="h-3.5 w-3.5" />
                <span>Collapse stops</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Doorstep Pickup / Drop Badges (v42m preserved) */}
      {(hasPickup || hasDrop) && (
        <div className="flex flex-wrap gap-1.5">
          {hasPickup && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
              <Home className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
              <span>Doorstep Pickup · {formatDoorstepFeeNote(pickupFee, pickupMode)}</span>
            </span>
          )}
          {hasDrop && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
              <Home className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
              <span>Doorstep Drop · {formatDoorstepFeeNote(dropFee, dropMode)}</span>
            </span>
          )}
        </div>
      )}

      {/* Footer: Optional reg/notes + Primary Select Seats CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-3">
        <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)]">
          {schedule.vehicle_reg_no && (
            <span className="font-mono font-semibold text-[var(--ps-text)]">
              {schedule.vehicle_reg_no}
            </span>
          )}
          {cleanedTripDriver && (
            <span className="truncate">Driver: {cleanedTripDriver}</span>
          )}
          {schedule.notes && (
            <span className="truncate max-w-[240px]">{schedule.notes}</span>
          )}
        </div>

        <button
          type="button"
          disabled={isFull}
          onClick={() => onSelectSeats(schedule)}
          data-testid={`vehicle-open-seat-map-${schedule.id}`}
          className="inline-flex min-h-[44px] h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 transition-opacity disabled:opacity-45 cursor-pointer w-full sm:w-auto"
        >
          <Users className="h-3.5 w-3.5" />
          <span>{isFull ? 'Sold Out' : 'Select Seats'}</span>
        </button>
      </div>
    </article>
  );
}

// =============================================================================
// Main Client Component
// =============================================================================

export function VehicleDetailClient({
  vehicle,
  meta,
  initialBlocks,
  initialBookedWindows,
  initialBusRoutes = [],
  initialBusSchedules = [],
  initialReviews = [],
}: VehicleDetailClientProps) {
  const { user: authUser, fullName: authFullName } = useAuth();
  const { hubs, activeHub, office, supportWhatsApp } = useAppConfig();
  const { isSaved, toggleSave, isFollowing, toggleFollow } = useSavedInterests();
  const isHydrated = useHydrated();
  const saved = isSaved('vehicle', vehicle.id);
  const followingOwner =
    Boolean(vehicle.owner_id) && isFollowing('author', vehicle.owner_id);

  const displayTitle = vehicle.title.replace(/^\[SAMPLE\]\s*/i, '');
  const cleanStandName = (meta.standName || vehicle.stand_locality || '').trim();
  const standDirectionsHref = buildInAppDirectionsUrl({
    lat: meta.standLat ?? vehicle.lat,
    lng: meta.standLng ?? vehicle.lng,
    label: cleanStandName || displayTitle,
    vehicleId: vehicle.id,
  });

  // Clean operator name (never attach unrelated Pick N Drop vehicle type suffixes)
  const operatorDisplayName = useMemo(() => {
    const cleanedOwner = cleanOperatorName(meta.ownerName);
    const cleanedDriver = cleanOperatorName(meta.driverName);
    return cleanedOwner || cleanedDriver || 'Verified Operator';
  }, [meta.ownerName, meta.driverName]);

  const interHubRouteLabel = useMemo(() => {
    const destIds = Array.isArray(vehicle.destination_hub_ids)
      ? vehicle.destination_hub_ids.filter(Boolean)
      : [];
    if (destIds.length === 0) return null;
    const originName =
      hubs.find((h) => h.id === vehicle.origin_hub_id)?.name ||
      activeHub?.name ||
      'Churachandpur';
    const destNames = destIds
      .map((did) => hubs.find((h) => h.id === did)?.name)
      .filter((name): name is string => Boolean(name && name !== originName));
    if (destNames.length === 0) return null;
    return `${originName} to ${destNames.join(' / ')}`;
  }, [vehicle.origin_hub_id, vehicle.destination_hub_ids, hubs, activeHub?.name]);

  // Media gallery state
  const galleryImages = useMemo(() => {
    const raw: string[] = [];
    if (vehicle.thumbnail_url) raw.push(vehicle.thumbnail_url);
    if (Array.isArray(vehicle.image_urls)) {
      for (const u of vehicle.image_urls) {
        if (u && !raw.includes(u)) raw.push(u);
      }
    }
    return raw
      .map((u) => resolveRemoteMediaUrl(u))
      .filter((u): u is string => Boolean(u));
  }, [vehicle.thumbnail_url, vehicle.image_urls]);

  const [activeImgIdx, setActiveImgIdx] = useState<number>(0);
  const [showPanorama, setShowPanorama] = useState<boolean>(false);

  const panoramaScenes = useMemo<PanoramaScene[]>(() => {
    const raw = [
      ...(Array.isArray(vehicle.panorama_360_urls) ? vehicle.panorama_360_urls : []),
      ...(vehicle.panorama_url ? [vehicle.panorama_url] : []),
    ];
    const urls = Array.from(
      new Set(raw.map((u) => resolveRemoteMediaUrl(u)).filter((u): u is string => !!u))
    );
    return urls.map((imageUrl, idx) => ({
      id: `veh-pano-${vehicle.id}-${idx}`,
      name:
        urls.length > 1
          ? `${displayTitle} — 360° View ${idx + 1}`
          : `${displayTitle} — 360° Cabin View`,
      imageUrl,
      width: 4096,
      height: 2048,
      order: idx,
      isPrimary: idx === 0,
      isEquirectangular: true,
      isSyntheticDemo: false,
      initialYaw: 0,
      initialPitch: 0,
    }));
  }, [vehicle.id, vehicle.panorama_url, vehicle.panorama_360_urls, displayTitle]);

  // Availability windows & scheduled routes/departures (SSR-hydrated, live-refreshable)
  const [blocks, setBlocks] =
    useState<VehicleAvailabilityBlockRecord[]>(initialBlocks);
  const [bookedWindows, setBookedWindows] =
    useState<VehicleBookedWindow[]>(initialBookedWindows);
  const [busRoutes, setBusRoutes] = useState<BusRouteRecord[]>(initialBusRoutes);
  const [busSchedules, setBusSchedules] =
    useState<BusScheduleRecord[]>(initialBusSchedules);
  const [activeBusModalSchedule, setActiveBusModalSchedule] =
    useState<BusScheduleRecord | null>(null);

  const refreshBusDepartures = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const todayYmd = getTodayIstYmd();
      const [routesRes, schedRes] = await Promise.all([
        supabase
          .from('bus_routes')
          .select('*')
          .eq('vehicle_listing_id', vehicle.id)
          .eq('is_active', true),
        supabase
          .from('bus_schedules')
          .select('*, bus_routes!inner(*)')
          .eq('vehicle_listing_id', vehicle.id)
          .in('status', ['scheduled', 'boarding'])
          .gte('travel_date', todayYmd)
          .order('travel_date', { ascending: true })
          .order('departure_time', { ascending: true })
          .limit(60),
      ]);

      if (!routesRes.error && Array.isArray(routesRes.data)) {
        setBusRoutes(
          (routesRes.data as Array<Record<string, unknown>>).map((rt) =>
            hydrateBusRouteClient(rt, vehicle)
          )
        );
      }

      if (schedRes.error || !Array.isArray(schedRes.data) || schedRes.data.length === 0) {
        if (!schedRes.error) setBusSchedules([]);
        return;
      }

      const rows = schedRes.data as Array<Record<string, unknown>>;
      const ids = rows.map((r) => String(r.id));
      const countMap = new Map<
        string,
        { booked_count: number; available_count: number }
      >();
      if (ids.length > 0) {
        const { data: counts } = await supabase.rpc(
          'get_bus_schedules_seat_counts',
          { p_schedule_ids: ids }
        );
        if (Array.isArray(counts)) {
          for (const c of counts as Array<{
            schedule_id: string;
            booked_count: number;
            available_count: number;
          }>) {
            countMap.set(String(c.schedule_id), c);
          }
        }
      }

      const hydrated: BusScheduleRecord[] = rows.map((row) => {
        const rt = (row.bus_routes || {}) as Record<string, unknown>;
        const id = String(row.id);
        const route = hydrateBusRouteClient(rt, vehicle);
        const schedFare = Number(row.fare_inr ?? route.base_fare_inr ?? 0);
        const rawMode = String(
          row.seat_pricing_mode || route.seat_pricing_mode || 'per_seat'
        ).toLowerCase();
        const pricingMode: SeatPricingMode =
          rawMode === 'per_person' ? 'per_person' : 'per_seat';
        const matrixSnap = normalizeSeatMatrix(
          row.seat_matrix_snapshot ?? rt.seat_matrix_json,
          schedFare
        );
        const blocked = Array.isArray(row.blocked_seats)
          ? (row.blocked_seats as unknown[]).map((s) => String(s))
          : [];
        const total = Number(
          row.total_seats ?? route.total_seats ?? vehicle.total_seats ?? 10
        );
        const counts = countMap.get(id);
        const stopsSnapshot = Array.isArray(row.stops_snapshot)
          ? (row.stops_snapshot as BusScheduleRecord['stops_snapshot'])
          : undefined;

        return {
          id,
          route_id: String(row.route_id),
          listing_id: row.listing_id ? String(row.listing_id) : null,
          vehicle_listing_id: vehicle.id,
          hub_id: row.hub_id ? String(row.hub_id) : vehicle.origin_hub_id || null,
          travel_date: String(row.travel_date || ''),
          departure_time: String(row.departure_time || ''),
          arrival_time: row.arrival_time ? String(row.arrival_time) : null,
          vehicle_reg_no: row.vehicle_reg_no ? String(row.vehicle_reg_no) : null,
          driver_name: row.driver_name
            ? cleanOperatorName(String(row.driver_name))
            : null,
          driver_phone: row.driver_phone ? String(row.driver_phone) : null,
          fare_inr: schedFare,
          total_seats: total,
          seat_pricing_mode: pricingMode,
          seat_matrix_snapshot: matrixSnap,
          blocked_seats: blocked,
          status: String(row.status || 'scheduled') as BusScheduleRecord['status'],
          notes: row.notes ? String(row.notes) : null,
          stops_snapshot: stopsSnapshot,
          // v42m doorstep policy snapshot
          custom_pickup_enabled: Boolean(
            row.custom_pickup_enabled ?? rt.custom_pickup_enabled
          ),
          custom_pickup_fee_inr: Number(
            row.custom_pickup_fee_inr ?? rt.custom_pickup_fee_inr ?? 0
          ),
          custom_pickup_fee_mode:
            (row.custom_pickup_fee_mode || rt.custom_pickup_fee_mode) ===
            'per_seat'
              ? 'per_seat'
              : 'per_booking',
          custom_dropoff_enabled: Boolean(
            row.custom_dropoff_enabled ?? rt.custom_dropoff_enabled
          ),
          custom_dropoff_fee_inr: Number(
            row.custom_dropoff_fee_inr ?? rt.custom_dropoff_fee_inr ?? 0
          ),
          custom_dropoff_fee_mode:
            (row.custom_dropoff_fee_mode || rt.custom_dropoff_fee_mode) ===
            'per_seat'
              ? 'per_seat'
              : 'per_booking',
          route,
          booked_seats_count: counts?.booked_count ?? 0,
          available_seats_count:
            counts?.available_count ?? Math.max(0, total - blocked.length),
        };
      });
      setBusSchedules(hydrated);
    } catch {
      // Keep initial SSR data
    }
  }, [vehicle]);

  // Refresh live seat counts on client mount (handles cached pages cleanly)
  useEffect(() => {
    void refreshBusDepartures();
  }, [refreshBusDepartures]);

  const refreshAvailability = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    try {
      const nowIso = new Date().toISOString();
      const [blocksRes, bookingsRes] = await Promise.all([
        supabase
          .from('vehicle_availability_blocks')
          .select(
            'id, vehicle_listing_id, start_time, end_time, reason, notes, created_by, created_at'
          )
          .eq('vehicle_listing_id', vehicle.id)
          .gte('end_time', nowIso)
          .order('start_time', { ascending: true }),
        supabase
          .from('vehicle_bookings')
          .select('id, start_time, end_time, booking_mode, seats_booked, status')
          .eq('vehicle_listing_id', vehicle.id)
          .in('status', [
            'soft_hold',
            'pending_payment_confirm',
            'confirmed',
            'in_progress',
          ])
          .gte('end_time', nowIso)
          .order('start_time', { ascending: true }),
      ]);

      if (blocksRes.data) {
        setBlocks(blocksRes.data as VehicleAvailabilityBlockRecord[]);
      }
      if (bookingsRes.data) {
        setBookedWindows(bookingsRes.data as VehicleBookedWindow[]);
      }
    } catch {
      // Keep initial SSR data
    }
  }, [vehicle.id]);

  // Payment policy resolution (SINGLE AUTHORITATIVE SOURCE across entire page)
  const [vehiclePaymentPolicy, setVehiclePaymentPolicy] =
    useState<PaymentFeaturePolicyRow | null>(null);

  useEffect(() => {
    let active = true;
    void fetchPaymentPolicyForScope('vehicles').then((policy) => {
      if (active) setVehiclePaymentPolicy(policy);
    });
    return () => {
      active = false;
    };
  }, []);

  const escrowRequired = vehiclePaymentPolicy?.escrow_required ?? true;

  const paymentPolicy = useMemo(() => {
    const raw = String(vehicle.payment_policy || '').toLowerCase();
    if (
      raw === 'full_online' ||
      raw === 'fixed_token_plus_cash' ||
      raw === 'pay_at_counter' ||
      raw === 'percentage_escrow'
    ) {
      return raw;
    }
    return 'percentage_escrow';
  }, [vehicle.payment_policy]);

  const isPayAtCounter = paymentPolicy === 'pay_at_counter';
  const configuredTokenInr = Math.max(
    0,
    Math.round(
      Number(
        vehicle.fixed_token_inr ??
          (vehicle as { token_amount_inr?: number | null }).token_amount_inr ??
          0
      )
    )
  );
  const configuredAdvancePct = Math.max(
    5,
    Math.min(100, Number(vehicle.advance_percent || 20))
  );

  const paymentPolicySummary = useMemo(() => {
    if (paymentPolicy === 'pay_at_counter') {
      return {
        shortBadge: 'Pay at Counter',
        title: 'Pay at Counter',
        description:
          'No online payment needed now. Pay the full fare at the boarding counter after confirmation.',
        ctaHint: 'Pay at counter',
      };
    }
    if (paymentPolicy === 'fixed_token_plus_cash') {
      const tokenAmt = Math.max(1, configuredTokenInr || 100);
      const tokenFmt = `₹${tokenAmt.toLocaleString('en-IN')}`;
      return {
        shortBadge: `${tokenFmt} Token + Balance at Boarding`,
        title: `${tokenFmt} Token + Balance at Boarding`,
        description: `Pay a ${tokenFmt} Protected UPI token to hold your seat. Pay the remaining balance when you board.`,
        ctaHint: `${tokenFmt} Protected UPI token`,
      };
    }
    if (paymentPolicy === 'full_online') {
      return {
        shortBadge: 'Full Fare · Protected UPI',
        title: 'Full Fare via Protected UPI',
        description:
          'Pay the full fare via Protected UPI now. Your booking is confirmed once payment is verified.',
        ctaHint: 'Full fare via Protected UPI',
      };
    }
    return {
      shortBadge: `${configuredAdvancePct}% Protected UPI Deposit`,
      title: `${configuredAdvancePct}% Protected UPI Deposit`,
      description: escrowRequired
        ? `Your ${configuredAdvancePct}% Protected UPI deposit is held safely by DD oodle and released only after your boarding code is verified.`
        : `Pay ${configuredAdvancePct}% advance via UPI to lock your slot and pay the remaining balance directly to the operator.`,
      ctaHint: `${configuredAdvancePct}% Protected UPI deposit`,
    };
  }, [paymentPolicy, configuredTokenInr, configuredAdvancePct, escrowRequired]);

  // Booking mode & authoritative single booking section logic
  const hasScheduledRoutes = busRoutes.length > 0 || busSchedules.length > 0;
  const isPerSeatMode = vehicle.booking_mode === 'per_seat';
  const isCharterOnlyMode = vehicle.booking_mode === 'full_vehicle';
  const isBothMode = vehicle.booking_mode === 'both';

  const showScheduledFlow =
    isPerSeatMode || (hasScheduledRoutes && !isCharterOnlyMode);
  const showCharterFlow = isCharterOnlyMode || isBothMode;

  const [activeSectionTab, setActiveSectionTab] = useState<'scheduled' | 'charter'>(
    showScheduledFlow ? 'scheduled' : 'charter'
  );

  useEffect(() => {
    if (showScheduledFlow && !showCharterFlow && activeSectionTab !== 'scheduled') {
      setActiveSectionTab('scheduled');
    } else if (!showScheduledFlow && showCharterFlow && activeSectionTab !== 'charter') {
      setActiveSectionTab('charter');
    }
  }, [showScheduledFlow, showCharterFlow, activeSectionTab]);

  // Taxonomy classification (hide redundant "With Driver" on buses/coaches/sumos/wingers)
  const isBusOrCoach = useMemo(() => {
    const haystack = [
      meta.vehicleTypeSlug,
      meta.vehicleTypeName,
      meta.categoryName,
      meta.subcategoryName,
      vehicle.vehicle_category,
      ...busRoutes.map((r) => r.vehicle_category),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return (
      hasScheduledRoutes ||
      isPerSeatMode ||
      /\b(bus|coach|sleeper|semi[-_ ]?sleeper|sumo|cruiser|winger|tempo|intercity|inter[-_ ]?city|shared\s*cab)\b/.test(
        haystack
      )
    );
  }, [
    meta.vehicleTypeSlug,
    meta.vehicleTypeName,
    meta.categoryName,
    meta.subcategoryName,
    vehicle.vehicle_category,
    busRoutes,
    hasScheduledRoutes,
    isPerSeatMode,
  ]);

  const primaryTaxonomyBadge = useMemo(() => {
    if (meta.subcategoryName) return meta.subcategoryName;
    if (busRoutes[0]?.vehicle_category) {
      return (
        BUS_VEHICLE_CATEGORY_LABELS[busRoutes[0].vehicle_category] ||
        meta.vehicleTypeName
      );
    }
    return meta.vehicleTypeName || meta.categoryName || 'Fleet Vehicle';
  }, [meta.subcategoryName, meta.vehicleTypeName, meta.categoryName, busRoutes]);

  // Combine unique active routes across bus_routes and schedules
  const allBusRoutes = useMemo<BusRouteRecord[]>(() => {
    const map = new Map<string, BusRouteRecord>();
    for (const r of busRoutes) map.set(r.id, r);
    for (const s of busSchedules) {
      if (s.route && !map.has(s.route.id)) {
        map.set(s.route.id, s.route);
      }
    }
    return Array.from(map.values());
  }, [busRoutes, busSchedules]);

  // Outbound / Return direction grouping
  const routeDirections = useMemo(() => {
    if (allBusRoutes.length === 0) {
      return {
        outboundRoute: null as BusRouteRecord | null,
        returnRoute: null as BusRouteRecord | null,
        outboundIds: new Set<string>(),
        returnIds: new Set<string>(),
        hasReturnTab: false,
      };
    }

    const originHint = normalizeCityToken(
      hubs.find((h) => h.id === vehicle.origin_hub_id)?.name ||
        activeHub?.name ||
        vehicle.stand_locality
    );

    const outboundRoute =
      allBusRoutes.find(
        (r) =>
          originHint &&
          (normalizeCityToken(r.origin_city).includes(originHint) ||
            originHint.includes(normalizeCityToken(r.origin_city)))
      ) || allBusRoutes[0];

    const outboundIds = new Set<string>([outboundRoute.id]);
    const returnIds = new Set<string>();
    const outOriginNorm = normalizeCityToken(outboundRoute.origin_city);

    for (const r of allBusRoutes) {
      if (r.id === outboundRoute.id) continue;
      if (
        r.id === outboundRoute.return_route_id ||
        r.return_route_id === outboundRoute.id ||
        (outOriginNorm && normalizeCityToken(r.destination_city) === outOriginNorm)
      ) {
        returnIds.add(r.id);
      } else if (allBusRoutes.length === 2) {
        returnIds.add(r.id);
      } else {
        outboundIds.add(r.id);
      }
    }

    const returnRoute =
      allBusRoutes.find((r) => returnIds.has(r.id)) || null;
    const hasReturnTab =
      returnIds.size > 0 || Boolean(outboundRoute.supports_reverse_leg);

    return {
      outboundRoute,
      returnRoute,
      outboundIds,
      returnIds,
      hasReturnTab,
    };
  }, [allBusRoutes, hubs, vehicle.origin_hub_id, activeHub?.name, vehicle.stand_locality]);

  const [tripDirection, setTripDirection] = useState<'outbound' | 'return'>(
    'outbound'
  );
  const [selectedDateKey, setSelectedDateKey] = useState<string>('upcoming');

  const directionSchedules = useMemo(() => {
    if (allBusRoutes.length === 0) return busSchedules;
    const targetIds =
      tripDirection === 'return'
        ? routeDirections.returnIds
        : routeDirections.outboundIds;
    return busSchedules.filter((s) => targetIds.has(s.route_id));
  }, [allBusRoutes.length, busSchedules, tripDirection, routeDirections]);

  const availableDates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of directionSchedules) {
      const ymd = String(s.travel_date || '').slice(0, 10);
      if (!ymd) continue;
      counts.set(ymd, (counts.get(ymd) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ymd, count]) => ({ ymd, count, ...formatHumanDateChip(ymd) }));
  }, [directionSchedules]);

  // Reset date filter when switching direction if selected date doesn't exist
  const handleSwitchDirection = useCallback((nextDir: 'outbound' | 'return') => {
    setTripDirection(nextDir);
    setSelectedDateKey('upcoming');
  }, []);

  const visibleSchedules = useMemo(() => {
    if (selectedDateKey === 'upcoming') {
      return directionSchedules;
    }
    return directionSchedules.filter(
      (s) => String(s.travel_date || '').slice(0, 10) === selectedDateKey
    );
  }, [directionSchedules, selectedDateKey]);

  // Real charter rates (NEVER fabricate ₹2,500/day!)
  const hasRealHourly = Number(vehicle.rate_hourly_inr || 0) > 0;
  const hasRealDaily = Number(vehicle.rate_daily_inr || 0) > 0;
  const hasRealPerKm = Number(vehicle.rate_per_km_inr || 0) > 0;
  const hasAnyCharterRate = hasRealHourly || hasRealDaily || hasRealPerKm;

  // Authoritative Hero Starting Fare
  const heroStartingFare = useMemo(() => {
    const busFares: number[] = [];
    for (const s of busSchedules) {
      const f = Number(s.fare_inr || 0);
      if (f > 0) busFares.push(f);
    }
    for (const r of allBusRoutes) {
      const f = Number(r.base_fare_inr || 0);
      if (f > 0) busFares.push(f);
    }
    const fixedSeatFares = (
      Array.isArray(vehicle.fixed_routes) ? vehicle.fixed_routes : []
    )
      .map((r) => Number(r.fare_inr || 0))
      .filter((n) => n > 0);

    if (showScheduledFlow && (busFares.length > 0 || fixedSeatFares.length > 0)) {
      const min = Math.min(...busFares, ...fixedSeatFares);
      return {
        prefix: 'From',
        amount: `₹${Math.round(min).toLocaleString('en-IN')}`,
        unit: '/seat',
      };
    }
    if (hasRealDaily) {
      return {
        prefix: null,
        amount: `₹${Math.round(Number(vehicle.rate_daily_inr)).toLocaleString('en-IN')}`,
        unit: '/day',
      };
    }
    if (hasRealHourly) {
      return {
        prefix: null,
        amount: `₹${Math.round(Number(vehicle.rate_hourly_inr)).toLocaleString('en-IN')}`,
        unit: '/hr',
      };
    }
    if (hasRealPerKm) {
      return {
        prefix: null,
        amount: `₹${Math.round(Number(vehicle.rate_per_km_inr)).toLocaleString('en-IN')}`,
        unit: '/km',
      };
    }
    if (fixedSeatFares.length > 0) {
      const min = Math.min(...fixedSeatFares);
      return {
        prefix: 'From',
        amount: `₹${Math.round(min).toLocaleString('en-IN')}`,
        unit: '/seat',
      };
    }
    return null;
  }, [
    busSchedules,
    allBusRoutes,
    vehicle.fixed_routes,
    vehicle.rate_daily_inr,
    vehicle.rate_hourly_inr,
    vehicle.rate_per_km_inr,
    showScheduledFlow,
    hasRealDaily,
    hasRealHourly,
    hasRealPerKm,
  ]);

  // ===========================================================================
  // Charter Booking State (ONLY used when showCharterFlow is true)
  // ===========================================================================
  const charterBookingMode = 'full_vehicle' as const;
  const blockedDateSet = useMemo(
    () =>
      new Set(
        (Array.isArray(vehicle.blocked_dates) ? vehicle.blocked_dates : []).map(
          (d) => String(d).slice(0, 10)
        )
      ),
    [vehicle.blocked_dates]
  );

  const pricingOptions = useMemo<
    Array<{
      value: string;
      label: string;
      description: string;
      kind: 'fixed_route' | 'daily' | 'hourly' | 'per_km';
      route?: VehicleFixedRoute;
    }>
  >(() => {
    const list: Array<{
      value: string;
      label: string;
      description: string;
      kind: 'fixed_route' | 'daily' | 'hourly' | 'per_km';
      route?: VehicleFixedRoute;
    }> = [];

    const fixedRoutes = Array.isArray(vehicle.fixed_routes)
      ? vehicle.fixed_routes
      : [];
    fixedRoutes.forEach((route, idx) => {
      const seatFare = Number(route.fare_inr || 0);
      const fullFare = Number(
        route.full_vehicle_fare_inr ||
          seatFare * Math.max(1, vehicle.total_seats || 4)
      );
      if (fullFare > 0 || seatFare > 0) {
        list.push({
          value: `route:${idx}`,
          label: `${route.origin} to ${route.destination}`,
          description: `Full vehicle ₹${fullFare.toLocaleString('en-IN')}${
            route.duration_label ? ` · ${route.duration_label}` : ''
          }`,
          kind: 'fixed_route',
          route,
        });
      }
    });

    if (hasRealDaily) {
      list.push({
        value: 'rate:daily',
        label: `Daily Charter — ₹${Number(vehicle.rate_daily_inr).toLocaleString('en-IN')} / day`,
        description: 'Multi-hour or multi-day local & highway hire',
        kind: 'daily',
      });
    }
    if (hasRealHourly) {
      list.push({
        value: 'rate:hourly',
        label: `Hourly Charter — ₹${Number(vehicle.rate_hourly_inr).toLocaleString('en-IN')} / hr`,
        description: 'Billed cleanly by selected booking duration',
        kind: 'hourly',
      });
    }
    if (hasRealPerKm) {
      list.push({
        value: 'rate:per_km',
        label: `Per-Km Distance Hire — ₹${Number(vehicle.rate_per_km_inr).toLocaleString('en-IN')} / km`,
        description: 'Estimated total based on expected trip distance',
        kind: 'per_km',
      });
    }

    return list;
  }, [
    vehicle.fixed_routes,
    vehicle.rate_daily_inr,
    vehicle.rate_hourly_inr,
    vehicle.rate_per_km_inr,
    vehicle.total_seats,
    hasRealDaily,
    hasRealHourly,
    hasRealPerKm,
  ]);

  const defaultOptionValue = useMemo(() => {
    if (
      vehicle.pricing_model === 'fixed_route' &&
      pricingOptions.some((o) => o.kind === 'fixed_route')
    ) {
      return pricingOptions.find((o) => o.kind === 'fixed_route')!.value;
    }
    if (
      vehicle.pricing_model === 'hourly' &&
      pricingOptions.some((o) => o.kind === 'hourly')
    ) {
      return 'rate:hourly';
    }
    if (
      vehicle.pricing_model === 'per_km' &&
      pricingOptions.some((o) => o.kind === 'per_km')
    ) {
      return 'rate:per_km';
    }
    if (
      vehicle.pricing_model === 'daily' &&
      pricingOptions.some((o) => o.kind === 'daily')
    ) {
      return 'rate:daily';
    }
    return pricingOptions[0]?.value || '';
  }, [vehicle.pricing_model, pricingOptions]);

  const [selectedPricingKey, setSelectedPricingKey] =
    useState<string>(defaultOptionValue);
  const [estimatedKm, setEstimatedKm] = useState<number>(65);
  const [startLocal, setStartLocal] = useState<string>('');
  const [endLocal, setEndLocal] = useState<string>('');

  useEffect(() => {
    queueMicrotask(() => {
      const start = new Date();
      start.setDate(start.getDate() + 1);
      start.setHours(9, 0, 0, 0);
      const end = new Date();
      end.setDate(end.getDate() + 1);
      end.setHours(17, 0, 0, 0);
      setStartLocal((prev) => prev || toLocalDateTimeInputValue(start));
      setEndLocal((prev) => prev || toLocalDateTimeInputValue(end));
    });
  }, []);

  const [pickupLocation, setPickupLocation] = useState<string>(
    cleanStandName || 'Central Lamka'
  );
  const [dropoffLocation, setDropoffLocation] = useState<string>('');
  const [instructions, setInstructions] = useState<string>('');

  const selectedPricingOption = useMemo(
    () =>
      pricingOptions.find((o) => o.value === selectedPricingKey) ||
      pricingOptions[0] ||
      null,
    [pricingOptions, selectedPricingKey]
  );

  const handleSelectPricingKey = useCallback(
    (nextKey: string) => {
      setSelectedPricingKey(nextKey);
      const matched = pricingOptions.find((o) => o.value === nextKey);
      if (matched?.kind === 'fixed_route' && matched.route) {
        setPickupLocation(matched.route.origin);
        setDropoffLocation(matched.route.destination);
      }
    },
    [pricingOptions]
  );

  const fareBreakdown = useMemo(() => {
    const startMs = new Date(startLocal).getTime();
    const endMs = new Date(endLocal).getTime();
    const validWindow =
      !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs;
    const durationHours = validWindow
      ? Math.max(1, Math.ceil((endMs - startMs) / 3600000))
      : 4;
    const durationDays = validWindow
      ? Math.max(1, Math.ceil((endMs - startMs) / 86400000))
      : 1;

    let totalFare = 0;
    if (selectedPricingOption?.kind === 'fixed_route' && selectedPricingOption.route) {
      const r = selectedPricingOption.route;
      totalFare = Math.round(
        Number(
          r.full_vehicle_fare_inr ||
            Number(r.fare_inr || 0) * Math.max(1, vehicle.total_seats || 4)
        )
      );
    } else if (selectedPricingOption?.kind === 'hourly') {
      totalFare = Math.round(Number(vehicle.rate_hourly_inr || 0) * durationHours);
    } else if (selectedPricingOption?.kind === 'per_km') {
      const km = Math.max(5, Number(estimatedKm) || 20);
      totalFare = Math.round(Number(vehicle.rate_per_km_inr || 0) * km);
    } else if (selectedPricingOption?.kind === 'daily') {
      totalFare = Math.round(Number(vehicle.rate_daily_inr || 0) * durationDays);
    }

    const advanceAmount =
      totalFare <= 0
        ? 0
        : paymentPolicy === 'full_online'
          ? totalFare
          : paymentPolicy === 'pay_at_counter'
            ? 0
            : paymentPolicy === 'fixed_token_plus_cash'
              ? Math.min(totalFare, Math.max(1, configuredTokenInr || 100))
              : Math.max(1, Math.round((totalFare * configuredAdvancePct) / 100));
    const balanceDue = Math.max(0, totalFare - advanceAmount);

    return {
      validWindow,
      durationHours,
      durationDays,
      totalFare,
      advancePct: configuredAdvancePct,
      advanceAmount,
      balanceDue,
    };
  }, [
    paymentPolicy,
    configuredTokenInr,
    configuredAdvancePct,
    startLocal,
    endLocal,
    selectedPricingOption,
    estimatedKm,
    vehicle.total_seats,
    vehicle.rate_hourly_inr,
    vehicle.rate_per_km_inr,
    vehicle.rate_daily_inr,
  ]);

  const overlapConflict = useMemo(() => {
    const s = new Date(startLocal).getTime();
    const e = new Date(endLocal).getTime();
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return null;

    for (const blk of blocks) {
      const bs = new Date(blk.start_time).getTime();
      const be = new Date(blk.end_time).getTime();
      if (s < be && e > bs) {
        return `Selected time overlaps a blocked window (${formatDateRangeShort(
          blk.start_time,
          blk.end_time
        )}).`;
      }
    }

    if (blockedDateSet.size > 0) {
      const cur = new Date(s);
      cur.setHours(0, 0, 0, 0);
      while (cur.getTime() < e) {
        const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(
          2,
          '0'
        )}-${String(cur.getDate()).padStart(2, '0')}`;
        if (blockedDateSet.has(key)) {
          return `Not available on ${cur.toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
          })} — the operator blocked this date.`;
        }
        cur.setDate(cur.getDate() + 1);
      }
    }

    for (const win of bookedWindows) {
      const ws = new Date(win.start_time).getTime();
      const we = new Date(win.end_time).getTime();
      if (s < we && e > ws) {
        return `Vehicle is already reserved during ${formatDateRangeShort(
          win.start_time,
          win.end_time
        )}.`;
      }
    }

    return null;
  }, [startLocal, endLocal, blocks, bookedWindows, blockedDateSet]);

  // Reservation FormModal & Payment modal state
  const [reserveModalOpen, setReserveModalOpen] = useState<boolean>(false);
  const [riderPhone, setRiderPhone] = useState<string>('');
  const [reserveTouched, setReserveTouched] = useState<{
    pickup: boolean;
    phone: boolean;
  }>({ pickup: false, phone: false });
  const [reserveSubmitAttempted, setReserveSubmitAttempted] =
    useState<boolean>(false);
  const [isReserving, setIsReserving] = useState<boolean>(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<VehicleBookingRecord | null>(
    null
  );
  const [activeIntent, setActiveIntent] = useState<PaymentIntentRecord | null>(
    null
  );
  const [upiDetails, setUpiDetails] = useState<{
    upiId: string;
    upiPayeeName: string;
  }>({
    upiId: 'ddoodle.upi@upi',
    upiPayeeName: 'DD oodle Protected UPI',
  });
  const [paymentModalOpen, setPaymentModalOpen] = useState<boolean>(false);

  const pickupError = useMemo(() => {
    if (!pickupLocation.trim()) return 'Enter a pickup landmark or stand address.';
    if (pickupLocation.trim().length < 3) return 'Pickup address is too short.';
    return null;
  }, [pickupLocation]);

  const riderPhoneError = useMemo(() => {
    if (!riderPhone.trim()) return 'Enter a callback mobile number for the operator.';
    if (!isValidCountryPhone(riderPhone)) {
      return 'Enter a valid 10-digit Indian mobile number (+91).';
    }
    return null;
  }, [riderPhone]);

  const isReserveFormValid =
    fareBreakdown.validWindow &&
    !overlapConflict &&
    !pickupError &&
    !riderPhoneError;

  const reserveValidationSummary = useMemo(() => {
    if (!fareBreakdown.validWindow) {
      return 'End date & time must be after start date & time.';
    }
    if (overlapConflict) return overlapConflict;
    if (pickupError) return pickupError;
    if (riderPhoneError) return riderPhoneError;
    return null;
  }, [fareBreakdown.validWindow, overlapConflict, pickupError, riderPhoneError]);

  const isReserveFormDirty = useMemo(
    () =>
      Boolean(
        pickupLocation.trim() ||
          dropoffLocation.trim() ||
          instructions.trim() ||
          riderPhone.trim()
      ),
    [pickupLocation, dropoffLocation, instructions, riderPhone]
  );

  const openReservationModal = (e: React.FormEvent) => {
    e.preventDefault();
    setBookingError(null);
    if (!authUser) {
      setBookingError('Please sign in to reserve this vehicle and lock your slot.');
      return;
    }
    if (!fareBreakdown.validWindow) {
      setBookingError('End date/time must be after start date/time.');
      return;
    }
    if (overlapConflict) {
      setBookingError(overlapConflict);
      return;
    }
    setReserveSubmitAttempted(false);
    setReserveModalOpen(true);
  };

  const executeReserveAndPay = async () => {
    setBookingError(null);
    if (!authUser) {
      setBookingError('Please sign in to reserve this vehicle and lock your slot.');
      return;
    }
    if (!isReserveFormValid) {
      setReserveSubmitAttempted(true);
      setBookingError(
        reserveValidationSummary || 'Please review the highlighted fields.'
      );
      return;
    }

    setIsReserving(true);
    setAppStatus('saving', 'Locking vehicle slot…');

    try {
      const startIso = new Date(startLocal).toISOString();
      const endIso = new Date(endLocal).toISOString();
      const normalizedRiderPhone =
        normalizePhoneToE164(riderPhone) || riderPhone.trim();
      const combinedInstructions = [
        normalizedRiderPhone ? `Rider phone: ${normalizedRiderPhone}` : null,
        instructions.trim() || null,
      ]
        .filter(Boolean)
        .join(' · ');

      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'create_vehicle_booking_with_intent',
        {
          p_vehicle_listing_id: vehicle.id,
          p_booking_mode: charterBookingMode,
          p_seats_booked: Math.max(1, vehicle.total_seats || 4),
          p_seat_labels: null,
          p_start_time: startIso,
          p_end_time: endIso,
          p_pickup_location: pickupLocation.trim(),
          p_dropoff_location: dropoffLocation.trim() || null,
          p_instructions: combinedInstructions || null,
          p_total_fare_inr: fareBreakdown.totalFare,
          p_pricing_key: selectedPricingOption?.value || selectedPricingKey,
          p_estimated_km:
            selectedPricingOption?.kind === 'per_km'
              ? Math.max(5, Number(estimatedKm) || 20)
              : null,
        }
      );

      if (rpcErr) {
        throw new Error(
          mapDuplicateUtrError(
            rpcErr.message || 'Could not reserve this time slot.'
          )
        );
      }

      const payload = (rpcData || {}) as {
        booking?: VehicleBookingRecord;
        payment_intent?: PaymentIntentRecord | null;
      };

      if (!payload.booking || (!payload.payment_intent && !isPayAtCounter)) {
        throw new Error('Booking reservation returned an incomplete response.');
      }

      setCreatedBooking(payload.booking);
      if (!payload.payment_intent) {
        trackAppEvent({
          event_type: 'booking_create',
          feature_area: 'vehicles',
          target_id: vehicle.id,
          root_key: charterBookingMode,
        });
        setReserveModalOpen(false);
        setActiveIntent(null);
        setAppStatus(
          'success',
          'Request sent — the operator will confirm. Pay at the counter.'
        );
        void refreshAvailability();
        return;
      }

      trackAppEvent({
        event_type: 'booking_create',
        feature_area: 'vehicles',
        target_id: vehicle.id,
        root_key: charterBookingMode,
      });

      let resolvedIntent: PaymentIntentRecord = payload.payment_intent;
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) {
          const bookingHubId =
            vehicle.origin_hub_id ||
            (activeHub?.id && !activeHub.id.startsWith('fallback-')
              ? activeHub.id
              : undefined);
          const res = await fetch('/api/payments/create-intent', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              purpose: 'vehicle_booking',
              referenceId: payload.booking.id,
              hubId: bookingHubId,
            }),
          });
          if (res.ok) {
            const json = (await res.json()) as {
              intent?: PaymentIntentRecord;
              upi_id?: string;
              upi_payee_name?: string;
            };
            if (json.intent) resolvedIntent = json.intent;
            if (json.upi_id || json.upi_payee_name) {
              setUpiDetails({
                upiId: json.upi_id || 'ddoodle.upi@upi',
                upiPayeeName: json.upi_payee_name || 'DD oodle Protected UPI',
              });
            }
          }
        }
      } catch {
        // Fallback to default UPI details
      }

      setReserveModalOpen(false);
      setActiveIntent(resolvedIntent);
      setPaymentModalOpen(true);
      setAppStatus('success', 'Slot held for 20 minutes — complete Protected UPI payment');
      void refreshAvailability();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to lock vehicle slot.';
      setBookingError(mapDuplicateUtrError(msg));
      setAppStatus('error', 'Reservation failed');
    } finally {
      setIsReserving(false);
    }
  };

  // ===========================================================================
  // Rider Reviews (real DB data only; Write a Review inside <FormModal />)
  // ===========================================================================
  const [reviews, setReviews] = useState<VehicleReviewItem[]>(initialReviews);
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(false);
  const [reviewModalOpen, setReviewModalOpen] = useState<boolean>(false);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewText, setReviewText] = useState<string>('');
  const [reviewTouched, setReviewTouched] = useState<boolean>(false);
  const [reviewSubmitAttempted, setReviewSubmitAttempted] = useState<boolean>(false);
  const [reviewSubmitting, setReviewSubmitting] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSubmitted, setReviewSubmitted] = useState<boolean>(false);

  const reviewStats = useMemo(() => {
    if (reviews.length === 0) return { count: 0, avg: null as string | null };
    const sum = reviews.reduce((acc, r) => acc + r.rating, 0);
    return { count: reviews.length, avg: (sum / reviews.length).toFixed(1) };
  }, [reviews]);

  const reviewFieldError =
    reviewText.trim().length < 3
      ? 'Write at least a few words about your ride (3+ characters).'
      : null;

  const loadVehicleReviews = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setReviewsLoading(true);
    try {
      const { data, error } = await supabase
        .from('vehicle_reviews')
        .select('id, reviewer_name, rating, comment, created_at')
        .eq('vehicle_listing_id', vehicle.id)
        .order('created_at', { ascending: false })
        .limit(30);
      if (!error && Array.isArray(data)) {
        setReviews(
          data.map((row) => ({
            id: String(row.id),
            authorName: String(row.reviewer_name || 'Local Rider'),
            rating: Math.max(1, Math.min(5, Number(row.rating) || 5)),
            comment: String(row.comment || ''),
            createdAt: row.created_at
              ? new Date(String(row.created_at)).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  timeZone: 'Asia/Kolkata',
                })
              : '',
          }))
        );
      }
    } finally {
      setReviewsLoading(false);
    }
  }, [vehicle.id]);

  const handleSubmitReview = async () => {
    setReviewSubmitAttempted(true);
    setReviewError(null);
    if (reviewFieldError) return;
    if (!authUser?.id) {
      setReviewError('Please sign in to post a rider review.');
      return;
    }
    const rawReviewerName = (
      authFullName ||
      authUser.email?.split('@')[0] ||
      ''
    ).trim();
    const reviewerName =
      rawReviewerName.length >= 2
        ? rawReviewerName.slice(0, 80).trim()
        : 'Local Rider';
    setReviewSubmitting(true);
    try {
      const { error } = await supabase.from('vehicle_reviews').insert({
        vehicle_listing_id: vehicle.id,
        reviewer_name: reviewerName,
        rating: reviewRating,
        comment: reviewText.trim(),
      });
      if (error) {
        throw new Error(
          /duplicate|unique/i.test(error.message)
            ? 'You have already reviewed this vehicle.'
            : /row-level security/i.test(error.message)
              ? 'Vehicle owners and assigned drivers cannot review their own vehicle.'
              : error.message
        );
      }
      setReviewText('');
      setReviewTouched(false);
      setReviewSubmitAttempted(false);
      setReviewRating(5);
      setReviewSubmitted(true);
      setReviewModalOpen(false);
      setAppStatus('success', 'Review posted');
      await loadVehicleReviews();
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : 'Unable to post your review right now.'
      );
    } finally {
      setReviewSubmitting(false);
    }
  };

  // Share & WhatsApp helpers
  const { openShareSheet, openShareToBulletin } = useShare();

  const sharePriceLabel = heroStartingFare
    ? `${heroStartingFare.prefix ? `${heroStartingFare.prefix} ` : ''}${heroStartingFare.amount}${heroStartingFare.unit}`
    : null;

  const whatsappHref = useMemo(() => {
    const cleanPhone = meta.phone || supportWhatsApp || office.whatsapp || '';
    const vehicleUrl =
      isHydrated && typeof window !== 'undefined'
        ? `${window.location.origin}/vehicles/${encodeURIComponent(vehicle.id)}`
        : null;
    return buildContextualWhatsAppUrl(cleanPhone, {
      type: 'listing_enquiry',
      listingTitle: displayTitle,
      locality: cleanStandName,
      hub: activeHub?.name || null,
      url: vehicleUrl,
      customNote: showScheduledFlow
        ? 'I am inquiring about upcoming seat availability and departure timings.'
        : 'I am inquiring about vehicle charter availability and rates.',
    });
  }, [
    isHydrated,
    meta.phone,
    supportWhatsApp,
    office.whatsapp,
    vehicle.id,
    displayTitle,
    cleanStandName,
    activeHub?.name,
    showScheduledFlow,
  ]);

  const selectModalOptions: CustomSelectOption[] = useMemo(
    () =>
      pricingOptions.map((o) => ({
        value: o.value,
        label: o.label,
        description: o.description,
      })),
    [pricingOptions]
  );

  // Stand address deduplication for map card (never repeat "Tuibong Stand" 4×)
  const mapAddressLine = useMemo(() => {
    const stand = cleanStandName;
    const addr = (meta.standAddress || '').trim();
    if (addr && normalizeCityToken(addr) !== normalizeCityToken(stand)) {
      return addr;
    }
    return stand || 'Churachandpur, Manipur';
  }, [cleanStandName, meta.standAddress]);

  const scrollToBookingSection = useCallback(() => {
    const el = document.getElementById('vehicle-booking-section');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // Corridor Fare Summary rows (for scheduled vehicles)
  const corridorSummaryRoutes = useMemo(() => {
    return allBusRoutes.map((rt) => {
      const stops = buildOrderedRouteStops(rt, null);
      const pricedStops = stops
        .filter((s) => s.kind !== 'origin' && s.segment_fare_from_origin_inr != null && s.segment_fare_from_origin_inr > 0)
        .map((s) => ({
          name: shortCityName(s.stop_name) || s.stop_name,
          fare: Math.round(Number(s.segment_fare_from_origin_inr)),
        }));
      return {
        id: rt.id,
        origin: shortCityName(rt.origin_city) || rt.origin_city,
        destination: shortCityName(rt.destination_city) || rt.destination_city,
        baseFare: Math.round(Number(rt.base_fare_inr || 0)),
        durationLabel: formatDurationLabel(rt.estimated_duration_mins),
        pricedStops,
        customPickupEnabled: Boolean(rt.custom_pickup_enabled),
        customPickupFeeInr: Number(rt.custom_pickup_fee_inr || 0),
        customPickupFeeMode: rt.custom_pickup_fee_mode,
        customDropoffEnabled: Boolean(rt.custom_dropoff_enabled),
        customDropoffFeeInr: Number(rt.custom_dropoff_fee_inr || 0),
        customDropoffFeeMode: rt.custom_dropoff_fee_mode,
      };
    });
  }, [allBusRoutes]);

  const activeCharterRateTiles = useMemo(() => {
    const tiles: Array<{ label: string; value: string }> = [];
    if (hasRealHourly) {
      tiles.push({
        label: 'Hourly Rate',
        value: `₹${Math.round(Number(vehicle.rate_hourly_inr)).toLocaleString('en-IN')}`,
      });
    }
    if (hasRealDaily) {
      tiles.push({
        label: 'Daily Charter',
        value: `₹${Math.round(Number(vehicle.rate_daily_inr)).toLocaleString('en-IN')}`,
      });
    }
    if (hasRealPerKm) {
      tiles.push({
        label: 'Per Km',
        value: `₹${Math.round(Number(vehicle.rate_per_km_inr)).toLocaleString('en-IN')}/km`,
      });
    }
    return tiles;
  }, [
    hasRealHourly,
    hasRealDaily,
    hasRealPerKm,
    vehicle.rate_hourly_inr,
    vehicle.rate_daily_inr,
    vehicle.rate_per_km_inr,
  ]);

  const showTariffCard =
    corridorSummaryRoutes.length > 0 ||
    activeCharterRateTiles.length > 0 ||
    (Array.isArray(vehicle.fixed_routes) && vehicle.fixed_routes.length > 0);

  return (
    <div className="min-h-dvh overflow-x-clip bg-[var(--ps-bg)] text-[var(--ps-text)] pb-28 md:pb-12">
      <div className="mx-auto max-w-6xl px-3 sm:px-5 pt-2 space-y-5">
        {/* Compact Sub-Navigation Bar (no duplicate booking button) */}
        <div className="relative sm:sticky sm:top-[var(--header-visible-height,56px)] z-[40] pointer-events-none pt-1 pb-1 flex flex-wrap items-center justify-between gap-2 transition-[top] duration-300 ease-out">
          <div className="pointer-events-auto inline-flex w-fit max-w-full items-center gap-2 rounded-2xl border border-[var(--ps-border)]/85 bg-[var(--ps-surface)]/95 px-2 py-1.5 shadow-sm backdrop-blur-md">
            <Link
              href="/bookings?tab=vehicles"
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Vehicles</span>
            </Link>
            <div className="hidden sm:block min-w-0 pr-1">
              <Breadcrumbs
                items={[
                  { label: 'Explore', href: '/explore' },
                  {
                    label: 'Vehicles & Fleet',
                    href: '/bookings?tab=vehicles',
                  },
                  { label: displayTitle },
                ]}
              />
            </div>
          </div>

          <div className="pointer-events-auto inline-flex w-fit max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--ps-border)]/85 bg-[var(--ps-surface)]/95 px-2 py-1.5 shadow-sm backdrop-blur-md">
            {vehicle.owner_id && authUser?.id !== vehicle.owner_id && (
              <button
                type="button"
                onClick={() => void toggleFollow('author', vehicle.owner_id)}
                data-testid="vehicle-follow-owner-btn"
                className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  followingOwner
                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
                }`}
              >
                {followingOwner ? (
                  <>
                    <UserCheck className="h-3.5 w-3.5" />
                    <span>Following</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Follow</span>
                  </>
                )}
              </button>
            )}

            <ActionMenuDropdown
              triggerLabel="More"
              align="right"
              testId="vehicle-more-menu"
              items={[
                {
                  id: 'save',
                  label: saved ? 'Saved in Bookmarks' : 'Save Vehicle',
                  icon: (
                    <Bookmark
                      className={`h-3.5 w-3.5 ${saved ? 'fill-current' : ''}`}
                    />
                  ),
                  onClick: () => void toggleSave('vehicle', vehicle.id),
                },
                {
                  id: 'share',
                  label: 'Share QR Card',
                  description: 'WhatsApp / Status PNG with QR code',
                  icon: <Share2 className="h-3.5 w-3.5" />,
                  onClick: () => {
                    const origin =
                      typeof window !== 'undefined' ? window.location.origin : '';
                    openShareSheet({
                      title: displayTitle,
                      subtitle:
                        interHubRouteLabel ||
                        `${primaryTaxonomyBadge} · ${cleanStandName}`,
                      text: `Book ${displayTitle} (${cleanStandName}) on DD oodle.`,
                      url: origin
                        ? `${origin}/vehicles/${encodeURIComponent(vehicle.id)}`
                        : `/vehicles/${encodeURIComponent(vehicle.id)}`,
                      imageUrl: galleryImages[0] || null,
                      categoryLabel: primaryTaxonomyBadge,
                      verticalBadge: showScheduledFlow
                        ? 'Intercity Ride'
                        : 'Vehicle Charter',
                      locality: cleanStandName,
                      priceLabel: sharePriceLabel,
                      isVerified: Boolean(vehicle.is_verified),
                      bulletinEntity: {
                        entityType: 'vehicle',
                        entityId: vehicle.id,
                        title: displayTitle,
                        subtitle:
                          interHubRouteLabel ||
                          `${primaryTaxonomyBadge} · ${cleanStandName}`,
                        priceLabel: sharePriceLabel,
                        imageUrl: galleryImages[0] || null,
                        url: `/vehicles/${encodeURIComponent(vehicle.id)}`,
                        localityName: cleanStandName || null,
                        hubId: vehicle.origin_hub_id || null,
                      },
                    });
                  },
                },
                {
                  id: 'bulletin',
                  label: 'Post to Bulletin',
                  icon: <Megaphone className="h-3.5 w-3.5" />,
                  onClick: () => {
                    openShareToBulletin({
                      entityType: 'vehicle',
                      entityId: vehicle.id,
                      title: displayTitle,
                      subtitle:
                        interHubRouteLabel ||
                        `${primaryTaxonomyBadge} · ${cleanStandName}`,
                      priceLabel: sharePriceLabel,
                      imageUrl: galleryImages[0] || null,
                      url: `/vehicles/${encodeURIComponent(vehicle.id)}`,
                      localityName: cleanStandName || null,
                      hubId: vehicle.origin_hub_id || null,
                    });
                  },
                },
                ...(Number.isFinite(vehicle.lat) && Number.isFinite(vehicle.lng)
                  ? [
                      {
                        id: 'directions-inapp',
                        label: 'Directions on Explore Map',
                        icon: <Route className="h-3.5 w-3.5" />,
                        href: standDirectionsHref,
                      },
                      {
                        id: 'directions-gmaps',
                        label: 'Open in Google Maps',
                        icon: <Route className="h-3.5 w-3.5" />,
                        href: buildGoogleMapsDirectionsUrl({
                          lat: meta.standLat ?? vehicle.lat,
                          lng: meta.standLng ?? vehicle.lng,
                          label: cleanStandName || displayTitle,
                        }),
                        external: true,
                      },
                    ]
                  : []),
              ]}
            />

            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="vehicle-whatsapp-btn"
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors"
            >
              <MessageCircle className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>WhatsApp</span>
            </a>
          </div>
        </div>

        {/* Cross-Hub Deep Link Banner */}
        <CrossHubBanner
          itemHubId={vehicle.origin_hub_id}
          itemTypeLabel="vehicle"
        />

        {/* ================================================================= */}
        {/* 1. HERO SECTION — Media/360° FIRST + Title, Stand & Starting Fare */}
        {/* ================================================================= */}
        <section
          aria-label="Vehicle Overview"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
        >
          {/* Left: Media & 360° Cabin View */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="lg:col-span-7 overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-xs flex flex-col"
          >
            {panoramaScenes.length > 0 && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] px-3 py-2 bg-[var(--ps-bg)]">
                <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Vehicle Media &amp; 360° Cabin View
                </span>
                <div className="inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setShowPanorama(false)}
                    className={`min-h-[36px] rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      !showPanorama
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    Photos ({Math.max(1, galleryImages.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPanorama(true)}
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      showPanorama
                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                    }`}
                  >
                    <Compass className="h-3.5 w-3.5" />
                    <span>360° Cabin</span>
                  </button>
                </div>
              </div>
            )}

            {showPanorama && panoramaScenes.length > 0 ? (
              <div className="p-2 flex-1">
                <PanoramaViewer360
                  panoramas={panoramaScenes}
                  propertyTitle={displayTitle}
                  coordinates={{ lat: vehicle.lat, lng: vehicle.lng }}
                />
              </div>
            ) : (
              <div className="relative aspect-[16/10] w-full flex-1 bg-[var(--ps-surface-alt)]">
                {galleryImages[activeImgIdx] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={galleryImages[activeImgIdx]}
                    alt={displayTitle}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[var(--ps-surface-alt)] text-[var(--ps-text)] px-6 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]">
                      {isBusOrCoach ? (
                        <Bus className="h-7 w-7 text-[var(--ps-accent)]" />
                      ) : (
                        <Car className="h-7 w-7 text-[var(--ps-accent)]" />
                      )}
                    </div>
                    <p className="text-sm font-bold">{displayTitle}</p>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {primaryTaxonomyBadge}
                      {cleanStandName ? ` · ${cleanStandName}` : ''}
                    </p>
                  </div>
                )}

                {/* Minimal Hero Overlay Badges (no redundant With Driver on buses) */}
                <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--ps-surface)]/92 backdrop-blur-xs border border-[var(--ps-border)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text)] shadow-xs">
                    {isBusOrCoach ? (
                      <Bus className="h-3 w-3 text-[var(--ps-accent)]" />
                    ) : (
                      <Car className="h-3 w-3 text-[var(--ps-accent)]" />
                    )}
                    <span>{primaryTaxonomyBadge}</span>
                  </span>
                  {!isBusOrCoach && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--ps-surface)]/92 backdrop-blur-xs border border-[var(--ps-border)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text)] shadow-xs">
                      <UserCheck className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>{vehicle.with_driver ? 'With Driver' : 'Self-Drive'}</span>
                    </span>
                  )}
                  {vehicle.is_verified && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-accent-fg)] shadow-xs">
                      <ShieldCheck className="h-3 w-3" />
                      <span>Verified</span>
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Thumbnail Strip */}
            {!showPanorama && galleryImages.length > 1 && (
              <div className="flex gap-2 overflow-x-auto border-t border-[var(--ps-border)] p-2.5 bg-[var(--ps-bg)]">
                {galleryImages.map((imgUrl, idx) => (
                  <button
                    key={`${imgUrl}-${idx}`}
                    type="button"
                    onClick={() => setActiveImgIdx(idx)}
                    className={`h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition-all cursor-pointer ${
                      idx === activeImgIdx
                        ? 'border-[var(--ps-accent)] opacity-100'
                        : 'border-transparent opacity-65 hover:opacity-100'
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imgUrl}
                      alt={`${displayTitle} view ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </motion.div>

          {/* Right: Title, Taxonomy, Stand + Directions, Starting Fare & Operator */}
          <div className="lg:col-span-5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-xs flex flex-col justify-between gap-4">
            <div className="space-y-3">
              {/* Taxonomy Pill Row */}
              <div
                className="flex flex-wrap items-center gap-1.5"
                data-testid="vehicle-taxonomy-pills"
              >
                {meta.categoryName && (
                  <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    {meta.categoryName}
                  </span>
                )}
                <span className="inline-flex items-center rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2.5 py-0.5 text-[11px] font-bold text-[var(--ps-accent)]">
                  {primaryTaxonomyBadge}
                </span>
                {interHubRouteLabel && (
                  <span
                    data-testid="vehicle-title-interhub-pill"
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text)]"
                  >
                    <Route className="h-3 w-3 text-[var(--ps-accent)]" />
                    <span>{interHubRouteLabel}</span>
                  </span>
                )}
              </div>

              {/* Title */}
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--ps-text)] leading-tight">
                {displayTitle}
              </h1>

              {/* Verified Stand + 1-tap Directions Link */}
              {cleanStandName && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ps-text)]">
                    <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                    <span>{cleanStandName}</span>
                  </span>
                  <Link
                    href={standDirectionsHref}
                    data-testid="vehicle-stand-directions-pill"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors"
                  >
                    <Navigation className="h-3 w-3 text-[var(--ps-accent)]" />
                    <span>Directions</span>
                  </Link>
                </div>
              )}

              {/* Prominent Starting Fare */}
              {heroStartingFare ? (
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-3 flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)] block">
                      Starting Fare
                    </span>
                    <p className="text-2xl font-extrabold tabular-nums text-[var(--ps-text)] leading-tight mt-0.5">
                      {heroStartingFare.prefix && (
                        <span className="text-xs font-semibold text-[var(--ps-text-muted)] mr-1">
                          {heroStartingFare.prefix}
                        </span>
                      )}
                      {heroStartingFare.amount}
                      <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                        {heroStartingFare.unit}
                      </span>
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{vehicle.total_seats} Seats</span>
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-3 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                    Fare available on enquiry
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    <Users className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                    <span>{vehicle.total_seats} Seats</span>
                  </span>
                </div>
              )}

              {/* Real Rating + Single Authoritative Payment Policy */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {reviewStats.count > 0 && reviewStats.avg ? (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 font-bold text-[var(--ps-text)]">
                    <Star className="h-3.5 w-3.5 fill-current text-[var(--ps-accent)]" />
                    <span className="tabular-nums">{reviewStats.avg}</span>
                    <span className="font-medium text-[var(--ps-text-muted)]">
                      ({reviewStats.count}{' '}
                      {reviewStats.count === 1 ? 'review' : 'reviews'})
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 font-medium text-[var(--ps-text-muted)]">
                    <Star className="h-3.5 w-3.5" />
                    <span>No reviews yet</span>
                  </span>
                )}

                <span
                  data-testid="vehicle-hero-payment-policy"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2.5 py-1 font-bold text-[var(--ps-accent)]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>{paymentPolicySummary.shortBadge}</span>
                </span>
              </div>

              {vehicle.description && (
                <p className="text-xs sm:text-sm leading-relaxed text-[var(--ps-text-muted)]">
                  {vehicle.description}
                </p>
              )}

              {/* Feature Chips */}
              {Array.isArray(vehicle.features) && vehicle.features.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {vehicle.features.map((feat) => (
                    <span
                      key={feat}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]"
                    >
                      <Sparkles className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
                      <span>{feat}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Operator Attribution + Jump CTA */}
            <div className="space-y-3 border-t border-[var(--ps-border)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="text-[var(--ps-text-muted)] min-w-0 truncate">
                  Operated by{' '}
                  <span className="font-bold text-[var(--ps-text)]">
                    {operatorDisplayName}
                  </span>
                </p>
                {meta.counterListingId && meta.counterListingTitle && (
                  <Link
                    href={`/listing/${encodeURIComponent(meta.counterListingId)}`}
                    data-testid="vehicle-counter-storefront-pill"
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors"
                  >
                    <span>Counter: {meta.counterListingTitle}</span>
                  </Link>
                )}
              </div>

              <button
                type="button"
                onClick={scrollToBookingSection}
                className="inline-flex min-h-[44px] h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 transition-opacity cursor-pointer"
              >
                {showScheduledFlow ? (
                  <>
                    <Calendar className="h-4 w-4" />
                    <span>See Departures &amp; Select Seats</span>
                  </>
                ) : (
                  <>
                    <Calendar className="h-4 w-4" />
                    <span>Check Dates &amp; Reserve</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* ================================================================= */}
        {/* 2. SINGLE AUTHORITATIVE BOOKING SECTION                           */}
        {/* ================================================================= */}
        <section
          id="vehicle-booking-section"
          className="scroll-mt-[calc(var(--header-visible-height,56px)+16px)]"
        >
          <ModulePausedGuard module="vehicle_bookings" compact>
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 shadow-xs space-y-4">
              {/* Header + Optional Dual-Mode Segmented Switcher (ONLY when booking_mode === 'both') */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ps-border)] pb-3">
                <div className="space-y-0.5 min-w-0">
                  <h2 className="text-base sm:text-lg font-extrabold text-[var(--ps-text)] flex items-center gap-2">
                    {activeSectionTab === 'scheduled' ? (
                      <Route className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                    ) : (
                      <Calendar className="h-4 w-4 text-[var(--ps-accent)] shrink-0" />
                    )}
                    <span>
                      {activeSectionTab === 'scheduled'
                        ? 'Scheduled Departures'
                        : 'Private Vehicle Charter'}
                    </span>
                  </h2>
                  <p
                    className="text-xs text-[var(--ps-text-muted)]"
                    data-testid="vehicle-payment-policy-title"
                  >
                    {paymentPolicySummary.title}
                  </p>
                </div>

                {showScheduledFlow && showCharterFlow && (
                  <div
                    role="tablist"
                    aria-label="Booking Type"
                    className="inline-flex w-full sm:w-auto rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1 gap-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeSectionTab === 'scheduled'}
                      onClick={() => setActiveSectionTab('scheduled')}
                      data-testid="vehicle-mode-tab-scheduled"
                      className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-[38px] rounded-lg px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                        activeSectionTab === 'scheduled'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      Scheduled Seats
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeSectionTab === 'charter'}
                      onClick={() => setActiveSectionTab('charter')}
                      data-testid="vehicle-mode-tab-charter"
                      className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-[38px] rounded-lg px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                        activeSectionTab === 'charter'
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      Private Charter
                    </button>
                  </div>
                )}
              </div>

              {/* ---------------- A. SCHEDULED DEPARTURES PICKER ---------------- */}
              {showScheduledFlow && activeSectionTab === 'scheduled' && (
                <div
                  data-testid="vehicle-scheduled-departures"
                  className="space-y-4"
                >
                  {/* Outbound | Return Pills */}
                  {routeDirections.hasReturnTab && (
                    <div className="grid grid-cols-2 gap-2 max-w-md">
                      <button
                        type="button"
                        onClick={() => handleSwitchDirection('outbound')}
                        data-testid="vehicle-dir-outbound"
                        className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                          tripDirection === 'outbound'
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                        }`}
                      >
                        <span className="block text-xs font-extrabold leading-tight">
                          Outbound
                        </span>
                        {routeDirections.outboundRoute && (
                          <span
                            className={`block text-[10px] truncate mt-0.5 ${
                              tripDirection === 'outbound'
                                ? 'opacity-90'
                                : 'text-[var(--ps-text-muted)]'
                            }`}
                          >
                            {shortCityName(
                              routeDirections.outboundRoute.origin_city
                            )}{' '}
                            to{' '}
                            {shortCityName(
                              routeDirections.outboundRoute.destination_city
                            )}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSwitchDirection('return')}
                        data-testid="vehicle-dir-return"
                        className={`min-h-[44px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                          tripDirection === 'return'
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                        }`}
                      >
                        <span className="block text-xs font-extrabold leading-tight">
                          Return
                        </span>
                        <span
                          className={`block text-[10px] truncate mt-0.5 ${
                            tripDirection === 'return'
                              ? 'opacity-90'
                              : 'text-[var(--ps-text-muted)]'
                          }`}
                        >
                          {routeDirections.returnRoute
                            ? `${shortCityName(routeDirections.returnRoute.origin_city)} to ${shortCityName(routeDirections.returnRoute.destination_city)}`
                            : routeDirections.outboundRoute
                              ? `${shortCityName(routeDirections.outboundRoute.destination_city)} to ${shortCityName(routeDirections.outboundRoute.origin_city)}`
                              : 'Return leg'}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* v43a: Zero-billing cached route map preview link */}
                  {(() => {
                    const activePreviewRoute =
                      tripDirection === 'return'
                        ? routeDirections.returnRoute || routeDirections.outboundRoute
                        : routeDirections.outboundRoute;
                    if (!activePreviewRoute) return null;
                    return (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                        <span className="truncate text-[11px] font-semibold text-[var(--ps-text-muted)]">
                          {activePreviewRoute.route_name}
                        </span>
                        <Link
                          href={`/explore?showRoute=${encodeURIComponent(activePreviewRoute.id)}&vehicle=${encodeURIComponent(vehicle.id)}`}
                          data-testid="vehicle-view-route-map-btn"
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                        >
                          <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          <span>View Route on Map</span>
                        </Link>
                      </div>
                    );
                  })()}

                  {/* Compact Horizontal Date Chips */}
                  {availableDates.length > 0 && (
                    <div
                      role="group"
                      aria-label="Filter departures by date"
                      className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedDateKey('upcoming')}
                        data-testid="vehicle-date-chip-upcoming"
                        className={`shrink-0 min-h-[44px] rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          selectedDateKey === 'upcoming'
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                        }`}
                      >
                        All ({directionSchedules.length})
                      </button>

                      {availableDates.map((d) => {
                        const active = selectedDateKey === d.ymd;
                        return (
                          <button
                            key={d.ymd}
                            type="button"
                            onClick={() => setSelectedDateKey(d.ymd)}
                            data-testid={`vehicle-date-chip-${d.ymd}`}
                            className={`shrink-0 min-h-[44px] rounded-xl border px-3.5 py-1.5 text-center transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                            }`}
                          >
                            <span className="block text-xs font-bold leading-tight whitespace-nowrap">
                              {d.primary}
                            </span>
                            <span
                              className={`block text-[10px] leading-tight mt-0.5 whitespace-nowrap ${
                                active ? 'opacity-90' : 'text-[var(--ps-text-muted)]'
                              }`}
                            >
                              {d.sub
                                ? `${d.sub} · ${d.count}`
                                : `${d.count} ${d.count === 1 ? 'trip' : 'trips'}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Departure Cards List */}
                  {visibleSchedules.length > 0 ? (
                    <div className="space-y-3">
                      {visibleSchedules.map((sched) => (
                        <DepartureTripCard
                          key={sched.id}
                          schedule={sched}
                          onSelectSeats={(s) => setActiveBusModalSchedule(s)}
                        />
                      ))}

                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-2.5">
                      <Calendar className="h-7 w-7 mx-auto text-[var(--ps-text-muted)]" />
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-[var(--ps-text)]">
                          {tripDirection === 'return'
                            ? 'No return departures published yet'
                            : 'No upcoming scheduled departures yet'}
                        </p>
                        <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
                          Message {operatorDisplayName} on WhatsApp to check the next
                          confirmed departure date and reserve seats directly.
                        </p>
                      </div>
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 transition-opacity"
                      >
                        <MessageCircle className="h-4 w-4" />
                        <span>Ask Operator on WhatsApp</span>
                      </a>
                    </div>
                  )}

                  {/* Single Payment Policy Callout */}
                  <div className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text-muted)]">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                    <p>
                      <strong className="text-[var(--ps-text)]">
                        {paymentPolicySummary.title}:
                      </strong>{' '}
                      {paymentPolicySummary.description}
                    </p>
                  </div>
                </div>
              )}

              {/* ---------------- B. PRIVATE CHARTER FLOW ---------------- */}
              {showCharterFlow && activeSectionTab === 'charter' && (
                <div className="space-y-4">
                  {/* Created Booking Receipt Banner */}
                  {createdBooking && (
                    <div
                      data-testid="vehicle-booking-receipt-card"
                      className="rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ps-text)]">
                          <CheckCircle2 className="h-4 w-4 text-[var(--ps-accent)]" />
                          <span>Slot Reserved · {createdBooking.booking_code}</span>
                        </span>
                        {activeIntent && activeIntent.status === 'awaiting_payment' && (
                          <button
                            type="button"
                            onClick={() => setPaymentModalOpen(true)}
                            data-testid="vehicle-receipt-pay-btn"
                            className="min-h-[44px] rounded-lg bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] cursor-pointer"
                          >
                            {paymentPolicy === 'full_online'
                              ? 'Pay Fare'
                              : paymentPolicy === 'fixed_token_plus_cash'
                                ? 'Pay Token'
                                : 'Pay Deposit'}
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="rounded-lg bg-[var(--ps-surface)] px-2.5 py-1.5 border border-[var(--ps-border)]">
                          <span className="text-[var(--ps-text-muted)] block">
                            Start Trip Code
                          </span>
                          <span className="font-mono text-sm font-extrabold tracking-widest text-[var(--ps-text)]">
                            {createdBooking.start_otp || '—'}
                          </span>
                        </div>
                        <div className="rounded-lg bg-[var(--ps-surface)] px-2.5 py-1.5 border border-[var(--ps-border)]">
                          <span className="text-[var(--ps-text-muted)] block">
                            End Trip Code
                          </span>
                          <span className="font-mono text-sm font-extrabold tracking-widest text-[var(--ps-text)]">
                            {createdBooking.end_otp || '—'}
                          </span>
                        </div>
                      </div>
                      {Number(createdBooking.balance_due_inr || 0) > 0 && (
                        <p
                          className="text-[11px] font-semibold text-[var(--ps-text)]"
                          data-testid="vehicle-receipt-balance"
                        >
                          Pay ₹
                          {Number(createdBooking.balance_due_inr).toLocaleString(
                            'en-IN'
                          )}{' '}
                          at boarding / counter
                        </p>
                      )}
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        Status:{' '}
                        <strong
                          className="text-[var(--ps-text)]"
                          data-testid="vehicle-receipt-status"
                        >
                          {!createdBooking.payment_intent_id
                            ? 'Request sent — waiting for operator confirmation'
                            : activeIntent?.status === 'pending_manual'
                              ? 'UTR submitted — awaiting verification'
                              : activeIntent?.status === 'succeeded'
                                ? 'Confirmed'
                                : '20-min Soft Hold (complete Protected UPI payment)'}
                        </strong>
                      </p>
                    </div>
                  )}

                  {pricingOptions.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-2.5">
                      <Car className="h-7 w-7 mx-auto text-[var(--ps-text-muted)]" />
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-[var(--ps-text)]">
                          Custom Charter Quote
                        </p>
                        <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
                          This operator has not published flat online charter rates
                          yet. Contact {operatorDisplayName} on WhatsApp for a trip
                          quote.
                        </p>
                      </div>
                      <a
                        href={whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 transition-opacity"
                      >
                        <MessageCircle className="h-4 w-4" />
                        <span>Request Charter Quote</span>
                      </a>
                    </div>
                  ) : (
                    <form onSubmit={openReservationModal} className="space-y-3.5">
                      {/* Single Payment Policy Strip */}
                      <div className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 text-xs text-[var(--ps-text-muted)]">
                        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                        <p>
                          <strong className="text-[var(--ps-text)]">
                            {paymentPolicySummary.title}:
                          </strong>{' '}
                          {paymentPolicySummary.description}
                        </p>
                      </div>

                      {/* Route / Tariff Selector */}
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-[var(--ps-text)] block">
                          Tariff Plan
                        </label>
                        <CustomSelectModal
                          value={selectedPricingKey}
                          onChange={handleSelectPricingKey}
                          options={selectModalOptions}
                          label="Select Tariff Plan"
                          placeholder="Choose a tariff plan…"
                        />
                      </div>

                      {/* Estimated Distance (only for per-km hire) */}
                      {selectedPricingOption?.kind === 'per_km' && (
                        <div className="space-y-1">
                          <label className="text-xs font-bold text-[var(--ps-text)] block">
                            Estimated Trip Distance (km)
                          </label>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label="Decrease distance"
                              onClick={() =>
                                setEstimatedKm((km) => Math.max(5, km - 10))
                              }
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <input
                              type="number"
                              min={5}
                              max={1500}
                              value={estimatedKm}
                              onChange={(e) =>
                                setEstimatedKm(
                                  Math.max(5, Number(e.target.value) || 5)
                                )
                              }
                              className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-center text-sm font-bold tabular-nums text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
                            />
                            <button
                              type="button"
                              aria-label="Increase distance"
                              onClick={() =>
                                setEstimatedKm((km) => Math.min(1500, km + 10))
                              }
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Start & End Pickers */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <CustomDateTimeInput
                          label="Start Date & Time *"
                          mode="datetime"
                          value={startLocal}
                          onChange={(val) => setStartLocal(val)}
                          clearable={false}
                          testId="vehicle-booking-start"
                        />
                        <CustomDateTimeInput
                          label="End Date & Time *"
                          mode="datetime"
                          value={endLocal}
                          onChange={(val) => setEndLocal(val)}
                          clearable={false}
                          testId="vehicle-booking-end"
                        />
                      </div>

                      {/* Blocked / Booked Windows */}
                      {(blocks.length > 0 || bookedWindows.length > 0) && (
                        <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5">
                          <p className="text-[11px] font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>Unavailable Windows</span>
                          </p>
                          <ul className="space-y-1 max-h-28 overflow-y-auto text-[11px] text-[var(--ps-text-muted)]">
                            {blocks.slice(0, 6).map((b) => (
                              <li
                                key={b.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate">
                                  {formatDateRangeShort(b.start_time, b.end_time)}
                                </span>
                                <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                  {formatBlockReason(b.reason)}
                                </span>
                              </li>
                            ))}
                            {bookedWindows.slice(0, 6).map((w) => (
                              <li
                                key={w.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate">
                                  {formatDateRangeShort(w.start_time, w.end_time)}
                                </span>
                                <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                                  {w.booking_mode === 'full_vehicle'
                                    ? 'Reserved'
                                    : `${w.seats_booked} seat(s) booked`}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {overlapConflict && (
                        <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <span>{overlapConflict}</span>
                        </div>
                      )}

                      {/* Live Fare Summary */}
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--ps-text-muted)]">
                            Estimated Total Fare
                          </span>
                          <span className="font-bold tabular-nums text-[var(--ps-text)]">
                            ₹{fareBreakdown.totalFare.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[var(--ps-accent)]">
                          <span className="font-semibold">
                            {isPayAtCounter
                              ? 'Pay Online Now'
                              : paymentPolicy === 'fixed_token_plus_cash'
                                ? 'Booking Token (Protected UPI)'
                                : paymentPolicy === 'full_online'
                                  ? 'Full Fare (Protected UPI)'
                                  : `Deposit (${fareBreakdown.advancePct}% Protected UPI)`}
                          </span>
                          <span className="text-sm font-extrabold tabular-nums">
                            ₹{fareBreakdown.advanceAmount.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="flex items-center justify-between border-t border-[var(--ps-border)] pt-1.5 text-[var(--ps-text-muted)]">
                          <span>
                            {isPayAtCounter
                              ? 'Pay at Counter'
                              : 'Balance Due at Boarding'}
                          </span>
                          <span className="font-bold tabular-nums text-[var(--ps-text)]">
                            ₹{fareBreakdown.balanceDue.toLocaleString('en-IN')}
                          </span>
                        </div>
                      </div>

                      {bookingError && !reserveModalOpen && (
                        <div
                          role="alert"
                          className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
                        >
                          <Info className="mt-0.5 h-4 w-4 shrink-0" />
                          <span>{bookingError}</span>
                        </div>
                      )}

                      {!authUser ? (
                        <Link
                          href="/login"
                          className="inline-flex min-h-[44px] h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 transition-opacity"
                        >
                          <Navigation className="h-4 w-4" />
                          <span>Sign In to Reserve</span>
                        </Link>
                      ) : (
                        <button
                          type="submit"
                          disabled={
                            isReserving ||
                            !fareBreakdown.validWindow ||
                            Boolean(overlapConflict) ||
                            fareBreakdown.totalFare <= 0
                          }
                          data-testid="vehicle-reserve-btn"
                          className="inline-flex min-h-[44px] h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] hover:opacity-95 transition-opacity disabled:opacity-45 cursor-pointer"
                        >
                          <ShieldCheck className="h-4 w-4" />
                          <span>
                            {isPayAtCounter
                              ? 'Continue · Pay at Counter'
                              : `Continue · ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} ${
                                  fareBreakdown.balanceDue > 0 ? 'Deposit' : 'Fare'
                                }`}
                          </span>
                        </button>
                      )}
                    </form>
                  )}
                </div>
              )}
            </div>
          </ModulePausedGuard>
        </section>

        {/* ================================================================= */}
        {/* 3. CORRIDOR FARES / TARIFFS (no empty — | — | — charter cards!)   */}
        {/* ================================================================= */}
        {showTariffCard && (
          <section
            data-testid="vehicle-corridor-fares"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3.5"
          >
            <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)] flex items-center gap-2">
              <Route className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>
                {corridorSummaryRoutes.length > 0
                  ? 'Route & Stop Fares'
                  : 'Charter Tariffs'}
              </span>
            </h2>

            {/* Scheduled Corridor Summary (e.g. Lamka -> Aizawl ₹750 · Lengpui ₹950) */}
            {corridorSummaryRoutes.length > 0 && (
              <div className="space-y-2.5">
                {corridorSummaryRoutes.map((rt) => (
                  <div
                    key={rt.id}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs sm:text-sm font-bold text-[var(--ps-text)]">
                        {rt.origin} to {rt.destination}
                        {rt.durationLabel && (
                          <span className="ml-2 text-[11px] font-medium text-[var(--ps-text-muted)]">
                            {rt.durationLabel}
                          </span>
                        )}
                      </p>
                      {rt.baseFare > 0 && (
                        <span className="text-xs sm:text-sm font-extrabold tabular-nums text-[var(--ps-accent)]">
                          ₹{rt.baseFare.toLocaleString('en-IN')}/seat
                        </span>
                      )}
                    </div>

                    {rt.pricedStops.length > 0 && (
                      <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                        {rt.pricedStops
                          .map((ps) => `${ps.name} ₹${ps.fare.toLocaleString('en-IN')}`)
                          .join(' · ')}
                      </p>
                    )}

                    {(rt.customPickupEnabled || rt.customDropoffEnabled) && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {rt.customPickupEnabled && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
                            <Home className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
                            <span>
                              Doorstep Pickup ·{' '}
                              {formatDoorstepFeeNote(
                                rt.customPickupFeeInr,
                                rt.customPickupFeeMode
                              )}
                            </span>
                          </span>
                        )}
                        {rt.customDropoffEnabled && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
                            <Home className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
                            <span>
                              Doorstep Drop ·{' '}
                              {formatDoorstepFeeNote(
                                rt.customDropoffFeeInr,
                                rt.customDropoffFeeMode
                              )}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Non-zero Charter Rate Tiles ONLY */}
            {activeCharterRateTiles.length > 0 && (
              <div
                className={`grid gap-2.5 text-center ${
                  activeCharterRateTiles.length === 1
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : activeCharterRateTiles.length === 2
                      ? 'grid-cols-2'
                      : 'grid-cols-3'
                }`}
              >
                {activeCharterRateTiles.map((tile) => (
                  <div
                    key={tile.label}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                  >
                    <span className="text-[11px] text-[var(--ps-text-muted)] block">
                      {tile.label}
                    </span>
                    <span className="text-base font-extrabold tabular-nums text-[var(--ps-text)]">
                      {tile.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Legacy Fixed Routes (only when no bus_routes exist) */}
            {corridorSummaryRoutes.length === 0 &&
              Array.isArray(vehicle.fixed_routes) &&
              vehicle.fixed_routes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {vehicle.fixed_routes.map((rt, idx) => (
                    <div
                      key={`${rt.origin}-${rt.destination}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                          {rt.origin} to {rt.destination}
                        </p>
                        {rt.duration_label && (
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Est. {rt.duration_label}
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        {Number(rt.fare_inr || 0) > 0 && (
                          <p className="text-xs font-extrabold tabular-nums text-[var(--ps-accent)]">
                            ₹{Number(rt.fare_inr).toLocaleString('en-IN')}/seat
                          </p>
                        )}
                        {Number(rt.full_vehicle_fare_inr || 0) > 0 && (
                          <p className="text-[11px] tabular-nums text-[var(--ps-text-muted)]">
                            Full ₹
                            {Number(rt.full_vehicle_fare_inr).toLocaleString(
                              'en-IN'
                            )}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
          </section>
        )}

        {/* ================================================================= */}
        {/* 4. STAND LOCATION & DIRECTIONS (deduplicated; clear watermark)    */}
        {/* ================================================================= */}
        {Number.isFinite(vehicle.lat) && Number.isFinite(vehicle.lng) && (
          <section className="space-y-2">
            <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)] flex items-center gap-2 px-0.5">
              <MapPin className="h-4 w-4 text-[var(--ps-accent)]" />
              <span>Stand Location &amp; Directions</span>
            </h2>
            {/* Passing locality={null} removes the bottom-left overlay badge that collides with Google's watermark and deduplicates repeated stand labels */}
            <DynamicListingLocationMap
              listingId={vehicle.id}
              title={displayTitle}
              locality={null}
              address={mapAddressLine}
              coordinates={{
                lat: meta.standLat ?? vehicle.lat,
                lng: meta.standLng ?? vehicle.lng,
              }}
              listingVertical="vehicle"
              exploreHrefOverride={standDirectionsHref}
              compact
            />
          </section>
        )}

        {/* ================================================================= */}
        {/* 5. RIDER REVIEWS (real count, FormModal composer)                 */}
        {/* ================================================================= */}
        <section
          data-testid="vehicle-reviews-section"
          className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Star className="h-4 w-4 text-[var(--ps-accent)] fill-current" />
              <h2 className="text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
                Rider Reviews ({reviewStats.count})
              </h2>
              {reviewStats.avg && (
                <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--ps-text)]">
                  {reviewStats.avg} / 5
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setReviewError(null);
                setReviewSubmitAttempted(false);
                setReviewModalOpen(true);
              }}
              data-testid="vehicle-write-review-btn"
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer"
            >
              <Star className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>Write a Review</span>
            </button>
          </div>

          {reviewSubmitted && (
            <p
              data-testid="vehicle-review-success"
              className="rounded-xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-3 py-2 text-xs font-semibold text-[var(--ps-accent)]"
            >
              Thank you! Your rider review has been posted.
            </p>
          )}

          <div className="space-y-2">
            {reviewsLoading && <div className="dd-shimmer h-16 rounded-xl" />}
            {!reviewsLoading && reviews.length === 0 && (
              <p className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 text-center text-xs text-[var(--ps-text-muted)]">
                No rider reviews yet — be the first to share your ride experience.
              </p>
            )}
            {reviews.map((rev) => (
              <div
                key={rev.id}
                className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--ps-text)]">
                    {rev.authorName}
                  </span>
                  <div className="flex items-center gap-1 text-[11px] text-[var(--ps-accent)]">
                    {Array.from({ length: rev.rating }).map((_, i) => (
                      <Star key={i} className="h-3 w-3 fill-current" />
                    ))}
                    {rev.createdAt && (
                      <span className="ml-1.5 text-[11px] text-[var(--ps-text-muted)]">
                        {rev.createdAt}
                      </span>
                    )}
                  </div>
                </div>
                <p className="text-xs sm:text-sm text-[var(--ps-text-muted)] leading-relaxed">
                  {rev.comment}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Subtle Overnight Stay Cross-Link (below content, never blocking hero/booking) */}
        <Link
          href="/explore?category=hotels_homestays"
          data-testid="vehicle-overnight-stay-tip"
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors min-h-[44px]"
        >
          <span className="flex items-center gap-2 min-w-0">
            <BedDouble className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span className="truncate">
              Staying overnight at your destination? Browse verified Hotels &amp;
              Homestays
            </span>
          </span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
        </Link>
      </div>

      {/* Write a Review FormModal */}
      <FormModal
        isOpen={reviewModalOpen}
        onClose={() => {
          setReviewModalOpen(false);
          setReviewError(null);
        }}
        title="Write a Rider Review"
        subtitle={displayTitle}
        isDirty={reviewText.trim().length > 0}
        isValid={Boolean(authUser?.id) && !reviewFieldError}
        validationSummary={
          !authUser?.id
            ? ['Please sign in before posting a review.']
            : reviewFieldError
              ? [reviewFieldError]
              : undefined
        }
        onSubmitAttempt={() => {
          setReviewSubmitAttempted(true);
          setReviewTouched(true);
        }}
        submitLabel="Post Review"
        confirmSubmitTitle="Post your rider review?"
        confirmSubmitDescription={`Share your ${reviewRating}-star experience for ${displayTitle} publicly.`}
        isSubmitting={reviewSubmitting}
        onSubmit={handleSubmitReview}
        successToastMessage="Review posted."
      >
        <div className="space-y-4">
          {!authUser?.id && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs">
              <span className="text-[var(--ps-text-muted)]">
                Sign in to share your verified ride feedback.
              </span>
              <Link
                href="/login"
                className="inline-flex min-h-[44px] items-center rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-bold text-[var(--btn-primary-fg)] shrink-0"
              >
                Sign In
              </Link>
            </div>
          )}

          <div className="space-y-1.5">
            <span className="block text-xs font-bold text-[var(--ps-text)]">
              Rating
            </span>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((starVal) => (
                <button
                  key={starVal}
                  type="button"
                  onClick={() => setReviewRating(starVal)}
                  aria-label={`Rate ${starVal} stars`}
                  aria-pressed={starVal <= reviewRating}
                  data-testid={`vehicle-review-star-${starVal}`}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-accent)] hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
                >
                  <Star
                    className={`h-5 w-5 ${
                      starVal <= reviewRating ? 'fill-current' : 'opacity-30'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="vehicle-review-textarea"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Your Experience <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="vehicle-review-textarea"
              rows={4}
              maxLength={1000}
              value={reviewText}
              onChange={(e) => {
                setReviewText(e.target.value);
                if (!reviewTouched && e.target.value.length > 0) {
                  setReviewTouched(true);
                }
                setReviewSubmitted(false);
              }}
              onBlur={() => setReviewTouched(true)}
              data-testid="vehicle-review-input"
              placeholder="Punctuality, cabin comfort, luggage handling, staff behaviour…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-sm text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
            />
            {(reviewTouched || reviewSubmitAttempted) && reviewFieldError && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {reviewFieldError}
              </p>
            )}
          </div>

          {reviewError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{reviewError}</span>
            </div>
          )}
        </div>
      </FormModal>

      {/* Reserve Private Charter FormModal */}
      <FormModal
        isOpen={reserveModalOpen}
        onClose={() => {
          setReserveModalOpen(false);
          setBookingError(null);
        }}
        title={`Reserve ${displayTitle}`}
        subtitle={`Private Charter · ${formatDateRangeShort(startLocal, endLocal)}`}
        hints={[
          'Your slot is held for 20 minutes once reserved so you can complete Protected UPI payment.',
          'You will receive Start & End Trip verification codes immediately after reservation.',
        ]}
        cautions={[
          `${paymentPolicySummary.title}: ${paymentPolicySummary.description}`,
          'Each UPI UTR reference can only be submitted once — double-check before submitting.',
        ]}
        isDirty={isReserveFormDirty}
        isValid={isReserveFormValid}
        validationSummary={
          reserveValidationSummary ? [reserveValidationSummary] : undefined
        }
        onSubmitAttempt={() => {
          setReserveSubmitAttempted(true);
          setReserveTouched({ pickup: true, phone: true });
        }}
        submitLabel={
          isPayAtCounter
            ? 'Send Booking Request'
            : `Lock Slot & Pay ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')}`
        }
        confirmSubmitTitle={
          isPayAtCounter
            ? 'Send this booking request?'
            : 'Confirm private charter reservation?'
        }
        confirmSubmitDescription={
          isPayAtCounter
            ? `Request ${displayTitle}. The operator confirms it and you pay ₹${fareBreakdown.totalFare.toLocaleString('en-IN')} at the counter.`
            : `Lock ${displayTitle} and proceed to Protected UPI checkout for ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')}.`
        }
        confirmSubmitImpact={`Total est. ₹${fareBreakdown.totalFare.toLocaleString('en-IN')} · Due now ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} · Balance ₹${fareBreakdown.balanceDue.toLocaleString('en-IN')}`}
        isSubmitting={isReserving}
        onSubmit={executeReserveAndPay}
      >
        <div className="space-y-4">
          {/* Single Authoritative Payment Protection Strip */}
          <div className="flex items-start gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-xs text-[var(--ps-text-muted)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <div>
              <p
                className="font-bold text-[var(--ps-text)]"
                data-testid="vehicle-reserve-policy-strip"
              >
                {paymentPolicySummary.title}
              </p>
              <p className="mt-0.5 text-[11px]">
                {isPayAtCounter
                  ? `Total ₹${fareBreakdown.totalFare.toLocaleString('en-IN')} payable at the counter after confirmation.`
                  : fareBreakdown.balanceDue > 0
                    ? `Pay ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} now via Protected UPI · Balance ₹${fareBreakdown.balanceDue.toLocaleString('en-IN')} at boarding.`
                    : `Pay ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} now via Protected UPI · Nothing due at boarding.`}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="vehicle-reserve-pickup"
                className="block text-xs font-bold text-[var(--ps-text)]"
              >
                Pickup Location <span className="text-rose-500">*</span>
              </label>
              <input
                id="vehicle-reserve-pickup"
                type="text"
                value={pickupLocation}
                onChange={(e) => setPickupLocation(e.target.value)}
                onBlur={() =>
                  setReserveTouched((prev) => ({ ...prev, pickup: true }))
                }
                placeholder="e.g. Lamka Police Station"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
              />
              {(reserveTouched.pickup || reserveSubmitAttempted) && pickupError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {pickupError}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="vehicle-reserve-dropoff"
                className="block text-xs font-bold text-[var(--ps-text)]"
              >
                Drop-off / Destination
              </label>
              <input
                id="vehicle-reserve-dropoff"
                type="text"
                value={dropoffLocation}
                onChange={(e) => setDropoffLocation(e.target.value)}
                placeholder="e.g. Imphal Airport"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[var(--ps-text)]">
              Rider Callback Phone <span className="text-rose-500">*</span>
            </label>
            <PhoneInput
              value={riderPhone}
              onChange={(val) => {
                setRiderPhone(val);
                if (!reserveTouched.phone && val.length > 0) {
                  setReserveTouched((prev) => ({ ...prev, phone: true }));
                }
              }}
              error={
                reserveTouched.phone || reserveSubmitAttempted
                  ? riderPhoneError || undefined
                  : undefined
              }
              required
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="vehicle-reserve-notes"
              className="block text-xs font-bold text-[var(--ps-text)]"
            >
              Trip Notes (Optional)
            </label>
            <textarea
              id="vehicle-reserve-notes"
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Luggage count, landmark, child seat or stopover request…"
              className="w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 text-sm text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
            />
          </div>

          {bookingError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{bookingError}</span>
            </div>
          )}
        </div>
      </FormModal>

      {/* Protected UPI Payment Modal */}
      <UniversalPaymentModal
        open={paymentModalOpen}
        intent={activeIntent}
        upiId={upiDetails.upiId}
        upiPayeeName={upiDetails.upiPayeeName}
        title={`Payment for ${displayTitle}`}
        subtitle={
          createdBooking
            ? `Booking ${createdBooking.booking_code} · Balance ₹${Number(
                createdBooking.balance_due_inr || 0
              ).toLocaleString('en-IN')} due at boarding`
            : undefined
        }
        onSubmitted={(updated) => {
          setActiveIntent(updated);
          void refreshAvailability();
        }}
        onClose={() => setPaymentModalOpen(false)}
      />

      {/* Interactive 2D Seat Booking Modal (v42m doorstep support intact) */}
      <BusSeatBookingModal
        open={Boolean(activeBusModalSchedule)}
        schedule={activeBusModalSchedule}
        onClose={() => setActiveBusModalSchedule(null)}
        onBooked={() => {
          setActiveBusModalSchedule(null);
          void refreshAvailability();
          void refreshBusDepartures();
        }}
      />
    </div>
  );
}

export default VehicleDetailClient;
