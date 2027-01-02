'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Clock, Loader2, MapPin, Navigation, Route as RouteIcon, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { getTodayIstYmd } from '@/lib/bookings/client-helpers';
import { isDepartureInPastIst } from '@/lib/bookings/schedule-time';
import {
  formatDurationMins,
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  normalizeSeatMatrix,
  type BusRouteRecord,
  type BusRouteWaypoint,
  type BusScheduleRecord,
  type BusVehicleCategory,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import {
  buildCanonicalRouteStops,
  resolveSegmentBaseFare,
} from '@/lib/vehicles/segment-pricing';
import { decodePolyline, type LatLngPoint } from '@/lib/vehicles/seat-pricing';
import { toast } from '@/components/ui/ToastProvider';
import { EXPLORE_ROUTE_STOP_EVENT } from './ExploreRouteMapLayer';

const LazyBusSeatBookingModal = dynamic(
  () =>
    import('@/components/verticals/bookings/BusSeatBookingModal').then(
      (m) => m.BusSeatBookingModal
    ),
  { ssr: false }
);

interface PublicRoutePreview {
  id: string;
  route_name: string;
  origin_city: string;
  destination_city: string;
  return_route_id: string | null;
  origin_lat: number | null;
  origin_lng: number | null;
  destination_lat: number | null;
  destination_lng: number | null;
  route_polyline: string | null;
  route_distance_km: number | null;
  waypoints: BusRouteWaypoint[];
  base_fare_inr: number;
  min_segment_fare_inr: number;
  stop_pair_fares_json: Record<string, number>;
  allow_segment_seat_reuse: boolean;
  total_seats: number;
  estimated_duration_mins: number | null;
  custom_pickup_enabled: boolean;
  custom_pickup_radius_km: number | null;
  custom_pickup_fee_inr: number;
  custom_dropoff_enabled: boolean;
  custom_dropoff_radius_km: number | null;
  custom_dropoff_fee_inr: number;
  vehicle_listing_id: string | null;
}

interface StopNode {
  id: string;
  stopIdx: number;
  badge: string;
  label: string;
  kind: 'origin' | 'waypoint' | 'destination';
  pt: LatLngPoint | null;
  offsetMins: number;
  allowBoarding: boolean;
  allowDropping: boolean;
  isMajorEndpoint: boolean;
  segmentFare: number | null;
}

const HAS_GOOGLE_MAPS_KEY = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY);

export function RoutePreviewOverlay() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeId = searchParams.get('showRoute');
  const vehicleIdParam = searchParams.get('vehicle');

  const [route, setRoute] = useState<PublicRoutePreview | null>(null);
  const [effectiveScheduleFare, setEffectiveScheduleFare] = useState<number | null>(null);
  const [vehicleSeats, setVehicleSeats] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [boardIdx, setBoardIdx] = useState<number>(0);
  const [dropIdx, setDropIdx] = useState<number>(1);
  const [activeBookingSchedule, setActiveBookingSchedule] =
    useState<BusScheduleRecord | null>(null);
  const [isOpeningBooking, setIsOpeningBooking] = useState(false);

  const handleClose = () => {
    setActiveBookingSchedule(null);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('showRoute');
    params.delete('vehicle');
    const qs = params.toString();
    router.replace(qs ? `/explore?${qs}` : '/explore', { scroll: false });
  };

  const handleSwitchLeg = (nextRouteId: string) => {
    setActiveBookingSchedule(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('showRoute', nextRouteId);
    router.replace(`/explore?${params.toString()}`, { scroll: false });
  };

  useEffect(() => {
    if (!routeId || !isSupabaseConfigured()) {
      setRoute(null);
      setVehicleSeats(null);
      setActiveBookingSchedule(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    supabase
      .from('bus_routes')
      .select(
        'id, route_name, origin_city, destination_city, return_route_id, origin_lat, origin_lng, destination_lat, destination_lng, route_polyline, route_distance_km, waypoints, base_fare_inr, min_segment_fare_inr, stop_pair_fares_json, allow_segment_seat_reuse, total_seats, estimated_duration_mins, custom_pickup_enabled, custom_pickup_radius_km, custom_pickup_fee_inr, custom_dropoff_enabled, custom_dropoff_radius_km, custom_dropoff_fee_inr, vehicle_listing_id'
      )
      .eq('id', routeId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        setLoading(false);
        if (error || !data) {
          setRoute(null);
          return;
        }
        const r = data as Record<string, unknown>;
        const wps = normalizeBusRouteWaypoints(r.waypoints);
        const nextRoute: PublicRoutePreview = {
          id: String(r.id),
          route_name: String(r.route_name || 'Scheduled Route'),
          origin_city: String(r.origin_city || ''),
          destination_city: String(r.destination_city || ''),
          return_route_id: r.return_route_id ? String(r.return_route_id) : null,
          origin_lat: r.origin_lat != null ? Number(r.origin_lat) : null,
          origin_lng: r.origin_lng != null ? Number(r.origin_lng) : null,
          destination_lat: r.destination_lat != null ? Number(r.destination_lat) : null,
          destination_lng: r.destination_lng != null ? Number(r.destination_lng) : null,
          route_polyline: r.route_polyline ? String(r.route_polyline) : null,
          route_distance_km: r.route_distance_km != null ? Number(r.route_distance_km) : null,
          waypoints: wps,
          base_fare_inr: Number(r.base_fare_inr || 0),
          min_segment_fare_inr: r.min_segment_fare_inr != null ? Number(r.min_segment_fare_inr) : 100,
          stop_pair_fares_json:
            r.stop_pair_fares_json && typeof r.stop_pair_fares_json === 'object'
              ? (r.stop_pair_fares_json as Record<string, number>)
              : {},
          allow_segment_seat_reuse: r.allow_segment_seat_reuse !== false,
          total_seats: Number(r.total_seats || 0),
          estimated_duration_mins: r.estimated_duration_mins ? Number(r.estimated_duration_mins) : null,
          custom_pickup_enabled: Boolean(r.custom_pickup_enabled),
          custom_pickup_radius_km:
            r.custom_pickup_radius_km != null ? Number(r.custom_pickup_radius_km) : null,
          custom_pickup_fee_inr: Number(r.custom_pickup_fee_inr || 0),
          custom_dropoff_enabled: Boolean(r.custom_dropoff_enabled),
          custom_dropoff_radius_km:
            r.custom_dropoff_radius_km != null ? Number(r.custom_dropoff_radius_km) : null,
          custom_dropoff_fee_inr: Number(r.custom_dropoff_fee_inr || 0),
          vehicle_listing_id: r.vehicle_listing_id ? String(r.vehicle_listing_id) : null,
        };
        setRoute(nextRoute);
        setEffectiveScheduleFare(null);
        setBoardIdx(0);
        setDropIdx(Math.max(1, wps.length + 1));

        // Fetch upcoming schedule fare so preview segment prices match BusSeatBookingModal 100%
        const todayYmd = getTodayIstYmd();
        supabase
          .from('bus_schedules')
          .select('travel_date, departure_time, fare_inr')
          .eq('route_id', nextRoute.id)
          .in('status', ['scheduled', 'boarding'])
          .is('archived_at', null)
          .gte('travel_date', todayYmd)
          .order('travel_date', { ascending: true })
          .order('departure_time', { ascending: true })
          .limit(8)
          .then(({ data: schData }) => {
            if (cancelled || !Array.isArray(schData)) return;
            const next = (schData as Array<Record<string, unknown>>).find(
              (sr) => !isDepartureInPastIst(String(sr.travel_date || ''), String(sr.departure_time || ''))
            );
            if (next && Number(next.fare_inr) > 0) {
              setEffectiveScheduleFare(Number(next.fare_inr));
            }
          });

        const vehId = vehicleIdParam || nextRoute.vehicle_listing_id;
        if (vehId) {
          supabase
            .from('vehicle_listings')
            .select('total_seats')
            .eq('id', vehId)
            .maybeSingle()
            .then(({ data: vData }) => {
              if (!cancelled && vData?.total_seats) {
                setVehicleSeats(Number(vData.total_seats));
              }
            });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [routeId, vehicleIdParam]);

  useEffect(() => {
    if (!routeId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !activeBookingSchedule) handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const activeBaseFare = effectiveScheduleFare ?? route?.base_fare_inr ?? 0;

  const stopNodes = useMemo<StopNode[]>(() => {
    if (!route) return [];
    const canonical = buildCanonicalRouteStops(route, activeBaseFare);
    return canonical.map((st, idx) => ({
      id:
        st.kind === 'origin'
          ? 'origin'
          : st.kind === 'destination'
            ? 'destination'
            : `wp-${idx - 1}`,
      stopIdx: st.index,
      badge:
        st.kind === 'origin'
          ? 'A'
          : st.kind === 'destination'
            ? 'B'
            : String(idx),
      label: st.name,
      kind: st.kind,
      pt: st.lat != null && st.lng != null ? { lat: st.lat, lng: st.lng } : null,
      offsetMins: st.offsetMins,
      allowBoarding: st.allowBoarding,
      allowDropping: st.allowDropping,
      isMajorEndpoint: st.isMajorEndpoint,
      segmentFare: st.segmentFareFromOriginInr,
    }));
  }, [route, activeBaseFare]);

  const handleSelectStopNode = (node: StopNode) => {
    if (stopNodes.length < 2) return;
    const lastIdx = stopNodes.length - 1;
    // Smart Board -> Drop picker on tap
    if (node.stopIdx === 0 && node.allowBoarding) {
      setBoardIdx(0);
      if (dropIdx <= 0) setDropIdx(lastIdx);
      return;
    }
    if (node.stopIdx === lastIdx && node.allowDropping) {
      setDropIdx(lastIdx);
      if (boardIdx >= lastIdx) setBoardIdx(0);
      return;
    }
    if (node.stopIdx < boardIdx && node.allowBoarding) {
      setBoardIdx(node.stopIdx);
      return;
    }
    if (node.stopIdx === boardIdx) {
      // Shift board back to origin so tapping the same stop lets it act as Drop
      if (node.allowDropping && node.stopIdx > 0) {
        setBoardIdx(0);
        setDropIdx(node.stopIdx);
      }
      return;
    }
    if (node.stopIdx > boardIdx && node.stopIdx < dropIdx) {
      // Refine closer stop as Board if allowed, else Drop
      if (node.allowDropping) {
        setDropIdx(node.stopIdx);
      } else if (node.allowBoarding) {
        setBoardIdx(node.stopIdx);
      }
      return;
    }
    if (node.stopIdx === dropIdx) {
      if (node.allowBoarding && node.stopIdx < lastIdx) {
        setBoardIdx(node.stopIdx);
        setDropIdx(lastIdx);
      }
      return;
    }
    if (node.allowDropping && node.stopIdx > boardIdx) {
      setDropIdx(node.stopIdx);
    }
  };

  useEffect(() => {
    const onStopEvt = (ev: Event) => {
      const stopId = (ev as CustomEvent<{ stopId?: string }>).detail?.stopId;
      if (!stopId) return;
      const found = stopNodes.find((n) => n.id === stopId);
      if (found) handleSelectStopNode(found);
    };
    window.addEventListener(EXPLORE_ROUTE_STOP_EVENT, onStopEvt);
    return () => window.removeEventListener(EXPLORE_ROUTE_STOP_EVENT, onStopEvt);
  });

  // Fallback corridor SVG projection ONLY when Google Maps API key is absent
  const pathPoints = useMemo<LatLngPoint[]>(() => {
    if (!route || HAS_GOOGLE_MAPS_KEY) return [];
    const decoded = decodePolyline(route.route_polyline);
    if (decoded.length >= 2) return decoded;
    return stopNodes.map((n) => n.pt).filter((p): p is LatLngPoint => Boolean(p));
  }, [route, stopNodes]);

  const proj = useMemo(() => {
    const all = [
      ...pathPoints,
      ...stopNodes.map((s) => s.pt).filter((p): p is LatLngPoint => Boolean(p)),
    ];
    if (all.length === 0) all.push({ lat: 24.3335, lng: 93.6978 });
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of all) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    const padLat = Math.max(0.08, (maxLat - minLat) * 0.25);
    const padLng = Math.max(0.1, (maxLng - minLng) * 0.2);
    minLat -= padLat;
    maxLat += padLat;
    minLng -= padLng;
    maxLng += padLng;
    const width = 560;
    const height = 210;
    return {
      width,
      height,
      project: (pt: LatLngPoint) => ({
        x: ((pt.lng - minLng) / Math.max(0.0001, maxLng - minLng)) * width,
        y: height - ((pt.lat - minLat) / Math.max(0.0001, maxLat - minLat)) * height,
      }),
      kmToPx: (km: number) =>
        Math.max(10, Math.min(54, ((km / 111.32) / Math.max(0.0001, maxLat - minLat)) * height)),
    };
  }, [pathPoints, stopNodes]);

  const handleOpenInPlaceBooking = async () => {
    if (!route || isOpeningBooking) return;
    setIsOpeningBooking(true);
    try {
      const todayYmd = getTodayIstYmd();
      const { data: schRows, error } = await supabase
        .from('bus_schedules')
        .select(
          `*, bus_routes!inner ( *, listings!bus_routes_listing_id_fkey ( id, title, locality, is_verified, phone ), vehicle_listings ( id, title, stand_locality, is_verified, operator_phone, contact_phone ) )`
        )
        .eq('route_id', route.id)
        .in('status', ['scheduled', 'boarding'])
        .is('archived_at', null)
        .gte('travel_date', todayYmd)
        .order('travel_date', { ascending: true })
        .order('departure_time', { ascending: true })
        .limit(12);
      if (error) throw error;
      const nextRow = ((schRows || []) as Array<Record<string, unknown>>).find(
        (sr) => !isDepartureInPastIst(String(sr.travel_date || ''), String(sr.departure_time || ''))
      );
      if (!nextRow) {
        if (targetVehicleId) {
          router.push(`/vehicles/${encodeURIComponent(targetVehicleId)}`);
        } else {
          toast.info('No upcoming departure posted for this route yet.');
        }
        return;
      }
      const rawRoute = nextRow.bus_routes as Record<string, unknown>;
      const rawListing = rawRoute.listings as Record<string, unknown> | null;
      const rawVehicle = rawRoute.vehicle_listings as Record<string, unknown> | null;
      const baseFare = Number(rawRoute.base_fare_inr ?? 0);
      const schedFare = Number(nextRow.fare_inr ?? baseFare ?? 0);
      const mappedRoute: BusRouteRecord = {
        id: String(rawRoute.id),
        listing_id: rawRoute.listing_id ? String(rawRoute.listing_id) : null,
        vehicle_listing_id: rawRoute.vehicle_listing_id ? String(rawRoute.vehicle_listing_id) : null,
        hub_id: rawRoute.hub_id ? String(rawRoute.hub_id) : null,
        route_name: String(rawRoute.route_name || ''),
        origin_city: String(rawRoute.origin_city || ''),
        destination_city: String(rawRoute.destination_city || ''),
        boarding_points: normalizeBusRoutePoints(rawRoute.boarding_points),
        dropping_points: normalizeBusRoutePoints(rawRoute.dropping_points),
        waypoints: normalizeBusRouteWaypoints(rawRoute.waypoints),
        vehicle_category: String(rawRoute.vehicle_category || 'ac_bus') as BusVehicleCategory,
        seat_layout: String(rawRoute.seat_layout || '2x2_32') as BusRouteRecord['seat_layout'],
        seat_pricing_mode: (String(rawRoute.seat_pricing_mode || '') === 'per_person' ? 'per_person' : 'per_seat') as SeatPricingMode,
        seat_matrix_json: normalizeSeatMatrix(rawRoute.seat_matrix_json, baseFare),
        tier_fares_json: (rawRoute.tier_fares_json && typeof rawRoute.tier_fares_json === 'object' ? rawRoute.tier_fares_json : {}) as BusRouteRecord['tier_fares_json'],
        min_segment_fare_inr: rawRoute.min_segment_fare_inr != null ? Number(rawRoute.min_segment_fare_inr) : 100,
        stop_pair_fares_json:
          rawRoute.stop_pair_fares_json && typeof rawRoute.stop_pair_fares_json === 'object'
            ? (rawRoute.stop_pair_fares_json as Record<string, number>)
            : {},
        allow_segment_seat_reuse: rawRoute.allow_segment_seat_reuse !== false,
        route_distance_km: rawRoute.route_distance_km != null ? Number(rawRoute.route_distance_km) : null,
        total_seats: Number(rawRoute.total_seats ?? 32),
        base_fare_inr: baseFare,
        estimated_duration_mins: rawRoute.estimated_duration_mins ? Number(rawRoute.estimated_duration_mins) : null,
        custom_pickup_enabled: Boolean(rawRoute.custom_pickup_enabled),
        custom_pickup_fee_inr: Number(rawRoute.custom_pickup_fee_inr ?? 0),
        custom_pickup_fee_mode: rawRoute.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        custom_dropoff_enabled: Boolean(rawRoute.custom_dropoff_enabled),
        custom_dropoff_fee_inr: Number(rawRoute.custom_dropoff_fee_inr ?? 0),
        custom_dropoff_fee_mode: rawRoute.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        amenities: Array.isArray(rawRoute.amenities) ? (rawRoute.amenities as string[]) : [],
        is_active: rawRoute.is_active !== false,
        listing_title: rawListing?.title ? String(rawListing.title) : rawVehicle?.title ? String(rawVehicle.title) : undefined,
        listing_verified: Boolean(rawListing?.is_verified || rawVehicle?.is_verified),
      };
      const sched: BusScheduleRecord = {
        id: String(nextRow.id),
        route_id: String(nextRow.route_id),
        listing_id: nextRow.listing_id ? String(nextRow.listing_id) : null,
        vehicle_listing_id: nextRow.vehicle_listing_id ? String(nextRow.vehicle_listing_id) : mappedRoute.vehicle_listing_id,
        hub_id: nextRow.hub_id ? String(nextRow.hub_id) : null,
        travel_date: String(nextRow.travel_date || ''),
        departure_time: String(nextRow.departure_time || ''),
        arrival_time: nextRow.arrival_time ? String(nextRow.arrival_time) : null,
        vehicle_reg_no: nextRow.vehicle_reg_no ? String(nextRow.vehicle_reg_no) : null,
        driver_name: nextRow.driver_name ? String(nextRow.driver_name) : null,
        driver_phone: nextRow.driver_phone ? String(nextRow.driver_phone) : null,
        fare_inr: schedFare,
        total_seats: Number(nextRow.total_seats ?? mappedRoute.total_seats),
        seat_pricing_mode: (String(nextRow.seat_pricing_mode || mappedRoute.seat_pricing_mode) === 'per_person' ? 'per_person' : 'per_seat') as SeatPricingMode,
        seat_matrix_snapshot: normalizeSeatMatrix(nextRow.seat_matrix_snapshot ?? rawRoute.seat_matrix_json, schedFare),
        blocked_seats: Array.isArray(nextRow.blocked_seats) ? (nextRow.blocked_seats as string[]) : [],
        status: String(nextRow.status || 'scheduled') as BusScheduleRecord['status'],
        custom_pickup_enabled: Boolean(nextRow.custom_pickup_enabled),
        custom_pickup_fee_inr: Number(nextRow.custom_pickup_fee_inr ?? 0),
        custom_pickup_fee_mode: nextRow.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        custom_dropoff_enabled: Boolean(nextRow.custom_dropoff_enabled),
        custom_dropoff_fee_inr: Number(nextRow.custom_dropoff_fee_inr ?? 0),
        custom_dropoff_fee_mode: nextRow.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        notes: nextRow.notes ? String(nextRow.notes) : null,
        route: mappedRoute,
      };
      setActiveBookingSchedule(sched);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open booking modal.');
    } finally {
      setIsOpeningBooking(false);
    }
  };

  if (!routeId) return null;

  const targetVehicleId = vehicleIdParam || route?.vehicle_listing_id || null;
  const seatCount = vehicleSeats || route?.total_seats || 0;
  const isReturnLeg = Boolean(route && /\(return\)/i.test(route.route_name));
  const safeBoardIdx = Math.max(0, Math.min(boardIdx, Math.max(0, stopNodes.length - 2)));
  const safeDropIdx = Math.max(safeBoardIdx + 1, Math.min(dropIdx, Math.max(1, stopNodes.length - 1)));
  const boardStop = stopNodes[safeBoardIdx] || null;
  const dropStop = stopNodes[safeDropIdx] || null;
  const segFareResolved = route
    ? resolveSegmentBaseFare(route, safeBoardIdx, safeDropIdx, activeBaseFare)
    : { fareInr: 0, source: 'full_route' as const, isOverride: false };
  const segDurationMins =
    boardStop && dropStop ? Math.max(0, dropStop.offsetMins - boardStop.offsetMins) : route?.estimated_duration_mins || 0;
  const segDurationText = formatDurationMins(segDurationMins);
  const polylinePts = pathPoints
    .map((p) => {
      const xy = proj.project(p);
      return `${xy.x.toFixed(1)},${xy.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <AnimatePresence>
      <div
        key="route-preview-overlay"
        data-testid="explore-route-preview-overlay"
        className="pointer-events-none fixed inset-0 z-[82] flex flex-col justify-between px-3 pt-[8.6rem] sm:pt-[7.8rem] pb-[5.2rem] sm:pb-5"
      >
        {/* Slim Floating Top Route Pill (Outbound | Return + × Clear) */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          className="flex justify-center"
        >
          <div className="pointer-events-auto inline-flex max-w-full flex-nowrap items-center justify-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 pl-3 pr-1.5 py-1 shadow-xl backdrop-blur-md">
            <RouteIcon className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            <span className="truncate max-w-[140px] sm:max-w-[290px] text-xs font-extrabold text-[var(--ps-text)]">
              {loading ? 'Loading route...' : route?.route_name || 'Route Preview'}
            </span>
            {route?.route_distance_km != null && route.route_distance_km > 0 && (
              <span className="hidden sm:inline shrink-0 rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                {route.route_distance_km.toFixed(0)} km
              </span>
            )}
            {route?.return_route_id && (
              <button
                type="button"
                data-testid="explore-route-switch-leg-btn"
                onClick={() => handleSwitchLeg(route.return_route_id as string)}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[10px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
              >
                <span>{isReturnLeg ? 'Outbound' : 'Return'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              data-testid="explore-route-clear-btn"
              aria-label="Clear route preview"
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 sm:px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          </div>
        </motion.div>

        {/* Bottom Docked Horizontal Stop-Chip Sheet (+ light fallback SVG ONLY when Google Maps key is missing) */}
        {route && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="flex justify-center"
          >
            <div className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 p-3 shadow-2xl backdrop-blur-md space-y-2.5">
              {!HAS_GOOGLE_MAPS_KEY && (
                <div className="relative overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                  <svg
                    viewBox={`0 0 ${proj.width} ${proj.height}`}
                    className="block w-full h-[155px] sm:h-[185px]"
                    role="img"
                    aria-label={`${route.route_name} corridor preview`}
                  >
                    <defs>
                      <pattern id="dd-pub-route-grid" width="36" height="36" patternUnits="userSpaceOnUse">
                        <path
                          d="M 36 0 L 0 0 0 36"
                          fill="none"
                          stroke="currentColor"
                          strokeOpacity="0.06"
                          strokeWidth="1"
                        />
                      </pattern>
                    </defs>
                    <rect width={proj.width} height={proj.height} fill="url(#dd-pub-route-grid)" />

                    {route.custom_pickup_enabled &&
                      route.custom_pickup_radius_km &&
                      route.origin_lat != null &&
                      route.origin_lng != null && (() => {
                        const xy = proj.project({ lat: route.origin_lat, lng: route.origin_lng });
                        return (
                          <circle
                            cx={xy.x}
                            cy={xy.y}
                            r={proj.kmToPx(route.custom_pickup_radius_km)}
                            fill="var(--ps-accent)"
                            fillOpacity="0.1"
                            stroke="var(--ps-accent)"
                            strokeDasharray="4 4"
                            strokeWidth="1.5"
                          />
                        );
                      })()}

                    {route.custom_dropoff_enabled &&
                      route.custom_dropoff_radius_km &&
                      route.destination_lat != null &&
                      route.destination_lng != null && (() => {
                        const xy = proj.project({
                          lat: route.destination_lat,
                          lng: route.destination_lng,
                        });
                        return (
                          <circle
                            cx={xy.x}
                            cy={xy.y}
                            r={proj.kmToPx(route.custom_dropoff_radius_km)}
                            fill="var(--ps-accent)"
                            fillOpacity="0.08"
                            stroke="var(--ps-accent)"
                            strokeDasharray="4 4"
                            strokeWidth="1.5"
                          />
                        );
                      })()}

                    {pathPoints.length >= 2 && (
                      <>
                        <polyline
                          points={polylinePts}
                          fill="none"
                          stroke="var(--ps-surface)"
                          strokeWidth="7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <polyline
                          points={polylinePts}
                          fill="none"
                          stroke="var(--ps-accent)"
                          strokeWidth="3.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </>
                    )}

                    {stopNodes.map((node) => {
                      if (!node.pt) return null;
                      const xy = proj.project(node.pt);
                      const isTerm = node.kind === 'origin' || node.kind === 'destination';
                      const isSel = node.stopIdx === safeBoardIdx || node.stopIdx === safeDropIdx;
                      return (
                        <g
                          key={node.id}
                          onClick={() => handleSelectStopNode(node)}
                          className="cursor-pointer"
                          role="button"
                          tabIndex={0}
                          aria-label={`Select stop ${node.label}`}
                        >
                          <circle
                            cx={xy.x}
                            cy={xy.y}
                            r={isSel ? 12 : isTerm ? 10 : 8}
                            fill={isTerm || isSel ? 'var(--ps-accent)' : 'var(--ps-surface)'}
                            stroke={isTerm || isSel ? 'var(--ps-bg)' : 'var(--ps-accent)'}
                            strokeWidth={isTerm || isSel ? 2.5 : 2}
                          />
                          <text
                            x={xy.x}
                            y={xy.y + 3.5}
                            textAnchor="middle"
                            fill={isTerm || isSel ? 'var(--ps-accent-fg)' : 'var(--ps-text)'}
                            fontSize="8.5"
                            fontWeight="800"
                          >
                            {node.badge}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}

              {/* Horizontal Scrollable Interactive Board → Drop Stop Chips */}
              {stopNodes.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-[var(--ps-text-muted)] px-0.5">
                    <span>Tap stops to pick Board &amp; Drop segment</span>
                    {seatCount > 0 && <span>{seatCount} seats</span>}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 overscroll-x-contain">
                    {stopNodes.map((node) => {
                      const isBoard = node.stopIdx === safeBoardIdx;
                      const isDrop = node.stopIdx === safeDropIdx;
                      return (
                        <button
                          key={`chip-${node.id}`}
                          type="button"
                          data-testid={`explore-route-stop-${node.id}`}
                          onClick={() => handleSelectStopNode(node)}
                          className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                            isBoard
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : isDrop
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                          }`}
                        >
                          <span
                            className={`inline-flex h-4 px-1 items-center justify-center rounded-full text-[9px] font-black ${
                              isBoard || isDrop
                                ? 'bg-white/25 text-white'
                                : 'bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                            }`}
                          >
                            {isBoard ? 'B' : isDrop ? 'D' : node.badge}
                          </span>
                          <span>{node.label}</span>
                          {node.segmentFare != null && node.segmentFare > 0 && (
                            <span className="opacity-85 tabular-nums">₹{node.segmentFare.toLocaleString('en-IN')}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Compact Summary & In-Place Select Seats CTA */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2">
                <div className="min-w-0 text-[11px] text-[var(--ps-text-muted)]" data-testid="explore-route-segment-summary">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                    <span>
                      Board: <strong className="text-[var(--ps-text)]">{boardStop?.label}</strong>
                    </span>
                    <span aria-hidden="true">→</span>
                    <span>
                      Drop: <strong className="text-[var(--ps-text)]">{dropStop?.label}</strong>
                    </span>
                    <span className="font-mono font-extrabold text-[var(--ps-accent)] tabular-nums">
                      ₹{segFareResolved.fareInr.toLocaleString('en-IN')}
                    </span>
                    {segDurationText && (
                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                        <Clock className="h-3 w-3" />~{segDurationText}
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {targetVehicleId && (
                    <Link
                      href={`/vehicles/${encodeURIComponent(targetVehicleId)}`}
                      data-testid="explore-route-details-link"
                      className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                    >
                      Details
                    </Link>
                  )}
                  <button
                    type="button"
                    disabled={isOpeningBooking}
                    onClick={() => void handleOpenInPlaceBooking()}
                    data-testid="explore-route-select-seats-cta"
                    className="inline-flex min-h-[44px] sm:min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-60"
                  >
                    {isOpeningBooking ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Navigation className="h-3.5 w-3.5" />
                    )}
                    <span>Select Seats (₹{segFareResolved.fareInr.toLocaleString('en-IN')})</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </div>

      {activeBookingSchedule && (
        <LazyBusSeatBookingModal
          open={Boolean(activeBookingSchedule)}
          schedule={activeBookingSchedule}
          initialBoardStopIdx={safeBoardIdx}
          initialDropStopIdx={safeDropIdx}
          onClose={() => setActiveBookingSchedule(null)}
          onViewMyPasses={() => {
            setActiveBookingSchedule(null);
            router.push('/bookings?tab=my_tickets');
          }}
        />
      )}
    </AnimatePresence>
  );
}
