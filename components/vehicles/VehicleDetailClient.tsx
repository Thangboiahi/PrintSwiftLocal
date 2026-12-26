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
  Calendar,
  Car,
  CheckCircle2,
  Clock,
  Compass,
  Info,
  Loader2,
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
import { UniversalBookingModal } from '@/components/bookings/UniversalBookingModal';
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
import { buildGoogleMapsDirectionsUrl, buildInAppDirectionsUrl } from '@/lib/map/directions';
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
import { VehicleSeatMatrix } from '@/components/vehicles/VehicleSeatMatrix';
import { countSeats, parseSeatLayout } from '@/lib/vehicles/seat-matrix';
import { BusSeatBookingModal } from '@/components/verticals/bookings/BusSeatBookingModal';
import {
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

interface VehicleReviewItem {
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
}

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatDateRangeShort(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startIso} – ${endIso}`;
  }
  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();

  const dateOpts: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  };
  const timeOpts: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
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
  )} → ${end.toLocaleDateString('en-IN', dateOpts)} ${end.toLocaleTimeString(
    'en-IN',
    timeOpts
  )}`;
}

export function VehicleDetailClient({
  vehicle,
  meta,
  initialBlocks,
  initialBookedWindows,
}: VehicleDetailClientProps) {
  const { user: authUser, fullName: authFullName } = useAuth();
  const { hubs, activeHub, office, supportWhatsApp } = useAppConfig();
  const { isSaved, toggleSave, isFollowing, toggleFollow } = useSavedInterests();
  const saved = isSaved('vehicle', vehicle.id);
  const followingOwner =
    Boolean(vehicle.owner_id) && isFollowing('author', vehicle.owner_id);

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
    return `${originName} ↔ ${destNames.join(' / ')}`;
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

  // v40-SIM1: every saved 360° tour (panorama_360_urls), falling back to the legacy single URL.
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
      name: urls.length > 1 ? `${vehicle.title} — 360° View ${idx + 1}` : `${vehicle.title} — 360° Interior`,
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
  }, [vehicle.id, vehicle.panorama_url, vehicle.panorama_360_urls, vehicle.title]);

  // Schedule & availability windows (live refreshable)
  const [blocks, setBlocks] =
    useState<VehicleAvailabilityBlockRecord[]>(initialBlocks);
  const [bookedWindows, setBookedWindows] =
    useState<VehicleBookedWindow[]>(initialBookedWindows);

  // v40-V: Live scheduled 2D Seat Matrix bus/Sumo departures linked to this vehicle_listing_id
  const [busSchedules, setBusSchedules] = useState<BusScheduleRecord[]>([]);
  const [activeBusModalSchedule, setActiveBusModalSchedule] =
    useState<BusScheduleRecord | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const todayYmd = getTodayIstYmd();
    void Promise.resolve(
      supabase
        .from('bus_schedules')
        .select('*, bus_routes!inner(*)')
        .eq('vehicle_listing_id', vehicle.id)
        .in('status', ['scheduled', 'boarding'])
        .gte('travel_date', todayYmd)
        .order('travel_date', { ascending: true })
        .order('departure_time', { ascending: true })
        .limit(20)
    )
      .then(async ({ data, error }) => {
        if (error || !Array.isArray(data) || data.length === 0) {
          setBusSchedules([]);
          return;
        }
        const rows = data as Array<Record<string, unknown>>;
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
          const baseFare = Number(rt.base_fare_inr ?? row.fare_inr ?? 0);
          const schedFare = Number(row.fare_inr ?? baseFare);
          const rawMode = String(
            row.seat_pricing_mode || rt.seat_pricing_mode || 'per_seat'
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
          const total = Number(row.total_seats ?? rt.total_seats ?? vehicle.total_seats ?? 10);
          const counts = countMap.get(id);
          const route: BusRouteRecord = {
            id: String(rt.id || row.route_id),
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
              ? (rt.corridor_stops as string[]).map(String)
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
            total_seats: total,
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
            custom_pickup_enabled: Boolean(rt.custom_pickup_enabled),
            custom_pickup_fee_inr: Number(rt.custom_pickup_fee_inr ?? 0),
            custom_pickup_fee_mode:
              rt.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            custom_pickup_radius_km:
              rt.custom_pickup_radius_km != null ? Number(rt.custom_pickup_radius_km) : null,
            custom_pickup_area_note:
              typeof rt.custom_pickup_area_note === 'string' ? rt.custom_pickup_area_note : null,
            custom_dropoff_enabled: Boolean(rt.custom_dropoff_enabled),
            custom_dropoff_fee_inr: Number(rt.custom_dropoff_fee_inr ?? 0),
            custom_dropoff_fee_mode:
              rt.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
            custom_dropoff_radius_km:
              rt.custom_dropoff_radius_km != null ? Number(rt.custom_dropoff_radius_km) : null,
            custom_dropoff_area_note:
              typeof rt.custom_dropoff_area_note === 'string' ? rt.custom_dropoff_area_note : null,
          };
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
            driver_name: row.driver_name ? String(row.driver_name) : null,
            driver_phone: row.driver_phone ? String(row.driver_phone) : null,
            fare_inr: schedFare,
            total_seats: total,
            seat_pricing_mode: pricingMode,
            seat_matrix_snapshot: matrixSnap,
            blocked_seats: blocked,
            status: String(row.status || 'scheduled') as BusScheduleRecord['status'],
            notes: row.notes ? String(row.notes) : null,
            custom_pickup_enabled: Boolean(
              row.custom_pickup_enabled ?? rt.custom_pickup_enabled
            ),
            custom_pickup_fee_inr: Number(
              row.custom_pickup_fee_inr ?? rt.custom_pickup_fee_inr ?? 0
            ),
            custom_pickup_fee_mode:
              (row.custom_pickup_fee_mode || rt.custom_pickup_fee_mode) === 'per_seat'
                ? 'per_seat'
                : 'per_booking',
            custom_dropoff_enabled: Boolean(
              row.custom_dropoff_enabled ?? rt.custom_dropoff_enabled
            ),
            custom_dropoff_fee_inr: Number(
              row.custom_dropoff_fee_inr ?? rt.custom_dropoff_fee_inr ?? 0
            ),
            custom_dropoff_fee_mode:
              (row.custom_dropoff_fee_mode || rt.custom_dropoff_fee_mode) === 'per_seat'
                ? 'per_seat'
                : 'per_booking',
            route,
            booked_seats_count: counts?.booked_count ?? 0,
            available_seats_count:
              counts?.available_count ?? Math.max(0, total - blocked.length),
          };
        });
        setBusSchedules(hydrated);
      })
      .catch(() => setBusSchedules([]));
  }, [vehicle.id, vehicle.title, vehicle.stand_locality, vehicle.is_verified, vehicle.origin_hub_id, vehicle.total_seats]);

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

  // Booking form state
  const allowedFull =
    vehicle.booking_mode === 'full_vehicle' || vehicle.booking_mode === 'both';
  const allowedSeat =
    vehicle.booking_mode === 'per_seat' || vehicle.booking_mode === 'both';

  const [bookingMode, setBookingMode] = useState<'full_vehicle' | 'per_seat'>(
    vehicle.booking_mode === 'per_seat' ? 'per_seat' : 'full_vehicle'
  );
  const [seatsBooked, setSeatsBooked] = useState<number>(
    vehicle.booking_mode === 'per_seat' ? 1 : Math.max(1, vehicle.total_seats || 4)
  );
  // v40-SIM1: pick exact seats on the 2D matrix when the owner shared one.
  const seatLayout = useMemo(() => parseSeatLayout(vehicle.seat_layout_json), [vehicle.seat_layout_json]);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [takenSeats, setTakenSeats] = useState<string[]>([]);
  const usesSeatPicker = bookingMode === 'per_seat' && !!seatLayout && countSeats(seatLayout) > 0;
  const toggleSeat = useCallback((label: string) => {
    setSelectedSeats((prev) => {
      const next = prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label];
      if (next.length > 0) setSeatsBooked(next.length);
      return next;
    });
  }, []);
  const paymentPolicy = (vehicle.payment_policy || 'percentage_escrow') as
    | 'full_online'
    | 'fixed_token_plus_cash'
    | 'percentage_escrow'
    | 'pay_at_counter';
  const isPayAtCounter = paymentPolicy === 'pay_at_counter';
  const blockedDateSet = useMemo(
    () => new Set((Array.isArray(vehicle.blocked_dates) ? vehicle.blocked_dates : []).map((d) => String(d).slice(0, 10))),
    [vehicle.blocked_dates]
  );

  // Build pricing / route options dynamically from vehicle's rates and fixed_routes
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
        route.full_vehicle_fare_inr || seatFare * Math.max(1, vehicle.total_seats || 4)
      );
      list.push({
        value: `route:${idx}`,
        label: `${route.origin} → ${route.destination}`,
        description: `Seat ₹${seatFare} · Full ₹${fullFare}${
          route.duration_label ? ` · ${route.duration_label}` : ''
        }`,
        kind: 'fixed_route',
        route,
      });
    });

    if (Number(vehicle.rate_daily_inr || 0) > 0) {
      list.push({
        value: 'rate:daily',
        label: `Daily Charter — ₹${Number(vehicle.rate_daily_inr)} / day`,
        description: 'Multi-hour or multi-day local & highway hire',
        kind: 'daily',
      });
    }

    if (Number(vehicle.rate_hourly_inr || 0) > 0) {
      list.push({
        value: 'rate:hourly',
        label: `Hourly Charter — ₹${Number(vehicle.rate_hourly_inr)} / hr`,
        description: 'Billed cleanly by selected booking duration',
        kind: 'hourly',
      });
    }

    if (Number(vehicle.rate_per_km_inr || 0) > 0) {
      list.push({
        value: 'rate:per_km',
        label: `Per-Km Distance Hire — ₹${Number(vehicle.rate_per_km_inr)} / km`,
        description: 'Estimated total based on expected trip distance',
        kind: 'per_km',
      });
    }

    if (list.length === 0) {
      list.push({
        value: 'rate:daily',
        label: 'Standard Local Charter — ₹2,500 / day',
        description: 'Default Churachandpur charter estimate',
        kind: 'daily',
      });
    }

    return list;
  }, [
    vehicle.fixed_routes,
    vehicle.rate_daily_inr,
    vehicle.rate_hourly_inr,
    vehicle.rate_per_km_inr,
    vehicle.total_seats,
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
    return pricingOptions[0]?.value || 'rate:daily';
  }, [vehicle.pricing_model, pricingOptions]);

  const [selectedPricingKey, setSelectedPricingKey] =
    useState<string>(defaultOptionValue);
  const [estimatedKm, setEstimatedKm] = useState<number>(65);

  const isHydrated = useHydrated();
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
    vehicle.stand_locality || 'Central Lamka'
  );
  const [dropoffLocation, setDropoffLocation] = useState<string>('');
  const [instructions, setInstructions] = useState<string>('');

  const selectedPricingOption = useMemo(
    () =>
      pricingOptions.find((o) => o.value === selectedPricingKey) ||
      pricingOptions[0],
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

  // Live fare computation
  const fareBreakdown = useMemo(() => {
    const startMs = new Date(startLocal).getTime();
    const endMs = new Date(endLocal).getTime();
    const validWindow = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs;
    const durationHours = validWindow
      ? Math.max(1, Math.ceil((endMs - startMs) / 3600000))
      : 4;
    const durationDays = validWindow
      ? Math.max(1, Math.ceil((endMs - startMs) / 86400000))
      : 1;

    let totalFare = 0;
    const effectiveSeats =
      bookingMode === 'per_seat'
        ? Math.max(1, Math.min(vehicle.total_seats || 4, seatsBooked))
        : Math.max(1, vehicle.total_seats || 4);

    if (selectedPricingOption?.kind === 'fixed_route' && selectedPricingOption.route) {
      const r = selectedPricingOption.route;
      if (bookingMode === 'per_seat') {
        totalFare = Math.round(Number(r.fare_inr || 0) * effectiveSeats);
      } else {
        totalFare = Math.round(
          Number(
            r.full_vehicle_fare_inr ||
              Number(r.fare_inr || 0) * Math.max(1, vehicle.total_seats || 4)
          )
        );
      }
    } else if (selectedPricingOption?.kind === 'hourly') {
      const base = Math.round(Number(vehicle.rate_hourly_inr || 350) * durationHours);
      totalFare =
        bookingMode === 'per_seat'
          ? Math.max(100, Math.round((base / Math.max(1, vehicle.total_seats || 4)) * effectiveSeats))
          : base;
    } else if (selectedPricingOption?.kind === 'per_km') {
      const km = Math.max(5, Number(estimatedKm) || 20);
      const base = Math.round(Number(vehicle.rate_per_km_inr || 18) * km);
      totalFare =
        bookingMode === 'per_seat'
          ? Math.max(100, Math.round((base / Math.max(1, vehicle.total_seats || 4)) * effectiveSeats))
          : base;
    } else {
      const dailyRate = Number(vehicle.rate_daily_inr || 2500);
      const base = Math.round(dailyRate * durationDays);
      totalFare =
        bookingMode === 'per_seat'
          ? Math.max(150, Math.round((base / Math.max(1, vehicle.total_seats || 4)) * effectiveSeats))
          : base;
    }

    // Mirrors create_vehicle_booking_with_intent (server stays authoritative).
    const advancePct = Math.max(5, Math.min(100, Number(vehicle.advance_percent || 20)));
    const policy = vehicle.payment_policy || 'percentage_escrow';
    const advanceAmount =
      policy === 'full_online'
        ? totalFare
        : policy === 'pay_at_counter'
          ? 0
          : policy === 'fixed_token_plus_cash'
            ? Math.min(totalFare, Math.max(1, Math.round(Number(vehicle.fixed_token_inr || 100))))
            : Math.max(1, Math.round((totalFare * advancePct) / 100));
    const balanceDue = Math.max(0, totalFare - advanceAmount);

    return {
      validWindow,
      durationHours,
      durationDays,
      totalFare,
      advancePct,
      advanceAmount,
      balanceDue,
    };
  }, [
    vehicle.payment_policy,
    vehicle.fixed_token_inr,
    startLocal,
    endLocal,
    bookingMode,
    seatsBooked,
    selectedPricingOption,
    estimatedKm,
    vehicle.total_seats,
    vehicle.rate_hourly_inr,
    vehicle.rate_per_km_inr,
    vehicle.rate_daily_inr,
    vehicle.advance_percent,
  ]);

  // Client-side overlap check against blocks and existing bookings
  const overlapConflict = useMemo(() => {
    const s = new Date(startLocal).getTime();
    const e = new Date(endLocal).getTime();
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return null;

    for (const blk of blocks) {
      const bs = new Date(blk.start_time).getTime();
      const be = new Date(blk.end_time).getTime();
      if (s < be && e > bs) {
        return `Selected time overlaps a driver block (${formatDateRangeShort(
          blk.start_time,
          blk.end_time
        )}).`;
      }
    }

    if (blockedDateSet.size > 0) {
      const cur = new Date(s);
      cur.setHours(0, 0, 0, 0);
      while (cur.getTime() < e) {
        const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
        if (blockedDateSet.has(key)) {
          return `Not available on ${cur.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} — the owner blocked this date.`;
        }
        cur.setDate(cur.getDate() + 1);
      }
    }

    if (usesSeatPicker && selectedSeats.some((l) => takenSeats.includes(l))) {
      return `Seat(s) ${selectedSeats.filter((l) => takenSeats.includes(l)).join(', ')} were just taken — pick others.`;
    }

    let overlappingSeats = 0;
    for (const win of bookedWindows) {
      const ws = new Date(win.start_time).getTime();
      const we = new Date(win.end_time).getTime();
      if (s < we && e > ws) {
        if (bookingMode === 'full_vehicle' || win.booking_mode === 'full_vehicle') {
          return `Vehicle is already reserved during ${formatDateRangeShort(
            win.start_time,
            win.end_time
          )}.`;
        }
        overlappingSeats += Number(win.seats_booked || 1);
      }
    }

    if (
      bookingMode === 'per_seat' &&
      overlappingSeats + seatsBooked > Math.max(1, vehicle.total_seats || 4)
    ) {
      const left = Math.max(
        0,
        Math.max(1, vehicle.total_seats || 4) - overlappingSeats
      );
      return `Only ${left} seat(s) left in this time window.`;
    }

    return null;
  }, [
    startLocal,
    endLocal,
    blocks,
    bookedWindows,
    bookingMode,
    seatsBooked,
    vehicle.total_seats,
    blockedDateSet,
    usesSeatPicker,
    selectedSeats,
    takenSeats,
  ]);

  // v40-SIM1: live taken-seat labels for the chosen window (no customer data).
  useEffect(() => {
    if (!usesSeatPicker || !isSupabaseConfigured()) return;
    const s = new Date(startLocal);
    const e = new Date(endLocal);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s) return;
    let alive = true;
    void Promise.resolve(
      supabase.rpc('get_vehicle_taken_seats', {
        p_vehicle_listing_id: vehicle.id,
        p_start_time: s.toISOString(),
        p_end_time: e.toISOString(),
      })
    ).then(({ data }) => {
      if (!alive) return;
      const labels = (data as { taken_labels?: string[] } | null)?.taken_labels;
      setTakenSeats(Array.isArray(labels) ? labels : []);
    });
    return () => {
      alive = false;
    };
  }, [usesSeatPicker, startLocal, endLocal, vehicle.id, bookedWindows]);

  // Payment modal, policy & FormModal reservation state
  const [vehiclePaymentPolicy, setVehiclePaymentPolicy] =
    useState<PaymentFeaturePolicyRow | null>(null);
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
    upiId: 'ddoodle.escrow@upi',
    upiPayeeName: 'DD oodle Escrow',
  });
  const [paymentModalOpen, setPaymentModalOpen] = useState<boolean>(false);
  const [universalBookingOpen, setUniversalBookingOpen] =
    useState<boolean>(false);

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

  const pickupError = useMemo(() => {
    if (!pickupLocation.trim()) return 'Enter a pickup landmark or stand address.';
    if (pickupLocation.trim().length < 3) return 'Pickup address is too short.';
    return null;
  }, [pickupLocation]);

  const riderPhoneError = useMemo(() => {
    if (!riderPhone.trim()) return 'Enter a callback mobile number for the driver.';
    if (!isValidCountryPhone(riderPhone)) {
      return 'Enter a valid 10-digit Indian mobile number (+91).';
    }
    return null;
  }, [riderPhone]);

  const seatPickError = usesSeatPicker && selectedSeats.length === 0 ? 'Tap at least one seat on the seat map.' : null;
  const isReserveFormValid =
    fareBreakdown.validWindow &&
    !overlapConflict &&
    !seatPickError &&
    !pickupError &&
    !riderPhoneError;

  const reserveValidationSummary = useMemo(() => {
    if (!fareBreakdown.validWindow) {
      return 'End date & time must be after start date & time.';
    }
    if (overlapConflict) return overlapConflict;
    if (seatPickError) return seatPickError;
    if (pickupError) return pickupError;
    if (riderPhoneError) return riderPhoneError;
    return null;
  }, [fareBreakdown.validWindow, overlapConflict, seatPickError, pickupError, riderPhoneError]);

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
      const normalizedRiderPhone = normalizePhoneToE164(riderPhone) || riderPhone.trim();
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
          p_booking_mode: bookingMode,
          p_seats_booked:
            bookingMode === 'per_seat'
              ? usesSeatPicker && selectedSeats.length > 0
                ? selectedSeats.length
                : seatsBooked
              : Math.max(1, vehicle.total_seats || 4),
          p_seat_labels: usesSeatPicker && selectedSeats.length > 0 ? selectedSeats : null,
          p_start_time: startIso,
          p_end_time: endIso,
          p_pickup_location: pickupLocation.trim(),
          p_dropoff_location: dropoffLocation.trim() || null,
          p_instructions: combinedInstructions || null,
          // v21a (P0-15): the RPC recomputes the fare server-side from the vehicle's rates;
          // the client only names the pricing option (+ estimated km for per-km hire).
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
      setSelectedSeats([]);
      if (!payload.payment_intent) {
        // Pay at Counter: no online payment — the owner confirms the request.
        trackAppEvent({ event_type: 'booking_create', feature_area: 'vehicles', target_id: vehicle.id, root_key: bookingMode });
        setReserveModalOpen(false);
        setActiveIntent(null);
        setAppStatus('success', 'Request sent — the owner will confirm. Pay at the counter.');
        void refreshAvailability();
        return;
      }
      trackAppEvent({
        event_type: 'booking_create',
        feature_area: 'vehicles',
        target_id: vehicle.id,
        root_key: bookingMode,
      });
      let resolvedIntent: PaymentIntentRecord = payload.payment_intent;

      // Fetch canonical platform UPI details from /api/payments/create-intent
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
                upiId: json.upi_id || 'ddoodle.escrow@upi',
                upiPayeeName: json.upi_payee_name || 'DD oodle Escrow',
              });
            }
          }
        }
      } catch {
        // Fallback to default UPI details already initialized
      }

      setReserveModalOpen(false);
      setActiveIntent(resolvedIntent);
      setPaymentModalOpen(true);
      setAppStatus('success', 'Slot held for 20 minutes — pay advance via UPI');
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

  // v21a (P0-24): rider reviews persist in public.vehicle_reviews (RLS: public read of
  // approved reviews, one review per signed-in rider per vehicle, owners cannot self-review).
  const [reviews, setReviews] = useState<VehicleReviewItem[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState<boolean>(true);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewText, setReviewText] = useState<string>('');
  const [reviewTouched, setReviewTouched] = useState<boolean>(false);
  const [reviewSubmitAttempted, setReviewSubmitAttempted] = useState<boolean>(false);
  const [reviewSubmitting, setReviewSubmitting] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSubmitted, setReviewSubmitted] = useState<boolean>(false);

  const reviewFieldError =
    reviewText.trim().length < 3
      ? 'Write at least a few words about your ride (3+ characters).'
      : null;

  const loadVehicleReviews = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setReviewsLoading(false);
      return;
    }
    setReviewsLoading(true);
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
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                timeZone: 'Asia/Kolkata',
              })
            : '',
        }))
      );
    }
    setReviewsLoading(false);
  }, [vehicle.id]);

  useEffect(() => {
    void loadVehicleReviews();
  }, [loadVehicleReviews]);

  const handleAddReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewSubmitAttempted(true);
    setReviewError(null);
    if (reviewFieldError) return;
    if (!authUser?.id) {
      setReviewError('Sign in to post a rider review.');
      return;
    }
    // v21a: `vehicle_reviews.reviewer_name` has a 2–80 char CHECK — normalise the byline
    // so short/long profile names never make the insert fail.
    const rawReviewerName = (
      authFullName ||
      authUser.email?.split('@')[0] ||
      ''
    ).trim();
    const reviewerName =
      rawReviewerName.length >= 2 ? rawReviewerName.slice(0, 80).trim() : 'Local Rider';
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
      setReviewSubmitted(true);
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

  const { openShareSheet, openShareToBulletin } = useShare();

  const whatsappHref = useMemo(() => {
    const cleanPhone = meta.phone || supportWhatsApp || office.whatsapp || '';
    const vehicleUrl =
      isHydrated && typeof window !== 'undefined'
        ? `${window.location.origin}/vehicles/${encodeURIComponent(vehicle.id)}`
        : null;
    return buildContextualWhatsAppUrl(cleanPhone, {
      type: 'listing_enquiry',
      listingTitle: vehicle.title,
      locality: vehicle.stand_locality,
      hub: activeHub?.name || null,
      url: vehicleUrl,
      customNote: 'I am inquiring about vehicle availability and booking.',
    });
  }, [
    isHydrated,
    meta.phone,
    supportWhatsApp,
    office.whatsapp,
    vehicle.id,
    vehicle.title,
    vehicle.stand_locality,
    activeHub?.name,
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

  const displayTitle = vehicle.title.replace(/^\[SAMPLE\]\s*/i, '');

  return (
    <div className="min-h-dvh bg-[var(--ps-bg)] text-[var(--ps-text)] pb-28 md:pb-12">
      <div className="mx-auto max-w-6xl px-3 sm:px-5 pt-2 space-y-4">
        {/* Compact Sub-Navigation Pill — v27b: sticky only from sm+, so the wrapped
            two-pill bar never floats over "Driver Reviews" / content on phones */}
        <div className="relative sm:sticky sm:top-[var(--header-visible-height,56px)] z-[40] pointer-events-none pt-1 pb-1 flex flex-wrap items-center justify-between gap-2 transition-[top] duration-300 ease-out">
          <div className="pointer-events-auto inline-flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl border border-[var(--ps-border)]/85 bg-[var(--ps-surface)]/92 px-2.5 py-1.5 shadow-sm backdrop-blur-md">
            <Link
              href="/bookings?tab=vehicles"
              className="inline-flex h-7 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-theme-primary" />
              <span>Vehicles</span>
            </Link>
            <div className="hidden sm:block min-w-0">
              <Breadcrumbs
                items={[
                  { label: 'Explore', href: '/explore' },
                  {
                    label: 'Vehicles & Rentals',
                    href: '/bookings?tab=vehicles',
                  },
                  { label: displayTitle },
                ]}
              />
            </div>
          </div>

          <div className="pointer-events-auto inline-flex w-fit max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--ps-border)]/85 bg-[var(--ps-surface)]/92 px-2 py-1 shadow-sm backdrop-blur-md">
            <Link
              href={`/explore?vertical=vehicle_fleet&focusLat=${encodeURIComponent(
                String(vehicle.lat)
              )}&focusLng=${encodeURIComponent(String(vehicle.lng))}`}
              data-testid="vehicle-view-stand-map-btn"
              className="inline-flex h-7 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors"
            >
              <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
              <span>View Stand on Map</span>
            </Link>

            {vehicle.owner_id && authUser?.id !== vehicle.owner_id && (
              <button
                type="button"
                onClick={() => void toggleFollow('author', vehicle.owner_id)}
                data-testid="vehicle-follow-owner-btn"
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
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
                    <span>Follow Driver</span>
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
                  icon: <Bookmark className={`h-3.5 w-3.5 ${saved ? 'fill-current' : ''}`} />,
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
                    const vehiclePrice = vehicle.rate_daily_inr
                      ? `₹${vehicle.rate_daily_inr.toLocaleString('en-IN')}/day`
                      : vehicle.rate_hourly_inr
                        ? `₹${vehicle.rate_hourly_inr.toLocaleString('en-IN')}/hr`
                        : Array.isArray(vehicle.fixed_routes) &&
                            vehicle.fixed_routes[0]?.fare_inr
                          ? `From ₹${vehicle.fixed_routes[0].fare_inr}/seat`
                          : null;
                    openShareSheet({
                      title: displayTitle,
                      subtitle:
                        interHubRouteLabel ||
                        `${meta.vehicleTypeName} · ${vehicle.stand_locality}`,
                      text: `Book ${displayTitle} (${vehicle.stand_locality}) on DD oodle.`,
                      url: origin
                        ? `${origin}/vehicles/${encodeURIComponent(vehicle.id)}`
                        : `/vehicles/${encodeURIComponent(vehicle.id)}`,
                      imageUrl: galleryImages[0] || null,
                      categoryLabel: meta.vehicleTypeName,
                      verticalBadge: 'Inter-Hub Ride',
                      locality: vehicle.stand_locality,
                      priceLabel: vehiclePrice,
                      isVerified: Boolean(vehicle.is_verified),
                      bulletinEntity: {
                        entityType: 'vehicle',
                        entityId: vehicle.id,
                        title: displayTitle,
                        subtitle:
                          interHubRouteLabel ||
                          `${meta.vehicleTypeName} · ${vehicle.stand_locality}`,
                        priceLabel: vehiclePrice,
                        imageUrl: galleryImages[0] || null,
                        url: `/vehicles/${encodeURIComponent(vehicle.id)}`,
                        localityName: vehicle.stand_locality || null,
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
                    const vehiclePrice = vehicle.rate_daily_inr
                      ? `₹${vehicle.rate_daily_inr.toLocaleString('en-IN')}/day`
                      : vehicle.rate_hourly_inr
                        ? `₹${vehicle.rate_hourly_inr.toLocaleString('en-IN')}/hr`
                        : Array.isArray(vehicle.fixed_routes) &&
                            vehicle.fixed_routes[0]?.fare_inr
                          ? `From ₹${vehicle.fixed_routes[0].fare_inr}/seat`
                          : null;
                    openShareToBulletin({
                      entityType: 'vehicle',
                      entityId: vehicle.id,
                      title: displayTitle,
                      subtitle:
                        interHubRouteLabel ||
                        `${meta.vehicleTypeName} · ${vehicle.stand_locality}`,
                      priceLabel: vehiclePrice,
                      imageUrl: galleryImages[0] || null,
                      url: `/vehicles/${encodeURIComponent(vehicle.id)}`,
                      localityName: vehicle.stand_locality || null,
                      hubId: vehicle.origin_hub_id || null,
                    });
                  },
                },
                ...(vehicle.lat && vehicle.lng
                  ? [
                      {
                        id: 'directions-inapp',
                        label: 'Directions on Explore Map',
                        icon: <Route className="h-3.5 w-3.5" />,
                        href: buildInAppDirectionsUrl({
                          lat: Number(vehicle.lat),
                          lng: Number(vehicle.lng),
                          label: vehicle.stand_locality || displayTitle,
                          vehicleId: vehicle.id,
                        }),
                      },
                      {
                        id: 'directions-gmaps',
                        label: 'Open in Google Maps ↗',
                        icon: <Route className="h-3.5 w-3.5" />,
                        href: buildGoogleMapsDirectionsUrl({
                          lat: Number(vehicle.lat),
                          lng: Number(vehicle.lng),
                          label: vehicle.stand_locality || displayTitle,
                        }),
                        external: true,
                      },
                    ]
                  : []),
              ]}
            />

            {allowedSeat && (
              <button
                type="button"
                onClick={() => setUniversalBookingOpen(true)}
                data-testid="vehicle-book-seat-pill-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-600 px-3 text-xs font-bold text-white hover:bg-sky-700 transition-colors"
              >
                <Users className="h-3.5 w-3.5" />
                <span>Book Seat / Schedule</span>
              </button>
            )}

            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="vehicle-whatsapp-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 transition-colors"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>WhatsApp</span>
            </a>
          </div>
        </div>

        {/* Cross-Hub Deep Link Banner */}
        <CrossHubBanner
          itemHubId={vehicle.origin_hub_id}
          itemTypeLabel="vehicle"
        />

        {/* Taxonomy Pills (v40-V) */}
        {(meta.categoryName || meta.subcategoryName) && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="vehicle-taxonomy-pills">
            {meta.categoryName && (
              <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]">
                {meta.categoryName}
              </span>
            )}
            {meta.subcategoryName && (
              <span className="inline-flex items-center rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-accent)]">
                {meta.subcategoryName}
              </span>
            )}
          </div>
        )}

        {/* v40-V: Scheduled 2D Seat Matrix Departures */}
        {busSchedules.length > 0 && (
          <section
            data-testid="vehicle-scheduled-departures"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Route className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <h2 className="text-sm font-bold text-[var(--ps-text)] truncate">
                  Upcoming Scheduled Departures (2D Seat Selection)
                </h2>
              </div>
              <span className="shrink-0 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                {busSchedules.length} trip{busSchedules.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {busSchedules.map((sched) => {
                const avail = sched.available_seats_count ?? sched.total_seats;
                return (
                  <div
                    key={sched.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                        {sched.route?.origin_city} → {sched.route?.destination_city}
                      </p>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {sched.travel_date} · {formatClockTime12h(sched.departure_time)}
                      </p>
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {avail} seat{avail === 1 ? '' : 's'} open · From ₹{sched.fare_inr}
                      </p>
                      {sched.route && Array.isArray(sched.route.waypoints) && sched.route.waypoints.length > 0 && (
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          {buildOrderedRouteStops(sched.route, sched.departure_time).map((st, idx, arr) => (
                            <React.Fragment key={`${st.stop_name}-${idx}`}>
                              <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[var(--ps-text)]">
                                {st.stop_name}
                                {st.estimated_time_label ? ` ${st.estimated_time_label}` : ''}
                              </span>
                              {idx < arr.length - 1 && (
                                <span className="text-[var(--ps-accent)]">→</span>
                              )}
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={avail <= 0}
                      onClick={() => setActiveBusModalSchedule(sched)}
                      data-testid={`vehicle-open-seat-map-${sched.id}`}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-50 cursor-pointer"
                    >
                      <span>{avail <= 0 ? 'Full' : 'Select Seats'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Subtle Inter-Hub Travel Tip: Overnight Stays Cross-Link */}
        <Link
          href="/explore?category=hotels_homestays"
          data-testid="vehicle-overnight-stay-tip"
          className="flex items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/8 px-3.5 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-500/12 dark:text-indigo-200 transition-colors"
        >
          <span className="flex items-center gap-2 min-w-0">
            <BedDouble className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <span className="truncate">
              Staying overnight at your destination? Browse verified Hotels &amp; Homestays
            </span>
          </span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" />
        </Link>

        {/* Main 2-Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN: Gallery, 360° Interior, Details, Rates, Reviews */}
          <div className="lg:col-span-7 space-y-4">
            {/* Hero Media Card */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22 }}
              className="overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-xs"
            >
              {/* Toggle Bar if 360° Panorama exists */}
              {panoramaScenes.length > 0 && (
                <div className="flex items-center justify-between border-b border-[var(--ps-border)] px-3 py-2 bg-[var(--ps-bg)]">
                  <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                    Vehicle Media & Cabin View
                  </span>
                  <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setShowPanorama(false)}
                      className={`h-7 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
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
                      className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                        showPanorama
                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      <Compass className="h-3 w-3" />
                      <span>360° Interior</span>
                    </button>
                  </div>
                </div>
              )}

              {showPanorama && panoramaScenes.length > 0 ? (
                <div className="p-2">
                  <PanoramaViewer360
                    panoramas={panoramaScenes}
                    propertyTitle={displayTitle}
                    coordinates={{ lat: vehicle.lat, lng: vehicle.lng }}
                  />
                </div>
              ) : (
                <div className="relative aspect-[16/10] w-full bg-[var(--ps-bg)]">
                  {galleryImages[activeImgIdx] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={galleryImages[activeImgIdx]}
                      alt={displayTitle}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-200 px-6 text-center">
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 border border-white/15">
                        <Car className="h-7 w-7 text-amber-400" />
                      </div>
                      <p className="text-sm font-bold">{displayTitle}</p>
                      <p className="text-xs text-slate-300">
                        {meta.vehicleTypeName} · {vehicle.stand_locality}
                      </p>
                    </div>
                  )}

                  {/* Subtle overlay badges */}
                  <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-950/80 backdrop-blur-xs px-2.5 py-1 text-[11px] font-bold text-white">
                      <Car className="h-3 w-3 text-amber-400" />
                      <span>{meta.vehicleTypeName}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-950/80 backdrop-blur-xs px-2.5 py-1 text-[11px] font-bold text-white">
                      <UserCheck className="h-3 w-3 text-emerald-400" />
                      <span>{vehicle.with_driver ? 'With Driver' : 'Self-Drive'}</span>
                    </span>
                    {vehicle.is_verified && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/95 px-2.5 py-1 text-[11px] font-bold text-white">
                        <ShieldCheck className="h-3 w-3" />
                        <span>Verified</span>
                      </span>
                    )}
                    {interHubRouteLabel && (
                      <span
                        data-testid="vehicle-detail-interhub-badge"
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600/95 px-2.5 py-1 text-[11px] font-bold text-white"
                      >
                        <Route className="h-3 w-3" />
                        <span>{interHubRouteLabel}</span>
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
                      className={`h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition-all ${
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

            {/* Title, Stand Locality, Specs & Features */}
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-[var(--ps-text)]">
                      {displayTitle}
                    </h1>
                    {interHubRouteLabel && (
                      <span
                        data-testid="vehicle-title-interhub-pill"
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300"
                      >
                        <Route className="h-3 w-3" />
                        <span>{interHubRouteLabel}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ps-text-muted)]">
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--ps-text)]">
                      <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                      <span>{meta.standName || vehicle.stand_locality}</span>
                    </span>
                    {meta.counterListingId && meta.counterListingTitle && (
                      <Link
                        href={`/listing/${encodeURIComponent(meta.counterListingId)}`}
                        data-testid="vehicle-counter-storefront-pill"
                        className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-500/15"
                      >
                        <span>Counter: {meta.counterListingTitle}</span>
                      </Link>
                    )}
                    {meta.standName && (
                      <Link
                        href={buildInAppDirectionsUrl({
                          lat: meta.standLat ?? vehicle.lat,
                          lng: meta.standLng ?? vehicle.lng,
                          label: meta.standName,
                          vehicleId: vehicle.id,
                        })}
                        data-testid="vehicle-stand-directions-pill"
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15"
                      >
                        <Navigation className="h-3 w-3" />
                        <span>Directions to Stand</span>
                      </Link>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      <span>{vehicle.total_seats} Seats</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                      <span>
                        {vehicle.advance_percent}% Protected UPI Deposit
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              {vehicle.description && (
                <p className="text-xs sm:text-sm leading-relaxed text-[var(--ps-text-muted)]">
                  {vehicle.description}
                </p>
              )}

              {/* Feature Chips */}
              {Array.isArray(vehicle.features) && vehicle.features.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {vehicle.features.map((feat) => (
                    <span
                      key={feat}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]"
                    >
                      <Sparkles className="h-3 w-3 text-[var(--ps-accent)]" />
                      <span>{feat}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Operator & Stand Footer */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-[var(--ps-border)] pt-3 text-xs">
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)] block">
                    Listed By / Driver
                  </span>
                  <p className="font-bold text-[var(--ps-text)] truncate">
                    {meta.driverName || meta.ownerName}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)] block">
                    Booking Modes Supported
                  </span>
                  <p className="font-bold text-[var(--ps-text)]">
                    {vehicle.booking_mode === 'both'
                      ? 'Full Vehicle Charter & Per-Seat'
                      : vehicle.booking_mode === 'per_seat'
                        ? 'Per-Seat Shared Booking'
                        : 'Full Vehicle Charter Only'}
                  </p>
                </div>
              </div>
            </div>

            {/* Stand Location & Directions Map */}
            {Number.isFinite(vehicle.lat) && Number.isFinite(vehicle.lng) && (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span>Stand Location &amp; Directions</span>
                  </h2>
                  <span className="text-[11px] font-medium text-[var(--ps-text-muted)] truncate max-w-[180px]">
                    {vehicle.stand_locality}
                  </span>
                </div>
                <DynamicListingLocationMap
                  listingId={vehicle.id}
                  title={displayTitle}
                  locality={vehicle.stand_locality}
                  coordinates={{ lat: vehicle.lat, lng: vehicle.lng }}
                  listingVertical="vehicle"
                  exploreHrefOverride={`/explore?focusLat=${encodeURIComponent(String(vehicle.lat))}&focusLng=${encodeURIComponent(String(vehicle.lng))}`}
                  compact
                />
              </div>
            )}

            {/* Rate Card & Fixed Routes Summary */}
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <h2 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                <Route className="h-4 w-4 text-[var(--ps-accent)]" />
                <span>Transparent Tariffs & Fixed Routes</span>
              </h2>

              {!vehicle.rate_hourly_inr &&
              !vehicle.rate_daily_inr &&
              !vehicle.rate_per_km_inr &&
              Array.isArray(vehicle.fixed_routes) &&
              vehicle.fixed_routes.length > 0 ? (
                <div
                  data-testid="vehicle-fixed-route-fare"
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3"
                >
                  <span className="text-xs font-bold text-[var(--ps-text)]">Fixed Route Fare</span>
                  <span className="text-sm font-extrabold tabular-nums text-[var(--ps-text)]">
                    From ₹
                    {Math.min(
                      ...vehicle.fixed_routes.map((r) => Number(r.fare_inr) || 0)
                    ).toLocaleString('en-IN')}
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                    <span className="text-[10px] text-[var(--ps-text-muted)] block">
                      Hourly Rate
                    </span>
                    <span className="text-sm font-extrabold tabular-nums text-[var(--ps-text)]">
                      {vehicle.rate_hourly_inr
                        ? `₹${vehicle.rate_hourly_inr}`
                        : '—'}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                    <span className="text-[10px] text-[var(--ps-text-muted)] block">
                      Daily Charter
                    </span>
                    <span className="text-sm font-extrabold tabular-nums text-[var(--ps-text)]">
                      {vehicle.rate_daily_inr
                        ? `₹${vehicle.rate_daily_inr}`
                        : '—'}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                    <span className="text-[10px] text-[var(--ps-text-muted)] block">
                      Per Km
                    </span>
                    <span className="text-sm font-extrabold tabular-nums text-[var(--ps-text)]">
                      {vehicle.rate_per_km_inr
                        ? `₹${vehicle.rate_per_km_inr}/km`
                        : '—'}
                    </span>
                  </div>
                </div>
              )}

              {Array.isArray(vehicle.fixed_routes) &&
                vehicle.fixed_routes.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      Popular Fixed Routes (click to select):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {vehicle.fixed_routes.map((rt, idx) => {
                        const key = `route:${idx}`;
                        const active = selectedPricingKey === key;
                        return (
                          <button
                            key={`${rt.origin}-${rt.destination}-${idx}`}
                            type="button"
                            onClick={() => handleSelectPricingKey(key)}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                              active
                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-[var(--ps-accent)]/60'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[var(--ps-text)] truncate">
                                {rt.origin} → {rt.destination}
                              </p>
                              {rt.duration_label && (
                                <p className="text-[10px] text-[var(--ps-text-muted)]">
                                  Est. {rt.duration_label}
                                </p>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-xs font-extrabold tabular-nums text-[var(--ps-accent)]">
                                ₹{rt.fare_inr}/seat
                              </p>
                              {rt.full_vehicle_fare_inr && (
                                <p className="text-[10px] tabular-nums text-[var(--ps-text-muted)]">
                                  Full ₹{rt.full_vehicle_fare_inr}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
            </div>

            {/* Customer Reviews Section */}
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                  <Star className="h-4 w-4 text-amber-500 fill-amber-500" />
                  <span>Rider Reviews ({reviews.length})</span>
                </h2>
              </div>

              <div className="space-y-2">
                {reviewsLoading && (
                  <div className="dd-shimmer h-16 rounded-xl" />
                )}
                {!reviewsLoading && reviews.length === 0 && (
                  <p className="rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-center text-xs text-[var(--ps-text-muted)]">
                    No rider reviews yet — be the first to share your experience.
                  </p>
                )}
                {reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--ps-text)]">
                        {rev.authorName}
                      </span>
                      <div className="flex items-center gap-1 text-[11px] text-amber-500">
                        {Array.from({ length: rev.rating }).map((_, i) => (
                          <Star key={i} className="h-3 w-3 fill-current" />
                        ))}
                        <span className="ml-1 text-[10px] text-[var(--ps-text-muted)]">
                          {rev.createdAt}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-[var(--ps-text-muted)] leading-relaxed">
                      {rev.comment}
                    </p>
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddReview} className="space-y-2 border-t border-[var(--ps-border)] pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ps-text)]">
                    Share your ride experience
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
                        className="inline-flex h-11 w-11 items-center justify-center text-amber-500"
                      >
                        <Star
                          className={`h-4 w-4 ${
                            starVal <= reviewRating ? 'fill-current' : 'opacity-30'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={reviewText}
                    maxLength={1000}
                    onChange={(e) => {
                      setReviewText(e.target.value);
                      setReviewTouched(true);
                      setReviewSubmitted(false);
                    }}
                    onBlur={() => setReviewTouched(true)}
                    aria-label="Your ride review"
                    data-testid="vehicle-review-input"
                    placeholder="Punctuality, vehicle comfort, driver behaviour…"
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
                  />
                  <button
                    type="submit"
                    data-testid="vehicle-review-submit"
                    disabled={reviewSubmitting}
                    className="min-h-[44px] rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] disabled:opacity-50"
                  >
                    {reviewSubmitting ? 'Posting…' : 'Post'}
                  </button>
                </div>
                {(reviewTouched || reviewSubmitAttempted) && reviewText.length > 0 && reviewFieldError && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {reviewFieldError}
                  </p>
                )}
                {reviewSubmitAttempted && !reviewText.trim() && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {reviewFieldError}
                  </p>
                )}
                {reviewError && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {reviewError}
                  </p>
                )}
                {reviewSubmitted && (
                  <p data-testid="vehicle-review-success" className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    Thank you! Your rider feedback has been posted.
                  </p>
                )}
              </form>
            </div>
          </div>

          {/* RIGHT COLUMN: Interactive Schedule & Book Card */}
          <div className="lg:col-span-5 lg:sticky lg:top-[calc(var(--header-visible-height,56px)+16px)] space-y-4">
            <ModulePausedGuard module="vehicle_bookings" compact>
            <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-sm space-y-3.5">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] pb-2.5">
                <div>
                  <h2 className="text-sm font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                    <Calendar className="h-4 w-4 text-[var(--ps-accent)]" />
                    <span>Schedule &amp; Reserve Vehicle</span>
                  </h2>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    {isPayAtCounter
                      ? 'Conflict-free slot request · Pay the operator at the counter'
                      : paymentPolicy === 'fixed_token_plus_cash'
                        ? `Conflict-free slot lock · ₹${Number(vehicle.fixed_token_inr || 0).toLocaleString('en-IN')} token via UPI`
                        : paymentPolicy === 'full_online'
                          ? 'Conflict-free slot lock · Full fare via UPI'
                          : `Conflict-free slot lock · Pay ${vehicle.advance_percent}% advance via UPI`}
                  </p>
                </div>
              </div>

              {allowedSeat && (
                <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                      <span>Inter-City Route &amp; 2D Seat Matrix</span>
                    </span>
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-extrabold text-sky-800 dark:text-sky-300">
                      Per-Seat / Schedule
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Pick your exact 2D coach seat, boarding point, and instant ticket pass.
                  </p>
                  <button
                    type="button"
                    onClick={() => setUniversalBookingOpen(true)}
                    data-testid="vehicle-book-seat-schedule-cta"
                    className="w-full min-h-[44px] h-11 inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                  >
                    <span>Book Seat / Departure Schedule →</span>
                  </button>
                </div>
              )}

              {/* Created Booking Receipt Banner */}
              {createdBooking && (
                <div
                  data-testid="vehicle-booking-receipt-card"
                  className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Slot Reserved · {createdBooking.booking_code}</span>
                    </span>
                    {activeIntent && activeIntent.status === 'awaiting_payment' && (
                      <button
                        type="button"
                        onClick={() => setPaymentModalOpen(true)}
                        data-testid="vehicle-receipt-pay-btn"
                        className="min-h-[44px] rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700"
                      >
                        {paymentPolicy === 'full_online' ? 'Pay Fare' : paymentPolicy === 'fixed_token_plus_cash' ? 'Pay Token' : 'Pay Advance'}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-lg bg-[var(--ps-surface)] px-2.5 py-1.5 border border-[var(--ps-border)]">
                      <span className="text-[var(--ps-text-muted)] block">Start Trip OTP</span>
                      <span className="font-mono text-sm font-extrabold tracking-widest text-[var(--ps-text)]">
                        {createdBooking.start_otp || '—'}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[var(--ps-surface)] px-2.5 py-1.5 border border-[var(--ps-border)]">
                      <span className="text-[var(--ps-text-muted)] block">End Trip OTP</span>
                      <span className="font-mono text-sm font-extrabold tracking-widest text-[var(--ps-text)]">
                        {createdBooking.end_otp || '—'}
                      </span>
                    </div>
                  </div>
                  {Array.isArray((createdBooking as { seat_labels?: string[] }).seat_labels) &&
                    ((createdBooking as { seat_labels?: string[] }).seat_labels || []).length > 0 && (
                      <p className="text-[11px] font-bold text-[var(--ps-text)]" data-testid="vehicle-receipt-seats">
                        Seats: {((createdBooking as { seat_labels?: string[] }).seat_labels || []).join(', ')}
                      </p>
                    )}
                  {Number(createdBooking.balance_due_inr || 0) > 0 && (
                    <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300" data-testid="vehicle-receipt-balance">
                      Pay ₹{Number(createdBooking.balance_due_inr).toLocaleString('en-IN')} at boarding / counter
                    </p>
                  )}
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    Status:{' '}
                    <strong className="text-[var(--ps-text)]" data-testid="vehicle-receipt-status">
                      {!createdBooking.payment_intent_id
                        ? 'Request sent — waiting for the owner to confirm'
                        : activeIntent?.status === 'pending_manual'
                        ? 'UTR submitted — awaiting Admin approval'
                        : activeIntent?.status === 'succeeded'
                          ? 'Confirmed'
                          : '20-min Soft Hold (complete UPI advance)'}
                    </strong>
                  </p>
                </div>
              )}

              {/* Escrow Protection Policy Callout (from payment_feature_policies) */}
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-[11px] text-emerald-800 dark:text-emerald-200">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="font-bold" data-testid="vehicle-payment-policy-title">
                    {paymentPolicy === 'full_online'
                      ? 'Full Fare Online'
                      : paymentPolicy === 'fixed_token_plus_cash'
                        ? `₹${Number(vehicle.fixed_token_inr || 100).toLocaleString('en-IN')} Token + Balance at Boarding`
                        : paymentPolicy === 'pay_at_counter'
                          ? 'Pay at Counter'
                          : escrowRequired
                            ? 'Protected Advance Deposit'
                            : 'Verified Advance Booking'}
                  </p>
                  <p className="mt-0.5 opacity-90">
                    {paymentPolicy === 'full_online'
                      ? 'Pay the full fare by UPI now; your seat is confirmed once the payment is verified.'
                      : paymentPolicy === 'fixed_token_plus_cash'
                        ? 'A small UPI token holds your seat. Pay the rest in cash or UPI when you board.'
                        : paymentPolicy === 'pay_at_counter'
                          ? 'No online payment. The owner confirms your request and you pay the full fare at the counter.'
                          : escrowRequired
                            ? `Your ${vehicle.advance_percent}% UPI advance is held safely by DD oodle and released only after your trip boarding code is verified.`
                            : `Pay ${vehicle.advance_percent}% advance to lock your time slot and pay the remaining balance directly to the driver.`}
                  </p>
                </div>
              </div>

              <form onSubmit={openReservationModal} className="space-y-3">
                {/* 1. Full Vehicle vs Per Seat Toggle */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-[var(--ps-text-muted)] block">
                    Booking Type
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!allowedFull}
                      onClick={() => {
                        setBookingMode('full_vehicle');
                        setSeatsBooked(Math.max(1, vehicle.total_seats || 4));
                      }}
                      className={`min-h-[44px] rounded-xl border text-xs font-bold transition-colors ${
                        bookingMode === 'full_vehicle'
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40'
                      }`}
                    >
                      Full Vehicle
                    </button>
                    <button
                      type="button"
                      disabled={!allowedSeat}
                      onClick={() => {
                        setBookingMode('per_seat');
                        setSeatsBooked(1);
                      }}
                      className={`min-h-[44px] rounded-xl border text-xs font-bold transition-colors ${
                        bookingMode === 'per_seat'
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40'
                      }`}
                    >
                      Per Seat (Shared)
                    </button>
                  </div>

                  {usesSeatPicker && (
                    <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 space-y-1.5" data-testid="vehicle-seat-picker">
                      <p className="text-xs font-semibold text-[var(--ps-text)]">Pick your seats</p>
                      <VehicleSeatMatrix
                        layout={seatLayout}
                        takenLabels={takenSeats}
                        selectedLabels={selectedSeats}
                        onToggleSeat={toggleSeat}
                        testId="vehicle-seat-picker-matrix"
                      />
                    </div>
                  )}

                  {/* Seat Counter when per_seat */}
                  {bookingMode === 'per_seat' && !usesSeatPicker && (
                    <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
                      <span className="text-xs font-semibold text-[var(--ps-text)]">
                        Seats Required (max {vehicle.total_seats})
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSeatsBooked((s) => Math.max(1, s - 1))}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-6 text-center font-mono text-sm font-extrabold tabular-nums">
                          {seatsBooked}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSeatsBooked((s) =>
                              Math.min(Math.max(1, vehicle.total_seats || 4), s + 1)
                            )
                          }
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. Pricing / Route Selector */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-[var(--ps-text-muted)] block">
                    Route / Tariff Plan
                  </label>
                  <CustomSelectModal
                    value={selectedPricingKey}
                    onChange={handleSelectPricingKey}
                    options={selectModalOptions}
                    label="Select Route or Tariff Plan"
                    placeholder="Choose route or tariff…"
                  />
                </div>

                {/* Estimated Km input if per_km selected */}
                {selectedPricingOption?.kind === 'per_km' && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-[var(--ps-text-muted)] block">
                      Estimated Trip Distance (km)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={1500}
                      value={estimatedKm}
                      onChange={(e) =>
                        setEstimatedKm(Math.max(5, Number(e.target.value) || 5))
                      }
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold tabular-nums text-[var(--ps-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ps-accent)]"
                    />
                  </div>
                )}

                {/* 3. Start & End Date/Time Pickers */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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

                {/* Existing Booked & Blocked Windows Notice */}
                {(blocks.length > 0 || bookedWindows.length > 0) && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 space-y-1.5">
                    <p className="text-[11px] font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-amber-500" />
                      <span>Upcoming Blocked / Booked Windows</span>
                    </p>
                    <ul className="space-y-1 max-h-28 overflow-y-auto text-[11px] text-[var(--ps-text-muted)]">
                      {blocks.slice(0, 6).map((b) => (
                        <li key={b.id} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {formatDateRangeShort(b.start_time, b.end_time)}
                          </span>
                          <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                            {b.reason.replace(/_/g, ' ')}
                          </span>
                        </li>
                      ))}
                      {bookedWindows.slice(0, 6).map((w) => (
                        <li key={w.id} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {formatDateRangeShort(w.start_time, w.end_time)}
                          </span>
                          <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                            {w.booking_mode === 'full_vehicle'
                              ? 'Booked'
                              : `${w.seats_booked} seat(s)`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Overlap Conflict Warning */}
                {overlapConflict && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{overlapConflict}</span>
                  </div>
                )}

                {/* 5. Live Fare Breakdown */}
                <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-1.5 text-xs">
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
                          ? 'Booking Token (pay online)'
                          : paymentPolicy === 'full_online'
                            ? 'Full Fare (pay online)'
                            : `Prepaid Advance Deposit (${fareBreakdown.advancePct}%)`}
                    </span>
                    <span className="text-sm font-extrabold tabular-nums">
                      ₹{fareBreakdown.advanceAmount.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-t border-[var(--ps-border)] pt-1.5 text-[var(--ps-text-muted)]">
                    <span>{isPayAtCounter ? 'Pay at Counter' : 'Balance Due at Boarding'}</span>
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
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 transition-opacity"
                  >
                    <Navigation className="h-4 w-4" />
                    <span>Sign In to Reserve Slot & Pay Advance</span>
                  </Link>
                ) : (
                  <button
                    type="submit"
                    disabled={
                      isReserving ||
                      !fareBreakdown.validWindow ||
                      Boolean(overlapConflict) ||
                      Boolean(seatPickError)
                    }
                    data-testid="vehicle-reserve-btn"
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 transition-opacity disabled:opacity-50"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    <span>
                      {seatPickError
                        ? 'Pick your seats above to continue'
                        : isPayAtCounter
                          ? 'Continue · Request Booking (Pay at Counter)'
                          : `Continue to Reserve · ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} ${fareBreakdown.balanceDue > 0 ? 'Advance' : 'Fare'}`}
                    </span>
                  </button>
                )}
              </form>
            </div>
            </ModulePausedGuard>
          </div>
        </div>
      </div>

      {/* Standardized FormModal for Vehicle Slot Reservation + +91 Callback Phone */}
      <FormModal
        isOpen={reserveModalOpen}
        onClose={() => {
          setReserveModalOpen(false);
          setBookingError(null);
        }}
        title={`Reserve ${displayTitle}`}
        subtitle={`${bookingMode === 'full_vehicle' ? 'Full Vehicle' : usesSeatPicker && selectedSeats.length > 0 ? `Seats ${selectedSeats.join(', ')}` : `${seatsBooked} Seat(s)`} · ${formatDateRangeShort(
          startLocal,
          endLocal
        )}`}
        hints={[
          'Your slot is held for 20 minutes once reserved so you can complete the UPI advance payment.',
          'You will receive Start & End Trip verification codes immediately after reservation.',
        ]}
        cautions={
          escrowRequired
            ? [
                `Payment Protection active: ${fareBreakdown.advancePct}% advance (₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')}) is held safely until trip verification.`,
                'Each UPI UTR reference can only be submitted once — double-check before submitting.',
              ]
            : [
                'Ensure pickup landmark and callback phone are accurate so the driver can reach you on time.',
              ]
        }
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
        confirmSubmitTitle={isPayAtCounter ? 'Send this booking request?' : 'Confirm vehicle slot reservation?'}
        confirmSubmitDescription={
          isPayAtCounter
            ? `Request ${displayTitle} (${bookingMode === 'full_vehicle' ? 'Full Vehicle' : `${seatsBooked} seat(s)`}). The owner confirms it and you pay ₹${fareBreakdown.totalFare.toLocaleString('en-IN')} at the counter.`
            : `Lock ${displayTitle} (${usesSeatPicker && selectedSeats.length > 0 ? `Seats ${selectedSeats.join(', ')}` : bookingMode === 'full_vehicle' ? 'Full Vehicle' : `${seatsBooked} seat(s)`}) and proceed to UPI checkout for ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')}.`
        }
        confirmSubmitCaution={
          escrowRequired
            ? 'Your advance deposit is held safely by DD oodle and released after trip verification.'
            : undefined
        }
        confirmSubmitImpact={`Total est. ₹${fareBreakdown.totalFare.toLocaleString('en-IN')} · Advance ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} · Balance ₹${fareBreakdown.balanceDue.toLocaleString('en-IN')}`}
        isSubmitting={isReserving}
        onSubmit={executeReserveAndPay}
      >
        <div className="space-y-4">
          {/* Payment Protection Strip */}
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="font-bold" data-testid="vehicle-reserve-policy-strip">
                {isPayAtCounter
                  ? 'Pay at Counter · No online payment'
                  : paymentPolicy === 'fixed_token_plus_cash'
                    ? 'Fixed Token Online · Rest at Boarding'
                    : paymentPolicy === 'full_online'
                      ? 'Full Fare Online'
                      : escrowRequired
                        ? 'Protected Online Deposit Enabled'
                        : 'Verified Fleet Booking'}
              </p>
              <p className="mt-0.5 text-[11px] opacity-90">
                {isPayAtCounter
                  ? `Total ₹${fareBreakdown.totalFare.toLocaleString('en-IN')} payable to the operator at the counter after they confirm.`
                  : fareBreakdown.balanceDue > 0
                    ? `Pay ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} now${paymentPolicy === 'percentage_escrow' ? ` (${fareBreakdown.advancePct}% held in escrow)` : ' (token)'} · Balance ₹${fareBreakdown.balanceDue.toLocaleString('en-IN')} at boarding.`
                    : `Pay ₹${fareBreakdown.advanceAmount.toLocaleString('en-IN')} now · Nothing due at boarding.`}
              </p>
            </div>
          </div>

          {/* Pickup & Dropoff */}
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

          {/* Rider Callback Phone (+91 default) */}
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

          {/* Trip Notes */}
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

      {/* Universal Manual-to-Razorpay Payment Modal */}
      <UniversalPaymentModal
        open={paymentModalOpen}
        intent={activeIntent}
        upiId={upiDetails.upiId}
        upiPayeeName={upiDetails.upiPayeeName}
        title={`Advance for ${displayTitle}`}
        subtitle={
          createdBooking
            ? `Booking ${createdBooking.booking_code} · Balance ₹${Number(
                createdBooking.balance_due_inr || 0
              ).toLocaleString('en-IN')} due to driver`
            : undefined
        }
        onSubmitted={(updated) => {
          setActiveIntent(updated);
          void refreshAvailability();
        }}
        onClose={() => setPaymentModalOpen(false)}
      />

      {universalBookingOpen && (
        <UniversalBookingModal
          isOpen={universalBookingOpen}
          onClose={() => setUniversalBookingOpen(false)}
          initialMode="per_seat_matrix"
          listingTitle={displayTitle}
        />
      )}

      <BusSeatBookingModal
        open={Boolean(activeBusModalSchedule)}
        schedule={activeBusModalSchedule}
        onClose={() => setActiveBusModalSchedule(null)}
        onBooked={() => {
          setActiveBusModalSchedule(null);
          void refreshAvailability();
        }}
      />
    </div>
  );
}

export default VehicleDetailClient;
