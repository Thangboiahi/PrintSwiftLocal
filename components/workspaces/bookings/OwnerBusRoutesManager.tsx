'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Armchair,
  Bus,
  CalendarDays,
  CheckCircle2,
  Clock,
  Edit3,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  Route,
  Search,
  Ticket,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { FormModal } from '@/components/ui/FormModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';
import { toast } from '@/components/ui/ToastProvider';
import { BulkScheduleGeneratorModal } from '@/components/vehicles/BulkScheduleGeneratorModal';
import { PaidOfflineButton } from '@/components/payments/PaidOfflineButton';
import { LiveTripBroadcastButton } from '@/components/workspaces/shared/LiveTripBroadcastButton';
import {
  OfflinePaymentStrip,
  type OfflinePaymentValue,
} from '@/components/payments/OfflinePaymentStrip';
import { getTodayIstYmd } from '@/lib/bookings/client-helpers';
import {
  BUS_SEAT_LAYOUT_DEFAULT_COUNTS,
  BUS_SEAT_LAYOUT_LABELS,
  BUS_VEHICLE_CATEGORY_LABELS,
  DESTINATION_CITY_PRESETS,
  buildBusSeatLayoutGrid,
  buildOrderedRouteStops,
  buildReverseRouteWaypoints,
  computeSelectedSeatsFare,
  formatClockTime12h,
  generatePresetSeatMatrix,
  getMatrixDimensions,
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  normalizeSeatMatrix,
  type BusRoutePoint,
  type BusRouteRecord,
  type BusRouteWaypoint,
  type BusScheduleRecord,
  type BusSeatLayout,
  type BusTicketBookingRecord,
  type BusVehicleCategory,
  type SeatMatrixCell,
  type SeatMatrixPresetKey,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import { SeatMatrixBuilder } from '@/components/workspaces/bookings/SeatMatrixBuilder';
import { isRealHubUuid } from '@/lib/config/types';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { guardWrite } from '@/lib/supabase/write-guard';

export interface OwnerBusRoutesManagerProps {
  listingId?: string | null;
  vehicleListingId?: string | null;
  listingTitle: string;
  hubId?: string | null;
  isStaffMode?: boolean;
  canUseSeatBuilder?: boolean;
  fleetRoutesEnabled?: boolean;
  fleetRoutesLimit?: number | null;
  planName?: string;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

const VEHICLE_CATEGORY_OPTIONS: CustomSelectOption[] = (
  Object.entries(BUS_VEHICLE_CATEGORY_LABELS) as Array<[BusVehicleCategory, string]>
).map(([value, label]) => ({ value, label }));

const SEAT_LAYOUT_OPTIONS: CustomSelectOption[] = (
  Object.entries(BUS_SEAT_LAYOUT_LABELS) as Array<[BusSeatLayout, string]>
).map(([value, label]) => ({ value, label }));

const DESTINATION_OPTIONS: CustomSelectOption[] = DESTINATION_CITY_PRESETS.map(
  (city) => ({ value: city, label: city })
);

const ORIGIN_OPTIONS: CustomSelectOption[] = [
  { value: 'Churachandpur (Lamka)', label: 'Churachandpur (Lamka)' },
  { value: 'Imphal', label: 'Imphal' },
  { value: 'Aizawl', label: 'Aizawl' },
  { value: 'Silchar', label: 'Silchar' },
  { value: 'Guwahati', label: 'Guwahati' },
];

const CLOCK_TIME_OPTIONS: CustomSelectOption[] = Array.from({ length: 48 }).map(
  (_, idx) => {
    const h = Math.floor(idx / 2);
    const m = idx % 2 === 0 ? 0 : 30;
    const val = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    return { value: val, label: formatClockTime12h(val) };
  }
);

const AMENITY_PRESETS = [
  'AC',
  'Charging Port',
  'Luggage Rack',
  'Water Bottle',
  'Pushback Seats',
  'GPS Tracking',
];

function getTicketStatusPill(status: string): { label: string; cls: string } {
  switch (status) {
    case 'confirmed':
      return {
        label: 'Confirmed',
        cls: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300',
      };
    case 'boarded':
      return {
        label: 'Boarded',
        cls: 'border-sky-500/35 bg-sky-500/12 text-sky-800 dark:text-sky-300',
      };
    case 'pending_payment':
      return {
        label: 'Pending Pay',
        cls: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
      };
    case 'cancelled':
    case 'no_show':
      return {
        label: status === 'no_show' ? 'No Show' : 'Cancelled',
        cls: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        label: status,
        cls: 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]',
      };
  }
}

export function OwnerBusRoutesManager({
  listingId = null,
  vehicleListingId = null,
  listingTitle,
  hubId,
  isStaffMode = false,
  canUseSeatBuilder = true,
  fleetRoutesEnabled = true,
  fleetRoutesLimit = null,
  planName = 'Current Plan',
  onNotice,
}: OwnerBusRoutesManagerProps) {
  const isHydrated = useHydrated();
  const { activeHub, hubLocalities } = useAppConfig();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const todayYmd = useMemo(() => getTodayIstYmd(), []);

  const [routes, setRoutes] = useState<BusRouteRecord[]>([]);
  const [schedules, setSchedules] = useState<BusScheduleRecord[]>([]);
  const [tickets, setTickets] = useState<BusTicketBookingRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [bulkRouteTarget, setBulkRouteTarget] = useState<BusRouteRecord | null>(null);
  const [counterPay, setCounterPay] = useState<OfflinePaymentValue>({
    method: 'cash',
    amountPaid: '',
    externalRef: '',
    notes: '',
  });

  const effectiveFleetEnabled = Boolean(fleetRoutesEnabled);
  const effectiveSeatBuilderEnabled = Boolean(
    fleetRoutesEnabled && canUseSeatBuilder
  );
  const resolvedFleetLimit: number | null =
    typeof fleetRoutesLimit === 'number' && Number.isFinite(fleetRoutesLimit)
      ? Math.max(0, Math.floor(fleetRoutesLimit))
      : null;
  const isRouteCapReached =
    !effectiveFleetEnabled ||
    (resolvedFleetLimit !== null && routes.length >= resolvedFleetLimit);

  // Route Modal State
  const [isRouteModalOpen, setIsRouteModalOpen] = useState(false);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [routeForm, setRouteForm] = useState<{
    route_name: string;
    origin_city: string;
    destination_city: string;
    vehicle_category: BusVehicleCategory;
    seat_layout: BusSeatLayout;
    seat_pricing_mode: SeatPricingMode;
    seat_matrix_rows: number;
    seat_matrix_cols: number;
    seat_matrix_json: SeatMatrixCell[];
    total_seats: string;
    base_fare_inr: string;
    estimated_duration_mins: string;
    boarding_points: BusRoutePoint[];
    dropping_points_text: string;
    waypoints: BusRouteWaypoint[];
    amenities: string[];
    is_active: boolean;
  }>(() => {
    const initialMatrix = generatePresetSeatMatrix('2x2_32', 350);
    return {
      route_name: '',
      origin_city: 'Churachandpur (Lamka)',
      destination_city: 'Imphal',
      vehicle_category: 'ac_bus',
      seat_layout: '2x2_32',
      seat_pricing_mode: canUseSeatBuilder ? 'per_seat' : 'per_person',
      seat_matrix_rows: initialMatrix.rows,
      seat_matrix_cols: initialMatrix.cols,
      seat_matrix_json: initialMatrix.cells,
      total_seats: '32',
      base_fare_inr: '350',
      estimated_duration_mins: '150',
      boarding_points: [],
      dropping_points_text: 'ISBT Khuman Lampak, Keishampat',
      waypoints: [],
      amenities: ['Luggage Rack'],
      is_active: true,
    };
  });
  const [newWaypointName, setNewWaypointName] = useState('');
  const [newWaypointOffset, setNewWaypointOffset] = useState('60');
  const [newWaypointFare, setNewWaypointFare] = useState('');
  const [newBoardingLocality, setNewBoardingLocality] = useState('');
  const [newBoardingLandmark, setNewBoardingLandmark] = useState('');
  const [isSavingRoute, setIsSavingRoute] = useState(false);

  // Schedule Modal State
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [schedForm, setSchedForm] = useState<{
    route_id: string;
    travel_date: string;
    departure_time: string;
    arrival_time: string;
    fare_inr: string;
    vehicle_reg_no: string;
    driver_name: string;
    driver_phone: string;
    notes: string;
  }>({
    route_id: '',
    travel_date: todayYmd,
    departure_time: '06:30',
    arrival_time: '09:00',
    fare_inr: '350',
    vehicle_reg_no: '',
    driver_name: '',
    driver_phone: '',
    notes: '',
  });
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);

  // Counter Seat Block / Walk-In Modal State (ref-counted useModalLock)
  const [counterModalSchedule, setCounterModalSchedule] =
    useState<BusScheduleRecord | null>(null);
  const [counterModalMode, setCounterModalMode] = useState<'block' | 'walkin'>(
    'block'
  );
  const [liveBookedSeats, setLiveBookedSeats] = useState<string[]>([]);
  const [draftBlockedSeats, setDraftBlockedSeats] = useState<string[]>([]);
  const [walkInSelectedSeats, setWalkInSelectedSeats] = useState<string[]>([]);
  const [walkInPassengerName, setWalkInPassengerName] = useState('');
  const [walkInPassengerPhone, setWalkInPassengerPhone] = useState('');
  const [walkInBoardingPoint, setWalkInBoardingPoint] = useState('');
  const [isLoadingCounterMap, setIsLoadingCounterMap] = useState(false);
  const [isSavingCounterAction, setIsSavingCounterAction] = useState(false);

  // Manifest & Boarding OTP state
  const [ticketSearch, setTicketSearch] = useState('');
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [verifyingTicketId, setVerifyingTicketId] = useState<string | null>(null);

  const closeCounterModal = useCallback(() => {
    setCounterModalSchedule(null);
  }, []);

  useModalLock(Boolean(counterModalSchedule), closeCounterModal);

  const emitNotice = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      if (type === 'success') toast.success(text);
      else if (type === 'error') toast.error(text);
      else toast.info(text);
      onNotice?.({ type, text });
    },
    [onNotice]
  );

  const ownerFilterCol = vehicleListingId ? 'vehicle_listing_id' : 'listing_id';
  const ownerFilterVal = vehicleListingId || listingId || null;

  const loadBusOperations = useCallback(async () => {
    if (!isSupabaseConfigured || !ownerFilterVal) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setMigrationMissing(false);
    try {
      const [routesRes, schedRes, ticketsRes] = await Promise.all([
        supabase
          .from('bus_routes')
          .select('*')
          .eq(ownerFilterCol, ownerFilterVal)
          .order('created_at', { ascending: false }),
        supabase
          .from('bus_schedules')
          .select('*')
          .eq(ownerFilterCol, ownerFilterVal)
          .gte('travel_date', todayYmd)
          .order('travel_date', { ascending: true })
          .order('departure_time', { ascending: true })
          .limit(60),
        supabase
          .from('bus_ticket_bookings')
          .select('*')
          .eq(ownerFilterCol, ownerFilterVal)
          .order('created_at', { ascending: false })
          .limit(80),
      ]);

      if (
        routesRes.error?.code === '42P01' ||
        routesRes.error?.message?.includes('bus_routes')
      ) {
        setMigrationMissing(true);
        setRoutes([]);
        setSchedules([]);
        setTickets([]);
        return;
      }

      const routeList: BusRouteRecord[] = (
        (routesRes.data || []) as Array<Record<string, unknown>>
      ).map((r) => {
        const baseFare = Number(r.base_fare_inr ?? 0);
        const normalizedMatrix = normalizeSeatMatrix(
          r.seat_matrix_json,
          baseFare
        );
        const rawMode = String(r.seat_pricing_mode || '').toLowerCase();
        const pricingMode: SeatPricingMode =
          rawMode === 'per_person' ||
          (!rawMode && String(r.seat_layout || '') === 'counter_quota')
            ? 'per_person'
            : 'per_seat';
        return {
          id: String(r.id),
          listing_id: r.listing_id ? String(r.listing_id) : null,
          vehicle_listing_id: r.vehicle_listing_id ? String(r.vehicle_listing_id) : null,
          hub_id: r.hub_id ? String(r.hub_id) : null,
          route_name: String(r.route_name || ''),
          origin_city: String(r.origin_city || 'Churachandpur (Lamka)'),
          destination_city: String(r.destination_city || ''),
          boarding_points: normalizeBusRoutePoints(r.boarding_points),
          dropping_points: normalizeBusRoutePoints(r.dropping_points),
          waypoints: normalizeBusRouteWaypoints(r.waypoints),
          corridor_stops: Array.isArray(r.corridor_stops)
            ? (r.corridor_stops as string[]).map(String)
            : [],
          supports_reverse_leg: Boolean(r.supports_reverse_leg),
          return_route_id: r.return_route_id ? String(r.return_route_id) : null,
          vehicle_category: String(r.vehicle_category || 'ac_bus') as BusVehicleCategory,
          seat_layout: String(r.seat_layout || '2x2_32') as BusSeatLayout,
          seat_pricing_mode: pricingMode,
          seat_matrix_rows: Number(r.seat_matrix_rows ?? 8),
          seat_matrix_cols: Number(r.seat_matrix_cols ?? 5),
          seat_matrix_json: normalizedMatrix,
          total_seats: Number(r.total_seats ?? 32),
          base_fare_inr: baseFare,
          estimated_duration_mins: r.estimated_duration_mins
            ? Number(r.estimated_duration_mins)
            : null,
          amenities: Array.isArray(r.amenities)
            ? (r.amenities as unknown[]).map((a) => String(a))
            : [],
          is_active: r.is_active !== false,
        };
      });
      const routeById = new Map(routeList.map((r) => [r.id, r]));

      const rawScheds = (schedRes.data || []) as Array<Record<string, unknown>>;
      const schedIds = rawScheds.map((s) => String(s.id));
      const countMap = new Map<string, { booked_count: number; available_count: number }>();

      if (schedIds.length > 0) {
        const { data: counts } = await supabase.rpc('get_bus_schedules_seat_counts', {
          p_schedule_ids: schedIds,
        });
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

      const schedList: BusScheduleRecord[] = rawScheds.map((s) => {
        const id = String(s.id);
        const rt = routeById.get(String(s.route_id));
        const counts = countMap.get(id);
        const blocked = Array.isArray(s.blocked_seats)
          ? (s.blocked_seats as unknown[]).map((x) => String(x))
          : [];
        const total = Number(s.total_seats ?? rt?.total_seats ?? 32);
        const fare = Number(s.fare_inr ?? rt?.base_fare_inr ?? 0);
        const rawMode = String(
          s.seat_pricing_mode || rt?.seat_pricing_mode || 'per_seat'
        ).toLowerCase();
        const pricingMode: SeatPricingMode =
          rawMode === 'per_person' ? 'per_person' : 'per_seat';
        const matrixSnap = normalizeSeatMatrix(
          s.seat_matrix_snapshot ?? rt?.seat_matrix_json,
          fare
        );
        return {
          id,
          route_id: String(s.route_id),
          listing_id: s.listing_id ? String(s.listing_id) : null,
          vehicle_listing_id: s.vehicle_listing_id ? String(s.vehicle_listing_id) : null,
          hub_id: s.hub_id ? String(s.hub_id) : null,
          travel_date: String(s.travel_date || ''),
          departure_time: String(s.departure_time || ''),
          arrival_time: s.arrival_time ? String(s.arrival_time) : null,
          vehicle_reg_no: s.vehicle_reg_no ? String(s.vehicle_reg_no) : null,
          driver_name: s.driver_name ? String(s.driver_name) : null,
          driver_phone: s.driver_phone ? String(s.driver_phone) : null,
          fare_inr: fare,
          total_seats: total,
          seat_pricing_mode: pricingMode,
          seat_matrix_snapshot: matrixSnap,
          blocked_seats: blocked,
          status: String(s.status || 'scheduled') as BusScheduleRecord['status'],
          notes: s.notes ? String(s.notes) : null,
          route: rt,
          booked_seats_count: counts?.booked_count ?? 0,
          available_seats_count:
            counts?.available_count ?? Math.max(0, total - blocked.length),
        };
      });
      const schedById = new Map(schedList.map((s) => [s.id, s]));

      const ticketList: BusTicketBookingRecord[] = (
        (ticketsRes.data || []) as Array<Record<string, unknown>>
      ).map((t) => {
        const rt = routeById.get(String(t.route_id));
        const sc = schedById.get(String(t.schedule_id));
        return {
          ...(t as unknown as BusTicketBookingRecord),
          seat_numbers: Array.isArray(t.seat_numbers)
            ? (t.seat_numbers as unknown[]).map((x) => String(x))
            : [],
          route_name: rt?.route_name,
          origin_city: rt?.origin_city,
          destination_city: rt?.destination_city,
          travel_date: sc?.travel_date,
          departure_time: sc?.departure_time,
        };
      });

      setRoutes(routeList);
      setSchedules(schedList);
      setTickets(ticketList);
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to load bus counter operations.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [ownerFilterCol, ownerFilterVal, todayYmd, emitNotice]);

  useEffect(() => {
    void loadBusOperations();
  }, [loadBusOperations]);

  const openRouteModal = (route?: BusRouteRecord) => {
    setNewBoardingLocality('');
    setNewBoardingLandmark('');
    if (route) {
      setEditingRouteId(route.id);
      const presetKey: SeatMatrixPresetKey =
        route.seat_layout === '2x1_24' ||
        route.seat_layout === 'sumo_10' ||
        route.seat_layout === 'winger_13'
          ? route.seat_layout
          : '2x2_32';
      const existingCells =
        route.seat_matrix_json && route.seat_matrix_json.length > 0
          ? route.seat_matrix_json
          : generatePresetSeatMatrix(presetKey, route.base_fare_inr).cells;
      const dims = getMatrixDimensions(existingCells);
      const resolvedMode: SeatPricingMode = effectiveSeatBuilderEnabled
        ? route.seat_pricing_mode || 'per_seat'
        : 'per_person';
      setRouteForm({
        route_name: route.route_name,
        origin_city: route.origin_city,
        destination_city: route.destination_city,
        vehicle_category: route.vehicle_category,
        seat_layout: route.seat_layout,
        seat_pricing_mode: resolvedMode,
        seat_matrix_rows: route.seat_matrix_rows || dims.rows || 8,
        seat_matrix_cols: route.seat_matrix_cols || dims.cols || 5,
        seat_matrix_json: existingCells,
        total_seats: String(route.total_seats),
        base_fare_inr: String(route.base_fare_inr),
        estimated_duration_mins: String(route.estimated_duration_mins || 150),
        boarding_points: [...route.boarding_points],
        dropping_points_text: route.dropping_points.map((p) => p.name).join(', '),
        waypoints: normalizeBusRouteWaypoints(route.waypoints),
        amenities: [...route.amenities],
        is_active: route.is_active,
      });
    } else {
      if (!effectiveFleetEnabled) {
        emitNotice(
          'error',
          `Fleet Routes & 2D Seat Maps are not enabled on ${planName}. Upgrade your plan to add routes.`
        );
        return;
      }
      if (resolvedFleetLimit !== null && routes.length >= resolvedFleetLimit) {
        emitNotice(
          'error',
          `Route limit reached (${routes.length} / ${resolvedFleetLimit} on ${planName}). Upgrade your plan to add more routes.`
        );
        return;
      }
      setEditingRouteId(null);
      const built = generatePresetSeatMatrix('2x2_32', 350);
      setRouteForm({
        route_name: `${listingTitle} · Lamka → Imphal`,
        origin_city: 'Churachandpur (Lamka)',
        destination_city: 'Imphal',
        vehicle_category: 'ac_bus',
        seat_layout: effectiveSeatBuilderEnabled ? '2x2_32' : 'counter_quota',
        seat_pricing_mode: effectiveSeatBuilderEnabled ? 'per_seat' : 'per_person',
        seat_matrix_rows: built.rows,
        seat_matrix_cols: built.cols,
        seat_matrix_json: built.cells,
        total_seats: effectiveSeatBuilderEnabled ? '32' : '10',
        base_fare_inr: '350',
        estimated_duration_mins: '150',
        boarding_points: [
          { name: 'Lamka Main Stand (Tedim Road)', landmark: 'Police Station Gate' },
        ],
        dropping_points_text: 'ISBT Khuman Lampak, Keishampat',
        waypoints: [],
        amenities: ['Luggage Rack'],
        is_active: true,
      });
    }
    setIsRouteModalOpen(true);
  };

  const handleCreateReturnLeg = async (rt: BusRouteRecord) => {
    if (!effectiveFleetEnabled || (resolvedFleetLimit !== null && routes.length >= resolvedFleetLimit)) {
      emitNotice(
        'error',
        !effectiveFleetEnabled
          ? `Fleet Routes are not enabled on ${planName}.`
          : `Route limit reached (${routes.length} / ${resolvedFleetLimit ?? 0} on ${planName}).`
      );
      return;
    }
    try {
      const reversedWaypoints = buildReverseRouteWaypoints(
        rt.waypoints || [],
        rt.estimated_duration_mins,
        rt.base_fare_inr
      );
      const returnName = `${rt.destination_city} → ${rt.origin_city} (Return)`;
      const payload = {
        listing_id: rt.listing_id || listingId || null,
        vehicle_listing_id: rt.vehicle_listing_id || vehicleListingId || null,
        hub_id: rt.hub_id || (isRealHubUuid(hubId) ? hubId : null),
        route_name: returnName,
        origin_city: rt.destination_city,
        destination_city: rt.origin_city,
        vehicle_category: rt.vehicle_category,
        seat_layout: rt.seat_layout,
        seat_pricing_mode: rt.seat_pricing_mode || 'per_seat',
        seat_matrix_rows: rt.seat_matrix_rows || 8,
        seat_matrix_cols: rt.seat_matrix_cols || 5,
        seat_matrix_json: rt.seat_matrix_json || [],
        total_seats: rt.total_seats,
        base_fare_inr: rt.base_fare_inr,
        estimated_duration_mins: rt.estimated_duration_mins,
        boarding_points: rt.dropping_points.length > 0 ? rt.dropping_points : [{ name: rt.destination_city }],
        dropping_points: rt.boarding_points.length > 0 ? rt.boarding_points : [{ name: rt.origin_city }],
        waypoints: reversedWaypoints,
        amenities: rt.amenities,
        supports_reverse_leg: true,
        return_route_id: rt.id,
        is_active: true,
      };
      const { data: inserted, error } = await supabase
        .from('bus_routes')
        .insert(payload)
        .select('id')
        .single();
      if (error) throw error;
      if (inserted?.id) {
        await supabase
          .from('bus_routes')
          .update({ supports_reverse_leg: true, return_route_id: inserted.id })
          .eq('id', rt.id);
      }
      emitNotice('success', `Return leg created: ${returnName}`);
      await loadBusOperations();
    } catch (err) {
      emitNotice('error', err instanceof Error ? err.message : 'Unable to create return leg.');
    }
  };

  const handleAddWaypoint = () => {
    const cleanName = newWaypointName.trim();
    if (!cleanName) return;
    const offset = Math.max(0, Math.round(Number(newWaypointOffset || 0)));
    const segRaw = newWaypointFare.trim();
    const segFare = segRaw ? Math.max(0, Math.round(Number(segRaw))) : null;
    setRouteForm((prev) => ({
      ...prev,
      waypoints: [
        ...prev.waypoints,
        {
          stop_name: cleanName,
          offset_mins: offset,
          boarding_allowed: true,
          dropping_allowed: true,
          segment_fare_from_origin_inr: segFare,
        },
      ],
    }));
    setNewWaypointName('');
    setNewWaypointFare('');
  };

  const handleMoveWaypoint = (idx: number, dir: -1 | 1) => {
    setRouteForm((prev) => {
      const next = [...prev.waypoints];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, waypoints: next };
    });
  };

  const handleAddBoardingPoint = () => {
    const cleanName = newBoardingLocality.trim();
    if (!cleanName || cleanName === 'all') {
      toast.error('Select a Lamka locality for the boarding point.');
      return;
    }
    const matchedLoc = (hubLocalities || []).find(
      (l) =>
        l.display_name.toLowerCase() === cleanName.toLowerCase() ||
        l.slug.toLowerCase() === cleanName.toLowerCase()
    );
    if (
      routeForm.boarding_points.some(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase()
      )
    ) {
      toast.info('That boarding point is already added.');
      return;
    }
    setRouteForm((prev) => ({
      ...prev,
      boarding_points: [
        ...prev.boarding_points,
        {
          name: cleanName,
          locality_id: matchedLoc?.id || null,
          landmark: newBoardingLandmark.trim() || undefined,
        },
      ],
    }));
    setNewBoardingLocality('');
    setNewBoardingLandmark('');
  };

  const handleSaveRoute = async () => {
    if (!editingRouteId && isRouteCapReached) {
      emitNotice(
        'error',
        !effectiveFleetEnabled
          ? `Fleet Routes are not enabled on ${planName}. Upgrade your plan to add routes.`
          : `Route limit reached (${routes.length} / ${resolvedFleetLimit ?? 0} on ${planName}). Upgrade your plan to add more routes.`
      );
      return;
    }
    if (routeForm.route_name.trim().length < 2) {
      emitNotice('error', 'Route name is required.');
      return;
    }
    setIsSavingRoute(true);
    try {
      const droppingPoints: BusRoutePoint[] = routeForm.dropping_points_text
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({ name }));

      const effectivePricingMode: SeatPricingMode = effectiveSeatBuilderEnabled
        ? routeForm.seat_pricing_mode
        : 'per_person';
      const activeSeatsFromMatrix =
        effectivePricingMode === 'per_seat' && routeForm.seat_matrix_json.length > 0
          ? routeForm.seat_matrix_json.filter((c) => c.cell_type === 'seat').length
          : 0;
      const computedTotalSeats =
        activeSeatsFromMatrix > 0
          ? activeSeatsFromMatrix
          : Math.max(1, Math.min(80, Number(routeForm.total_seats || 32)));

      const resolvedHubId = isRealHubUuid(hubId)
        ? hubId
        : isRealHubUuid(activeHub?.id)
          ? activeHub!.id
          : null;

      const basePayload = {
        listing_id: listingId || null,
        vehicle_listing_id: vehicleListingId || null,
        hub_id: resolvedHubId,
        route_name: routeForm.route_name.trim(),
        origin_city: routeForm.origin_city.trim() || 'Churachandpur (Lamka)',
        destination_city: routeForm.destination_city.trim() || 'Imphal',
        vehicle_category: routeForm.vehicle_category,
        seat_layout:
          effectivePricingMode === 'per_person'
            ? 'counter_quota'
            : routeForm.seat_layout,
        total_seats: computedTotalSeats,
        base_fare_inr: Math.max(0, Number(routeForm.base_fare_inr || 0)),
        estimated_duration_mins: Math.max(
          15,
          Number(routeForm.estimated_duration_mins || 150)
        ),
        boarding_points: routeForm.boarding_points,
        dropping_points: droppingPoints,
        amenities: routeForm.amenities,
        is_active: routeForm.is_active,
        updated_at: new Date().toISOString(),
      };

      const fullPayload = {
        ...basePayload,
        waypoints: routeForm.waypoints.filter((w) => w.stop_name.trim().length > 0),
        seat_pricing_mode: effectivePricingMode,
        seat_matrix_rows: Math.max(1, Math.min(20, routeForm.seat_matrix_rows || 8)),
        seat_matrix_cols: Math.max(1, Math.min(8, routeForm.seat_matrix_cols || 5)),
        seat_matrix_json:
          effectivePricingMode === 'per_seat' ? routeForm.seat_matrix_json : [],
      };

      const attemptWrite = async (payloadToSend: Record<string, unknown>) => {
        if (editingRouteId) {
          return guardWrite(
            supabase
              .from('bus_routes')
              .update(payloadToSend)
              .eq('id', editingRouteId)
              .select(),
            'Bus routes'
          );
        }
        return supabase.from('bus_routes').insert(payloadToSend);
      };

      let { error } = await attemptWrite(fullPayload);
      if (
        error &&
        /seat_pricing_mode|seat_matrix_rows|seat_matrix_cols|seat_matrix_json/i.test(
          error.message || ''
        )
      ) {
        const retry = await attemptWrite(basePayload);
        error = retry.error;
      }
      if (error) throw error;

      emitNotice(
        'success',
        editingRouteId ? 'Bus route updated.' : 'Inter-city bus route created.'
      );
      setIsRouteModalOpen(false);
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to save bus route.'
      );
    } finally {
      setIsSavingRoute(false);
    }
  };

  const handleDeleteRoute = async (route: BusRouteRecord) => {
    const ok = await confirm({
      title: 'Delete Bus Route?',
      description: `Remove "${route.route_name}" and its linked schedules?`,
      confirmLabel: 'Delete Route',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const { error } = await guardWrite(
        supabase.from('bus_routes').delete().eq('id', route.id).select(),
        'Bus routes'
      );
      if (error) throw error;
      emitNotice('success', `Route "${route.route_name}" deleted.`);
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to delete route.'
      );
    }
  };

  const openScheduleModal = (preselectedRoute?: BusRouteRecord) => {
    const rt = preselectedRoute || routes[0];
    setSchedForm({
      route_id: rt?.id || '',
      travel_date: todayYmd,
      departure_time: '06:30',
      arrival_time: '09:00',
      fare_inr: rt ? String(rt.base_fare_inr) : '350',
      vehicle_reg_no: '',
      driver_name: '',
      driver_phone: '',
      notes: '',
    });
    setIsScheduleModalOpen(true);
  };

  const handleSaveSchedule = async () => {
    const rt = routes.find((r) => r.id === schedForm.route_id);
    if (!rt) {
      emitNotice('error', 'Select a bus route first.');
      return;
    }
    if (!schedForm.travel_date) {
      emitNotice('error', 'Select a travel date.');
      return;
    }
    setIsSavingSchedule(true);
    try {
      const resolvedSchedHubId = isRealHubUuid(rt.hub_id)
        ? rt.hub_id
        : isRealHubUuid(hubId)
          ? hubId
          : isRealHubUuid(activeHub?.id)
            ? activeHub!.id
            : null;

      const baseSchedPayload = {
        route_id: rt.id,
        listing_id: rt.listing_id ?? listingId ?? null,
        vehicle_listing_id: rt.vehicle_listing_id ?? vehicleListingId ?? null,
        hub_id: resolvedSchedHubId,
        travel_date: schedForm.travel_date,
        departure_time: `${schedForm.departure_time}:00`,
        arrival_time: schedForm.arrival_time ? `${schedForm.arrival_time}:00` : null,
        fare_inr: Math.max(0, Number(schedForm.fare_inr || rt.base_fare_inr || 0)),
        total_seats: rt.total_seats,
        vehicle_reg_no: schedForm.vehicle_reg_no.trim() || null,
        driver_name: schedForm.driver_name.trim() || null,
        driver_phone: schedForm.driver_phone.trim() || null,
        notes: schedForm.notes.trim() || null,
        status: 'scheduled',
      };
      const fullSchedPayload = {
        ...baseSchedPayload,
        seat_pricing_mode: rt.seat_pricing_mode || 'per_seat',
        seat_matrix_snapshot:
          rt.seat_pricing_mode === 'per_person'
            ? []
            : rt.seat_matrix_json || [],
      };
      let { error } = await supabase.from('bus_schedules').insert(fullSchedPayload);
      if (
        error &&
        /seat_pricing_mode|seat_matrix_snapshot/i.test(error.message || '')
      ) {
        const retry = await supabase.from('bus_schedules').insert(baseSchedPayload);
        error = retry.error;
      }
      if (error) throw error;
      emitNotice(
        'success',
        `Published trip for ${schedForm.travel_date} at ${formatClockTime12h(schedForm.departure_time)}.`
      );
      setIsScheduleModalOpen(false);
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to publish schedule.'
      );
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const openCounterSeatModal = async (
    schedule: BusScheduleRecord,
    mode: 'block' | 'walkin'
  ) => {
    setCounterModalSchedule(schedule);
    setCounterModalMode(mode);
    setDraftBlockedSeats(schedule.blocked_seats.map((s) => s.toUpperCase()));
    setWalkInSelectedSeats([]);
    setWalkInPassengerName('');
    setWalkInPassengerPhone('');
    const pts = schedule.route?.boarding_points || [];
    setWalkInBoardingPoint(
      pts[0]?.name || schedule.route?.origin_city || 'Lamka Counter'
    );
    setIsLoadingCounterMap(true);
    try {
      const { data } = await supabase.rpc('get_bus_schedule_seat_map', {
        p_schedule_id: schedule.id,
      });
      const payload = (data || {}) as {
        booked_seats?: string[];
        blocked_seats?: string[];
      };
      setLiveBookedSeats(
        Array.isArray(payload.booked_seats)
          ? payload.booked_seats.map((s) => String(s).toUpperCase())
          : []
      );
      if (Array.isArray(payload.blocked_seats)) {
        setDraftBlockedSeats(
          payload.blocked_seats.map((s) => String(s).toUpperCase())
        );
      }
    } finally {
      setIsLoadingCounterMap(false);
    }
  };

  const handleSaveBlockedSeats = async () => {
    if (!counterModalSchedule) return;
    setIsSavingCounterAction(true);
    try {
      const { error } = await guardWrite(
        supabase
          .from('bus_schedules')
          .update({
            blocked_seats: draftBlockedSeats,
            updated_at: new Date().toISOString(),
          })
          .eq('id', counterModalSchedule.id)
          .select(),
        'Bus schedules'
      );
      if (error) throw error;
      emitNotice(
        'success',
        `Saved ${draftBlockedSeats.length} offline counter-held seat(s).`
      );
      setCounterModalSchedule(null);
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to update counter holds.'
      );
    } finally {
      setIsSavingCounterAction(false);
    }
  };

  const handleIssueCounterTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!counterModalSchedule) return;
    const isPerPerson =
      (counterModalSchedule.seat_pricing_mode ||
        counterModalSchedule.route?.seat_pricing_mode) === 'per_person';
    if (!isPerPerson && walkInSelectedSeats.length === 0) {
      emitNotice('error', 'Select at least one open seat for the walk-in passenger.');
      return;
    }
    if (walkInPassengerName.trim().length < 2) {
      emitNotice('error', 'Enter passenger name.');
      return;
    }
    if (!walkInPassengerPhone.trim() || !isValidCountryPhone(walkInPassengerPhone)) {
      emitNotice('error', 'Enter a valid 10-digit passenger mobile number.');
      return;
    }

    setIsSavingCounterAction(true);
    try {
      const seatCount = isPerPerson
        ? Math.max(1, walkInSelectedSeats.length || 1)
        : walkInSelectedSeats.length;
      const { data, error } = await supabase.rpc('create_bus_ticket_booking', {
        p_schedule_id: counterModalSchedule.id,
        p_seat_numbers: isPerPerson ? [] : walkInSelectedSeats,
        p_passenger_name: walkInPassengerName.trim(),
        p_passenger_phone: walkInPassengerPhone.trim(),
        p_boarding_point: walkInBoardingPoint.trim() || 'Lamka Counter',
        p_dropping_point: counterModalSchedule.route?.destination_city || null,
        p_booking_source: 'counter_walkin',
        p_seat_count: seatCount,
      });
      if (error) throw error;
      const res = (data || {}) as { booking?: BusTicketBookingRecord };
      if (res.booking?.id) {
        const fareTotal = Number(res.booking.total_fare_inr || 0);
        const amtPaid =
          counterPay.method === 'just_block' || counterPay.method === 'unpaid_due' || counterPay.method === 'comp_free'
            ? 0
            : counterPay.amountPaid !== ''
              ? Math.max(0, Number(counterPay.amountPaid) || 0)
              : fareTotal;
        await supabase
          .from('bus_ticket_bookings')
          .update({
            offline_payment_method: counterPay.method,
            offline_amount_paid_inr: amtPaid,
            external_payment_ref: counterPay.externalRef.trim() || null,
            payment_notes: counterPay.notes.trim() || null,
            payment_recorded_at: new Date().toISOString(),
          })
          .eq('id', res.booking.id);
      }
      setCounterPay({ method: 'cash', amountPaid: '', externalRef: '', notes: '' });
      const issuedLabels = Array.isArray(res.booking?.seat_numbers)
        ? res.booking!.seat_numbers.join(', ')
        : walkInSelectedSeats.join(', ') || `${seatCount} seat(s)`;
      emitNotice(
        'success',
        `Counter ticket ${res.booking?.booking_code || ''} issued for ${issuedLabels}. OTP: ${res.booking?.boarding_otp || '—'}`
      );
      setCounterModalSchedule(null);
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Could not issue walk-in counter ticket.'
      );
    } finally {
      setIsSavingCounterAction(false);
    }
  };

  const handleVerifyBoardingOtp = async (ticket: BusTicketBookingRecord) => {
    const code = (otpInputs[ticket.id] || '').trim();
    if (code.length !== 4) {
      emitNotice('error', 'Enter the passenger 4-digit Boarding OTP.');
      return;
    }
    setVerifyingTicketId(ticket.id);
    try {
      const { data, error } = await supabase.rpc('verify_bus_boarding_otp', {
        p_booking_id: ticket.id,
        p_otp: code,
      });
      if (error) throw error;
      // v37d-part2e: a wrong OTP returns {ok:false} (not an error) so the
      // server-side attempt counter persists.
      const res = (data || {}) as {
        ok?: boolean;
        error?: string;
        attempts_remaining?: number;
        locked?: boolean;
      };
      if (res.ok !== true) {
        const remaining =
          !res.locked && typeof res.attempts_remaining === 'number'
            ? ` ${res.attempts_remaining} attempt(s) left.`
            : '';
        emitNotice('error', `${res.error || 'Invalid boarding OTP.'}${remaining}`);
        setOtpInputs((prev) => ({ ...prev, [ticket.id]: '' }));
        return;
      }
      emitNotice(
        'success',
        `${ticket.passenger_name} (${ticket.seat_numbers.join(', ')}) marked Boarded!`
      );
      setOtpInputs((prev) => ({ ...prev, [ticket.id]: '' }));
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Invalid 4-digit Boarding OTP.'
      );
    } finally {
      setVerifyingTicketId(null);
    }
  };

  const routeSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      routes.map((r) => ({
        value: r.id,
        label: r.route_name,
        description: `${r.origin_city} → ${r.destination_city} · ₹${r.base_fare_inr}`,
      })),
    [routes]
  );

  const counterCustomMatrix = useMemo(() => {
    if (!counterModalSchedule) return null;
    const rawCells =
      Array.isArray(counterModalSchedule.seat_matrix_snapshot) &&
      counterModalSchedule.seat_matrix_snapshot.length > 0
        ? counterModalSchedule.seat_matrix_snapshot
        : Array.isArray(counterModalSchedule.route?.seat_matrix_json) &&
            counterModalSchedule.route!.seat_matrix_json!.length > 0
          ? counterModalSchedule.route!.seat_matrix_json!
          : [];
    if (rawCells.length === 0) return null;
    const dims = getMatrixDimensions(rawCells);
    if (dims.rows === 0 || dims.cols === 0) return null;
    const lookup = new Map<string, SeatMatrixCell>();
    for (const c of rawCells) {
      lookup.set(`${c.row}:${c.col}`, c);
    }
    return { rows: dims.rows, cols: dims.cols, lookup, cells: rawCells };
  }, [counterModalSchedule]);

  const counterSeatGrid = useMemo(() => {
    if (!counterModalSchedule) return null;
    return buildBusSeatLayoutGrid(
      counterModalSchedule.route?.seat_layout || '2x2_32',
      counterModalSchedule.total_seats
    );
  }, [counterModalSchedule]);

  const counterBoardingOptions = useMemo<CustomSelectOption[]>(() => {
    const pts = counterModalSchedule?.route?.boarding_points || [];
    if (pts.length === 0) {
      const fallback = counterModalSchedule?.route?.origin_city || 'Lamka Main Counter';
      return [{ value: fallback, label: fallback }];
    }
    return pts.map((p) => ({
      value: p.name,
      label: p.name,
      description: p.landmark || undefined,
    }));
  }, [counterModalSchedule]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter(
      (t) =>
        t.booking_code.toLowerCase().includes(q) ||
        t.passenger_name.toLowerCase().includes(q) ||
        t.passenger_phone.toLowerCase().includes(q) ||
        t.seat_numbers.join(',').toLowerCase().includes(q)
    );
  }, [tickets, ticketSearch]);

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading bus operations">
        <div className="dd-shimmer h-28 rounded-2xl border border-[var(--ps-border)]" />
        <div className="dd-shimmer h-48 rounded-2xl border border-[var(--ps-border)]" />
      </div>
    );
  }

  if (migrationMissing) {
    return (
      <div className="rounded-2xl border border-amber-500/35 bg-amber-500/8 p-5 text-xs text-amber-800 dark:text-amber-200 space-y-2">
        <p className="font-extrabold">Inter-City Bus Tables Pending Migration</p>
        <p>
          Apply migration{' '}
          <code className="font-mono font-bold">
            20261202_pass_v33a_bookings_turf_and_intercity_bus.sql
          </code>{' '}
          in Supabase SQL Editor to enable Bus Routes, Counter Seat Blocking, and Boarding OTP verification.
        </p>
      </div>
    );
  }

  return (
    <div data-testid="owner-bus-routes-manager" className="space-y-5">
      {/* Header Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-300">
            <Bus className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
              Inter-City Bus &amp; Counter Operations
            </h3>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {routes.length} routes · {schedules.length} upcoming departures ·{' '}
              {tickets.length} ticket(s)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="bus-routes-quota-pill"
            className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold ${
              isRouteCapReached
                ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
            }`}
          >
            {!effectiveFleetEnabled ? (
              <>
                <Lock className="h-3 w-3" />
                <span>Fleet Routes Locked</span>
              </>
            ) : (
              <span>
                Routes: {routes.length} /{' '}
                {resolvedFleetLimit === null ? '∞' : resolvedFleetLimit}
              </span>
            )}
          </span>
          {!isStaffMode && (
            <button
              type="button"
              disabled={isRouteCapReached}
              onClick={() => openRouteModal()}
              data-testid="bus-add-route-btn"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>New Bus Route</span>
            </button>
          )}
          <button
            type="button"
            disabled={routes.length === 0}
            onClick={() => openScheduleModal()}
            data-testid="bus-publish-schedule-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] disabled:opacity-45 cursor-pointer"
          >
            <CalendarDays className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <span>Publish Trip</span>
          </button>
          <button
            type="button"
            onClick={() => void loadBusOperations()}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] cursor-pointer"
            aria-label="Refresh bus operations"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {isRouteCapReached && !isStaffMode && (
        <div
          data-testid="bus-routes-upgrade-banner"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>
              {!effectiveFleetEnabled
                ? `Fleet Routes & 2D Seat Maps are not enabled on ${planName}.`
                : `Route cap reached (${routes.length} / ${resolvedFleetLimit ?? 0} routes on ${planName}). Upgrade your plan to add more routes.`}
            </span>
          </span>
          <Link
            href="/pricing"
            className="inline-flex min-h-[36px] items-center rounded-lg bg-[var(--ps-accent)] px-3 text-[11px] font-extrabold text-[var(--ps-accent-fg)]"
          >
            Upgrade Plan →
          </Link>
        </div>
      )}

      {/* SECTION 1: INTER-CITY BUS ROUTES */}
      <section className="space-y-2.5">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] flex items-center gap-1.5">
          <Route className="h-3.5 w-3.5" />
          <span>Configured Routes &amp; Lamka Boarding Points ({routes.length})</span>
        </h4>

        {routes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2">
            <p className="text-xs font-bold text-[var(--ps-text)]">
              No inter-city bus routes configured yet
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] max-w-md mx-auto">
              Create your first route (e.g., Lamka → Imphal or Lamka → Aizawl), link Lamka boarding localities, and choose your coach seat layout.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {routes.map((rt) => (
              <div
                key={rt.id}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-extrabold text-sky-800 dark:text-sky-300">
                        {BUS_VEHICLE_CATEGORY_LABELS[rt.vehicle_category]}
                      </span>
                      <span className="rounded bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                        {rt.seat_pricing_mode === 'per_person'
                          ? `Per-Person (${rt.total_seats} seats)`
                          : BUS_SEAT_LAYOUT_LABELS[rt.seat_layout]}
                      </span>
                    </div>
                    <h5 className="mt-1 text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {rt.route_name}
                    </h5>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {rt.origin_city} → {rt.destination_city} ·{' '}
                      <strong className="font-mono text-[var(--ps-text)]">
                        ₹{rt.base_fare_inr}
                      </strong>
                      /{rt.seat_pricing_mode === 'per_person' ? 'person' : 'seat'}
                    </p>
                  </div>

                  {!isStaffMode && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openRouteModal(rt)}
                        aria-label={`Edit ${rt.route_name}`}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRoute(rt)}
                        aria-label={`Delete ${rt.route_name}`}
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {Array.isArray(rt.waypoints) && rt.waypoints.length > 0 && (
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-2 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Ordered Route Stops ({rt.waypoints.length} via)
                    </span>
                    <div className="flex flex-wrap items-center gap-1 text-[10px] font-semibold text-[var(--ps-text)]">
                      {buildOrderedRouteStops(rt).map((st, idx, arr) => (
                        <React.Fragment key={`${st.stop_name}-${idx}`}>
                          <span className="rounded bg-[var(--ps-surface)] px-1.5 py-0.5 border border-[var(--ps-border)]">
                            {st.stop_name}
                            {st.offset_mins > 0 ? ` (+${st.offset_mins}m)` : ''}
                            {st.segment_fare_from_origin_inr && st.kind === 'waypoint'
                              ? ` · ₹${st.segment_fare_from_origin_inr}`
                              : ''}
                          </span>
                          {idx < arr.length - 1 && (
                            <span className="text-[var(--ps-accent)]">→</span>
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                )}

                {rt.boarding_points.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {rt.boarding_points.map((pt) => (
                      <span
                        key={pt.name}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ps-text)]"
                      >
                        <MapPin className="h-2.5 w-2.5 text-[var(--ps-accent)]" />
                        {pt.name}
                      </span>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => openScheduleModal(rt)}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Publish Departure</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`bulk-generate-btn-${rt.id}`}
                    onClick={() => setBulkRouteTarget(rt)}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/18 cursor-pointer"
                  >
                    <CalendarDays className="h-3.5 w-3.5" />
                    <span>Bulk Generate</span>
                  </button>
                  {!isStaffMode && (
                    <button
                      type="button"
                      data-testid={`create-return-leg-${rt.id}`}
                      onClick={() => void handleCreateReturnLeg(rt)}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-2.5 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/18 cursor-pointer"
                    >
                      <Route className="h-3.5 w-3.5" />
                      <span>{rt.return_route_id ? 'Return Leg Linked' : 'Create Return Leg'}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* SECTION 2: UPCOMING SCHEDULES & COUNTER SEAT BLOCKING */}
      <section className="space-y-2.5">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5" />
          <span>Upcoming Departures &amp; Counter Seat Controls ({schedules.length})</span>
        </h4>

        {schedules.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 text-center text-xs text-[var(--ps-text-muted)]">
            No upcoming bus trips scheduled yet. Click &ldquo;Publish Trip&rdquo; above to list a departure.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {schedules.map((sc) => (
              <div
                key={sc.id}
                data-testid={`owner-bus-schedule-${sc.id}`}
                className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {sc.route?.origin_city || 'Lamka'} →{' '}
                      {sc.route?.destination_city || 'Destination'}
                    </p>
                    <p className="text-xs text-[var(--ps-text-muted)]">
                      {sc.travel_date} ·{' '}
                      <strong className="text-[var(--ps-text)]">
                        {formatClockTime12h(sc.departure_time)}
                      </strong>
                      {sc.vehicle_reg_no ? ` · ${sc.vehicle_reg_no}` : ''}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-300 tabular-nums shrink-0">
                    <Users className="h-3 w-3" />
                    {sc.available_seats_count ?? sc.total_seats}/{sc.total_seats} free
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ps-text-muted)]">
                  <span>
                    Booked: <strong className="text-[var(--ps-text)]">{sc.booked_seats_count || 0}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Counter Held:{' '}
                    <strong className="text-amber-700 dark:text-amber-300">
                      {sc.blocked_seats.length}
                    </strong>
                  </span>
                  <span>·</span>
                  <span className="font-mono font-bold text-[var(--ps-text)]">
                    ₹{sc.fare_inr}/seat
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void openCounterSeatModal(sc, 'block')}
                    data-testid={`bus-block-seats-btn-${sc.id}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-bold text-amber-800 dark:text-amber-200 cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Block Counter Seats</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openCounterSeatModal(sc, 'walkin')}
                    data-testid={`bus-walkin-ticket-btn-${sc.id}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3 text-xs font-bold text-white cursor-pointer"
                  >
                    <Ticket className="h-3.5 w-3.5" />
                    <span>Walk-In Ticket</span>
                  </button>
                </div>

                {['scheduled', 'boarding', 'departed'].includes(sc.status) && (
                  <div className="pt-1 border-t border-[var(--ps-border)] flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Live Passenger Tracking
                    </span>
                    <LiveTripBroadcastButton
                      entityType="bus_schedule"
                      entityId={sc.id}
                      activeStage={sc.status === 'boarding' ? 'at_stop' : 'en_route'}
                      labelStart="Start Live Trip Broadcast"
                      labelLive="Live · Stop Broadcast"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* SECTION 3: PASSENGER MANIFEST & 4-DIGIT BOARDING OTP */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5" />
            <span>Passenger Manifest &amp; 4-Digit Boarding OTP ({filteredTickets.length})</span>
          </h4>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
            <input
              type="search"
              value={ticketSearch}
              onChange={(e) => setTicketSearch(e.target.value)}
              placeholder="Search PNR, passenger, seat…"
              className="min-h-[40px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-8 pr-3 text-xs text-[var(--ps-text)]"
            />
          </div>
        </div>

        {filteredTickets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 text-center text-xs text-[var(--ps-text-muted)]">
            No bus ticket bookings found yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredTickets.map((t) => {
              const badge = getTicketStatusPill(t.status);
              const canBoard =
                t.status === 'confirmed'; // v37d-part2c: unpaid (pending_payment) tickets cannot board
              return (
                <div
                  key={t.id}
                  data-testid={`bus-manifest-row-${t.booking_code}`}
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-black text-[var(--ps-accent)]">
                        {t.booking_code}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      {t.booking_source === 'counter_walkin' && (
                        <span className="rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                          Counter Walk-In
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-extrabold text-[var(--ps-text)]">
                      {t.passenger_name} · {t.passenger_phone}
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Seats:{' '}
                      <strong className="font-mono text-[var(--ps-text)]">
                        {t.seat_numbers.join(', ')}
                      </strong>{' '}
                      · Boarding: {t.boarding_point} · ₹{t.total_fare_inr}
                    </p>
                  </div>

                  {canBoard ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={otpInputs[t.id] || ''}
                        onChange={(e) =>
                          setOtpInputs((prev) => ({
                            ...prev,
                            [t.id]: e.target.value.replace(/\D/g, '').slice(0, 4),
                          }))
                        }
                        placeholder="4-digit OTP"
                        aria-label={`Boarding OTP for ${t.booking_code}`}
                        className="min-h-[44px] w-28 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-center font-mono text-xs font-extrabold tracking-widest text-[var(--ps-text)]"
                      />
                      <button
                        type="button"
                        disabled={verifyingTicketId === t.id}
                        onClick={() => void handleVerifyBoardingOtp(t)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                      >
                        {verifyingTicketId === t.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        <span>Board</span>
                      </button>
                    </div>
                  ) : t.status === 'pending_payment' && !isStaffMode ? (
                    <PaidOfflineButton
                      domain="bus_ticket"
                      recordId={t.id}
                      recordCode={t.booking_code}
                      totalAmountInr={Number(t.total_fare_inr || 0)}
                      isStaffMode={isStaffMode}
                      onConfirmed={() => void loadBusOperations()}
                    />
                  ) : (
                    <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                      {t.status === 'boarded' && t.boarded_at
                        ? `Boarded at ${new Date(t.boarded_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                        : badge.label}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ROUTE CREATE / EDIT FORM MODAL */}
      <FormModal
        isOpen={isRouteModalOpen}
        onClose={() => {
          if (!isSavingRoute) setIsRouteModalOpen(false);
        }}
        title={editingRouteId ? 'Edit Inter-City Bus Route' : 'New Inter-City Bus Route'}
        subtitle="Configure origin, destination, coach seat map, fare, and Lamka 2-level boarding points."
        isDirty={
          routeForm.route_name.trim().length > 0 ||
          routeForm.boarding_points.length > 0
        }
        isValid={
          routeForm.route_name.trim().length >= 2 &&
          Number(routeForm.base_fare_inr) >= 0 &&
          Number(routeForm.total_seats) >= 1
        }
        validationSummary={
          routeForm.route_name.trim().length < 2
            ? ['Enter a route name (e.g., Lamka → Imphal Morning AC Coach).']
            : []
        }
        onSubmit={handleSaveRoute}
        submitLabel={editingRouteId ? 'Save Route' : 'Create Route'}
        isSubmitting={isSavingRoute}
        maxWidthClassName="max-w-2xl"
      >
        <div className="space-y-3.5 text-xs">
          <div>
            <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
              Route Title *
            </label>
            <input
              type="text"
              required
              value={routeForm.route_name}
              onChange={(e) =>
                setRouteForm((p) => ({ ...p, route_name: e.target.value }))
              }
              placeholder="e.g. Lamka Express · Churachandpur → Imphal"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <CustomSelectModal
              label="Origin City"
              value={routeForm.origin_city}
              onChange={(val) => setRouteForm((p) => ({ ...p, origin_city: val }))}
              options={ORIGIN_OPTIONS}
            />
            <CustomSelectModal
              label="Destination City"
              value={routeForm.destination_city}
              onChange={(val) =>
                setRouteForm((p) => ({ ...p, destination_city: val }))
              }
              options={DESTINATION_OPTIONS}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <CustomSelectModal
              label="Coach / Vehicle Category"
              value={routeForm.vehicle_category}
              onChange={(val) =>
                setRouteForm((p) => ({
                  ...p,
                  vehicle_category: val as BusVehicleCategory,
                }))
              }
              options={VEHICLE_CATEGORY_OPTIONS}
            />
            <CustomSelectModal
              label="Cabin Seat Layout Preset"
              value={routeForm.seat_layout}
              onChange={(val) => {
                const layout = val as BusSeatLayout;
                if (layout === 'counter_quota') {
                  setRouteForm((p) => ({
                    ...p,
                    seat_layout: layout,
                    seat_pricing_mode: 'per_person',
                    total_seats: String(BUS_SEAT_LAYOUT_DEFAULT_COUNTS[layout]),
                  }));
                } else {
                  const built = generatePresetSeatMatrix(
                    layout as SeatMatrixPresetKey,
                    Number(routeForm.base_fare_inr || 350)
                  );
                  setRouteForm((p) => ({
                    ...p,
                    seat_layout: layout,
                    seat_matrix_rows: built.rows,
                    seat_matrix_cols: built.cols,
                    seat_matrix_json: built.cells,
                    total_seats: String(
                      built.cells.filter((c) => c.cell_type === 'seat').length
                    ),
                  }));
                }
              }}
              options={SEAT_LAYOUT_OPTIONS}
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Base Fare (₹)
              </label>
              <input
                type="number"
                min={0}
                value={routeForm.base_fare_inr}
                onChange={(e) =>
                  setRouteForm((p) => ({ ...p, base_fare_inr: e.target.value }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Total Seats
              </label>
              <input
                type="number"
                min={1}
                max={80}
                value={routeForm.total_seats}
                onChange={(e) =>
                  setRouteForm((p) => ({ ...p, total_seats: e.target.value }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Est. Mins
              </label>
              <input
                type="number"
                min={15}
                value={routeForm.estimated_duration_mins}
                onChange={(e) =>
                  setRouteForm((p) => ({
                    ...p,
                    estimated_duration_mins: e.target.value,
                  }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
              />
            </div>
          </div>

          {/* 2D Matrix Seat Builder (Per-Seat Custom Pricing vs Per-Person Open Seating) */}
          <SeatMatrixBuilder
            pricingMode={routeForm.seat_pricing_mode}
            onPricingModeChange={(mode) =>
              setRouteForm((p) => ({
                ...p,
                seat_pricing_mode: mode,
                seat_layout: mode === 'per_person' ? 'counter_quota' : p.seat_layout === 'counter_quota' ? '2x2_32' : p.seat_layout,
              }))
            }
            rows={routeForm.seat_matrix_rows}
            cols={routeForm.seat_matrix_cols}
            cells={routeForm.seat_matrix_json}
            baseFareInr={Number(routeForm.base_fare_inr || 0)}
            canUseSeatBuilder={effectiveSeatBuilderEnabled}
            onMatrixChange={(next) =>
              setRouteForm((p) => ({
                ...p,
                seat_matrix_rows: next.rows,
                seat_matrix_cols: next.cols,
                seat_matrix_json: next.cells,
                total_seats: String(next.activeSeatCount),
                seat_layout: next.presetLayout ?? p.seat_layout,
              }))
            }
          />

          {/* Lamka 2-Level Locality Boarding Points */}
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5">
            <span className="block font-bold text-[var(--ps-text)]">
              Lamka Boarding Points (Linked to 2-Level Localities)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
              <div className="sm:col-span-5">
                <LocalityTreeSelect
                  localities={hubLocalities || []}
                  value={newBoardingLocality}
                  onChange={setNewBoardingLocality}
                  valueMode="name"
                  hubId={hubId || activeHub?.id || null}
                  hubName={activeHub?.name || 'Churachandpur'}
                  compact
                  placeholder="Pick Lamka area / sub-locality"
                />
              </div>
              <div className="sm:col-span-5">
                <input
                  type="text"
                  value={newBoardingLandmark}
                  onChange={(e) => setNewBoardingLandmark(e.target.value)}
                  placeholder="Landmark (e.g. Police Station Gate)"
                  className="min-h-[40px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={handleAddBoardingPoint}
                  className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  + Add
                </button>
              </div>
            </div>

            {routeForm.boarding_points.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {routeForm.boarding_points.map((pt, idx) => (
                  <span
                    key={`${pt.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ps-text)]"
                  >
                    <span>
                      {pt.name}
                      {pt.landmark ? ` (${pt.landmark})` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setRouteForm((p) => ({
                          ...p,
                          boarding_points: p.boarding_points.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label={`Remove ${pt.name}`}
                      className="text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* v40y: Ordered Waypoints & Intermediate Stations */}
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[var(--ps-text)] flex items-center gap-1.5">
                <Route className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Ordered Waypoints &amp; Intermediate Stations</span>
              </span>
              <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                Optional · indexed for corridor search
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
              <div className="sm:col-span-5">
                <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                  Stop Name
                </label>
                <input
                  type="text"
                  value={newWaypointName}
                  onChange={(e) => setNewWaypointName(e.target.value)}
                  placeholder="e.g. Moirang, Sairang Railway Station"
                  className="min-h-[40px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                  +Mins
                </label>
                <input
                  type="number"
                  min={0}
                  value={newWaypointOffset}
                  onChange={(e) => setNewWaypointOffset(e.target.value)}
                  placeholder="60"
                  className="min-h-[40px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                  Fare from Origin (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  value={newWaypointFare}
                  onChange={(e) => setNewWaypointFare(e.target.value)}
                  placeholder="Optional"
                  className="min-h-[40px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={handleAddWaypoint}
                  className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                >
                  + Stop
                </button>
              </div>
            </div>

            {routeForm.waypoints.length > 0 && (
              <div className="space-y-1.5">
                {routeForm.waypoints.map((wp, idx) => (
                  <div
                    key={`${wp.stop_name}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2 text-[11px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] font-black text-[var(--ps-accent)]">
                        #{idx + 1}
                      </span>
                      <span className="font-bold text-[var(--ps-text)] truncate">
                        {wp.stop_name}
                      </span>
                      <span className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                        +{wp.offset_mins}m
                        {wp.segment_fare_from_origin_inr !== null && wp.segment_fare_from_origin_inr !== undefined
                          ? ` · ₹${wp.segment_fare_from_origin_inr}`
                          : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label className="inline-flex items-center gap-1 text-[10px] font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wp.boarding_allowed}
                          onChange={(e) =>
                            setRouteForm((p) => ({
                              ...p,
                              waypoints: p.waypoints.map((item, i) =>
                                i === idx ? { ...item, boarding_allowed: e.target.checked } : item
                              ),
                            }))
                          }
                          className="h-3.5 w-3.5 rounded accent-[var(--ps-accent)]"
                        />
                        Board
                      </label>
                      <label className="inline-flex items-center gap-1 text-[10px] font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wp.dropping_allowed}
                          onChange={(e) =>
                            setRouteForm((p) => ({
                              ...p,
                              waypoints: p.waypoints.map((item, i) =>
                                i === idx ? { ...item, dropping_allowed: e.target.checked } : item
                              ),
                            }))
                          }
                          className="h-3.5 w-3.5 rounded accent-[var(--ps-accent)]"
                        />
                        Drop
                      </label>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveWaypoint(idx, -1)}
                        className="rounded border border-[var(--ps-border)] px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-40 cursor-pointer"
                        aria-label={`Move ${wp.stop_name} up`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === routeForm.waypoints.length - 1}
                        onClick={() => handleMoveWaypoint(idx, 1)}
                        className="rounded border border-[var(--ps-border)] px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-40 cursor-pointer"
                        aria-label={`Move ${wp.stop_name} down`}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRouteForm((p) => ({
                            ...p,
                            waypoints: p.waypoints.filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label={`Remove waypoint ${wp.stop_name}`}
                        className="text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
              Dropping Points (Comma-separated)
            </label>
            <input
              type="text"
              value={routeForm.dropping_points_text}
              onChange={(e) =>
                setRouteForm((p) => ({ ...p, dropping_points_text: e.target.value }))
              }
              placeholder="ISBT Khuman Lampak, Keishampat, Airport Gate"
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block font-bold text-[var(--ps-text-muted)]">
              Amenities
            </span>
            <div className="flex flex-wrap gap-1.5">
              {AMENITY_PRESETS.map((am) => {
                const active = routeForm.amenities.includes(am);
                return (
                  <button
                    key={am}
                    type="button"
                    onClick={() =>
                      setRouteForm((p) => ({
                        ...p,
                        amenities: active
                          ? p.amenities.filter((x) => x !== am)
                          : [...p.amenities, am],
                      }))
                    }
                    className={`min-h-[36px] rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
                      active
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/15 text-[var(--ps-text)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {am}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </FormModal>

      {/* PUBLISH DAILY SCHEDULE MODAL */}
      <FormModal
        isOpen={isScheduleModalOpen}
        onClose={() => {
          if (!isSavingSchedule) setIsScheduleModalOpen(false);
        }}
        title="Publish Bus Departure Schedule"
        subtitle="Make seats live on /bookings for online booking & counter sync."
        isDirty={Boolean(schedForm.route_id || schedForm.travel_date)}
        isValid={Boolean(schedForm.route_id && schedForm.travel_date && schedForm.departure_time)}
        validationSummary={
          !schedForm.route_id
            ? ['Select a bus route first.']
            : !schedForm.travel_date
              ? ['Select a travel date.']
              : []
        }
        onSubmit={handleSaveSchedule}
        submitLabel="Publish Schedule"
        isSubmitting={isSavingSchedule}
        maxWidthClassName="max-w-lg"
      >
        <div className="space-y-3.5 text-xs">
          <CustomSelectModal
            label="Select Route *"
            value={schedForm.route_id}
            onChange={(val) => {
              const rt = routes.find((r) => r.id === val);
              setSchedForm((p) => ({
                ...p,
                route_id: val,
                fare_inr: rt ? String(rt.base_fare_inr) : p.fare_inr,
              }));
            }}
            options={routeSelectOptions}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <CustomDateTimeInput
              label="Travel Date *"
              mode="date"
              value={schedForm.travel_date}
              onChange={(val) =>
                setSchedForm((p) => ({ ...p, travel_date: val || todayYmd }))
              }
              clearable={false}
            />
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Seat Fare (₹) *
              </label>
              <input
                type="number"
                min={0}
                required
                value={schedForm.fare_inr}
                onChange={(e) =>
                  setSchedForm((p) => ({ ...p, fare_inr: e.target.value }))
                }
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <CustomSelectModal
              label="Departure Time *"
              value={schedForm.departure_time}
              onChange={(val) =>
                setSchedForm((p) => ({ ...p, departure_time: val }))
              }
              options={CLOCK_TIME_OPTIONS}
            />
            <CustomSelectModal
              label="Est. Arrival Time"
              value={schedForm.arrival_time}
              onChange={(val) =>
                setSchedForm((p) => ({ ...p, arrival_time: val }))
              }
              options={CLOCK_TIME_OPTIONS}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Vehicle Reg. No.
              </label>
              <input
                type="text"
                value={schedForm.vehicle_reg_no}
                onChange={(e) =>
                  setSchedForm((p) => ({ ...p, vehicle_reg_no: e.target.value }))
                }
                placeholder="MN-02A-4421"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Driver Name
              </label>
              <input
                type="text"
                value={schedForm.driver_name}
                onChange={(e) =>
                  setSchedForm((p) => ({ ...p, driver_name: e.target.value }))
                }
                placeholder="e.g. Paokhomang"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs"
              />
            </div>
          </div>
        </div>
      </FormModal>

      {/* REF-COUNTED useModalLock COUNTER SEAT BLOCK / WALK-IN TICKET MODAL */}
      {isHydrated &&
        counterModalSchedule &&
        counterSeatGrid &&
        createPortal(
          <AnimatePresence>
            <div
              className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4 overscroll-none touch-none"
              role="dialog"
              aria-modal="true"
              data-testid="bus-counter-seat-modal"
              onClick={closeCounterModal}
            >
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                onClick={(e) => e.stopPropagation()}
                className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
              >
                <div className="flex items-center justify-between gap-3 border-b border-[var(--ps-border)] px-5 py-3.5">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-[var(--ps-text)]">
                      {counterModalMode === 'block'
                        ? 'Block / Unblock Offline Counter Seats'
                        : 'Issue Walk-In Counter Ticket'}
                    </h3>
                    <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                      {counterModalSchedule.route?.origin_city} →{' '}
                      {counterModalSchedule.route?.destination_city} ·{' '}
                      {counterModalSchedule.travel_date} ·{' '}
                      {formatClockTime12h(counterModalSchedule.departure_time)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeCounterModal}
                    aria-label="Close counter modal"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-5 space-y-4 text-xs">
                  {isLoadingCounterMap ? (
                    <div className="grid grid-cols-4 gap-2">
                      {Array.from({ length: 12 }).map((_, i) => (
                        <div
                          key={i}
                          className="dd-shimmer h-11 rounded-xl border border-[var(--ps-border)]"
                        />
                      ))}
                    </div>
                  ) : (counterModalSchedule.seat_pricing_mode ||
                      counterModalSchedule.route?.seat_pricing_mode) ===
                    'per_person' ? (
                    <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-extrabold text-[var(--ps-text)]">
                            Open Seating (Per-Person Quota)
                          </p>
                          <p className="text-[11px] text-[var(--ps-text-muted)]">
                            Flat ₹{Number(counterModalSchedule.fare_inr || 0).toLocaleString('en-IN')} per passenger · Total {counterModalSchedule.total_seats} seats
                          </p>
                        </div>
                        <span className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                          {Math.max(
                            0,
                            counterModalSchedule.total_seats -
                              liveBookedSeats.length -
                              draftBlockedSeats.length
                          )}{' '}
                          open
                        </span>
                      </div>
                      {counterModalMode === 'block' ? (
                        <div className="flex items-center justify-between gap-3 pt-1">
                          <span className="text-xs font-bold text-[var(--ps-text)]">
                            Offline Counter-Held Seats
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setDraftBlockedSeats((prev) => prev.slice(0, -1))
                              }
                              disabled={draftBlockedSeats.length === 0}
                              className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] font-black text-sm disabled:opacity-40 cursor-pointer"
                            >
                              −
                            </button>
                            <span className="w-8 text-center font-mono text-sm font-black">
                              {draftBlockedSeats.length}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftBlockedSeats((prev) => {
                                  const maxBlocks = Math.max(
                                    0,
                                    counterModalSchedule.total_seats - liveBookedSeats.length
                                  );
                                  if (prev.length >= maxBlocks) return prev;
                                  return [...prev, `HOLD-${prev.length + 1}`];
                                })
                              }
                              className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] font-black text-sm cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3 pt-1">
                          <span className="text-xs font-bold text-[var(--ps-text)]">
                            Walk-In Passengers
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setWalkInSelectedSeats((prev) =>
                                  prev.length > 1 ? prev.slice(0, -1) : ['PAX-1']
                                )
                              }
                              className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] font-black text-sm cursor-pointer"
                            >
                              −
                            </button>
                            <span className="w-8 text-center font-mono text-sm font-black">
                              {Math.max(1, walkInSelectedSeats.length)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setWalkInSelectedSeats((prev) => {
                                  const nextCount = Math.max(1, prev.length) + 1;
                                  const maxAvail = Math.max(
                                    1,
                                    counterModalSchedule.total_seats -
                                      liveBookedSeats.length -
                                      draftBlockedSeats.length
                                  );
                                  if (nextCount > maxAvail) return prev;
                                  return Array.from(
                                    { length: nextCount },
                                    (_, i) => `PAX-${i + 1}`
                                  );
                                })
                              }
                              className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] font-black text-sm cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : counterCustomMatrix ? (
                    <div
                      data-testid="counter-custom-seat-matrix"
                      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2 overflow-x-auto"
                    >
                      {Array.from({ length: counterCustomMatrix.rows }).map((_, rIdx) => (
                        <div
                          key={rIdx}
                          className="grid gap-1.5 items-center"
                          style={{
                            gridTemplateColumns: `repeat(${counterCustomMatrix.cols}, minmax(0, 1fr))`,
                          }}
                        >
                          {Array.from({ length: counterCustomMatrix.cols }).map((__, cIdx) => {
                            const cell = counterCustomMatrix.lookup.get(`${rIdx}:${cIdx}`);
                            if (!cell || cell.cell_type === 'pathway') {
                              return (
                                <div
                                  key={`p-${rIdx}-${cIdx}`}
                                  className="flex h-11 items-center justify-center text-[10px] font-medium text-[var(--ps-text-muted)]/50"
                                >
                                  ·
                                </div>
                              );
                            }
                            if (cell.cell_type === 'driver') {
                              return (
                                <div
                                  key={`d-${rIdx}-${cIdx}`}
                                  className="flex h-11 items-center justify-center rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[10px] font-bold text-[var(--ps-text-muted)]"
                                >
                                  {cell.seat_label || 'Driver'}
                                </div>
                              );
                            }

                            const seatNo = (cell.seat_label || '').trim().toUpperCase();
                            const seatPrice =
                              Number.isFinite(cell.price_inr) && cell.price_inr >= 0
                                ? cell.price_inr
                                : counterModalSchedule.fare_inr;
                            const isBooked = liveBookedSeats.includes(seatNo);
                            const isBlocked = draftBlockedSeats.includes(seatNo);
                            const isWalkInPicked = walkInSelectedSeats.includes(seatNo);
                            const disabled =
                              isBooked || (counterModalMode === 'walkin' && isBlocked);

                            return (
                              <button
                                key={`${rIdx}-${cIdx}-${seatNo}`}
                                type="button"
                                data-testid={`counter-seat-btn-${seatNo}`}
                                disabled={disabled}
                                onClick={() => {
                                  if (counterModalMode === 'block') {
                                    setDraftBlockedSeats((prev) =>
                                      prev.includes(seatNo)
                                        ? prev.filter((s) => s !== seatNo)
                                        : [...prev, seatNo]
                                    );
                                  } else {
                                    setWalkInSelectedSeats((prev) =>
                                      prev.includes(seatNo)
                                        ? prev.filter((s) => s !== seatNo)
                                        : [...prev, seatNo]
                                    );
                                  }
                                }}
                                className={`min-h-[48px] rounded-xl border font-mono text-[11px] font-extrabold flex flex-col items-center justify-center gap-0.5 px-1 ${
                                  isBooked
                                    ? 'border-[var(--ps-border)] bg-slate-200 dark:bg-slate-800 text-[var(--ps-text-muted)] opacity-55 cursor-not-allowed'
                                    : counterModalMode === 'block' && isBlocked
                                      ? 'border-amber-600 bg-amber-500 text-white cursor-pointer'
                                      : counterModalMode === 'walkin' && isWalkInPicked
                                        ? 'border-emerald-600 bg-emerald-600 text-white cursor-pointer'
                                        : isBlocked
                                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300 cursor-not-allowed'
                                          : 'border-emerald-500/40 bg-emerald-500/10 text-[var(--ps-text)] cursor-pointer'
                                }`}
                              >
                                <span className="leading-none">{seatNo}</span>
                                <span className="text-[9px] font-bold opacity-85 leading-none">
                                  ₹{seatPrice}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2">
                      {counterSeatGrid.rows.map((row, rIdx) => (
                        <div
                          key={rIdx}
                          className="grid gap-1.5 items-center"
                          style={{
                            gridTemplateColumns:
                              counterSeatGrid.columns === 5
                                ? 'repeat(2, minmax(0, 1fr)) 20px repeat(2, minmax(0, 1fr))'
                                : 'repeat(4, minmax(0, 1fr))',
                          }}
                        >
                          {row.map((cell, cIdx) => {
                            if (cell.kind === 'aisle') {
                              return (
                                <div
                                  key={`a-${rIdx}-${cIdx}`}
                                  className="text-center text-[9px] text-[var(--ps-text-muted)]/50"
                                >
                                  ·
                                </div>
                              );
                            }
                            if (cell.kind === 'empty') {
                              return <div key={`e-${rIdx}-${cIdx}`} className="h-11" />;
                            }
                            if (cell.kind === 'driver') {
                              return (
                                <div
                                  key={`d-${rIdx}-${cIdx}`}
                                  className="flex h-11 items-center justify-center rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[10px] font-bold text-[var(--ps-text-muted)]"
                                >
                                  Driver
                                </div>
                              );
                            }

                            const seatNo = (cell.seatNo || '').toUpperCase();
                            const isBooked = liveBookedSeats.includes(seatNo);
                            const isBlocked = draftBlockedSeats.includes(seatNo);
                            const isWalkInPicked =
                              walkInSelectedSeats.includes(seatNo);

                            const disabled =
                              isBooked ||
                              (counterModalMode === 'walkin' && isBlocked);

                            return (
                              <button
                                key={seatNo}
                                type="button"
                                data-testid={`counter-seat-btn-${seatNo}`}
                                disabled={disabled}
                                onClick={() => {
                                  if (counterModalMode === 'block') {
                                    setDraftBlockedSeats((prev) =>
                                      prev.includes(seatNo)
                                        ? prev.filter((s) => s !== seatNo)
                                        : [...prev, seatNo]
                                    );
                                  } else {
                                    setWalkInSelectedSeats((prev) =>
                                      prev.includes(seatNo)
                                        ? prev.filter((s) => s !== seatNo)
                                        : [...prev, seatNo]
                                    );
                                  }
                                }}
                                className={`min-h-[44px] rounded-xl border font-mono text-[11px] font-extrabold flex flex-col items-center justify-center gap-0.5 ${
                                  isBooked
                                    ? 'border-[var(--ps-border)] bg-slate-200 dark:bg-slate-800 text-[var(--ps-text-muted)] opacity-55 cursor-not-allowed'
                                    : counterModalMode === 'block' && isBlocked
                                      ? 'border-amber-600 bg-amber-500 text-white cursor-pointer'
                                      : counterModalMode === 'walkin' && isWalkInPicked
                                        ? 'border-emerald-600 bg-emerald-600 text-white cursor-pointer'
                                        : isBlocked
                                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300 cursor-not-allowed'
                                          : 'border-emerald-500/40 bg-emerald-500/10 text-[var(--ps-text)] cursor-pointer'
                                }`}
                              >
                                <Armchair className="h-3 w-3" />
                                <span>{seatNo}</span>
                              </button>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  )}

                  {counterModalMode === 'walkin' && (
                    <form
                      id="bus-walkin-form"
                      onSubmit={handleIssueCounterTicket}
                      className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                            Passenger Name *
                          </label>
                          <input
                            type="text"
                            required
                            value={walkInPassengerName}
                            onChange={(e) => setWalkInPassengerName(e.target.value)}
                            placeholder="Walk-in passenger name"
                            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                            Mobile Number *
                          </label>
                          <PhoneInput
                            value={walkInPassengerPhone}
                            onChange={setWalkInPassengerPhone}
                          />
                        </div>
                      </div>
                      <CustomSelectModal
                        label="Boarding Point"
                        value={walkInBoardingPoint}
                        onChange={setWalkInBoardingPoint}
                        options={counterBoardingOptions}
                      />
                      <OfflinePaymentStrip
                        value={counterPay}
                        onChange={setCounterPay}
                        defaultAmount={computeSelectedSeatsFare(
                          walkInSelectedSeats,
                          counterModalSchedule.seat_matrix_snapshot || [],
                          counterModalSchedule.fare_inr
                        )}
                        compact
                        testIdPrefix="bus-counter-pay"
                      />
                    </form>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--ps-border)] px-5 py-3">
                  <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                    {counterModalMode === 'block'
                      ? `${draftBlockedSeats.length} seat(s) held at counter`
                      : `${walkInSelectedSeats.length} seat(s) · ₹${computeSelectedSeatsFare(
                          walkInSelectedSeats,
                          counterModalSchedule.seat_matrix_snapshot || [],
                          counterModalSchedule.fare_inr
                        ).toLocaleString('en-IN')}`}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={closeCounterModal}
                      className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      Cancel
                    </button>
                    {counterModalMode === 'block' ? (
                      <button
                        type="button"
                        disabled={isSavingCounterAction}
                        onClick={() => void handleSaveBlockedSeats()}
                        data-testid="bus-counter-save-blocks-btn"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 px-4 text-xs font-extrabold text-white disabled:opacity-50 cursor-pointer"
                      >
                        {isSavingCounterAction && (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        )}
                        <span>Save Counter Holds</span>
                      </button>
                    ) : (
                      <button
                        type="submit"
                        form="bus-walkin-form"
                        data-testid="bus-counter-issue-ticket-btn"
                        disabled={
                          isSavingCounterAction ||
                          ((counterModalSchedule.seat_pricing_mode ||
                            counterModalSchedule.route?.seat_pricing_mode) !==
                            'per_person' &&
                            walkInSelectedSeats.length === 0)
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 text-xs font-extrabold text-white disabled:opacity-50 cursor-pointer"
                      >
                        {isSavingCounterAction && (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        )}
                        <span>Issue Confirmed Ticket</span>
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )}

      {confirmDialog}
      <BulkScheduleGeneratorModal
        open={Boolean(bulkRouteTarget)}
        routeId={bulkRouteTarget?.id || ''}
        routeName={bulkRouteTarget?.route_name || ''}
        hasReturnRoute={Boolean(bulkRouteTarget?.return_route_id)}
        defaultFareInr={bulkRouteTarget?.base_fare_inr ?? null}
        onClose={() => setBulkRouteTarget(null)}
        onGenerated={() => void loadBusOperations()}
      />
    </div>
  );
}
