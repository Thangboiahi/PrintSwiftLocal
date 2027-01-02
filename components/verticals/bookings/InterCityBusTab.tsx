'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Bus,
  Clock,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { BookingsGridSkeleton } from '@/components/shared/Skeletons';
import { BusSeatBookingModal } from '@/components/verticals/bookings/BusSeatBookingModal';
import { formatShortIstDate, getTodayIstYmd } from '@/lib/bookings/client-helpers';
import {
  BUS_SEAT_LAYOUT_LABELS,
  BUS_VEHICLE_CATEGORY_LABELS,
  DESTINATION_CITY_PRESETS,
  buildOrderedRouteStops,
  formatClockTime12h,
  formatDurationMins,
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  normalizeSeatMatrix,
  type BusRouteRecord,
  type BusScheduleRecord,
  type BusVehicleCategory,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import {
  buildCanonicalRouteStops,
  matchRouteCorridorSegment,
} from '@/lib/vehicles/segment-pricing';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { useAuth } from '@/lib/auth';

export interface InterCityBusTabProps {
  onViewMyPasses?: () => void;
}

const ORIGIN_OPTIONS: CustomSelectOption[] = [
  { value: 'Churachandpur (Lamka)', label: 'Churachandpur (Lamka)' },
  { value: 'all', label: 'All Origins' },
  { value: 'Imphal', label: 'Imphal' },
  { value: 'Aizawl', label: 'Aizawl' },
  { value: 'Silchar', label: 'Silchar' },
  { value: 'Guwahati', label: 'Guwahati' },
];

const DESTINATION_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Destinations' },
  ...DESTINATION_CITY_PRESETS.map((city) => ({ value: city, label: city })),
];

const COACH_TYPE_OPTIONS: CustomSelectOption[] = [
  { value: 'all', label: 'All Coaches & Vans' },
  ...(
    Object.entries(BUS_VEHICLE_CATEGORY_LABELS) as Array<[BusVehicleCategory, string]>
  ).map(([value, label]) => ({ value, label })),
];

interface ScheduleCountRow {
  schedule_id: string;
  booked_count: number;
  blocked_count: number;
  available_count: number;
}

export function InterCityBusTab({ onViewMyPasses }: InterCityBusTabProps) {
  const { activeHub, hubLocalities, categoriesFlat } = useAppConfig();
  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categoriesFlat || []) {
      if (c?.id && c?.display_name) {
        map.set(c.id, c.display_name);
      }
    }
    return map;
  }, [categoriesFlat]);
  const { user, role } = useAuth();
  const showOperatorDeskLink = Boolean(
    user &&
      ['owner', 'staff', 'admin', 'super_admin', 'hub_manager'].includes(
        String(role || '').toLowerCase()
      )
  );
  const todayYmd = useMemo(() => getTodayIstYmd(), []);

  const [originFilter, setOriginFilter] = useState<string>('Churachandpur (Lamka)');
  const [destinationFilter, setDestinationFilter] = useState<string>('all');
  const [travelDate, setTravelDate] = useState<string>('');
  const [coachFilter, setCoachFilter] = useState<string>('all');
  const [boardingLocalityFilter, setBoardingLocalityFilter] = useState<string>('all');

  const [schedules, setSchedules] = useState<BusScheduleRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeBookingSchedule, setActiveBookingSchedule] =
    useState<BusScheduleRecord | null>(null);
  const [activeBookingSegIdxs, setActiveBookingSegIdxs] = useState<{
    boardIdx: number | null;
    dropIdx: number | null;
  }>({ boardIdx: null, dropIdx: null });

  const loadSchedules = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setSchedules([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setErrorMessage(null);

    try {
      let query = supabase
        .from('bus_schedules')
        .select(
          `
          *,
          bus_routes!inner (
            *,
            listings!bus_routes_listing_id_fkey ( id, title, locality, is_verified, phone ),
            vehicle_listings ( id, title, stand_locality, lat, lng, is_verified, operator_phone, contact_phone, category_id, subcategory_id, thumbnail_url )
          )
        `
        )
        .in('status', ['scheduled', 'boarding'])
        .gte('travel_date', todayYmd)
        .order('travel_date', { ascending: true })
        .order('departure_time', { ascending: true })
        .limit(80);

      if (travelDate) {
        query = query.eq('travel_date', travelDate);
      }

      const { data, error } = await query;
      if (error) {
        // Gracefully show empty state if v33a SQL migration hasn't been applied yet
        if (error.code === '42P01' || error.message?.includes('bus_schedules')) {
          setSchedules([]);
          setIsLoading(false);
          return;
        }
        throw error;
      }

      const rawRows = (data || []) as Array<Record<string, unknown>>;
      const scheduleIds = rawRows.map((r) => String(r.id));

      const countMap = new Map<string, ScheduleCountRow>();
      if (scheduleIds.length > 0) {
        const { data: countsData } = await supabase.rpc('get_bus_schedules_seat_counts', {
          p_schedule_ids: scheduleIds,
        });
        if (Array.isArray(countsData)) {
          for (const row of countsData as ScheduleCountRow[]) {
            countMap.set(String(row.schedule_id), row);
          }
        }
      }

      const mapped: BusScheduleRecord[] = rawRows
        .map((row): BusScheduleRecord | null => {
          const rawRoute = row.bus_routes as Record<string, unknown> | null;
          if (!rawRoute || rawRoute.is_active === false) return null;
          const rawListing = rawRoute.listings as Record<string, unknown> | null;
          const rawVehicle = rawRoute.vehicle_listings as Record<string, unknown> | null;
          const schedId = String(row.id);
          const totalSeats = Number(row.total_seats ?? rawRoute.total_seats ?? 32);
          const blockedArr = Array.isArray(row.blocked_seats)
            ? (row.blocked_seats as unknown[]).map((s) => String(s))
            : [];
          const counts = countMap.get(schedId);
          const availCount =
            counts !== undefined
              ? counts.available_count
              : Math.max(0, totalSeats - blockedArr.length);

          const baseFare = Number(rawRoute.base_fare_inr ?? 0);
          const schedFare = Number(row.fare_inr ?? baseFare ?? 0);
          const rawRouteMode = String(rawRoute.seat_pricing_mode || '').toLowerCase();
          const routePricingMode: SeatPricingMode =
            rawRouteMode === 'per_person' ||
            (!rawRouteMode && String(rawRoute.seat_layout || '') === 'counter_quota')
              ? 'per_person'
              : 'per_seat';
          const rawSchedMode = String(
            row.seat_pricing_mode || routePricingMode
          ).toLowerCase();
          const schedPricingMode: SeatPricingMode =
            rawSchedMode === 'per_person' ? 'per_person' : 'per_seat';
          const routeMatrix = normalizeSeatMatrix(
            rawRoute.seat_matrix_json,
            baseFare
          );
          const schedMatrix = normalizeSeatMatrix(
            row.seat_matrix_snapshot ?? rawRoute.seat_matrix_json,
            schedFare
          );

          const route: BusRouteRecord = {
            id: String(rawRoute.id),
            listing_id: rawRoute.listing_id ? String(rawRoute.listing_id) : null,
            vehicle_listing_id: rawRoute.vehicle_listing_id
              ? String(rawRoute.vehicle_listing_id)
              : null,
            hub_id: rawRoute.hub_id ? String(rawRoute.hub_id) : null,
            route_name: String(rawRoute.route_name || ''),
            origin_city: String(rawRoute.origin_city || 'Churachandpur (Lamka)'),
            destination_city: String(rawRoute.destination_city || ''),
            boarding_points: normalizeBusRoutePoints(rawRoute.boarding_points),
            dropping_points: normalizeBusRoutePoints(rawRoute.dropping_points),
            waypoints: normalizeBusRouteWaypoints(rawRoute.waypoints),
            corridor_stops: Array.isArray(rawRoute.corridor_stops)
              ? (rawRoute.corridor_stops as string[]).map(String)
              : [],
            supports_reverse_leg: Boolean(rawRoute.supports_reverse_leg),
            return_route_id: rawRoute.return_route_id ? String(rawRoute.return_route_id) : null,
            origin_stand_id: rawRoute.origin_stand_id ? String(rawRoute.origin_stand_id) : null,
            origin_counter_listing_id: rawRoute.origin_counter_listing_id ? String(rawRoute.origin_counter_listing_id) : null,
            origin_counter_link_status: rawRoute.origin_counter_link_status ? String(rawRoute.origin_counter_link_status) : null,
            allow_origin_counter_staff_ops: Boolean(rawRoute.allow_origin_counter_staff_ops),
            custom_pickup_enabled: Boolean(rawRoute.custom_pickup_enabled),
            custom_pickup_fee_inr: Number(rawRoute.custom_pickup_fee_inr ?? 0),
            custom_pickup_fee_mode:
              rawRoute.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            custom_pickup_radius_km:
              rawRoute.custom_pickup_radius_km != null ? Number(rawRoute.custom_pickup_radius_km) : null,
            custom_pickup_area_note: rawRoute.custom_pickup_area_note
              ? String(rawRoute.custom_pickup_area_note)
              : null,
            custom_dropoff_enabled: Boolean(rawRoute.custom_dropoff_enabled),
            custom_dropoff_fee_inr: Number(rawRoute.custom_dropoff_fee_inr ?? 0),
            custom_dropoff_fee_mode:
              rawRoute.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            custom_dropoff_radius_km:
              rawRoute.custom_dropoff_radius_km != null ? Number(rawRoute.custom_dropoff_radius_km) : null,
            custom_dropoff_area_note: rawRoute.custom_dropoff_area_note
              ? String(rawRoute.custom_dropoff_area_note)
              : null,
            vehicle_category: String(
              rawRoute.vehicle_category || 'ac_bus'
            ) as BusVehicleCategory,
            seat_layout: String(rawRoute.seat_layout || '2x2_32') as BusRouteRecord['seat_layout'],
            seat_pricing_mode: routePricingMode,
            seat_matrix_rows: Number(rawRoute.seat_matrix_rows ?? 8),
            seat_matrix_cols: Number(rawRoute.seat_matrix_cols ?? 5),
            seat_matrix_json: routeMatrix,
            total_seats: Number(rawRoute.total_seats ?? 32),
            base_fare_inr: baseFare,
            min_segment_fare_inr:
              rawRoute.min_segment_fare_inr != null
                ? Number(rawRoute.min_segment_fare_inr)
                : 100,
            stop_pair_fares_json:
              rawRoute.stop_pair_fares_json && typeof rawRoute.stop_pair_fares_json === 'object'
                ? (rawRoute.stop_pair_fares_json as Record<string, number>)
                : {},
            allow_segment_seat_reuse: rawRoute.allow_segment_seat_reuse !== false,
            route_distance_km:
              rawRoute.route_distance_km != null
                ? Number(rawRoute.route_distance_km)
                : null,
            tier_fares_json:
              rawRoute.tier_fares_json && typeof rawRoute.tier_fares_json === 'object'
                ? (rawRoute.tier_fares_json as BusRouteRecord['tier_fares_json'])
                : {},
            estimated_duration_mins: rawRoute.estimated_duration_mins
              ? Number(rawRoute.estimated_duration_mins)
              : null,
            amenities: Array.isArray(rawRoute.amenities)
              ? (rawRoute.amenities as unknown[]).map((a) => String(a))
              : [],
            is_active: rawRoute.is_active !== false,
            listing_title: rawListing?.title
              ? String(rawListing.title)
              : rawVehicle?.title
                ? String(rawVehicle.title)
                : undefined,
            listing_locality: rawListing?.locality
              ? String(rawListing.locality)
              : rawVehicle?.stand_locality
                ? String(rawVehicle.stand_locality)
                : undefined,
            listing_verified: Boolean(
              rawListing?.is_verified || rawVehicle?.is_verified
            ),
            listing_phone: rawListing?.phone
              ? String(rawListing.phone)
              : rawVehicle?.operator_phone
                ? String(rawVehicle.operator_phone)
                : rawVehicle?.contact_phone
                  ? String(rawVehicle.contact_phone)
                  : null,
            vehicle_title: rawVehicle?.title ? String(rawVehicle.title) : undefined,
            vehicle_stand_locality: rawVehicle?.stand_locality
              ? String(rawVehicle.stand_locality)
              : undefined,
            vehicle_verified: Boolean(rawVehicle?.is_verified),
            vehicle_phone: rawVehicle?.operator_phone
              ? String(rawVehicle.operator_phone)
              : rawVehicle?.contact_phone
                ? String(rawVehicle.contact_phone)
                : null,
            vehicle_thumbnail_url: rawVehicle?.thumbnail_url
              ? String(rawVehicle.thumbnail_url)
              : null,
            vehicle_category_id: rawVehicle?.category_id
              ? String(rawVehicle.category_id)
              : null,
            vehicle_subcategory_id: rawVehicle?.subcategory_id
              ? String(rawVehicle.subcategory_id)
              : null,
          };

          return {
            id: schedId,
            route_id: String(row.route_id),
            listing_id: row.listing_id ? String(row.listing_id) : null,
            vehicle_listing_id: row.vehicle_listing_id
              ? String(row.vehicle_listing_id)
              : rawRoute.vehicle_listing_id
                ? String(rawRoute.vehicle_listing_id)
                : null,
            hub_id: row.hub_id ? String(row.hub_id) : null,
            travel_date: String(row.travel_date || ''),
            departure_time: String(row.departure_time || ''),
            arrival_time: row.arrival_time ? String(row.arrival_time) : null,
            vehicle_reg_no: row.vehicle_reg_no ? String(row.vehicle_reg_no) : null,
            driver_name: row.driver_name ? String(row.driver_name) : null,
            driver_phone: row.driver_phone ? String(row.driver_phone) : null,
            fare_inr: schedFare,
            total_seats: totalSeats,
            seat_pricing_mode: schedPricingMode,
            seat_matrix_snapshot: schedMatrix,
            blocked_seats: blockedArr,
            status: String(row.status || 'scheduled') as BusScheduleRecord['status'],
            custom_pickup_enabled: Boolean(row.custom_pickup_enabled),
            custom_pickup_fee_inr: Number(row.custom_pickup_fee_inr ?? 0),
            custom_pickup_fee_mode:
              row.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            custom_dropoff_enabled: Boolean(row.custom_dropoff_enabled),
            custom_dropoff_fee_inr: Number(row.custom_dropoff_fee_inr ?? 0),
            custom_dropoff_fee_mode:
              row.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            notes: row.notes ? String(row.notes) : null,
            route,
            available_seats_count: availCount,
            booked_seats_count: counts?.booked_count ?? 0,
          };
        })
        .filter((s): s is BusScheduleRecord => s !== null);

      setSchedules(mapped);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load inter-city bus schedules.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [todayYmd, travelDate]);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  const dynamicOriginOptions = useMemo<CustomSelectOption[]>(() => {
    const seen = new Set<string>();
    const out: CustomSelectOption[] = [];
    const add = (value: string, label?: string, description?: string) => {
      const key = value.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({ value, label: label || value, description });
    };
    ORIGIN_OPTIONS.forEach((o) => add(o.value, o.label));
    for (const s of schedules) {
      if (!s.route) continue;
      for (const st of buildCanonicalRouteStops(s.route, s.fare_inr)) {
        if (st.allowBoarding && st.kind !== 'destination') {
          add(
            st.name,
            `${st.name}${st.isMajorEndpoint ? ' ★' : ''}`,
            st.kind === 'waypoint' ? 'Intermediate stop' : undefined
          );
        }
      }
    }
    return out;
  }, [schedules]);

  const dynamicDestinationOptions = useMemo<CustomSelectOption[]>(() => {
    const seen = new Set<string>();
    const out: CustomSelectOption[] = [];
    const add = (value: string, label?: string, description?: string) => {
      const key = value.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({ value, label: label || value, description });
    };
    DESTINATION_OPTIONS.forEach((o) => add(o.value, o.label));
    for (const s of schedules) {
      if (!s.route) continue;
      for (const st of buildCanonicalRouteStops(s.route, s.fare_inr)) {
        if (st.allowDropping && st.kind !== 'origin') {
          add(
            st.name,
            `${st.name}${st.isMajorEndpoint ? ' ★' : ''}`,
            st.kind === 'waypoint' ? 'Intermediate stop' : undefined
          );
        }
      }
    }
    return out;
  }, [schedules]);

  const filteredMatches = useMemo(() => {
    const out: Array<{
      sched: BusScheduleRecord;
      segment: ReturnType<typeof matchRouteCorridorSegment>;
    }> = [];
    for (const sched of schedules) {
      const r = sched.route;
      if (!r) continue;
      const seg = matchRouteCorridorSegment(r, originFilter, destinationFilter, sched.fare_inr);
      if (!seg) continue;

      if (coachFilter !== 'all' && r.vehicle_category !== coachFilter) {
        continue;
      }

      if (boardingLocalityFilter !== 'all') {
        const needle = boardingLocalityFilter.toLowerCase();
        const ptsMatch = r.boarding_points.some(
          (p) =>
            p.name.toLowerCase().includes(needle) ||
            (p.landmark || '').toLowerCase().includes(needle)
        );
        const listingLocMatch = (r.listing_locality || '').toLowerCase().includes(needle);
        if (!ptsMatch && !listingLocMatch) continue;
      }

      out.push({ sched, segment: seg });
    }
    return out;
  }, [schedules, originFilter, destinationFilter, coachFilter, boardingLocalityFilter]);
  const filteredSchedules = filteredMatches.map((m) => m.sched);

  return (
    <div data-testid="intercity-bus-tab" className="space-y-4">
      {/* Search & Filter Bar */}
      <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 sm:p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
              <Bus className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)]">
                Inter-City Bus &amp; Counter Ticketing
              </h2>
              <p className="text-[11px] text-[var(--ps-text-muted)]">
                Pick exact cabin seats for Lamka → Imphal, Aizawl, Silchar &amp; Guwahati trips
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadSchedules()}
            disabled={isLoading}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <CustomSelectModal
            label="Origin"
            value={originFilter}
            onChange={setOriginFilter}
            options={dynamicOriginOptions}
            placeholder="Origin city or stop"
            testId="bus-origin-select"
          />
          <CustomSelectModal
            label="Destination"
            value={destinationFilter}
            onChange={setDestinationFilter}
            options={dynamicDestinationOptions}
            placeholder="Destination city or stop"
            testId="bus-destination-select"
          />
          <CustomDateTimeInput
            label="Travel Date"
            mode="date"
            value={travelDate}
            onChange={(val) => setTravelDate(val || '')}
            clearable
            placeholder="All upcoming dates"
            testId="bus-travel-date-input"
          />
          <CustomSelectModal
            label="Coach Type"
            value={coachFilter}
            onChange={setCoachFilter}
            options={COACH_TYPE_OPTIONS}
            placeholder="All coaches"
            testId="bus-coach-type-select"
          />
          <div className="space-y-1">
            <span className="block text-[11px] font-semibold text-[var(--ps-text-muted)]">
              Boarding Locality
            </span>
            <LocalityTreeSelect
              localities={hubLocalities || []}
              value={boardingLocalityFilter}
              onChange={setBoardingLocalityFilter}
              valueMode="name"
              includeAllOption
              allOptionValue="all"
              allOptionLabel="Any Boarding Area"
              hubId={activeHub?.id || null}
              hubName={activeHub?.name || 'Churachandpur'}
              compact
              testId="bus-boarding-locality-select"
            />
          </div>
        </div>
      </section>

      {/* Live Schedule Results */}
      {isLoading ? (
        <BookingsGridSkeleton count={4} />
      ) : errorMessage ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/8 p-6 text-center space-y-3">
          <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
            {errorMessage}
          </p>
          <button
            type="button"
            onClick={() => void loadSchedules()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : filteredSchedules.length === 0 ? (
        <div
          data-testid="intercity-bus-empty"
          className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-8 text-center space-y-3"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-accent)]">
            <Bus className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
              No scheduled departures match these filters
            </h3>
            <p className="text-xs text-[var(--ps-text-muted)] max-w-md mx-auto">
              Try clearing the travel date or destination filter to see all upcoming departures from Lamka counters. Bus &amp; Sumo operators can publish daily routes from their Owner Desk.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setOriginFilter('all');
                setDestinationFilter('all');
                setTravelDate('');
                setCoachFilter('all');
                setBoardingLocalityFilter('all');
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
            >
              Show All Upcoming Departures
            </button>
            {showOperatorDeskLink && (
              <Link
                href="/workspace/owner?tab=bookings_stays"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)]"
              >
                Operator Counter Desk →
              </Link>
            )}
          </div>
        </div>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="grid grid-cols-1 md:grid-cols-2 gap-3.5"
        >
          {filteredMatches.map(({ sched, segment }) => {
            const route = sched.route!;
            const avail = sched.available_seats_count ?? sched.total_seats;
            const isSoldOut = avail <= 0;
            const isLowSeats = avail > 0 && avail <= 5;
            const displayFareInr = segment?.isSegment ? segment.segmentFareInr : sched.fare_inr;
            const durationLbl = formatDurationMins(
              segment?.isSegment && segment.segmentDurationMins > 0
                ? segment.segmentDurationMins
                : route.estimated_duration_mins
            );
            const humanTravelDate = formatShortIstDate(sched.travel_date);
            const subcatLabel =
              (route.vehicle_subcategory_id &&
                categoryNameById.get(route.vehicle_subcategory_id)) ||
              BUS_VEHICLE_CATEGORY_LABELS[route.vehicle_category] ||
              'Intercity Bus';

            return (
              <article
                key={sched.id}
                data-testid={`bus-schedule-card-${sched.id}`}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 flex flex-col justify-between gap-3.5 shadow-2xs hover:border-[var(--ps-accent)]/50 transition-colors"
              >
                <div className="space-y-3">
                  {/* Top Row: Operator + Coach Pill + Seats Left */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--ps-text)]">
                          <Bus className="h-3 w-3 text-[var(--ps-accent)]" aria-hidden="true" />
                          {subcatLabel}
                        </span>
                        <span className="inline-flex items-center rounded-md bg-[var(--ps-bg)] border border-[var(--ps-border)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          {BUS_SEAT_LAYOUT_LABELS[route.seat_layout]}
                        </span>
                      </div>
                      <h3 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5 truncate">
                        {route.vehicle_listing_id ? (
                          <Link
                            href={`/vehicles/${encodeURIComponent(route.vehicle_listing_id)}`}
                            className="truncate hover:text-[var(--ps-accent)] hover:underline"
                          >
                            {route.listing_title || route.route_name}
                          </Link>
                        ) : (
                          <span className="truncate">
                            {route.listing_title || route.route_name}
                          </span>
                        )}
                        {route.listing_verified && (
                          <ShieldCheck
                            className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]"
                            aria-label="Verified"
                          />
                        )}
                      </h3>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-extrabold tabular-nums shrink-0 ${
                        isSoldOut
                          ? 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                          : isLowSeats
                            ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                      }`}
                    >
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {isSoldOut
                        ? 'Sold Out'
                        : `${avail} seats open`}
                    </span>
                  </div>

                  {/* Route Timing Strip */}
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-black text-[var(--ps-text)]">
                        {formatClockTime12h(sched.departure_time)}
                      </p>
                      <p className="text-[11px] font-semibold text-[var(--ps-text-muted)] truncate">
                        {route.origin_city}
                      </p>
                    </div>

                    <div className="flex flex-col items-center shrink-0 px-2">
                      <span className="text-[10px] font-bold text-[var(--ps-text-muted)]">
                        {durationLbl || humanTravelDate}
                      </span>
                      <div className="flex items-center gap-1 text-[var(--ps-accent)]">
                        <span className="h-px w-6 bg-[var(--ps-border)]" />
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="h-px w-6 bg-[var(--ps-border)]" />
                      </div>
                      <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        {humanTravelDate}
                      </span>
                    </div>

                    <div className="min-w-0 text-right">
                      <p className="font-mono text-sm font-black text-[var(--ps-text)]">
                        {sched.arrival_time
                          ? formatClockTime12h(sched.arrival_time)
                          : 'Same Day'}
                      </p>
                      <p className="text-[11px] font-semibold text-[var(--ps-text-muted)] truncate">
                        {route.destination_city}
                      </p>
                    </div>
                  </div>

                  {/* v40y: Visual Ordered Route Stop Timeline */}
                  {Array.isArray(route.waypoints) && route.waypoints.length > 0 && (
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-2 space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Route Stops &amp; Estimated Times
                      </span>
                      <div className="flex flex-wrap items-center gap-1 text-[10px] font-semibold text-[var(--ps-text)]">
                        {buildOrderedRouteStops(route, sched.departure_time).map((st, idx, arr) => (
                          <React.Fragment key={`${st.stop_name}-${idx}`}>
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5">
                              <span>{st.stop_name}</span>
                              {st.estimated_time_label && (
                                <span className="font-mono text-[9px] text-[var(--ps-text-muted)]">
                                  {st.estimated_time_label}
                                </span>
                              )}
                            </span>
                            {idx < arr.length - 1 && (
                              <span className="text-[var(--ps-accent)]">→</span>
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Boarding Points & Amenities */}
                  {route.boarding_points.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        <MapPin className="h-3 w-3 text-[var(--ps-accent)]" aria-hidden="true" />
                        Boarding:
                      </span>
                      {route.boarding_points.slice(0, 3).map((pt) => (
                        <span
                          key={pt.name}
                          className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]"
                        >
                          {pt.name}
                        </span>
                      ))}
                      {route.boarding_points.length > 3 && (
                        <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          +{route.boarding_points.length - 3} more
                        </span>
                      )}
                    </div>
                  )}

                  {route.amenities.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {route.amenities.slice(0, 4).map((am) => (
                        <span
                          key={am}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]"
                        >
                          <Sparkles className="h-2.5 w-2.5 text-[var(--ps-accent)]" aria-hidden="true" />
                          {am}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Price + CTA Footer */}
                <div className="flex items-center justify-between gap-3 border-t border-[var(--ps-border)]/70 pt-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      {segment?.isSegment
                        ? `${segment.boardName} → ${segment.dropName}`
                        : sched.seat_pricing_mode === 'per_person'
                          ? 'Open-Seating Fare'
                          : 'Counter Fare'}
                    </p>
                    <p className="font-mono text-lg font-black text-[var(--ps-text)] tabular-nums leading-none">
                      From ₹{Math.round(displayFareInr).toLocaleString('en-IN')}
                      <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                        /{sched.seat_pricing_mode === 'per_person' ? 'person' : 'seat'}
                      </span>
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={isSoldOut}
                    onClick={() => {
                      setActiveBookingSegIdxs({
                        boardIdx: segment?.isSegment ? segment.boardIdx : null,
                        dropIdx: segment?.isSegment ? segment.dropIdx : null,
                      });
                      setActiveBookingSchedule(sched);
                    }}
                    data-testid={`bus-select-seats-btn-${sched.id}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-2xs hover:opacity-95 disabled:opacity-45 cursor-pointer"
                  >
                    <Ticket className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isSoldOut
                        ? 'Sold Out'
                        : sched.seat_pricing_mode === 'per_person'
                          ? 'Book Passengers'
                          : 'Select Seats'}
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </motion.div>
      )}

      <BusSeatBookingModal
        open={Boolean(activeBookingSchedule)}
        schedule={activeBookingSchedule}
        initialBoardStopIdx={activeBookingSegIdxs.boardIdx}
        initialDropStopIdx={activeBookingSegIdxs.dropIdx}
        onClose={() => {
          setActiveBookingSchedule(null);
          setActiveBookingSegIdxs({ boardIdx: null, dropIdx: null });
        }}
        onBooked={() => {
          void loadSchedules();
        }}
        onViewMyPasses={onViewMyPasses}
      />
    </div>
  );
}
