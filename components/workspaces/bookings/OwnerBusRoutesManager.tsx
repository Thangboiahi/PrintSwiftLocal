'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Archive,
  Armchair,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Bus,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock,
  Edit3,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Printer,
  Radio,
  RefreshCw,
  Route,
  Search,
  Star,
  Ticket,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { useConfirmDialogState } from '@/components/ui/ConfirmDialog';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import { FormModal } from '@/components/ui/FormModal';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';
import { toast } from '@/components/ui/ToastProvider';
import {
  PublishDepartureModal,
  type DelegatedDriverOption,
  type PublishDepartureMode,
} from '@/components/workspaces/bookings/PublishDepartureModal';
import { ExtendRouteScheduleModal } from '@/components/workspaces/bookings/ExtendRouteScheduleModal';
import { ArchiveHistoryModal } from '@/components/workspaces/bookings/ArchiveHistoryModal';
import {
  addDaysYmd,
  addMinutesToClock,
  formatDurationCompact,
  getEffectiveRouteSeatCount,
} from '@/lib/bookings/schedule-time';
import { DoorstepPolicyCards } from '@/components/workspaces/bookings/DoorstepPolicyCards';
import { PaidOfflineButton } from '@/components/payments/PaidOfflineButton';
import { LiveTripBroadcastButton } from '@/components/workspaces/shared/LiveTripBroadcastButton';
import { RouteStandOverrideCard } from '@/components/vehicles/RouteStandOverrideCard';
import { type CounterCommissionType } from '@/components/vehicles/StandCounterPicker';
import { TicketStubPrintModal, type TicketStubData } from '@/components/vehicles/TicketStubPrintModal';
import { DeparturePickupDropMapModal } from '@/components/vehicles/DeparturePickupDropMapModal';
import {
  OfflinePaymentStrip,
  type OfflinePaymentValue,
} from '@/components/payments/OfflinePaymentStrip';
import { getTodayIstYmd } from '@/lib/bookings/client-helpers';
import {
  buildCanonicalRouteStops,
  resolveSegmentBaseFare,
} from '@/lib/vehicles/segment-pricing';
import {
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
  resolveWaypointFareInr,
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
import {
  ROUTE_MODAL_STEPS,
  validateRouteForm,
  type RouteModalStepId,
  type RouteSeatConfigMode,
} from '@/lib/bookings/validate-route-form';
import {
  parseSeatLayout,
  seatLayoutToMatrixCells,
  type SeatLayout,
} from '@/lib/vehicles/seat-matrix';
import {
  SeatMatrixBuilder,
  findDuplicateSeatLabels,
} from '@/components/workspaces/bookings/SeatMatrixBuilder';
import { RouteInteractiveMapBuilder } from '@/components/workspaces/bookings/RouteInteractiveMapBuilder';
import { type TierFaresMap } from '@/lib/vehicles/seat-pricing';
import type { VehicleRouteAssignmentRecord } from '@/lib/bookings/bus-types';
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
  hideHeaderRefresh?: boolean;
  compactHeader?: boolean;
  onJumpToTickets?: () => void;
  refreshTrigger?: number;
  onNotice?: (notice: {
    type: 'success' | 'error' | 'info';
    text: string;
  }) => void;
}

const CUSTOM_STOP_VALUE = '__custom_stop__';

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function formatHumanDepartureDate(ymd?: string | null): string {
  if (!ymd) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
  if (!m) return ymd;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (Number.isNaN(dt.getTime())) return ymd;
  return `${SHORT_WEEKDAYS[dt.getUTCDay()]}, ${d} ${SHORT_MONTHS[dt.getUTCMonth()]}`;
}

function parseClockMinutes(raw?: string | null): number | null {
  if (!raw) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const min = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return null;
  return h * 60 + min;
}

function computeScheduleArrivalDayOffset(sc: BusScheduleRecord): number {
  const depMins = parseClockMinutes(sc.departure_time);
  const arrMins = parseClockMinutes(sc.arrival_time);
  let offset = 0;
  const dur = Number(sc.route?.estimated_duration_mins || 0);
  if (dur > 0 && sc.departure_time) {
    const derived = addMinutesToClock(
      sc.travel_date,
      sc.departure_time,
      Math.max(0, dur + Number(sc.delay_buffer_mins || 0))
    );
    if (derived.dayOffset > 0) offset = derived.dayOffset;
  }
  if (depMins !== null && arrMins !== null && arrMins < depMins) {
    offset = Math.max(1, offset);
  }
  return offset;
}

const REGIONAL_STOP_PRESETS = [
  'Churachandpur (Lamka)',
  'Lamka Bus Stand',
  'Imphal',
  'Aizawl',
  'Sairang Railway Station',
  'Lengpui Airport',
  'Silchar',
  'Shillong',
  'Guwahati',
  ...DESTINATION_CITY_PRESETS,
];

function mapVehicleCategoryToBusCategory(raw?: string | null): BusVehicleCategory {
  const s = String(raw || '').toLowerCase();
  if (s.includes('sumo') || s.includes('bolero') || s.includes('cruiser') || s.includes('taxi')) {
    return 'sumo_cruiser';
  }
  if (s.includes('winger') || s.includes('van') || s.includes('tempo')) {
    return 'winger_van';
  }
  if (s.includes('sleeper')) return 'semi_sleeper';
  if (s.includes('non_ac') || s.includes('non-ac')) return 'non_ac_bus';
  return 'ac_bus';
}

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
  hideHeaderRefresh = false,
  compactHeader = false,
  onJumpToTickets,
  refreshTrigger,
  onNotice,
}: OwnerBusRoutesManagerProps) {
  const isHydrated = useHydrated();
  const { activeHub, hubLocalities, hubs } = useAppConfig();
  const { confirm, dialog: confirmDialog } = useConfirmDialogState();
  const todayYmd = useMemo(() => getTodayIstYmd(), []);
  const [showAllDepartures, setShowAllDepartures] = useState(false);

  const [routes, setRoutes] = useState<BusRouteRecord[]>([]);
  const [schedules, setSchedules] = useState<BusScheduleRecord[]>([]);
  const [tickets, setTickets] = useState<BusTicketBookingRecord[]>([]);
  const [departureFilter, setDepartureFilter] = useState<
    'all' | 'outbound' | 'return' | 'with_bookings' | 'tickets'
  >('all');
  const [expandedScheduleIds, setExpandedScheduleIds] = useState<Record<string, boolean>>({});
  const [futureBroadcastScheduleIds, setFutureBroadcastScheduleIds] = useState<
    Record<string, boolean>
  >({});
  const departuresSectionRef = useRef<HTMLElement | null>(null);
  const [parentVehicle, setParentVehicle] = useState<{
    id: string;
    owner_id?: string | null;
    title: string;
    vehicle_reg_no: string | null;
    vehicle_category: string | null;
    stand_locality: string | null;
    features: string[];
    seat_layout_json: SeatLayout | null;
    seat_matrix_rows?: number;
    seat_matrix_cols?: number;
    seat_matrix_json?: SeatMatrixCell[];
    total_seats: number;
  } | null>(null);
  const [ownerVehicles, setOwnerVehicles] = useState<
    Array<{
      id: string;
      title: string;
      vehicle_reg_no: string | null;
      total_seats: number;
      seat_matrix_rows: number;
      seat_matrix_cols: number;
      seat_matrix_json: SeatMatrixCell[];
      default_driver_user_id: string | null;
    }>
  >([]);
  const [allRouteAssignments, setAllRouteAssignments] = useState<VehicleRouteAssignmentRecord[]>([]);
  const [routePreviewVehicleId, setRoutePreviewVehicleId] = useState('');
  const [libraryRoutes, setLibraryRoutes] = useState<BusRouteRecord[]>([]);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignSelectedRouteId, setAssignSelectedRouteId] = useState('');
  const [assignIncludeReturn, setAssignIncludeReturn] = useState(true);
  const [assignFareOverride, setAssignFareOverride] = useState('');
  const [assignDurationOverride, setAssignDurationOverride] = useState('');
  const [isAssigningRoute, setIsAssigningRoute] = useState(false);
  const [overrideModalRoute, setOverrideModalRoute] = useState<BusRouteRecord | null>(null);
  const [overrideFareInr, setOverrideFareInr] = useState('');
  const [overrideDurationMins, setOverrideDurationMins] = useState('');
  const [overrideTierFares, setOverrideTierFares] = useState<TierFaresMap>({});
  const [overrideSeatPrices, setOverrideSeatPrices] = useState<Record<string, number>>({});
  const [overrideDefaultBlockedSeats, setOverrideDefaultBlockedSeats] = useState<string[]>([]);
  const [isSavingOverride, setIsSavingOverride] = useState(false);
  const [swapModalSchedule, setSwapModalSchedule] = useState<BusScheduleRecord | null>(null);
  const [swapTargetVehicleId, setSwapTargetVehicleId] = useState('');
  const [swapScope, setSwapScope] = useState<'single' | 'future_series'>('single');
  const [isSwappingVehicle, setIsSwappingVehicle] = useState(false);
  const [driverModalSchedule, setDriverModalSchedule] = useState<BusScheduleRecord | null>(null);
  const [driverTargetUserId, setDriverTargetUserId] = useState('');
  const [driverScope, setDriverScope] = useState<'single' | 'future_series'>('single');
  const [isAssigningDriver, setIsAssigningDriver] = useState(false);
  const [delegatedDrivers, setDelegatedDrivers] = useState<DelegatedDriverOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [publishModalState, setPublishModalState] = useState<{
    open: boolean;
    mode: PublishDepartureMode;
    routeId?: string;
    initialStartDate?: string;
    initialRangePreset?: '7' | '14' | '30' | 'custom';
  }>({ open: false, mode: 'single' });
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

  // 3-Step Route Modal State (v42e)
  const [isRouteModalOpen, setIsRouteModalOpen] = useState(false);
  const [routeModalStep, setRouteModalStep] = useState<RouteModalStepId>('route');
  const [attemptedRouteSteps, setAttemptedRouteSteps] = useState<Record<RouteModalStepId, boolean>>({
    route: false,
    stops: false,
    seats: false,
  });
  const [submitAllRouteAttempted, setSubmitAllRouteAttempted] = useState(false);
  const [touchedRouteFields, setTouchedRouteFields] = useState<Record<string, boolean>>({});
  const [routeFormSnapshot, setRouteFormSnapshot] = useState('');
  const routeNeedsSnapshotRef = useRef(false);
  const routeModalBodyRef = useRef<HTMLDivElement | null>(null);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [seatConfigMode, setSeatConfigMode] = useState<RouteSeatConfigMode>('custom_matrix');
  const [autoCreateReturnLeg, setAutoCreateReturnLeg] = useState(false);
  const [showCustomOrigin, setShowCustomOrigin] = useState(false);
  const [showCustomDest, setShowCustomDest] = useState(false);
  const [editingWaypointIdx, setEditingWaypointIdx] = useState<number | null>(null);
  const [stopPairMatrixOpen, setStopPairMatrixOpen] = useState(false);
  const [corridorActiveLeg, setCorridorActiveLeg] = useState<Record<string, 'outbound' | 'return'>>({});
  const [stopCountsBySchedule, setStopCountsBySchedule] = useState<
    Record<string, { pickup: number; dropoff: number }>
  >({});
  const [dispatchModalState, setDispatchModalState] = useState<{
    scheduleId: string;
    leg: 'pickup' | 'dropoff';
  } | null>(null);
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
    duration_hours: string;
    duration_mins: string;
    boarding_points: BusRoutePoint[];
    dropping_points: BusRoutePoint[];
    waypoints: BusRouteWaypoint[];
    default_departure_times: string[];
    default_operating_weekdays: number[];
    default_turnaround_mins: string;
    reporting_time_mins: string;
    origin_stand_id: string;
    origin_counter_listing_id: string;
    allow_origin_counter_staff_ops: boolean;
    counter_commission_type: CounterCommissionType;
    counter_commission_value: number;
    custom_pickup_enabled: boolean;
    custom_pickup_fee_inr: string;
    custom_pickup_fee_mode: 'per_booking' | 'per_seat';
    custom_pickup_radius_km: string;
    custom_pickup_area_note: string;
    custom_dropoff_enabled: boolean;
    custom_dropoff_fee_inr: string;
    custom_dropoff_fee_mode: 'per_booking' | 'per_seat';
    custom_dropoff_radius_km: string;
    custom_dropoff_area_note: string;
    tier_fares_json: TierFaresMap;
    min_segment_fare_inr: string;
    stop_pair_fares_json: Record<string, number>;
    allow_segment_seat_reuse: boolean;
    origin_lat: number | null;
    origin_lng: number | null;
    destination_lat: number | null;
    destination_lng: number | null;
    route_polyline: string | null;
    route_distance_km: number | null;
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
      duration_hours: '2',
      duration_mins: '30',
      boarding_points: [],
      dropping_points: [],
      waypoints: [],
      default_departure_times: ['06:30'],
      default_operating_weekdays: [1, 2, 3, 4, 5, 6],
      default_turnaround_mins: '120',
      reporting_time_mins: '30',
      origin_stand_id: '',
      origin_counter_listing_id: '',
      allow_origin_counter_staff_ops: false,
      counter_commission_type: '',
      counter_commission_value: 0,
      custom_pickup_enabled: false,
      custom_pickup_fee_inr: '0',
      custom_pickup_fee_mode: 'per_booking',
      custom_pickup_radius_km: '',
      custom_pickup_area_note: '',
      custom_dropoff_enabled: false,
      custom_dropoff_fee_inr: '0',
      custom_dropoff_fee_mode: 'per_booking',
      custom_dropoff_radius_km: '',
      custom_dropoff_area_note: '',
      tier_fares_json: {},
      min_segment_fare_inr: '100',
      stop_pair_fares_json: {},
      allow_segment_seat_reuse: true,
      origin_lat: null,
      origin_lng: null,
      destination_lat: null,
      destination_lng: null,
      route_polyline: null,
      route_distance_km: null,
      amenities: [],
      is_active: true,
    };
  });
  const [newWaypointName, setNewWaypointName] = useState('');
  const [newWaypointOffset, setNewWaypointOffset] = useState('60');
  const [newWaypointFare, setNewWaypointFare] = useState('');
  const [newBoardingLocality, setNewBoardingLocality] = useState('');
  const [newBoardingLandmark, setNewBoardingLandmark] = useState('');
  const [newDroppingName, setNewDroppingName] = useState('');
  const [newDroppingLandmark, setNewDroppingLandmark] = useState('');
  const [isSavingRoute, setIsSavingRoute] = useState(false);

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
  const [printStub, setPrintStub] = useState<TicketStubData | null>(null);
  const [verifyingTicketId, setVerifyingTicketId] = useState<string | null>(null);

  // v42p: Daywise filter, Extend (+Return), Archive & History, and Series Scope Dialog state
  const [selectedDateFilter, setSelectedDateFilter] = useState<string>('all');
  const [archivedRoutes, setArchivedRoutes] = useState<BusRouteRecord[]>([]);
  const [archivedSchedules, setArchivedSchedules] = useState<BusScheduleRecord[]>([]);
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [restoringRouteId, setRestoringRouteId] = useState<string | null>(null);
  const [extendModalState, setExtendModalState] = useState<{
    route: BusRouteRecord;
    returnRoute: BusRouteRecord | null;
  } | null>(null);
  const [seriesScopeDialog, setSeriesScopeDialog] = useState<{
    schedule: BusScheduleRecord;
    action: 'shift_buffer' | 'cancel';
  } | null>(null);
  const autoArchiveDoneRef = useRef<string | null>(null);

  const closeCounterModal = useCallback(() => {
    setCounterModalSchedule(null);
  }, []);

  useModalLock(Boolean(counterModalSchedule), closeCounterModal);
  useModalLock(Boolean(seriesScopeDialog), () => setSeriesScopeDialog(null));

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
      // v42p: Silently auto-archive completed past departures & stale legacy routes once per vehicle view
      if (vehicleListingId && autoArchiveDoneRef.current !== vehicleListingId) {
        autoArchiveDoneRef.current = vehicleListingId;
        try {
          await supabase.rpc('archive_legacy_bus_schedules_and_routes', {
            p_vehicle_listing_id: vehicleListingId,
            p_inactive_route_days: 90,
          });
        } catch {
          // Non-blocking auto-archive sweep
        }
      }

      const [routesRes, schedRes, archSchedRes, ticketsRes, parentVehRes, delegRes, assignRes] = await Promise.all([
        supabase
          .from('bus_routes')
          .select('*')
          .eq(ownerFilterCol, ownerFilterVal)
          .order('created_at', { ascending: false }),
        supabase
          .from('bus_schedules')
          .select('*')
          .eq(ownerFilterCol, ownerFilterVal)
          .is('archived_at', null)
          .gte('travel_date', todayYmd)
          .order('travel_date', { ascending: true })
          .order('departure_time', { ascending: true })
          .limit(60),
        supabase
          .from('bus_schedules')
          .select('*')
          .eq(ownerFilterCol, ownerFilterVal)
          .not('archived_at', 'is', null)
          .order('travel_date', { ascending: false })
          .order('departure_time', { ascending: false })
          .limit(60),
        supabase
          .from('bus_ticket_bookings')
          .select('*')
          .eq(ownerFilterCol, ownerFilterVal)
          .order('created_at', { ascending: false })
          .limit(120),
        vehicleListingId
          ? supabase
              .from('vehicle_listings')
              .select('id, owner_id, title, vehicle_reg_no, vehicle_category, stand_locality, features, seat_layout_json, seat_matrix_rows, seat_matrix_cols, seat_matrix_json, total_seats')
              .eq('id', vehicleListingId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        vehicleListingId || listingId
          ? supabase
              .from('staff_delegations')
              .select('staff_id, staff_name, staff_email, status, vehicle_crew_role')
              .eq(vehicleListingId ? 'vehicle_listing_id' : 'listing_id', vehicleListingId || listingId || '')
              .in('status', ['active', 'accepted'])
          : Promise.resolve({ data: [] }),
        vehicleListingId
          ? supabase
              .from('vehicle_route_assignments')
              .select('*')
              .eq('vehicle_listing_id', vehicleListingId)
              .eq('is_active', true)
          : Promise.resolve({ data: [] }),
      ]);

      const delegRows = Array.isArray(delegRes?.data)
        ? (delegRes.data as Array<{
            staff_id?: string | null;
            staff_name?: string | null;
            staff_email?: string | null;
            vehicle_crew_role?: string | null;
          }>)
        : [];
      setDelegatedDrivers(
        delegRows
          .filter((d) => Boolean(d.staff_id))
          .map((d) => ({
            id: String(d.staff_id),
            name: String(d.staff_name || d.staff_email || 'Assigned Crew').replace(
              /\s*\(Shop Cashier\)\s*/gi,
              ''
            ).trim() || 'Assigned Crew',
            email: d.staff_email ? String(d.staff_email) : null,
            role: d.vehicle_crew_role ? String(d.vehicle_crew_role) : null,
          }))
      );

      let resolvedOwnerId: string | null = null;
      if (parentVehRes?.data) {
        const pv = parentVehRes.data as Record<string, unknown>;
        resolvedOwnerId = pv.owner_id ? String(pv.owner_id) : null;
        setParentVehicle({
          id: String(pv.id),
          owner_id: resolvedOwnerId,
          title: String(pv.title || listingTitle),
          vehicle_reg_no: pv.vehicle_reg_no ? String(pv.vehicle_reg_no) : null,
          vehicle_category: pv.vehicle_category ? String(pv.vehicle_category) : null,
          stand_locality: pv.stand_locality ? String(pv.stand_locality) : null,
          features: Array.isArray(pv.features) ? pv.features.map(String) : [],
          seat_layout_json: parseSeatLayout(pv.seat_layout_json),
          seat_matrix_rows: Number(pv.seat_matrix_rows || 0),
          seat_matrix_cols: Number(pv.seat_matrix_cols || 0),
          seat_matrix_json: normalizeSeatMatrix(pv.seat_matrix_json, 0),
          total_seats: Number(pv.total_seats || 0),
        });
      } else {
        setParentVehicle(null);
      }

      if (
        routesRes.error?.code === '42P01' ||
        routesRes.error?.message?.includes('bus_routes')
      ) {
        setMigrationMissing(true);
        setRoutes([]);
        setArchivedRoutes([]);
        setSchedules([]);
        setArchivedSchedules([]);
        setTickets([]);
        return;
      }

      const assignmentRows = Array.isArray(assignRes?.data)
        ? (assignRes.data as unknown as VehicleRouteAssignmentRecord[])
        : [];
      const assignByRouteId = new Map<string, VehicleRouteAssignmentRecord>();
      for (const a of assignmentRows) {
        assignByRouteId.set(String(a.route_id), a);
      }

      // Fetch owner-scoped library routes & sibling vehicles for M:N assignment + swap modal
      let rawRouteRows = (routesRes.data || []) as Array<Record<string, unknown>>;
      const sharedCountMap = new Map<string, number>();
      if (resolvedOwnerId && !isStaffMode) {
        const [allOwnerRoutesRes, allOwnerAssignRes, allOwnerVehRes] = await Promise.all([
          supabase
            .from('bus_routes')
            .select('*')
            .eq('owner_id', resolvedOwnerId)
            .is('archived_at', null)
            .order('created_at', { ascending: false }),
          supabase
            .from('vehicle_route_assignments')
            .select('*')
            .eq('owner_id', resolvedOwnerId)
            .eq('is_active', true),
          supabase
            .from('vehicle_listings')
            .select('id, title, vehicle_reg_no, total_seats, seat_matrix_rows, seat_matrix_cols, seat_matrix_json, default_driver_user_id')
            .eq('owner_id', resolvedOwnerId)
            .order('title', { ascending: true }),
        ]);

        if (Array.isArray(allOwnerAssignRes?.data)) {
          const allAssignRows = allOwnerAssignRes.data as unknown as VehicleRouteAssignmentRecord[];
          setAllRouteAssignments(allAssignRows);
          for (const row of allAssignRows) {
            const rid = String(row.route_id);
            sharedCountMap.set(rid, (sharedCountMap.get(rid) || 0) + 1);
          }
        }
        if (Array.isArray(allOwnerVehRes?.data)) {
          setOwnerVehicles(
            (allOwnerVehRes.data as Array<Record<string, unknown>>).map((v) => ({
              id: String(v.id),
              title: String(v.title || 'Vehicle'),
              vehicle_reg_no: v.vehicle_reg_no ? String(v.vehicle_reg_no) : null,
              total_seats: Number(v.total_seats || 0),
              seat_matrix_rows: Number(v.seat_matrix_rows || 0),
              seat_matrix_cols: Number(v.seat_matrix_cols || 0),
              seat_matrix_json: normalizeSeatMatrix(v.seat_matrix_json, 0),
              default_driver_user_id: v.default_driver_user_id ? String(v.default_driver_user_id) : null,
            }))
          );
        }

        const ownerAllRoutes = (allOwnerRoutesRes?.data || []) as Array<Record<string, unknown>>;
        const mergedMap = new Map<string, Record<string, unknown>>();
        for (const r of rawRouteRows) mergedMap.set(String(r.id), r);
        for (const r of ownerAllRoutes) {
          const rid = String(r.id);
          if (assignByRouteId.has(rid) && !mergedMap.has(rid)) {
            mergedMap.set(rid, r);
          }
        }
        rawRouteRows = Array.from(mergedMap.values());

        const mappedLibrary: BusRouteRecord[] = ownerAllRoutes.map((r) => ({
          id: String(r.id),
          owner_id: r.owner_id ? String(r.owner_id) : null,
          listing_id: r.listing_id ? String(r.listing_id) : null,
          vehicle_listing_id: r.vehicle_listing_id ? String(r.vehicle_listing_id) : null,
          hub_id: r.hub_id ? String(r.hub_id) : null,
          route_name: String(r.route_name || ''),
          origin_city: String(r.origin_city || ''),
          destination_city: String(r.destination_city || ''),
          boarding_points: normalizeBusRoutePoints(r.boarding_points),
          dropping_points: normalizeBusRoutePoints(r.dropping_points),
          waypoints: normalizeBusRouteWaypoints(r.waypoints),
          return_route_id: r.return_route_id ? String(r.return_route_id) : null,
          vehicle_category: String(r.vehicle_category || 'ac_bus') as BusVehicleCategory,
          seat_layout: String(r.seat_layout || '2x2_32') as BusSeatLayout,
          total_seats: Number(r.total_seats ?? 32),
          base_fare_inr: Number(r.base_fare_inr ?? 0),
          estimated_duration_mins: r.estimated_duration_mins ? Number(r.estimated_duration_mins) : null,
          amenities: Array.isArray(r.amenities) ? (r.amenities as unknown[]).map(String) : [],
          is_active: r.is_active !== false,
          tier_fares_json: (r.tier_fares_json && typeof r.tier_fares_json === 'object' ? r.tier_fares_json : {}) as TierFaresMap,
          min_segment_fare_inr: r.min_segment_fare_inr != null ? Number(r.min_segment_fare_inr) : 100,
          stop_pair_fares_json:
            r.stop_pair_fares_json && typeof r.stop_pair_fares_json === 'object'
              ? (r.stop_pair_fares_json as Record<string, number>)
              : {},
          allow_segment_seat_reuse: r.allow_segment_seat_reuse !== false,
          origin_lat: r.origin_lat != null ? Number(r.origin_lat) : null,
          origin_lng: r.origin_lng != null ? Number(r.origin_lng) : null,
          destination_lat: r.destination_lat != null ? Number(r.destination_lat) : null,
          destination_lng: r.destination_lng != null ? Number(r.destination_lng) : null,
          route_polyline: r.route_polyline ? String(r.route_polyline) : null,
          route_distance_km: r.route_distance_km != null ? Number(r.route_distance_km) : null,
          assigned_vehicle_count: sharedCountMap.get(String(r.id)) || 1,
        }));
        setLibraryRoutes(mappedLibrary);
      }

      const routeList: BusRouteRecord[] = rawRouteRows.map((r) => {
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
        const rid = String(r.id);
        return {
          id: rid,
          owner_id: r.owner_id ? String(r.owner_id) : null,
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
          origin_stand_id: r.origin_stand_id ? String(r.origin_stand_id) : null,
          origin_counter_listing_id: r.origin_counter_listing_id ? String(r.origin_counter_listing_id) : null,
          origin_counter_link_status: r.origin_counter_link_status ? String(r.origin_counter_link_status) : null,
          allow_origin_counter_staff_ops: Boolean(r.allow_origin_counter_staff_ops),
          counter_commission_type: (r.counter_commission_type as CounterCommissionType) || '',
          counter_commission_value: r.counter_commission_value != null ? Number(r.counter_commission_value) : 0,
          vehicle_category: String(r.vehicle_category || 'ac_bus') as BusVehicleCategory,
          seat_layout: String(r.seat_layout || '2x2_32') as BusSeatLayout,
          seat_pricing_mode: pricingMode,
          seat_matrix_rows: Number(r.seat_matrix_rows ?? 8),
          seat_matrix_cols: Number(r.seat_matrix_cols ?? 5),
          seat_matrix_json: normalizedMatrix,
          tier_fares_json: (r.tier_fares_json && typeof r.tier_fares_json === 'object' ? r.tier_fares_json : {}) as TierFaresMap,
          min_segment_fare_inr: r.min_segment_fare_inr != null ? Number(r.min_segment_fare_inr) : 100,
          stop_pair_fares_json:
            r.stop_pair_fares_json && typeof r.stop_pair_fares_json === 'object'
              ? (r.stop_pair_fares_json as Record<string, number>)
              : {},
          allow_segment_seat_reuse: r.allow_segment_seat_reuse !== false,
          origin_lat: r.origin_lat != null ? Number(r.origin_lat) : null,
          origin_lng: r.origin_lng != null ? Number(r.origin_lng) : null,
          destination_lat: r.destination_lat != null ? Number(r.destination_lat) : null,
          destination_lng: r.destination_lng != null ? Number(r.destination_lng) : null,
          route_polyline: r.route_polyline ? String(r.route_polyline) : null,
          route_distance_km: r.route_distance_km != null ? Number(r.route_distance_km) : null,
          assignment: assignByRouteId.get(rid) || null,
          assigned_vehicle_count: sharedCountMap.get(rid) || 1,
          total_seats: Number(r.total_seats ?? 32),
          base_fare_inr: baseFare,
          estimated_duration_mins: r.estimated_duration_mins
            ? Number(r.estimated_duration_mins)
            : null,
          default_departure_times: Array.isArray(r.default_departure_times)
            ? (r.default_departure_times as unknown[]).map((x) => String(x))
            : ['06:30'],
          default_operating_weekdays: Array.isArray(r.default_operating_weekdays)
            ? (r.default_operating_weekdays as unknown[]).map((x) => Number(x))
            : [1, 2, 3, 4, 5, 6],
          default_turnaround_mins: Number(r.default_turnaround_mins ?? 120),
          reporting_time_mins: Number(r.reporting_time_mins ?? 30),
          custom_pickup_enabled: Boolean(r.custom_pickup_enabled),
          custom_pickup_fee_inr: Number(r.custom_pickup_fee_inr ?? 0),
          custom_pickup_fee_mode:
            r.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
          custom_pickup_radius_km:
            r.custom_pickup_radius_km != null ? Number(r.custom_pickup_radius_km) : null,
          custom_pickup_area_note: r.custom_pickup_area_note
            ? String(r.custom_pickup_area_note)
            : null,
          custom_dropoff_enabled: Boolean(r.custom_dropoff_enabled),
          custom_dropoff_fee_inr: Number(r.custom_dropoff_fee_inr ?? 0),
          custom_dropoff_fee_mode:
            r.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
          custom_dropoff_radius_km:
            r.custom_dropoff_radius_km != null ? Number(r.custom_dropoff_radius_km) : null,
          custom_dropoff_area_note: r.custom_dropoff_area_note
            ? String(r.custom_dropoff_area_note)
            : null,
          amenities: Array.isArray(r.amenities)
            ? (r.amenities as unknown[]).map((a) => String(a))
            : [],
          is_active: r.is_active !== false,
          archived_at: r.archived_at ? String(r.archived_at) : null,
          archive_reason: r.archive_reason ? String(r.archive_reason) : null,
          archive_snapshot:
            r.archive_snapshot && typeof r.archive_snapshot === 'object'
              ? (r.archive_snapshot as BusRouteRecord['archive_snapshot'])
              : null,
        };
      });
      const activeRoutes = routeList.filter((r) => !r.archived_at);
      const archRoutes = routeList.filter((r) => Boolean(r.archived_at));
      const routeById = new Map(routeList.map((r) => [r.id, r]));

      const rawScheds = (schedRes.data || []) as Array<Record<string, unknown>>;
      const rawArchScheds = (archSchedRes.data || []) as Array<Record<string, unknown>>;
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
        try {
          const { data: stopCounts } = await supabase.rpc('get_schedules_custom_stop_counts', {
            p_schedule_ids: schedIds,
          });
          const nextStopMap: Record<string, { pickup: number; dropoff: number }> = {};
          if (Array.isArray(stopCounts)) {
            for (const row of stopCounts as Array<{
              schedule_id: string;
              pickup_count: number;
              dropoff_count: number;
            }>) {
              nextStopMap[String(row.schedule_id)] = {
                pickup: Number(row.pickup_count || 0),
                dropoff: Number(row.dropoff_count || 0),
              };
            }
          }
          setStopCountsBySchedule(nextStopMap);
        } catch {
          // Safe fallback if migration hasn't rolled out
        }
      } else {
        setStopCountsBySchedule({});
      }

      const mapSched = (s: Record<string, unknown>): BusScheduleRecord => {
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
          schedule_group_id: s.schedule_group_id ? String(s.schedule_group_id) : null,
          recurrence_rule:
            s.recurrence_rule && typeof s.recurrence_rule === 'object'
              ? (s.recurrence_rule as Record<string, unknown>)
              : null,
          delay_buffer_mins: Number(s.delay_buffer_mins ?? 0),
          fare_adjustment_mode: (s.fare_adjustment_mode || 'route_default') as BusScheduleRecord['fare_adjustment_mode'],
          fare_adjustment_value: Number(s.fare_adjustment_value ?? 0),
          stops_snapshot: Array.isArray(s.stops_snapshot)
            ? (s.stops_snapshot as BusScheduleRecord['stops_snapshot'])
            : [],
          custom_pickup_enabled: Boolean(s.custom_pickup_enabled),
          custom_pickup_fee_inr: Number(s.custom_pickup_fee_inr ?? 0),
          custom_pickup_fee_mode:
            s.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
          custom_dropoff_enabled: Boolean(s.custom_dropoff_enabled),
          custom_dropoff_fee_inr: Number(s.custom_dropoff_fee_inr ?? 0),
          custom_dropoff_fee_mode:
            s.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
          archived_at: s.archived_at ? String(s.archived_at) : null,
          archive_reason: s.archive_reason ? String(s.archive_reason) : null,
          archive_summary:
            s.archive_summary && typeof s.archive_summary === 'object'
              ? (s.archive_summary as BusScheduleRecord['archive_summary'])
              : null,
          notes: s.notes ? String(s.notes) : null,
          route: rt,
          booked_seats_count: counts?.booked_count ?? 0,
          available_seats_count:
            counts?.available_count ?? Math.max(0, total - blocked.length),
        };
      };

      const schedList = rawScheds.map(mapSched);
      const archSchedList = rawArchScheds.map(mapSched);
      const schedById = new Map<string, BusScheduleRecord>();
      for (const s of schedList) schedById.set(s.id, s);
      for (const s of archSchedList) schedById.set(s.id, s);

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
          route_name:
            rt?.route_name ||
            (t.route_name_snapshot ? String(t.route_name_snapshot) : undefined),
          origin_city: rt?.origin_city || sc?.archive_summary?.origin_city || undefined,
          destination_city: rt?.destination_city || sc?.archive_summary?.destination_city || undefined,
          travel_date:
            sc?.travel_date ||
            (t.travel_date_snapshot ? String(t.travel_date_snapshot) : undefined),
          departure_time:
            sc?.departure_time ||
            (t.departure_time_snapshot ? String(t.departure_time_snapshot) : undefined),
          vehicle_reg_no:
            sc?.vehicle_reg_no ||
            (t.vehicle_reg_no_snapshot ? String(t.vehicle_reg_no_snapshot) : null),
        };
      });

      setRoutes(activeRoutes);
      setArchivedRoutes(archRoutes);
      setSchedules(schedList);
      setArchivedSchedules(archSchedList);
      setTickets(ticketList);
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to load bus counter operations.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [ownerFilterCol, ownerFilterVal, todayYmd, emitNotice, listingId, listingTitle, vehicleListingId, isStaffMode]);

  useEffect(() => {
    void loadBusOperations();
  }, [loadBusOperations]);

  const prevRefreshTriggerRef = useRef<number | undefined>(refreshTrigger);
  useEffect(() => {
    if (
      refreshTrigger !== undefined &&
      refreshTrigger !== prevRefreshTriggerRef.current
    ) {
      prevRefreshTriggerRef.current = refreshTrigger;
      void loadBusOperations();
    }
  }, [refreshTrigger, loadBusOperations]);

  const buildVehicleInheritedMatrix = useCallback(
    (fare: number) => {
      if (!parentVehicle?.seat_layout_json) return null;
      const converted = seatLayoutToMatrixCells(parentVehicle.seat_layout_json, fare);
      return {
        rows: converted.rows,
        cols: converted.cols,
        cells: converted.cells.map((c) => ({
          row: c.row,
          col: c.col,
          cell_type: c.cell_type,
          seat_label: c.seat_label,
          price_inr: c.cell_type === 'seat' ? Math.max(0, Math.round(fare)) : 0,
        })),
      };
    },
    [parentVehicle]
  );

  const openRouteModal = (route?: BusRouteRecord, initialStep: RouteModalStepId = 'route') => {
    setNewWaypointName('');
    setNewWaypointOffset('60');
    setNewWaypointFare('');
    setNewBoardingLocality('');
    setNewBoardingLandmark('');
    setNewDroppingName('');
    setNewDroppingLandmark('');
    setEditingWaypointIdx(null);
    setRouteModalStep(initialStep);
    setAttemptedRouteSteps({ route: false, stops: false, seats: false });
    setSubmitAllRouteAttempted(false);
    setTouchedRouteFields({});
    setShowCustomOrigin(false);
    setShowCustomDest(false);
    setAutoCreateReturnLeg(false);
    setRouteFormSnapshot('');
    routeNeedsSnapshotRef.current = true;

    if (route) {
      setEditingRouteId(route.id);
      const totalMins = Math.max(15, Number(route.estimated_duration_mins || 150));
      const hrs = Math.floor(totalMins / 60);
      const mins = totalMins % 60;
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
      setSeatConfigMode(
        resolvedMode === 'per_person' || !effectiveSeatBuilderEnabled
          ? 'per_person'
          : 'custom_matrix'
      );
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
        duration_hours: String(hrs),
        duration_mins: String(mins),
        boarding_points: [...route.boarding_points],
        dropping_points: [...route.dropping_points],
        waypoints: normalizeBusRouteWaypoints(route.waypoints),
        default_departure_times:
          Array.isArray(route.default_departure_times) && route.default_departure_times.length > 0
            ? route.default_departure_times.map((t) => String(t).slice(0, 5))
            : ['06:30'],
        default_operating_weekdays:
          Array.isArray(route.default_operating_weekdays) && route.default_operating_weekdays.length > 0
            ? [...route.default_operating_weekdays]
            : [1, 2, 3, 4, 5, 6],
        default_turnaround_mins: String(route.default_turnaround_mins ?? 120),
        reporting_time_mins: String(route.reporting_time_mins ?? 30),
        origin_stand_id: route.origin_stand_id || '',
        origin_counter_listing_id: route.origin_counter_listing_id || '',
        allow_origin_counter_staff_ops: Boolean(route.allow_origin_counter_staff_ops),
        counter_commission_type: (route.counter_commission_type as CounterCommissionType) || '',
        counter_commission_value: Number(route.counter_commission_value || 0),
        custom_pickup_enabled: Boolean(route.custom_pickup_enabled),
        custom_pickup_fee_inr: String(route.custom_pickup_fee_inr ?? 0),
        custom_pickup_fee_mode: route.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        custom_pickup_radius_km:
          route.custom_pickup_radius_km != null ? String(route.custom_pickup_radius_km) : '',
        custom_pickup_area_note: route.custom_pickup_area_note || '',
        custom_dropoff_enabled: Boolean(route.custom_dropoff_enabled),
        custom_dropoff_fee_inr: String(route.custom_dropoff_fee_inr ?? 0),
        custom_dropoff_fee_mode: route.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
        custom_dropoff_radius_km:
          route.custom_dropoff_radius_km != null ? String(route.custom_dropoff_radius_km) : '',
        custom_dropoff_area_note: route.custom_dropoff_area_note || '',
        tier_fares_json: route.tier_fares_json ? { ...route.tier_fares_json } : {},
        min_segment_fare_inr: String(route.min_segment_fare_inr ?? 100),
        stop_pair_fares_json: route.stop_pair_fares_json ? { ...route.stop_pair_fares_json } : {},
        allow_segment_seat_reuse: route.allow_segment_seat_reuse !== false,
        origin_lat: route.origin_lat ?? null,
        origin_lng: route.origin_lng ?? null,
        destination_lat: route.destination_lat ?? null,
        destination_lng: route.destination_lng ?? null,
        route_polyline: route.route_polyline ?? null,
        route_distance_km: route.route_distance_km ?? null,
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
      const defaultOrigin = activeHub?.name || 'Churachandpur (Lamka)';
      const defaultDest = defaultOrigin.toLowerCase().includes('imphal')
        ? 'Churachandpur (Lamka)'
        : 'Imphal';
      const inherited = effectiveSeatBuilderEnabled
        ? buildVehicleInheritedMatrix(350)
        : null;
      const built = inherited || generatePresetSeatMatrix('2x2_32', 350);
      const seatCount = built.cells.filter((c) => c.cell_type === 'seat').length;
      setSeatConfigMode(
        !effectiveSeatBuilderEnabled
          ? 'per_person'
          : inherited
            ? 'inherit_vehicle'
            : 'custom_matrix'
      );
      setRouteForm({
        route_name: `${defaultOrigin} → ${defaultDest}`,
        origin_city: defaultOrigin,
        destination_city: defaultDest,
        vehicle_category: mapVehicleCategoryToBusCategory(parentVehicle?.vehicle_category),
        seat_layout: effectiveSeatBuilderEnabled ? '2x2_32' : 'counter_quota',
        seat_pricing_mode: effectiveSeatBuilderEnabled ? 'per_seat' : 'per_person',
        seat_matrix_rows: built.rows,
        seat_matrix_cols: built.cols,
        seat_matrix_json: built.cells,
        total_seats: effectiveSeatBuilderEnabled
          ? String(seatCount || parentVehicle?.total_seats || 32)
          : String(parentVehicle?.total_seats || 10),
        base_fare_inr: '350',
        duration_hours: '2',
        duration_mins: '30',
        boarding_points: parentVehicle?.stand_locality
          ? [{ name: parentVehicle.stand_locality }]
          : [],
        dropping_points: [],
        waypoints: [],
        default_departure_times: ['06:30'],
        default_operating_weekdays: [1, 2, 3, 4, 5, 6],
        default_turnaround_mins: '120',
        reporting_time_mins: '30',
        origin_stand_id: '',
        origin_counter_listing_id: '',
        allow_origin_counter_staff_ops: false,
        counter_commission_type: '',
        counter_commission_value: 0,
        custom_pickup_enabled: false,
        custom_pickup_fee_inr: '0',
        custom_pickup_fee_mode: 'per_booking',
        custom_pickup_radius_km: '',
        custom_pickup_area_note: '',
        custom_dropoff_enabled: false,
        custom_dropoff_fee_inr: '0',
        custom_dropoff_fee_mode: 'per_booking',
        custom_dropoff_radius_km: '',
        custom_dropoff_area_note: '',
        tier_fares_json: {},
        min_segment_fare_inr: '100',
        stop_pair_fares_json: {},
        allow_segment_seat_reuse: true,
        origin_lat: null,
        origin_lng: null,
        destination_lat: null,
        destination_lng: null,
        route_polyline: null,
        route_distance_km: null,
        amenities: parentVehicle?.features ? [...parentVehicle.features] : [],
        is_active: true,
      });
    }
    setIsRouteModalOpen(true);
  };

  // v43f: Auto-open route editor when navigated with ?editRoute=<id> (e.g. after Duplicate as Branch Variant)
  const autoOpenedEditRouteRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || routes.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get('editRoute');
    if (!targetId || autoOpenedEditRouteRef.current === targetId) return;
    const found = routes.find((r) => r.id === targetId);
    if (!found) return;
    autoOpenedEditRouteRef.current = targetId;
    openRouteModal(found, 'stops');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes]);

  const handleSyncReturnSeatMap = async (rt: BusRouteRecord) => {
    if (!rt.return_route_id) return;
    try {
      const { data, error } = await supabase.rpc('sync_return_route_seat_map', {
        p_source_route_id: rt.id,
      });
      if (error) throw error;
      const syncedSeats = Number((data as { total_seats?: number } | null)?.total_seats ?? rt.total_seats);
      emitNotice('success', `Synced ${syncedSeats}-seat layout to the linked return leg.`);
      await loadBusOperations();
    } catch (err) {
      emitNotice('error', err instanceof Error ? err.message : 'Unable to sync seat map to return leg.');
    }
  };

  const handleAssignExistingRoute = async () => {
    if (!vehicleListingId || !assignSelectedRouteId) {
      toast.error('Select a route to assign.');
      return;
    }
    setIsAssigningRoute(true);
    try {
      const overrides: Record<string, unknown> = {};
      if (assignFareOverride.trim() !== '' && Number(assignFareOverride) >= 0) {
        overrides.fare_override_inr = Math.round(Number(assignFareOverride));
      }
      if (assignDurationOverride.trim() !== '' && Number(assignDurationOverride) >= 15) {
        overrides.duration_override_mins = Math.round(Number(assignDurationOverride));
      }
      const { data, error } = await supabase.rpc('assign_route_to_vehicle', {
        p_vehicle_listing_id: vehicleListingId,
        p_route_id: assignSelectedRouteId,
        p_include_return: assignIncludeReturn,
        p_overrides: overrides,
      });
      if (error) throw error;
      const res = (data || {}) as { include_return?: boolean };
      emitNotice(
        'success',
        res.include_return
          ? 'Assigned route + linked return leg to this vehicle.'
          : 'Assigned route to this vehicle.'
      );
      setAssignModalOpen(false);
      setAssignSelectedRouteId('');
      setAssignFareOverride('');
      setAssignDurationOverride('');
      await loadBusOperations();
    } catch (err) {
      emitNotice('error', err instanceof Error ? err.message : 'Unable to assign route.');
    } finally {
      setIsAssigningRoute(false);
    }
  };

  const handleOpenOverrideModal = (rt: BusRouteRecord) => {
    setOverrideModalRoute(rt);
    setOverrideFareInr(
      rt.assignment?.fare_override_inr != null ? String(rt.assignment.fare_override_inr) : ''
    );
    setOverrideDurationMins(
      rt.assignment?.duration_override_mins != null
        ? String(rt.assignment.duration_override_mins)
        : ''
    );
    setOverrideTierFares(
      rt.assignment?.tier_fares_override_json
        ? { ...rt.assignment.tier_fares_override_json }
        : {}
    );
    setOverrideSeatPrices(
      rt.assignment?.seat_price_overrides_json
        ? { ...rt.assignment.seat_price_overrides_json }
        : {}
    );
    setOverrideDefaultBlockedSeats(
      Array.isArray(rt.assignment?.default_blocked_seats)
        ? [...rt.assignment.default_blocked_seats]
        : []
    );
  };

  const handleSaveVehicleOverride = async () => {
    if (!vehicleListingId || !overrideModalRoute) return;
    setIsSavingOverride(true);
    try {
      const overrides: Record<string, unknown> = {
        fare_override_inr:
          overrideFareInr.trim() !== '' ? Math.max(0, Math.round(Number(overrideFareInr))) : null,
        duration_override_mins:
          overrideDurationMins.trim() !== ''
            ? Math.max(15, Math.round(Number(overrideDurationMins)))
            : null,
        tier_fares_override_json: overrideTierFares,
        seat_price_overrides_json: overrideSeatPrices,
      };
      const { error } = await supabase.rpc('assign_route_to_vehicle', {
        p_vehicle_listing_id: vehicleListingId,
        p_route_id: overrideModalRoute.id,
        p_include_return: false,
        p_overrides: overrides,
      });
      if (error) throw error;
      // v43d: persist per-assignment default_blocked_seats
      const { error: blockErr } = await supabase
        .from('vehicle_route_assignments')
        .update({ default_blocked_seats: overrideDefaultBlockedSeats })
        .eq('vehicle_listing_id', vehicleListingId)
        .eq('route_id', overrideModalRoute.id);
      if (blockErr) throw blockErr;
      emitNotice('success', `Saved vehicle overrides for ${overrideModalRoute.route_name}.`);
      setOverrideModalRoute(null);
      await loadBusOperations();
    } catch (err) {
      emitNotice('error', err instanceof Error ? err.message : 'Unable to save overrides.');
    } finally {
      setIsSavingOverride(false);
    }
  };

  const handleAssignScheduleDriver = async () => {
    if (!driverModalSchedule || !driverTargetUserId) {
      toast.error('Select a driver.');
      return;
    }
    setIsAssigningDriver(true);
    try {
      const { data, error } = await supabase.rpc('assign_bus_schedule_driver', {
        p_schedule_id: driverModalSchedule.id,
        p_driver_user_id: driverTargetUserId,
        p_scope: driverScope,
      });
      if (error) throw error;
      const res = (data || {}) as { updated_count?: number; driver_name?: string };
      const cnt = Number(res.updated_count || 1);
      emitNotice(
        'success',
        `Assigned ${res.driver_name || 'driver'} to ${cnt} departure${cnt === 1 ? '' : 's'}.`
      );
      setDriverModalSchedule(null);
      setDriverTargetUserId('');
      await loadBusOperations();
    } catch (err) {
      emitNotice('error', err instanceof Error ? err.message : 'Unable to assign driver.');
    } finally {
      setIsAssigningDriver(false);
    }
  };

  const handleSwapScheduleVehicle = async () => {
    if (!swapModalSchedule || !swapTargetVehicleId) {
      toast.error('Select a replacement vehicle.');
      return;
    }
    setIsSwappingVehicle(true);
    try {
      const { data, error } = await supabase.rpc('swap_bus_schedule_vehicle', {
        p_schedule_id: swapModalSchedule.id,
        p_new_vehicle_listing_id: swapTargetVehicleId,
        p_scope: swapScope,
      });
      if (error) throw error;
      const res = (data || {}) as { swapped_count?: number; new_vehicle_title?: string };
      const cnt = Number(res.swapped_count || 1);
      emitNotice(
        'success',
        `Swapped ${cnt} departure${cnt === 1 ? '' : 's'} onto ${res.new_vehicle_title || 'replacement vehicle'}.`
      );
      setSwapModalSchedule(null);
      setSwapTargetVehicleId('');
      await loadBusOperations();
    } catch (err) {
      emitNotice('error', err instanceof Error ? err.message : 'Unable to swap vehicle.');
    } finally {
      setIsSwappingVehicle(false);
    }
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

  const markRouteTouched = useCallback((field: string) => {
    setTouchedRouteFields((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }, []);

  // Build normalized draft key so initial open NEVER shows "Unsaved edits"
  const routeFormDraftKey = useMemo(
    () =>
      JSON.stringify({
        editingRouteId: editingRouteId || 'new',
        route_name: routeForm.route_name.trim(),
        origin_city: routeForm.origin_city.trim(),
        destination_city: routeForm.destination_city.trim(),
        seatConfigMode,
        seat_pricing_mode: routeForm.seat_pricing_mode,
        seat_matrix_rows: routeForm.seat_matrix_rows,
        seat_matrix_cols: routeForm.seat_matrix_cols,
        seat_matrix_json: routeForm.seat_matrix_json,
        total_seats: String(routeForm.total_seats).trim(),
        base_fare_inr: String(routeForm.base_fare_inr).trim(),
        duration_hours: String(routeForm.duration_hours).trim(),
        duration_mins: String(routeForm.duration_mins).trim(),
        boarding_points: routeForm.boarding_points,
        dropping_points: routeForm.dropping_points,
        waypoints: routeForm.waypoints,
        default_departure_times: routeForm.default_departure_times,
        default_operating_weekdays: routeForm.default_operating_weekdays,
        default_turnaround_mins: String(routeForm.default_turnaround_mins).trim(),
        reporting_time_mins: String(routeForm.reporting_time_mins).trim(),
        origin_stand_id: routeForm.origin_stand_id,
        origin_counter_listing_id: routeForm.origin_counter_listing_id,
        allow_origin_counter_staff_ops: routeForm.allow_origin_counter_staff_ops,
        counter_commission_type: routeForm.counter_commission_type,
        counter_commission_value: routeForm.counter_commission_value,
        autoCreateReturnLeg,
        is_active: routeForm.is_active,
      }),
    [editingRouteId, routeForm, seatConfigMode, autoCreateReturnLeg]
  );

  useEffect(() => {
    if (!isRouteModalOpen) {
      routeNeedsSnapshotRef.current = false;
      if (routeFormSnapshot !== '') setRouteFormSnapshot('');
      return;
    }
    if (routeNeedsSnapshotRef.current) {
      routeNeedsSnapshotRef.current = false;
      const frame = window.requestAnimationFrame(() => {
        setRouteFormSnapshot(routeFormDraftKey);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (routeFormSnapshot === '') {
      setRouteFormSnapshot(routeFormDraftKey);
    }
  }, [isRouteModalOpen, routeFormSnapshot, routeFormDraftKey]);

  const isRouteFormDirty =
    isRouteModalOpen &&
    routeFormSnapshot !== '' &&
    routeFormDraftKey !== routeFormSnapshot;

  // Dynamic searchable city/stop options (ALWAYS includes current origin/dest so saved custom routes never appear blank)
  const buildStopSelectOptions = useCallback(
    (currentVal: string): CustomSelectOption[] => {
      const seen = new Set<string>();
      const out: CustomSelectOption[] = [];
      const add = (val: string, desc?: string) => {
        const clean = val.trim();
        if (!clean) return;
        const key = clean.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ value: clean, label: clean, description: desc });
      };
      if (currentVal.trim()) add(currentVal.trim(), 'Current route stop');
      for (const h of hubs || []) {
        add(h.name, h.state || 'Configured hub');
      }
      for (const preset of REGIONAL_STOP_PRESETS) {
        add(preset);
      }
      out.push({
        value: CUSTOM_STOP_VALUE,
        label: '+ Custom city / stop…',
        description: 'Enter any stand, junction, station, or town',
      });
      return out;
    },
    [hubs]
  );

  const originSelectOptions = useMemo(
    () => buildStopSelectOptions(routeForm.origin_city),
    [buildStopSelectOptions, routeForm.origin_city]
  );
  const destSelectOptions = useMemo(
    () => buildStopSelectOptions(routeForm.destination_city),
    [buildStopSelectOptions, routeForm.destination_city]
  );

  // Match Origin against configured active hub to decide LocalityTreeSelect vs custom landmark chip adder
  const isOriginConfiguredHub = useMemo(() => {
    const o = routeForm.origin_city.trim().toLowerCase();
    if (!o || !hubLocalities || hubLocalities.length === 0) return false;
    const activeName = (activeHub?.name || '').toLowerCase();
    if (activeName && (o.includes(activeName.split(' ')[0]) || activeName.includes(o))) {
      return true;
    }
    return o.includes('lamka') || o.includes('churachandpur');
  }, [routeForm.origin_city, activeHub?.name, hubLocalities]);

  const routeValidation = useMemo(
    () =>
      validateRouteForm({
        routeName: routeForm.route_name,
        originCity: routeForm.origin_city,
        destinationCity: routeForm.destination_city,
        baseFareInr: routeForm.base_fare_inr,
        durationHours: routeForm.duration_hours,
        durationMins: routeForm.duration_mins,
        waypoints: routeForm.waypoints,
        seatConfigMode,
        pricingMode: routeForm.seat_pricing_mode,
        seatCells: routeForm.seat_matrix_json,
        totalSeats: routeForm.total_seats,
        hasSeatBuilderAccess: effectiveSeatBuilderEnabled,
      }),
    [routeForm, seatConfigMode, effectiveSeatBuilderEnabled]
  );

  const routeMatrixDupes = useMemo(
    () => findDuplicateSeatLabels(routeForm.seat_matrix_json),
    [routeForm.seat_matrix_json]
  );

  const showRouteFieldError = useCallback(
    (step: RouteModalStepId, field: string): string | null => {
      if (
        submitAllRouteAttempted ||
        attemptedRouteSteps[step] ||
        touchedRouteFields[field]
      ) {
        return routeValidation.fieldErrors[field] || null;
      }
      return null;
    },
    [
      submitAllRouteAttempted,
      attemptedRouteSteps,
      touchedRouteFields,
      routeValidation.fieldErrors,
    ]
  );

  const scrollToFirstRouteError = useCallback(() => {
    window.setTimeout(() => {
      const container = routeModalBodyRef.current;
      if (!container) return;
      const errEl = container.querySelector('[data-field-error="true"]') as HTMLElement | null;
      if (errEl) {
        errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        container.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 60);
  }, []);

  const handleNextRouteStep = useCallback(() => {
    const order: RouteModalStepId[] = ['route', 'stops', 'seats'];
    const idx = order.indexOf(routeModalStep);
    const errs = routeValidation.stepErrors[routeModalStep];
    if (errs.length > 0) {
      setAttemptedRouteSteps((prev) => ({ ...prev, [routeModalStep]: true }));
      toast.error(errs[0]);
      scrollToFirstRouteError();
      return;
    }
    if (idx >= 0 && idx < order.length - 1) {
      setRouteModalStep(order[idx + 1]);
      routeModalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [routeModalStep, routeValidation.stepErrors, scrollToFirstRouteError]);

  const handlePrevRouteStep = useCallback(() => {
    const order: RouteModalStepId[] = ['route', 'stops', 'seats'];
    const idx = order.indexOf(routeModalStep);
    if (idx > 0) {
      setRouteModalStep(order[idx - 1]);
      routeModalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [routeModalStep]);

  const handleRouteSubmitAttempt = useCallback(() => {
    setSubmitAllRouteAttempted(true);
    setAttemptedRouteSteps({ route: true, stops: true, seats: true });
    if (routeValidation.firstInvalidStep) {
      setRouteModalStep(routeValidation.firstInvalidStep);
      toast.error(routeValidation.allErrors[0] || 'Please fix highlighted fields.');
      scrollToFirstRouteError();
    }
  }, [routeValidation.firstInvalidStep, routeValidation.allErrors, scrollToFirstRouteError]);

  const handleRequestCloseRouteModal = async () => {
    if (isSavingRoute) return;
    if (isRouteFormDirty) {
      const ok = await confirm({
        title: 'Discard unsaved route changes?',
        description: 'Closing now will discard your unsaved edits on this route.',
        confirmLabel: 'Discard Changes',
        cancelLabel: 'Keep Editing',
        variant: 'danger',
      });
      if (!ok) return;
    }
    setIsRouteModalOpen(false);
    setRouteFormSnapshot('');
  };

  const handleSwapOriginDest = () => {
    setRouteForm((prev) => {
      const nextOrigin = prev.destination_city;
      const nextDest = prev.origin_city;
      const autoTitle =
        !editingRouteId && nextOrigin && nextDest
          ? `${nextOrigin} → ${nextDest}`
          : prev.route_name;
      return {
        ...prev,
        origin_city: nextOrigin,
        destination_city: nextDest,
        route_name: autoTitle,
      };
    });
  };

  const handleApplyRouteBaseFareToSeats = () => {
    const fare = Math.max(0, Math.round(Number(routeForm.base_fare_inr || 0)));
    setRouteForm((prev) => ({
      ...prev,
      seat_matrix_json: prev.seat_matrix_json.map((c) =>
        c.cell_type === 'seat' ? { ...c, price_inr: fare } : c
      ),
    }));
    toast.success(`Applied ₹${fare} to all passenger seats.`);
  };

  const handleAddWaypoint = () => {
    const cleanName = newWaypointName.trim();
    if (!cleanName) {
      toast.error('Enter a stop name for the waypoint.');
      return;
    }
    if (
      routeForm.waypoints.some(
        (w) => w.stop_name.trim().toLowerCase() === cleanName.toLowerCase()
      )
    ) {
      toast.error('That waypoint stop is already in the list.');
      return;
    }
    const offset = Math.max(0, Math.round(Number(newWaypointOffset || 0)));
    const segRaw = newWaypointFare.trim();
    const baseFare = Math.max(0, Math.round(Number(routeForm.base_fare_inr || 0)));
    const parsedVal = segRaw ? Number(segRaw) : null;
    const isRelative = parsedVal !== null && Number.isFinite(parsedVal);
    const segFare = isRelative ? Math.max(0, Math.round(parsedVal)) : null;
    setRouteForm((prev) => ({
      ...prev,
      waypoints: [
        ...prev.waypoints,
        {
          stop_name: cleanName,
          offset_mins: offset,
          boarding_allowed: true,
          dropping_allowed: true,
          fare_mode: 'relative_delta',
          fare_delta_inr: segFare !== null ? segFare - baseFare : 0,
          segment_fare_from_origin_inr: segFare !== null ? segFare : baseFare,
        },
      ],
    }));
    setNewWaypointName('');
    setNewWaypointOffset(String(offset + 30));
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
      toast.error(
        isOriginConfiguredHub
          ? `Select a ${routeForm.origin_city} locality for the boarding point.`
          : 'Enter a boarding point / counter name.'
      );
      return;
    }
    const matchedLoc = isOriginConfiguredHub
      ? (hubLocalities || []).find(
          (l) =>
            l.display_name.toLowerCase() === cleanName.toLowerCase() ||
            l.slug.toLowerCase() === cleanName.toLowerCase()
        )
      : undefined;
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

  const handleAddDroppingPoint = () => {
    const cleanName = newDroppingName.trim();
    if (!cleanName) {
      toast.error('Enter a dropping point / counter name.');
      return;
    }
    if (
      routeForm.dropping_points.some(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase()
      )
    ) {
      toast.info('That dropping point is already added.');
      return;
    }
    setRouteForm((prev) => ({
      ...prev,
      dropping_points: [
        ...prev.dropping_points,
        {
          name: cleanName,
          landmark: newDroppingLandmark.trim() || undefined,
        },
      ],
    }));
    setNewDroppingName('');
    setNewDroppingLandmark('');
  };

  const editingRouteRecord = useMemo(
    () => (editingRouteId ? routes.find((r) => r.id === editingRouteId) || null : null),
    [editingRouteId, routes]
  );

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
    if (routeValidation.allErrors.length > 0) {
      handleRouteSubmitAttempt();
      return;
    }
    setIsSavingRoute(true);
    try {
      const effectivePricingMode: SeatPricingMode =
        !effectiveSeatBuilderEnabled || seatConfigMode === 'per_person'
          ? 'per_person'
          : 'per_seat';
      const vehicleActiveSeats =
        parentVehicle?.seat_matrix_json && parentVehicle.seat_matrix_json.length > 0
          ? parentVehicle.seat_matrix_json.filter((c) => c.cell_type === 'seat').length
          : 0;
      const activeSeatsFromMatrix =
        effectivePricingMode === 'per_seat' && vehicleActiveSeats > 0
          ? vehicleActiveSeats
          : effectivePricingMode === 'per_seat' && routeForm.seat_matrix_json.length > 0
            ? routeForm.seat_matrix_json.filter((c) => c.cell_type === 'seat').length
            : 0;
      const computedTotalSeats =
        activeSeatsFromMatrix > 0
          ? activeSeatsFromMatrix
          : Math.max(1, Math.min(80, Number(routeForm.total_seats || 32)));
      const computedDurationMins = Math.max(
        15,
        Math.round(
          Number(routeForm.duration_hours || 0) * 60 +
            Number(routeForm.duration_mins || 0)
        )
      );

      const resolvedHubId = isRealHubUuid(hubId)
        ? hubId
        : isRealHubUuid(activeHub?.id)
          ? activeHub!.id
          : null;

      // Inherit parent vehicle features & category cleanly (single source of truth)
      const inheritedAmenities =
        parentVehicle && parentVehicle.features.length > 0
          ? parentVehicle.features
          : routeForm.amenities;
      const resolvedCategory: BusVehicleCategory = parentVehicle?.vehicle_category
        ? mapVehicleCategoryToBusCategory(parentVehicle.vehicle_category)
        : routeForm.vehicle_category;

      const basePayload = {
        listing_id: listingId || null,
        vehicle_listing_id: vehicleListingId || null,
        hub_id: resolvedHubId,
        route_name: routeForm.route_name.trim(),
        origin_city: routeForm.origin_city.trim(),
        destination_city: routeForm.destination_city.trim(),
        vehicle_category: resolvedCategory,
        seat_layout:
          effectivePricingMode === 'per_person'
            ? 'counter_quota'
            : routeForm.seat_layout,
        total_seats: computedTotalSeats,
        base_fare_inr: Math.max(0, Number(routeForm.base_fare_inr || 0)),
        estimated_duration_mins: computedDurationMins,
        boarding_points: routeForm.boarding_points,
        dropping_points: routeForm.dropping_points,
        amenities: inheritedAmenities,
        is_active: routeForm.is_active,
        updated_at: new Date().toISOString(),
      };

      const effectiveBaseFare = Math.max(0, Number(routeForm.base_fare_inr || 0));
      const cleanWaypoints = routeForm.waypoints
        .filter((w) => w.stop_name.trim().length > 0)
        .map((w) => {
          const resolvedSeg = resolveWaypointFareInr(w, effectiveBaseFare);
          return {
            ...w,
            segment_fare_from_origin_inr: resolvedSeg,
          };
        });
      const fullPayload: Record<string, unknown> = {
        ...basePayload,
        waypoints: cleanWaypoints,
        ...(!editingRouteId
          ? {
              default_departure_times: ['06:30'],
              default_operating_weekdays: [1, 2, 3, 4, 5, 6],
              default_turnaround_mins: 120,
            }
          : {}),
        reporting_time_mins: Math.max(
          0,
          Math.min(180, Math.round(Number(routeForm.reporting_time_mins || 30)))
        ),
        origin_stand_id: routeForm.origin_stand_id || null,
        origin_counter_listing_id: routeForm.origin_counter_listing_id || null,
        origin_counter_link_status: routeForm.origin_counter_listing_id
          ? 'confirmed_by_counter'
          : 'not_required',
        allow_origin_counter_staff_ops: routeForm.origin_counter_listing_id
          ? routeForm.allow_origin_counter_staff_ops
          : false,
        counter_commission_type:
          routeForm.origin_counter_listing_id && routeForm.counter_commission_type
            ? routeForm.counter_commission_type
            : null,
        counter_commission_value:
          routeForm.origin_counter_listing_id && routeForm.counter_commission_type
            ? Math.max(0, Number(routeForm.counter_commission_value) || 0)
            : 0,
        custom_pickup_enabled: Boolean(routeForm.custom_pickup_enabled),
        custom_pickup_fee_inr: Math.max(0, Number(routeForm.custom_pickup_fee_inr || 0)),
        custom_pickup_fee_mode: routeForm.custom_pickup_fee_mode,
        custom_pickup_radius_km:
          routeForm.custom_pickup_radius_km.trim() && Number(routeForm.custom_pickup_radius_km) > 0
            ? Number(routeForm.custom_pickup_radius_km)
            : null,
        custom_pickup_area_note: routeForm.custom_pickup_area_note.trim() || null,
        custom_dropoff_enabled: Boolean(routeForm.custom_dropoff_enabled),
        custom_dropoff_fee_inr: Math.max(0, Number(routeForm.custom_dropoff_fee_inr || 0)),
        custom_dropoff_fee_mode: routeForm.custom_dropoff_fee_mode,
        custom_dropoff_radius_km:
          routeForm.custom_dropoff_radius_km.trim() && Number(routeForm.custom_dropoff_radius_km) > 0
            ? Number(routeForm.custom_dropoff_radius_km)
            : null,
        custom_dropoff_area_note: routeForm.custom_dropoff_area_note.trim() || null,
        owner_id: parentVehicle?.owner_id || null,
        tier_fares_json: routeForm.tier_fares_json || {},
        min_segment_fare_inr: Math.max(0, Number(routeForm.min_segment_fare_inr || 0)),
        stop_pair_fares_json: routeForm.stop_pair_fares_json || {},
        allow_segment_seat_reuse: Boolean(routeForm.allow_segment_seat_reuse),
        origin_lat: routeForm.origin_lat,
        origin_lng: routeForm.origin_lng,
        destination_lat: routeForm.destination_lat,
        destination_lng: routeForm.destination_lng,
        route_polyline: routeForm.route_polyline,
        route_distance_km: routeForm.route_distance_km,
        seat_pricing_mode: effectivePricingMode,
        seat_matrix_rows: Math.max(1, Math.min(20, routeForm.seat_matrix_rows || 8)),
        seat_matrix_cols: Math.max(1, Math.min(8, routeForm.seat_matrix_cols || 5)),
        seat_matrix_json:
          effectivePricingMode === 'per_seat' ? routeForm.seat_matrix_json : [],
      };

      let savedRouteId: string | null = editingRouteId;
      const attemptWrite = async (payloadToSend: Record<string, unknown>) => {
        if (editingRouteId) {
          return guardWrite(
            supabase
              .from('bus_routes')
              .update(payloadToSend)
              .eq('id', editingRouteId)
              .select('id'),
            'Bus routes'
          );
        }
        return supabase.from('bus_routes').insert(payloadToSend).select('id').single();
      };

      let { data: savedRow, error } = await attemptWrite(fullPayload);
      if (
        error &&
        /seat_pricing_mode|seat_matrix_rows|seat_matrix_cols|seat_matrix_json/i.test(
          error.message || ''
        )
      ) {
        const retry = await attemptWrite(basePayload);
        savedRow = retry.data;
        error = retry.error;
      }
      if (error) throw error;

      if (!editingRouteId && savedRow && !Array.isArray(savedRow) && (savedRow as { id?: string }).id) {
        savedRouteId = String((savedRow as { id: string }).id);
      }

      // Ensure M:N assignment link exists for this vehicle
      if (vehicleListingId && savedRouteId && parentVehicle?.owner_id) {
        try {
          await supabase.from('vehicle_route_assignments').upsert(
            {
              vehicle_listing_id: vehicleListingId,
              route_id: savedRouteId,
              owner_id: parentVehicle.owner_id,
              is_active: true,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'vehicle_listing_id,route_id' }
          );
        } catch {
          // Non-blocking if M:N already synced
        }
      }

      // Optional auto-create reverse return leg for new routes
      if (!editingRouteId && autoCreateReturnLeg && savedRouteId) {
        const reversedWaypoints = buildReverseRouteWaypoints(
          cleanWaypoints,
          computedDurationMins,
          basePayload.base_fare_inr
        );
        const returnPayload = {
          ...fullPayload,
          route_name: `${basePayload.destination_city} → ${basePayload.origin_city} (Return)`,
          origin_city: basePayload.destination_city,
          destination_city: basePayload.origin_city,
          boarding_points:
            basePayload.dropping_points.length > 0
              ? basePayload.dropping_points
              : [{ name: basePayload.destination_city }],
          dropping_points:
            basePayload.boarding_points.length > 0
              ? basePayload.boarding_points
              : [{ name: basePayload.origin_city }],
          waypoints: reversedWaypoints,
          supports_reverse_leg: true,
          return_route_id: savedRouteId,
        };
        const { data: revInserted } = await supabase
          .from('bus_routes')
          .insert(returnPayload)
          .select('id')
          .single();
        if (revInserted?.id) {
          await supabase
            .from('bus_routes')
            .update({ supports_reverse_leg: true, return_route_id: revInserted.id })
            .eq('id', savedRouteId);
        }
      }

      emitNotice(
        'success',
        editingRouteId
          ? 'Scheduled route updated.'
          : autoCreateReturnLeg
            ? 'Scheduled route and return leg created.'
            : 'Scheduled route created.'
      );
      setIsRouteModalOpen(false);
      setRouteFormSnapshot('');
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to save scheduled route.'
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

  const handleArchiveRoute = async (route: BusRouteRecord) => {
    const ok = await confirm({
      title: 'Archive Route?',
      description: `Move "${route.route_name}" to Archive & History? All past trips, revenue totals, and ticket stubs remain safely preserved and you can restore this route anytime.`,
      confirmLabel: 'Archive Route',
      variant: 'warning',
    });
    if (!ok) return;
    try {
      const { error } = await supabase.rpc('set_bus_route_archive_state', {
        p_route_id: route.id,
        p_archive: true,
        p_include_return: false,
      });
      if (error) throw error;
      emitNotice('success', `Archived "${route.route_name}" with full history preserved.`);
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to archive route.'
      );
    }
  };

  const handleRestoreRoute = async (route: BusRouteRecord) => {
    setRestoringRouteId(route.id);
    try {
      const { error } = await supabase.rpc('set_bus_route_archive_state', {
        p_route_id: route.id,
        p_archive: false,
        p_include_return: false,
      });
      if (error) throw error;
      emitNotice('success', `Restored "${route.route_name}".`);
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to restore route.'
      );
    } finally {
      setRestoringRouteId(null);
    }
  };

  const openPublishModal = (
    mode: PublishDepartureMode = 'single',
    preselectedRoute?: BusRouteRecord,
    initialStartDate?: string,
    initialRangePreset?: '7' | '14' | '30' | 'custom'
  ) => {
    const rt = preselectedRoute || routes[0];
    setPublishModalState({
      open: true,
      mode,
      routeId: rt?.id,
      initialStartDate,
      initialRangePreset,
    });
  };

  const handleSeriesAction = async (
    schedule: BusScheduleRecord,
    scope: 'single' | 'future_series',
    action: 'cancel' | 'shift_buffer' | 'swap_crew',
    patch: Record<string, unknown> = {}
  ) => {
    if (action === 'cancel') {
      const ok = await confirm({
        title:
          scope === 'future_series'
            ? 'Cancel this & future departures in series?'
            : 'Cancel this departure?',
        description:
          'Departures with confirmed bookings or past departures are automatically preserved and skipped.',
        confirmLabel: 'Cancel Departures',
        variant: 'danger',
      });
      if (!ok) return;
    }
    try {
      const { data, error } = await supabase.rpc('manage_schedule_series', {
        p_schedule_id: schedule.id,
        p_scope: scope,
        p_action: action,
        p_patch: patch,
      });
      if (error) throw error;
      const r = (data || {}) as {
        affected_count?: number;
        skipped_active_bookings?: number;
        skipped_past?: number;
      };
      const affected = Number(r.affected_count ?? 0);
      const skipBook = Number(r.skipped_active_bookings ?? 0);
      emitNotice(
        'success',
        `${action === 'cancel' ? 'Cancelled' : 'Updated'} ${affected} ${
          affected === 1 ? 'departure' : 'departures'
        }${skipBook > 0 ? ` (${skipBook} with active bookings skipped)` : ''}.`
      );
      await loadBusOperations();
    } catch (err) {
      emitNotice(
        'error',
        err instanceof Error ? err.message : 'Failed to update schedule series.'
      );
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

  const activeScheduleIds = useMemo(
    () => new Set(schedules.map((s) => s.id)),
    [schedules]
  );

  const archivedScheduleIds = useMemo(
    () => new Set(archivedSchedules.map((s) => s.id)),
    [archivedSchedules]
  );

  const activeTickets = useMemo(() => {
    return tickets.filter((t) => {
      if (t.schedule_id && archivedScheduleIds.has(t.schedule_id)) return false;
      if (t.schedule_id && activeScheduleIds.has(t.schedule_id)) return true;
      const td = t.travel_date || t.travel_date_snapshot || '';
      if (td && td < todayYmd) return false;
      return true;
    });
  }, [tickets, activeScheduleIds, archivedScheduleIds, todayYmd]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    const base =
      selectedDateFilter === 'all'
        ? activeTickets
        : activeTickets.filter(
            (t) => (t.travel_date || t.travel_date_snapshot || '') === selectedDateFilter
          );
    if (!q) return base;
    return base.filter(
      (t) =>
        t.booking_code.toLowerCase().includes(q) ||
        t.passenger_name.toLowerCase().includes(q) ||
        t.passenger_phone.toLowerCase().includes(q) ||
        t.seat_numbers.join(',').toLowerCase().includes(q)
    );
  }, [activeTickets, selectedDateFilter, ticketSearch]);

  const corridorGroups = useMemo(() => {
    const seen = new Set<string>();
    const routeMap = new Map(routes.map((r) => [r.id, r]));
    const groups: Array<{
      key: string;
      outbound: BusRouteRecord;
      returnLeg: BusRouteRecord | null;
    }> = [];
    for (const rt of routes) {
      if (seen.has(rt.id)) continue;
      const partner = rt.return_route_id ? routeMap.get(rt.return_route_id) || null : null;
      if (partner && !seen.has(partner.id)) {
        const isCurrentReturn =
          /\(return\)/i.test(rt.route_name) && !/\(return\)/i.test(partner.route_name);
        const out = isCurrentReturn ? partner : rt;
        const ret = isCurrentReturn ? rt : partner;
        seen.add(out.id);
        seen.add(ret.id);
        groups.push({ key: out.id, outbound: out, returnLeg: ret });
      } else {
        seen.add(rt.id);
        groups.push({ key: rt.id, outbound: rt, returnLeg: null });
      }
    }
    return groups;
  }, [routes]);

  const returnRouteIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const g of corridorGroups) {
      if (g.returnLeg) ids.add(g.returnLeg.id);
    }
    return ids;
  }, [corridorGroups]);

  const isReturnSchedule = useCallback(
    (sc: BusScheduleRecord): boolean => {
      if (returnRouteIdSet.has(sc.route_id)) return true;
      return /\(return\)/i.test(sc.route?.route_name || '');
    },
    [returnRouteIdSet]
  );

  const ticketsByScheduleId = useMemo(() => {
    const map = new Map<string, BusTicketBookingRecord[]>();
    for (const t of tickets) {
      if (!t.schedule_id) continue;
      const arr = map.get(t.schedule_id) || [];
      arr.push(t);
      map.set(t.schedule_id, arr);
    }
    return map;
  }, [tickets]);

  const departureCounts = useMemo(() => {
    let outbound = 0;
    let returnCnt = 0;
    let withBookings = 0;
    for (const sc of schedules) {
      if (isReturnSchedule(sc)) returnCnt += 1;
      else outbound += 1;
      const booked = Math.max(
        Number(sc.booked_seats_count || 0),
        (ticketsByScheduleId.get(sc.id) || []).filter(
          (t) => t.status !== 'cancelled' && t.status !== 'no_show'
        ).length
      );
      if (booked > 0) withBookings += 1;
    }
    return {
      all: schedules.length,
      outbound,
      return: returnCnt,
      withBookings,
    };
  }, [schedules, isReturnSchedule, ticketsByScheduleId]);

  const baseDirectionSchedules = useMemo(() => {
    if (departureFilter === 'outbound') {
      return schedules.filter((sc) => !isReturnSchedule(sc));
    }
    if (departureFilter === 'return') {
      return schedules.filter((sc) => isReturnSchedule(sc));
    }
    if (departureFilter === 'with_bookings') {
      return schedules.filter((sc) => {
        const booked = Math.max(
          Number(sc.booked_seats_count || 0),
          (ticketsByScheduleId.get(sc.id) || []).filter(
            (t) => t.status !== 'cancelled' && t.status !== 'no_show'
          ).length
        );
        return booked > 0;
      });
    }
    return schedules;
  }, [schedules, departureFilter, isReturnSchedule, ticketsByScheduleId]);

  const daywiseOptions = useMemo(() => {
    const map = new Map<string, { ymd: string; count: number; hasBookings: boolean }>();
    for (const sc of baseDirectionSchedules) {
      const ymd = String(sc.travel_date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
      const booked = Math.max(
        Number(sc.booked_seats_count || 0),
        (ticketsByScheduleId.get(sc.id) || []).filter(
          (t) => t.status !== 'cancelled' && t.status !== 'no_show'
        ).length
      );
      const prev = map.get(ymd);
      if (prev) {
        prev.count += 1;
        prev.hasBookings = prev.hasBookings || booked > 0;
      } else {
        map.set(ymd, { ymd, count: 1, hasBookings: booked > 0 });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.ymd.localeCompare(b.ymd));
  }, [baseDirectionSchedules, ticketsByScheduleId]);

  const visibleSchedules = useMemo(() => {
    if (selectedDateFilter === 'all') return baseDirectionSchedules;
    return baseDirectionSchedules.filter(
      (sc) => String(sc.travel_date || '').slice(0, 10) === selectedDateFilter
    );
  }, [baseDirectionSchedules, selectedDateFilter]);

  const jumpToTicketsView = useCallback((initialQuery?: string) => {
    if (initialQuery !== undefined) {
      setTicketSearch(initialQuery);
    }
    setDepartureFilter('tickets');
    if (departuresSectionRef.current) {
      departuresSectionRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }
  }, []);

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
      {/* Header Action Strip — slim 1-row toolbar when embedded inside Vehicle Mini Workspace */}
      {compactHeader ? (
        <div
          data-testid="routes-ops-header"
          className="flex flex-wrap items-center justify-between gap-2 min-w-0"
        >
          <p className="text-xs font-bold text-[var(--ps-text-muted)] tabular-nums">
            <span className="text-[var(--ps-text)] font-extrabold">
              {corridorGroups.length} {corridorGroups.length === 1 ? 'corridor' : 'corridors'}
            </span>
            {' · '}
            {schedules.length} upcoming
          </p>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {!isStaffMode && (
              <button
                type="button"
                disabled={isRouteCapReached}
                onClick={() => openRouteModal()}
                data-testid="bus-add-route-btn"
                className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Route</span>
              </button>
            )}
            {!isStaffMode && vehicleListingId && (
              <button
                type="button"
                onClick={() => setAssignModalOpen(true)}
                data-testid="bus-assign-route-btn"
                className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 cursor-pointer whitespace-nowrap"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Assign</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setArchiveModalOpen(true)}
              data-testid="open-archive-history-btn"
              className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 cursor-pointer whitespace-nowrap"
            >
              <Archive className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
              <span>Archive ({archivedSchedules.length + archivedRoutes.length})</span>
            </button>
          </div>
        </div>
      ) : (
      <div
        data-testid="routes-ops-header"
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]">
            <Bus className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
              Routes &amp; Counter Operations
            </h3>
            <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
              {corridorGroups.length} {corridorGroups.length === 1 ? 'corridor' : 'corridors'} ·{' '}
              {schedules.length} upcoming ·{' '}
              <button
                type="button"
                onClick={() => jumpToTicketsView('')}
                data-testid="header-tickets-jump-btn"
                className="font-bold text-[var(--ps-accent)] underline decoration-[var(--ps-accent)]/40 underline-offset-2 hover:opacity-80 cursor-pointer"
              >
                {activeTickets.length} {activeTickets.length === 1 ? 'ticket' : 'tickets'}
              </button>
              {!effectiveFleetEnabled ? (
                <>
                  {' '}·{' '}
                  <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700 dark:text-amber-300">
                    <Lock className="h-3 w-3" /> Locked
                  </span>
                </>
              ) : resolvedFleetLimit !== null ? (
                <>
                  {' '}·{' '}
                  <span
                    data-testid="bus-routes-quota-pill"
                    className="font-semibold text-[var(--ps-text)]"
                  >
                    {routes.length}/{resolvedFleetLimit} legs
                  </span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setArchiveModalOpen(true)}
            data-testid="open-archive-history-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 cursor-pointer whitespace-nowrap"
          >
            <Archive className="h-3.5 w-3.5 shrink-0 text-[var(--ps-text-muted)]" />
            <span>Archive &amp; History ({archivedSchedules.length + archivedRoutes.length})</span>
          </button>
          {!isStaffMode && vehicleListingId && (
            <button
              type="button"
              onClick={() => setAssignModalOpen(true)}
              data-testid="bus-assign-route-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
              <span>Assign Existing</span>
            </button>
          )}
          {!isStaffMode && (
            <button
              type="button"
              disabled={isRouteCapReached}
              onClick={() => openRouteModal()}
              data-testid="bus-add-route-btn"
              className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-extrabold text-[var(--ps-accent-fg)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>New Route</span>
            </button>
          )}
          {!hideHeaderRefresh && (
            <button
              type="button"
              onClick={() => void loadBusOperations()}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 cursor-pointer"
              aria-label="Refresh routes and departures"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      )}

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

      {/* SECTION 1: CORRIDORS & ROUTES */}
      <section className="space-y-2.5">
        <h4
          data-testid="corridors-section-heading"
          className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] flex items-center gap-1.5"
        >
          <Route className="h-3.5 w-3.5" />
          <span>
            Corridors &amp; Routes ({corridorGroups.length} · {routes.length}{' '}
            {routes.length === 1 ? 'leg' : 'legs'})
          </span>
        </h4>

        {routes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-2">
            <p className="text-xs font-bold text-[var(--ps-text)]">
              No scheduled routes configured yet
            </p>
            <p className="text-[11px] text-[var(--ps-text-muted)] max-w-md mx-auto">
              Create your first route (e.g., Lamka → Imphal or Lamka → Aizawl), configure stops &amp; doorstep pickup options, and pick your seat layout.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {corridorGroups.map(({ key, outbound, returnLeg }) => {
              const selectedLegKey: 'outbound' | 'return' =
                returnLeg && corridorActiveLeg[key] === 'return' ? 'return' : 'outbound';
              const rt = selectedLegKey === 'return' && returnLeg ? returnLeg : outbound;
              const isViewingReturn = selectedLegKey === 'return' && Boolean(returnLeg);
              const parentVehSeats =
                parentVehicle?.seat_matrix_json && parentVehicle.seat_matrix_json.length > 0
                  ? parentVehicle.seat_matrix_json.filter((c) => c.cell_type === 'seat').length
                  : 0;
              const outboundSeatCount =
                parentVehSeats > 0 ? parentVehSeats : getEffectiveRouteSeatCount(outbound);
              const returnSeatCount = returnLeg
                ? parentVehSeats > 0
                  ? parentVehSeats
                  : getEffectiveRouteSeatCount(returnLeg)
                : outboundSeatCount;
              const hasSeatMismatch = Boolean(returnLeg && outboundSeatCount !== returnSeatCount);
              const activeSeatCount =
                parentVehSeats > 0 ? parentVehSeats : getEffectiveRouteSeatCount(rt);
              const seatModeShort = rt.seat_pricing_mode === 'per_person' ? 'Open' : '2D Map';
              const seatBadgeLabel = `${activeSeatCount} seats · ${seatModeShort}`;
              const pickupFee = Number(rt.custom_pickup_fee_inr || 0);
              const dropoffFee = Number(rt.custom_dropoff_fee_inr || 0);
              const corridorTitle = returnLeg
                ? `${outbound.origin_city} ↔ ${outbound.destination_city}`
                : rt.route_name;
              const orderedStops = buildOrderedRouteStops(rt);
              const publicVehicleId = rt.vehicle_listing_id || vehicleListingId || '';
              const durationText = formatDurationCompact(rt.estimated_duration_mins);
              const deleteLabel = returnLeg
                ? isViewingReturn
                  ? 'Delete Return Leg'
                  : 'Delete Outbound Leg'
                : 'Delete Route';

              return (
                <div
                  key={key}
                  data-testid={`corridor-route-card-${key}`}
                  className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-2.5 flex flex-col"
                >
                  {/* Merged Outbound | Return Switcher when paired */}
                  {returnLeg && (
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className="grid grid-cols-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5 flex-1 max-w-[260px]"
                        role="tablist"
                        aria-label={`Corridor direction for ${corridorTitle}`}
                      >
                        {(
                          [
                            { id: 'outbound', label: 'Outbound (→)' },
                            { id: 'return', label: 'Return (←)' },
                          ] as const
                        ).map((tab) => {
                          const active = selectedLegKey === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              data-testid={`corridor-leg-tab-${key}-${tab.id}`}
                              onClick={() =>
                                setCorridorActiveLeg((prev) => ({ ...prev, [key]: tab.id }))
                              }
                              className={`min-h-[34px] rounded-lg px-2 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
                                active
                                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))] shadow-xs'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              {tab.label}
                            </button>
                          );
                        })}
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                        <ArrowLeftRight className="h-2.5 w-2.5" />
                        Linked
                      </span>
                    </div>
                  )}

                  {/* Seat-Map Drift Alert Strip */}
                  {hasSeatMismatch && returnLeg && (
                    <div
                      data-testid={`corridor-seat-mismatch-${key}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold min-w-0 truncate">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          Seat count mismatch (Outbound {outboundSeatCount} · Return {returnSeatCount})
                        </span>
                      </span>
                      {!isStaffMode && (
                        <button
                          type="button"
                          onClick={() => void handleSyncReturnSeatMap(outbound)}
                          data-testid={`corridor-seat-sync-inline-${key}`}
                          className="inline-flex min-h-[28px] shrink-0 items-center rounded-lg bg-amber-500/20 px-2 text-[10px] font-extrabold text-amber-900 dark:text-amber-100 hover:bg-amber-500/30 cursor-pointer"
                        >
                          Sync →
                        </button>
                      )}
                    </div>
                  )}

                  {/* Title + Non-redundant Metadata Line + Badges */}
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-text)]">
                        {BUS_VEHICLE_CATEGORY_LABELS[rt.vehicle_category]}
                      </span>
                      {(rt.assigned_vehicle_count || 0) > 1 && (
                        <span
                          data-testid={`route-shared-badge-${rt.id}`}
                          className="rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/12 px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]"
                        >
                          Shared · {rt.assigned_vehicle_count} vehicles
                        </span>
                      )}
                      {rt.route_distance_km != null && rt.route_distance_km > 0 && (
                        <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                          {rt.route_distance_km.toFixed(0)} km
                        </span>
                      )}
                      {rt.custom_pickup_enabled && (
                        <span
                          data-testid={`route-pickup-badge-${rt.id}`}
                          className="rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-accent)]"
                        >
                          Home Pickup · {pickupFee > 0 ? `+₹${pickupFee}` : 'Free'}
                        </span>
                      )}
                      {rt.custom_dropoff_enabled && (
                        <span
                          data-testid={`route-dropoff-badge-${rt.id}`}
                          className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]"
                        >
                          Home Drop · {dropoffFee > 0 ? `+₹${dropoffFee}` : 'Free'}
                        </span>
                      )}
                    </div>
                    <h5 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {rt.route_name}
                    </h5>
                    <p
                      data-testid={`corridor-meta-line-${rt.id}`}
                      className="text-xs text-[var(--ps-text-muted)] tabular-nums"
                    >
                      {durationText} ·{' '}
                      <strong className="font-mono text-[var(--ps-text)]">
                        ₹{Number(rt.base_fare_inr || 0).toLocaleString('en-IN')}
                      </strong>
                      /{rt.seat_pricing_mode === 'per_person' ? 'person' : 'seat'} ·{' '}
                      <span
                        data-testid={`corridor-seat-badge-${rt.id}`}
                        className="font-semibold text-[var(--ps-text)]"
                      >
                        {seatBadgeLabel}
                      </span>
                    </p>
                  </div>

                  {/* v42n: Sleek Vertical Corridor Stop Timeline (0 dangling → arrows) */}
                  {orderedStops.length > 0 && (
                    <div
                      data-testid={`corridor-stop-timeline-${rt.id}`}
                      className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2.5 space-y-1.5"
                    >
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Route Stops
                        {Array.isArray(rt.waypoints) && rt.waypoints.length > 0
                          ? ` (${rt.waypoints.length} via)`
                          : ''}
                      </span>
                      <ol className="relative space-y-1.5 pl-4">
                        <span
                          aria-hidden="true"
                          className="absolute left-[4.5px] top-1.5 bottom-1.5 w-[1.5px] bg-[var(--ps-border)]"
                        />
                        {orderedStops.map((st, idx) => {
                          const isEndpoint = st.kind === 'origin' || st.kind === 'destination';
                          return (
                            <li
                              key={`${st.stop_name}-${idx}`}
                              className="relative flex items-baseline justify-between gap-2 text-[11px] leading-snug"
                            >
                              <span
                                aria-hidden="true"
                                className={`absolute rounded-full ${
                                  st.kind === 'origin'
                                    ? '-left-4 top-[4.5px] h-2.5 w-2.5 bg-[var(--ps-accent)] ring-2 ring-[var(--ps-bg)]'
                                    : st.kind === 'destination'
                                      ? '-left-4 top-[4.5px] h-2.5 w-2.5 bg-emerald-600 ring-2 ring-[var(--ps-bg)]'
                                      : '-left-[15px] top-[5.5px] h-2 w-2 bg-[var(--ps-surface)] border-[1.5px] border-[var(--ps-text-muted)]'
                                }`}
                              />
                              <span
                                className={`min-w-0 truncate ${
                                  isEndpoint
                                    ? 'font-extrabold text-[var(--ps-text)]'
                                    : 'font-semibold text-[var(--ps-text)]/90'
                                }`}
                              >
                                {st.stop_name}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                                {st.distance_km && st.kind === 'waypoint'
                                  ? `${st.distance_km.toFixed(0)} km · `
                                  : ''}
                                {st.offset_mins > 0 ? `+${st.offset_mins}m` : 'Start'}
                                {st.segment_fare_from_origin_inr && st.kind === 'waypoint'
                                  ? ` · ₹${Number(st.segment_fare_from_origin_inr).toLocaleString('en-IN')}`
                                  : ''}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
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

                  {/* v42n: Clean Action Bar (+ Publish | Edit | More ▾) */}
                  <div className="flex items-center gap-2 pt-0.5 mt-auto">
                    <button
                      type="button"
                      onClick={() => openPublishModal('single', rt)}
                      data-testid={`publish-departure-btn-${rt.id}`}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-theme-primary px-3 text-xs font-extrabold text-[hsl(var(--color-primary-foreground))] shadow-xs hover:opacity-95 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span>Publish</span>
                    </button>
                    {!isStaffMode && (
                      <button
                        type="button"
                        onClick={() => openRouteModal(rt)}
                        data-testid={`corridor-edit-btn-${rt.id}`}
                        aria-label={`Edit ${isViewingReturn ? 'return' : 'outbound'} leg`}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 transition-colors cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5 shrink-0" />
                        <span>Edit</span>
                      </button>
                    )}
                    <ActionMenuDropdown
                      triggerLabel="More"
                      testId={`corridor-more-menu-${rt.id}`}
                      items={(() => {
                        const seatsIdentical = Boolean(
                          returnLeg &&
                            outboundSeatCount === returnSeatCount &&
                            JSON.stringify(outbound.seat_matrix_json || []) ===
                              JSON.stringify(returnLeg.seat_matrix_json || [])
                        );
                        const routeHasHistory =
                          schedules.some((s) => s.route_id === rt.id) ||
                          archivedSchedules.some((s) => s.route_id === rt.id) ||
                          tickets.some((t) => t.route_id === rt.id);
                        return [
                          {
                            id: 'extend-return',
                            label: returnLeg
                              ? 'Extend Schedule (+Return)'
                              : 'Extend Schedule',
                            description: 'Extend upcoming departures cleanly from the last scheduled date',
                            icon: <CalendarDays className="h-3.5 w-3.5" />,
                            onClick: () =>
                              setExtendModalState({
                                route: outbound,
                                returnRoute: returnLeg,
                              }),
                          },
                          {
                            id: 'preview-on-map',
                            label: 'Preview on Map',
                            description: 'Open cached route path & stops on /explore',
                            icon: <MapPin className="h-3.5 w-3.5" />,
                            onClick: () => {
                              const params = new URLSearchParams({ showRoute: rt.id });
                              if (vehicleListingId) params.set('vehicle', vehicleListingId);
                              window.location.assign(`/explore?${params.toString()}`);
                            },
                          },
                          ...(!isStaffMode && vehicleListingId
                            ? [
                                {
                                  id: 'vehicle-overrides',
                                  label: 'Vehicle Overrides',
                                  description: 'Custom base/tier/seat fares & duration for this vehicle',
                                  icon: <Edit3 className="h-3.5 w-3.5" />,
                                  onClick: () => handleOpenOverrideModal(rt),
                                },
                              ]
                            : []),
                          {
                            id: 'quick-7d',
                            label: 'Quick Publish Next 7d',
                            description: 'Recurring schedule preset for next 7 days',
                            icon: <Plus className="h-3.5 w-3.5" />,
                            onClick: () => openPublishModal('bulk', rt, undefined, '7'),
                          },
                          ...(!isStaffMode
                            ? [
                                returnLeg
                                  ? !seatsIdentical
                                    ? {
                                        id: 'sync-seat-map',
                                        label: isViewingReturn
                                          ? 'Copy Seat Map ← Outbound'
                                          : 'Copy Seat Map → Return',
                                        icon: <RefreshCw className="h-3.5 w-3.5" />,
                                        onClick: () => void handleSyncReturnSeatMap(outbound),
                                      }
                                    : null
                                  : {
                                      id: 'create-return',
                                      label: 'Create Return Leg',
                                      icon: <ArrowLeftRight className="h-3.5 w-3.5" />,
                                      onClick: () => void handleCreateReturnLeg(rt),
                                    },
                                {
                                  id: 'doorstep',
                                  label: 'Doorstep Pickup & Drop',
                                  icon: <MapPin className="h-3.5 w-3.5" />,
                                  onClick: () => openRouteModal(rt, 'stops'),
                                },
                              ].filter(Boolean)
                            : []),
                          ...(publicVehicleId
                            ? [
                                {
                                  id: 'view-public',
                                  label: 'View Public Vehicle Page',
                                  icon: <ExternalLink className="h-3.5 w-3.5" />,
                                  href: `/vehicles/${publicVehicleId}`,
                                },
                              ]
                            : []),
                          ...(!isStaffMode
                            ? [
                                routeHasHistory
                                  ? {
                                      id: 'archive-route',
                                      label: 'Archive Route',
                                      icon: <Archive className="h-3.5 w-3.5" />,
                                      variant: 'danger' as const,
                                      onClick: () => void handleArchiveRoute(rt),
                                    }
                                  : {
                                      id: 'delete',
                                      label: deleteLabel,
                                      icon: <Trash2 className="h-3.5 w-3.5" />,
                                      variant: 'danger' as const,
                                      onClick: () => void handleDeleteRoute(rt),
                                    },
                              ]
                            : []),
                        ] as React.ComponentProps<typeof ActionMenuDropdown>['items'];
                      })()}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 2: COMPACT SCANNABLE UPCOMING DEPARTURES + TICKETS SWITCHER */}
      <section ref={departuresSectionRef} className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)] flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" />
            <span>Upcoming Departures ({schedules.length})</span>
          </h4>
        </div>

        {/* Sleek Filter Strip: All · Outbound · Return · With Bookings · Tickets */}
        <div
          data-testid="departures-filter-strip"
          role="tablist"
          aria-label="Filter upcoming departures or jump to tickets"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 min-w-0"
        >
          {(
            [
              { id: 'all', label: `All (${departureCounts.all})` },
              { id: 'outbound', label: `Outbound (${departureCounts.outbound})` },
              { id: 'return', label: `Return (${departureCounts.return})` },
              { id: 'with_bookings', label: `With Bookings (${departureCounts.withBookings})` },
              { id: 'tickets', label: `Tickets (${activeTickets.length})`, isTickets: true },
            ] as Array<{
              id: 'all' | 'outbound' | 'return' | 'with_bookings' | 'tickets';
              label: string;
              isTickets?: boolean;
            }>
          ).map((chip) => {
            const active = departureFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`departures-filter-${chip.id}`}
                onClick={() => {
                  setDepartureFilter(chip.id);
                  if (chip.id !== 'tickets') setSelectedDateFilter('all');
                }}
                className={`inline-flex min-h-[44px] sm:min-h-[38px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                    : chip.isTickets && activeTickets.length > 0
                      ? 'border border-[var(--ps-accent)]/45 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/15'
                      : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {chip.isTickets && <Ticket className="h-3.5 w-3.5 shrink-0" />}
                <span>{chip.label}</span>
              </button>
            );
          })}
        </div>

        {/* v42p: Horizontal Daywise Pill Selector */}
        {departureFilter !== 'tickets' && daywiseOptions.length > 0 && (
          <div
            data-testid="departures-daywise-pills"
            role="tablist"
            aria-label="Filter departures by date"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 min-w-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedDateFilter === 'all'}
              data-testid="daywise-pill-all"
              onClick={() => setSelectedDateFilter('all')}
              className={`inline-flex min-h-[40px] sm:min-h-[34px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                selectedDateFilter === 'all'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <span>All Days ({baseDirectionSchedules.length})</span>
            </button>
            {daywiseOptions.map((d) => {
              const active = selectedDateFilter === d.ymd;
              return (
                <button
                  key={d.ymd}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`daywise-pill-${d.ymd}`}
                  onClick={() => setSelectedDateFilter(d.ymd)}
                  className={`inline-flex min-h-[40px] sm:min-h-[34px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {d.hasBookings && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ps-accent)]"
                    />
                  )}
                  <span>
                    {formatHumanDepartureDate(d.ymd)} ({d.count})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {departureFilter === 'tickets' ? (
          <div data-testid="tickets-inline-drawer" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--ps-text)]">
                <KeyRound className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                <span>Booked Tickets &amp; 4-Digit Boarding OTP ({filteredTickets.length})</span>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ps-text-muted)]" />
                <input
                  type="search"
                  value={ticketSearch}
                  onChange={(e) => setTicketSearch(e.target.value)}
                  placeholder="Search PNR, passenger, seat…"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-8 pr-3 text-xs text-[var(--ps-text)]"
                />
              </div>
            </div>

            {filteredTickets.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 text-center text-xs text-[var(--ps-text-muted)]">
                {ticketSearch.trim()
                  ? 'No active tickets match your search.'
                  : 'No active upcoming tickets yet. Check Archive & History for past trip records.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredTickets.map((t) => {
                  const badge = getTicketStatusPill(t.status);
                  const canBoard = t.status === 'confirmed';
                  const matchedSch =
                    schedules.find((s) => s.id === t.schedule_id) ||
                    archivedSchedules.find((s) => s.id === t.schedule_id);
                  const matchedRt =
                    routes.find((r) => r.id === (t.route_id || matchedSch?.route_id)) ||
                    archivedRoutes.find((r) => r.id === (t.route_id || matchedSch?.route_id));
                  const dateIso = t.travel_date || t.travel_date_snapshot || matchedSch?.travel_date || '';
                  const humanDate = formatHumanDepartureDate(dateIso);
                  const depRaw = t.departure_time || t.departure_time_snapshot || matchedSch?.departure_time || '';
                  const originDestLabel =
                    t.origin_city && t.destination_city
                      ? `${t.origin_city} → ${t.destination_city}`
                      : matchedRt?.origin_city && matchedRt?.destination_city
                        ? `${matchedRt.origin_city} → ${matchedRt.destination_city}`
                        : t.route_name || t.route_name_snapshot || '';
                  const reportMins = Number(matchedRt?.reporting_time_mins ?? 0);
                  const reportTime =
                    depRaw && reportMins > 0
                      ? addMinutesToClock(dateIso, depRaw, -reportMins).label12h
                      : null;
                  return (
                    <div
                      key={t.id}
                      data-testid={`bus-manifest-row-${t.booking_code}`}
                      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1.5">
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
                            <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                              Counter Walk-In
                            </span>
                          )}
                        </div>
                        {(humanDate || depRaw || originDestLabel) && (
                          <p className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--ps-text)]">
                            {humanDate && <span>{humanDate}</span>}
                            {humanDate && depRaw && <span aria-hidden="true">·</span>}
                            {depRaw && <span>{formatClockTime12h(depRaw)}</span>}
                            {(humanDate || depRaw) && originDestLabel && <span aria-hidden="true">·</span>}
                            {originDestLabel && <span className="truncate max-w-[220px]">{originDestLabel}</span>}
                          </p>
                        )}
                        <p className="text-xs font-extrabold text-[var(--ps-text)]">
                          {t.passenger_name} · {t.passenger_phone}
                        </p>
                        <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                          Seats:{' '}
                          <strong className="font-mono text-[var(--ps-text)]">
                            {t.seat_numbers.join(', ')}
                          </strong>{' '}
                          · Boarding: {t.boarding_point} ·{' '}
                          <strong className="font-mono text-[var(--ps-text)]">
                            ₹{Number(t.total_fare_inr || 0).toLocaleString('en-IN')}
                          </strong>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setPrintStub({
                              ticketCode: t.booking_code,
                              boardingOtp: null,
                              routeName:
                                t.route_name ||
                                t.route_name_snapshot ||
                                matchedRt?.route_name ||
                                'Scheduled Departure',
                              originDest: originDestLabel || null,
                              vehicleTitle: t.operator_name || parentVehicle?.title || null,
                              vehicleRegNo:
                                t.vehicle_reg_no ||
                                t.vehicle_reg_no_snapshot ||
                                matchedSch?.vehicle_reg_no ||
                                parentVehicle?.vehicle_reg_no ||
                                null,
                              vehicleId:
                                t.vehicle_listing_id || matchedSch?.vehicle_listing_id || null,
                              travelDate: dateIso,
                              departureTime: depRaw ? formatClockTime12h(depRaw) : '',
                              reportingTime: reportTime || null,
                              passengerName: t.passenger_name || null,
                              seats: Array.isArray(t.seat_numbers) ? t.seat_numbers : [],
                              boardingPoint: t.boarding_point || null,
                              droppingPoint: t.dropping_point || null,
                              totalFareInr: Number(t.total_fare_inr || 0),
                              paidInr:
                                t.status === 'confirmed' || t.status === 'boarded'
                                  ? Number(t.total_fare_inr || 0)
                                  : 0,
                            });
                          }}
                          aria-label={`Print ticket stub for ${t.booking_code}`}
                          data-testid={`manifest-print-stub-${t.booking_code}`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5 shrink-0" />
                          <span>Print Stub</span>
                        </button>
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
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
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
                              ? `Boarded ${new Date(t.boarded_at).toLocaleString('en-IN', {
                                  day: 'numeric',
                                  month: 'short',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                  timeZone: 'Asia/Kolkata',
                                })}`
                              : badge.label}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : visibleSchedules.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 text-center text-xs text-[var(--ps-text-muted)]">
            {schedules.length === 0
              ? 'No upcoming departures scheduled yet. Click "+ Publish" on a route card above to list a departure.'
              : selectedDateFilter !== 'all'
                ? 'No departures match this date filter.'
                : departureFilter === 'with_bookings'
                  ? 'No upcoming departures have bookings yet.'
                  : `No ${departureFilter} departures scheduled yet.`}
          </div>
        ) : (
          <div
            data-testid="compact-departures-list"
            className="divide-y divide-[var(--ps-border)] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden"
          >
            {(selectedDateFilter === 'all' && !showAllDepartures
              ? visibleSchedules.slice(0, 6)
              : visibleSchedules
            ).map((sc) => {
              const isRet = isReturnSchedule(sc);
              const isExpanded = Boolean(expandedScheduleIds[sc.id]);
              const rowTickets = (ticketsByScheduleId.get(sc.id) || []).filter(
                (t) => t.status !== 'cancelled' && t.status !== 'no_show'
              );
              const bookedCount = Math.max(
                Number(sc.booked_seats_count || 0),
                rowTickets.reduce((sum, t) => sum + (t.seat_numbers.length || 1), 0)
              );
              const freeCount = sc.available_seats_count ?? Math.max(0, sc.total_seats - bookedCount - sc.blocked_seats.length);
              const humanDate = formatHumanDepartureDate(sc.travel_date);
              const dep12h = formatClockTime12h(sc.departure_time);
              const arr12h = sc.arrival_time ? formatClockTime12h(sc.arrival_time) : '';
              const dayOffset = computeScheduleArrivalDayOffset(sc);
              const isTodayOrActive =
                sc.travel_date === todayYmd ||
                sc.status === 'boarding' ||
                sc.status === 'departed';
              const canBroadcastStatus = ['scheduled', 'boarding', 'departed'].includes(sc.status);
              const showManualFutureBroadcast = Boolean(futureBroadcastScheduleIds[sc.id]);
              const stopCounts = stopCountsBySchedule[sc.id];

              return (
                <div
                  key={sc.id}
                  data-testid={`owner-bus-schedule-${sc.id}`}
                  className="px-3 py-2.5 transition-colors hover:bg-[var(--ps-bg)]/40"
                >
                  {/* Compact 2-Line Header */}
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedScheduleIds((prev) => ({
                          ...prev,
                          [sc.id]: !prev[sc.id],
                        }))
                      }
                      aria-expanded={isExpanded}
                      data-testid={`schedule-row-toggle-${sc.id}`}
                      className="flex flex-1 min-w-0 flex-col gap-0.5 py-0.5 text-left cursor-pointer min-h-[44px] justify-center"
                    >
                      {/* Row 1: Strict single-line Direction + Date + Booked + Chevron (never wraps on 390px) */}
                      <div className="flex items-center justify-between gap-2 flex-nowrap min-w-0 w-full">
                        <div className="flex items-center gap-1.5 flex-nowrap min-w-0 overflow-hidden">
                          <span
                            className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-tight whitespace-nowrap ${
                              isRet
                                ? 'border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]'
                            }`}
                          >
                            {isRet ? 'Ret' : 'Out'}
                          </span>
                          <span className="text-xs font-extrabold text-[var(--ps-text)] whitespace-nowrap shrink-0">
                            {humanDate}
                          </span>
                          {sc.travel_date === todayYmd && (
                            <span className="inline-flex shrink-0 items-center rounded-md bg-[var(--ps-accent)]/15 px-1.5 py-0.5 text-[9.5px] font-extrabold text-[var(--ps-accent)] whitespace-nowrap">
                              Today
                            </span>
                          )}
                          <span
                            data-testid={`schedule-booked-pill-${sc.id}`}
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold tabular-nums whitespace-nowrap ${
                              bookedCount > 0
                                ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 text-[var(--ps-accent)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                            }`}
                          >
                            <Users className="h-2.5 w-2.5 shrink-0" />
                            <span>
                              {bookedCount}/{sc.total_seats}
                              <span className="hidden sm:inline"> booked</span>
                            </span>
                          </span>
                        </div>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform duration-150 ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </div>

                      {/* Row 2: Clean clock range (+1d badge on overnight) + fare */}
                      <div className="flex items-center gap-2 text-[11px] text-[var(--ps-text-muted)] min-w-0">
                        <span className="inline-flex items-center font-bold text-[var(--ps-text)] tabular-nums whitespace-nowrap">
                          {dep12h}
                          {arr12h ? ` → ${arr12h}` : ''}
                          {dayOffset > 0 && (
                            <span
                              data-testid={`schedule-overnight-badge-${sc.id}`}
                              className="ml-1 inline-flex items-center rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1 py-px text-[9.5px] font-extrabold text-[var(--ps-text)]"
                            >
                              +{dayOffset}d
                            </span>
                          )}
                        </span>
                        <span className="font-mono font-semibold text-[var(--ps-text)] tabular-nums whitespace-nowrap">
                          ₹{Number(sc.fare_inr || 0).toLocaleString('en-IN')}
                        </span>
                        {sc.blocked_seats.length > 0 && (
                          <span className="inline-flex shrink-0 items-center rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-px text-[9.5px] font-bold text-amber-800 dark:text-amber-200 tabular-nums whitespace-nowrap">
                            {sc.blocked_seats.length} held
                          </span>
                        )}
                      </div>

                      {/* Row 3: Corridor origin → destination (zero trailing middle dots) */}
                      <p className="text-[11px] text-[var(--ps-text-muted)] truncate min-w-0">
                        {sc.route?.origin_city || 'Lamka'} → {sc.route?.destination_city || 'Destination'}
                        {sc.driver_name ? ` · Driver: ${String(sc.driver_name).replace(/\s*\(Shop Cashier\)\s*/gi, '').trim()}` : ''}
                      </p>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide shrink-0 ${
                          sc.status === 'departed'
                            ? 'border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/12 text-[var(--ps-accent)]'
                            : sc.status === 'boarding'
                              ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300'
                              : sc.status === 'completed'
                                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                : sc.status === 'cancelled'
                                  ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {sc.status}
                      </span>
                    </button>

                    {/* Right Quick Controls: Walk-In + ••• */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void openCounterSeatModal(sc, 'walkin')}
                        data-testid={`bus-walkin-ticket-btn-${sc.id}`}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1 rounded-xl bg-[var(--ps-accent)] px-2.5 text-[11px] font-extrabold text-[var(--ps-accent-fg)] hover:opacity-95 cursor-pointer whitespace-nowrap"
                      >
                        <Ticket className="h-3.5 w-3.5 shrink-0" />
                        <span>Walk-In</span>
                      </button>
                      <ActionMenuDropdown
                        showDotsOnly
                        align="right"
                        testId={`schedule-actions-${sc.id}`}
                        items={[
                          {
                            id: 'block-seats',
                            label: 'Block / Unblock Counter Seats',
                            icon: <Lock className="h-4 w-4" />,
                            onClick: () => void openCounterSeatModal(sc, 'block'),
                          },
                          ...(!isStaffMode
                            ? [
                                {
                                  id: 'assign-driver',
                                  label: 'Assign / Swap Driver',
                                  description: 'Assign owner or active crew to this trip or series',
                                  icon: <Users className="h-4 w-4" />,
                                  onClick: () => {
                                    setDriverModalSchedule(sc);
                                    setDriverTargetUserId(
                                      sc.driver_user_id ||
                                        parentVehicle?.owner_id ||
                                        ''
                                    );
                                    setDriverScope('single');
                                  },
                                },
                              ]
                            : []),
                          {
                            id: 'extend-series',
                            label: 'Extend Series (+Return)',
                            icon: <CalendarDays className="h-4 w-4" />,
                            onClick: () => {
                              const parentCorridor = corridorGroups.find(
                                (g) =>
                                  g.outbound.id === sc.route_id ||
                                  g.returnLeg?.id === sc.route_id
                              );
                              if (parentCorridor) {
                                setExtendModalState({
                                  route: parentCorridor.outbound,
                                  returnRoute: parentCorridor.returnLeg,
                                });
                              } else if (sc.route) {
                                setExtendModalState({
                                  route: sc.route,
                                  returnRoute: null,
                                });
                              }
                            },
                          },
                          {
                            id: 'shift-buffer',
                            label: 'Shift Delay Buffer (+30m)',
                            icon: <Clock className="h-4 w-4" />,
                            onClick: () => {
                              if (sc.schedule_group_id) {
                                setSeriesScopeDialog({
                                  schedule: sc,
                                  action: 'shift_buffer',
                                });
                              } else {
                                void handleSeriesAction(sc, 'single', 'shift_buffer', {
                                  delay_buffer_mins: Number(sc.delay_buffer_mins || 0) + 30,
                                });
                              }
                            },
                          },
                          ...(!isStaffMode && ownerVehicles.length > 1
                            ? [
                                {
                                  id: 'swap-vehicle',
                                  label: 'Swap Vehicle',
                                  description: 'Safely assign a backup vehicle with enough seats',
                                  icon: <ArrowLeftRight className="h-4 w-4" />,
                                  onClick: () => {
                                    setSwapModalSchedule(sc);
                                    const alt = ownerVehicles.find((v) => v.id !== sc.vehicle_listing_id);
                                    setSwapTargetVehicleId(alt?.id || '');
                                    setSwapScope('single');
                                  },
                                },
                              ]
                            : []),
                          {
                            id: 'cancel-departure',
                            label: 'Cancel Departure',
                            icon: <Trash2 className="h-4 w-4" />,
                            variant: 'danger' as const,
                            onClick: () => {
                              if (sc.schedule_group_id) {
                                setSeriesScopeDialog({
                                  schedule: sc,
                                  action: 'cancel',
                                });
                              } else {
                                void handleSeriesAction(sc, 'single', 'cancel');
                              }
                            },
                          },
                          ...(!isTodayOrActive && canBroadcastStatus
                            ? [
                                {
                                  id: 'future-live-broadcast',
                                  label: showManualFutureBroadcast
                                    ? 'Hide Live Trip Broadcast'
                                    : 'Start Live Trip Broadcast',
                                  description: 'Manual override for this future date',
                                  icon: <Radio className="h-4 w-4" />,
                                  onClick: () => {
                                    setFutureBroadcastScheduleIds((prev) => ({
                                      ...prev,
                                      [sc.id]: !prev[sc.id],
                                    }));
                                    setExpandedScheduleIds((prev) => ({
                                      ...prev,
                                      [sc.id]: true,
                                    }));
                                  },
                                },
                              ]
                            : []),
                        ]}
                      />
                    </div>
                  </div>

                  {/* Prominent Live Trip Broadcast Strip — Strictly Today / Active Departures ONLY */}
                  {isTodayOrActive && canBroadcastStatus && (
                    <div
                      data-testid={`live-broadcast-row-bar-${sc.id}`}
                      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1.5"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        <Radio className="h-3 w-3 text-[var(--ps-accent)]" />
                        <span>Live Trip Tracking</span>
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

                  {/* Smooth Expandable Details & Quick Actions Drawer */}
                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div
                        key={`expand-${sc.id}`}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18, ease: 'easeOut' }}
                        className="overflow-hidden"
                      >
                        <div className="mt-2.5 pt-2.5 border-t border-[var(--ps-border)] space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                            <span>
                              Free: <strong className="text-[var(--ps-text)]">{freeCount}/{sc.total_seats}</strong>
                            </span>
                            <span>·</span>
                            <span>
                              Counter Held:{' '}
                              <strong className="text-[var(--ps-text)]">{sc.blocked_seats.length}</strong>
                            </span>
                            <span>·</span>
                            <span className="font-mono font-bold text-[var(--ps-text)]">
                              ₹{Number(sc.fare_inr || 0).toLocaleString('en-IN')}/seat
                            </span>
                            {sc.vehicle_reg_no && (
                              <>
                                <span>·</span>
                                <span className="font-mono">{sc.vehicle_reg_no}</span>
                              </>
                            )}
                            {sc.schedule_group_id && (
                              <span
                                data-testid={`schedule-series-badge-${sc.id}`}
                                className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]"
                              >
                                Series
                              </span>
                            )}
                            {Number(sc.delay_buffer_mins || 0) !== 0 && (
                              <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                                {Number(sc.delay_buffer_mins) > 0 ? '+' : ''}
                                {sc.delay_buffer_mins}m buf
                              </span>
                            )}
                          </div>

                          {(rowTickets.length > 0 ||
                            (stopCounts && (stopCounts.pickup > 0 || stopCounts.dropoff > 0))) && (
                            <div className="flex flex-wrap items-center gap-2">
                              {rowTickets.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    jumpToTicketsView(rowTickets[0]?.booking_code || '')
                                  }
                                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent)]/10 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent)]/15 cursor-pointer"
                                >
                                  <Ticket className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    View {rowTickets.length}{' '}
                                    {rowTickets.length === 1 ? 'Ticket' : 'Tickets'}
                                  </span>
                                </button>
                              )}

                              {stopCounts && (stopCounts.pickup > 0 || stopCounts.dropoff > 0) && (
                                <button
                                  type="button"
                                  data-testid={`open-dispatch-map-btn-${sc.id}`}
                                  onClick={() =>
                                    setDispatchModalState({
                                      scheduleId: sc.id,
                                      leg: stopCounts.pickup > 0 ? 'pickup' : 'dropoff',
                                    })
                                  }
                                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-3 text-xs font-extrabold text-[var(--ps-accent)] hover:opacity-90 cursor-pointer"
                                >
                                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                                  <span>
                                    {stopCounts.pickup > 0
                                      ? `${stopCounts.pickup} Pickup${stopCounts.pickup === 1 ? '' : 's'}`
                                      : ''}
                                    {stopCounts.pickup > 0 && stopCounts.dropoff > 0 ? ' · ' : ''}
                                    {stopCounts.dropoff > 0
                                      ? `${stopCounts.dropoff} Drop${stopCounts.dropoff === 1 ? '' : 's'}`
                                      : ''}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}

                          {/* Future-date manual broadcast bar — revealed ONLY when explicitly selected via ••• */}
                          {!isTodayOrActive && showManualFutureBroadcast && canBroadcastStatus && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-1.5">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                Live Broadcast (Manual Override)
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
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
            {selectedDateFilter === 'all' && visibleSchedules.length > 6 && (
              <div className="p-2.5 text-center bg-[var(--ps-bg)]/50">
                <button
                  type="button"
                  data-testid="toggle-all-departures-btn"
                  onClick={() => setShowAllDepartures((v) => !v)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                >
                  {showAllDepartures
                    ? 'Show fewer departures ↑'
                    : `Show all ${visibleSchedules.length} departures ↓`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* SECTION 3: Shortcut card inside Vehicle Mini Workspace (no duplicate manifest) OR full manifest standalone */}
      {departureFilter !== 'tickets' && onJumpToTickets && (
        <button
          type="button"
          onClick={onJumpToTickets}
          data-testid="routes-manifest-shortcut-card"
          className="flex w-full min-h-[52px] items-center justify-between gap-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 text-left hover:border-[var(--ps-accent)] transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2 text-xs font-extrabold text-[var(--ps-text)]">
            <KeyRound className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span>Passenger Manifest &amp; Boarding Check-In</span>
            <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
              {activeTickets.length}
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
        </button>
      )}
      {departureFilter !== 'tickets' && !onJumpToTickets && (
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
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-8 pr-3 text-xs text-[var(--ps-text)]"
              />
            </div>
          </div>

          {filteredTickets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 text-center text-xs text-[var(--ps-text-muted)]">
              No active upcoming tickets yet. Check Archive &amp; History for past trip records.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredTickets.map((t) => {
                const badge = getTicketStatusPill(t.status);
                const canBoard =
                  t.status === 'confirmed'; // v37d-part2c: unpaid (pending_payment) tickets cannot board
                const matchedSch =
                  schedules.find((s) => s.id === t.schedule_id) ||
                  archivedSchedules.find((s) => s.id === t.schedule_id);
                const matchedRt =
                  routes.find((r) => r.id === (t.route_id || matchedSch?.route_id)) ||
                  archivedRoutes.find((r) => r.id === (t.route_id || matchedSch?.route_id));
                const dateIso = t.travel_date || t.travel_date_snapshot || matchedSch?.travel_date || '';
                const humanDate = formatHumanDepartureDate(dateIso);
                const depRaw = t.departure_time || t.departure_time_snapshot || matchedSch?.departure_time || '';
                const originDestLabel =
                  t.origin_city && t.destination_city
                    ? `${t.origin_city} → ${t.destination_city}`
                    : matchedRt?.origin_city && matchedRt?.destination_city
                      ? `${matchedRt.origin_city} → ${matchedRt.destination_city}`
                      : t.route_name || t.route_name_snapshot || '';
                const reportMins = Number(matchedRt?.reporting_time_mins ?? 0);
                const reportTime =
                  depRaw && reportMins > 0
                    ? addMinutesToClock(dateIso, depRaw, -reportMins).label12h
                    : null;
                return (
                  <div
                    key={t.id}
                    data-testid={`bus-manifest-row-${t.booking_code}`}
                    className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1.5">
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
                          <span className="rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                            Counter Walk-In
                          </span>
                        )}
                      </div>
                      {(humanDate || depRaw || originDestLabel) && (
                        <p className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--ps-text)]">
                          {humanDate && <span>{humanDate}</span>}
                          {humanDate && depRaw && <span aria-hidden="true">·</span>}
                          {depRaw && <span>{formatClockTime12h(depRaw)}</span>}
                          {(humanDate || depRaw) && originDestLabel && <span aria-hidden="true">·</span>}
                          {originDestLabel && <span className="truncate max-w-[220px]">{originDestLabel}</span>}
                        </p>
                      )}
                      <p className="text-xs font-extrabold text-[var(--ps-text)]">
                        {t.passenger_name} · {t.passenger_phone}
                      </p>
                      <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                        Seats:{' '}
                        <strong className="font-mono text-[var(--ps-text)]">
                          {t.seat_numbers.join(', ')}
                        </strong>{' '}
                        · Boarding: {t.boarding_point} ·{' '}
                        <strong className="font-mono text-[var(--ps-text)]">
                          ₹{Number(t.total_fare_inr || 0).toLocaleString('en-IN')}
                        </strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPrintStub({
                            ticketCode: t.booking_code,
                            boardingOtp: null,
                            routeName:
                              t.route_name ||
                              t.route_name_snapshot ||
                              matchedRt?.route_name ||
                              'Scheduled Departure',
                            originDest: originDestLabel || null,
                            vehicleTitle: t.operator_name || parentVehicle?.title || null,
                            vehicleRegNo:
                              t.vehicle_reg_no ||
                              t.vehicle_reg_no_snapshot ||
                              matchedSch?.vehicle_reg_no ||
                              parentVehicle?.vehicle_reg_no ||
                              null,
                            vehicleId: t.vehicle_listing_id || matchedSch?.vehicle_listing_id || null,
                            travelDate: dateIso,
                            departureTime: depRaw ? formatClockTime12h(depRaw) : '',
                            reportingTime: reportTime || null,
                            passengerName: t.passenger_name || null,
                            seats: Array.isArray(t.seat_numbers) ? t.seat_numbers : [],
                            boardingPoint: t.boarding_point || null,
                            droppingPoint: t.dropping_point || null,
                            totalFareInr: Number(t.total_fare_inr || 0),
                            paidInr:
                              t.status === 'confirmed' || t.status === 'boarded'
                                ? Number(t.total_fare_inr || 0)
                                : 0,
                          });
                        }}
                        aria-label={`Print ticket stub for ${t.booking_code}`}
                        data-testid={`manifest-print-stub-${t.booking_code}`}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                      >
                        <Printer className="h-3.5 w-3.5 shrink-0" />
                        <span>Print Stub</span>
                      </button>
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
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3.5 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 disabled:opacity-50 cursor-pointer"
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
                            ? `Boarded ${new Date(t.boarded_at).toLocaleString('en-IN', {
                                day: 'numeric',
                                month: 'short',
                                hour: 'numeric',
                                minute: '2-digit',
                                timeZone: 'Asia/Kolkata',
                              })}`
                            : badge.label}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SCHEDULED ROUTE CREATE / EDIT 3-STEP FORM MODAL (v42e) */}
      <FormModal
        isOpen={isRouteModalOpen}
        onClose={() => {
          if (!isSavingRoute) {
            setIsRouteModalOpen(false);
            setRouteFormSnapshot('');
          }
        }}
        title={editingRouteId ? 'Edit Scheduled Route' : 'Add Scheduled Route'}
        subtitle="3 quick steps: Route & Fares, Stops & Waypoints, and Seats & Pricing."
        isDirty={isRouteFormDirty}
        isValid={routeValidation.allErrors.length === 0}
        validationSummary={
          submitAllRouteAttempted || attemptedRouteSteps[routeModalStep]
            ? routeValidation.stepErrors[routeModalStep]
            : []
        }
        onSubmitAttempt={handleRouteSubmitAttempt}
        onSubmit={handleSaveRoute}
        submitLabel={editingRouteId ? 'Save Route' : 'Create Route'}
        isSubmitting={isSavingRoute}
        maxWidthClassName="max-w-3xl"
        successToastMessage={false}
        bodyRef={routeModalBodyRef}
        footerSlot={
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ps-text-muted)]">
              <span>
                Step{' '}
                {ROUTE_MODAL_STEPS.findIndex((s) => s.id === routeModalStep) + 1}{' '}
                of {ROUTE_MODAL_STEPS.length}
              </span>
              <span data-testid="route-modal-dirty-status">
                {isRouteFormDirty ? '· Unsaved edits' : 'No unsaved edits'}
              </span>
            </div>
            <div className="flex items-center gap-2 sm:gap-2.5">
              {routeModalStep === 'route' ? (
                <button
                  type="button"
                  onClick={() => void handleRequestCloseRouteModal()}
                  disabled={isSavingRoute}
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePrevRouteStep}
                  disabled={isSavingRoute}
                  data-testid="route-modal-back-btn"
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-50 cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
              )}

              {routeModalStep !== 'seats' && editingRouteId && (
                <button
                  key="route-modal-quick-save-btn"
                  type="submit"
                  disabled={isSavingRoute}
                  data-testid="route-modal-quick-save-btn"
                  className="hidden sm:inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-accent-soft)] px-4 text-xs font-bold text-[var(--ps-accent)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {isSavingRoute && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Save Route</span>
                </button>
              )}

              {routeModalStep !== 'seats' ? (
                <button
                  key="route-modal-next-btn"
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNextRouteStep();
                  }}
                  disabled={isSavingRoute}
                  data-testid="route-modal-next-btn"
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  <span>Next</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  key="route-modal-submit-btn"
                  type="submit"
                  disabled={isSavingRoute}
                  data-testid="route-modal-submit-btn"
                  className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-bold text-[var(--ps-accent-fg)] shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {isSavingRoute && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{editingRouteId ? 'Save Route' : 'Create Route'}</span>
                </button>
              )}
            </div>
          </div>
        }
      >
        {/* 3-Tab Stepper Header */}
        <div
          role="tablist"
          aria-label="Scheduled route steps"
          className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1"
        >
          {ROUTE_MODAL_STEPS.map((step) => {
            const active = routeModalStep === step.id;
            const hasErr =
              (submitAllRouteAttempted || attemptedRouteSteps[step.id]) &&
              routeValidation.stepErrors[step.id].length > 0;
            return (
              <button
                key={step.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`route-step-tab-${step.id}`}
                onClick={() => {
                  setRouteModalStep(step.id);
                  routeModalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`relative flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 text-[11px] font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                <span className="sm:hidden truncate">{step.shortLabel}</span>
                <span className="hidden sm:inline truncate">{step.label}</span>
                {hasErr && (
                  <span
                    data-testid={`route-step-error-dot-${step.id}`}
                    aria-label="Has validation errors"
                    className="h-2 w-2 shrink-0 rounded-full bg-rose-500 ring-2 ring-white/80 dark:ring-slate-900/80"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* ===================================================== */}
        {/* STEP 1: ROUTE & FARES                                 */}
        {/* ===================================================== */}
        {routeModalStep === 'route' && (
          <div data-testid="route-step-panel-route" className="space-y-4 text-xs">
            {/* Read-only Linked Parent Vehicle Banner (single source of truth for category & features) */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Bus className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-extrabold text-[var(--ps-text)]">
                    {parentVehicle?.title || listingTitle}
                  </p>
                  <p className="truncate text-[10.5px] text-[var(--ps-text-muted)]">
                    {BUS_VEHICLE_CATEGORY_LABELS[
                      parentVehicle?.vehicle_category
                        ? mapVehicleCategoryToBusCategory(parentVehicle.vehicle_category)
                        : routeForm.vehicle_category
                    ]}
                    {parentVehicle?.stand_locality
                      ? ` · ${parentVehicle.stand_locality}`
                      : ''}
                    {parentVehicle && parentVehicle.features.length > 0
                      ? ` · Inherits: ${parentVehicle.features.slice(0, 3).join(', ')}`
                      : ''}
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)]">
                Linked Vehicle
              </span>
            </div>

            {/* Origin / Swap / Destination */}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2.5 items-end">
              <div>
                <CustomSelectModal
                  label="Origin City / Stop *"
                  value={showCustomOrigin ? CUSTOM_STOP_VALUE : routeForm.origin_city}
                  onChange={(val) => {
                    markRouteTouched('originCity');
                    if (val === CUSTOM_STOP_VALUE) {
                      setShowCustomOrigin(true);
                      return;
                    }
                    setShowCustomOrigin(false);
                    setRouteForm((p) => ({
                      ...p,
                      origin_city: val,
                      route_name:
                        !editingRouteId && val && p.destination_city
                          ? `${val} → ${p.destination_city}`
                          : p.route_name,
                    }));
                  }}
                  options={originSelectOptions}
                  testId="route-origin-select"
                />
                {showCustomOrigin && (
                  <input
                    type="text"
                    value={routeForm.origin_city}
                    onChange={(e) => {
                      markRouteTouched('originCity');
                      setRouteForm((p) => ({ ...p, origin_city: e.target.value }));
                    }}
                    placeholder="Type origin city, stand, or station…"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                  />
                )}
                {showRouteFieldError('route', 'originCity') && (
                  <p
                    data-field-error="true"
                    className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {showRouteFieldError('route', 'originCity')}
                  </p>
                )}
              </div>

              <div className="flex justify-center sm:pb-0.5">
                <button
                  type="button"
                  onClick={handleSwapOriginDest}
                  aria-label="Swap Origin and Destination"
                  title="Swap Origin and Destination"
                  data-testid="route-swap-btn"
                  className="inline-flex h-10 sm:h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 sm:px-0 sm:w-11 text-[11px] font-bold text-[var(--ps-text)] shadow-xs hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] cursor-pointer transition-colors"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  <span className="sm:hidden">Swap</span>
                </button>
              </div>

              <div>
                <CustomSelectModal
                  label="Destination City / Stop *"
                  value={showCustomDest ? CUSTOM_STOP_VALUE : routeForm.destination_city}
                  onChange={(val) => {
                    markRouteTouched('destinationCity');
                    if (val === CUSTOM_STOP_VALUE) {
                      setShowCustomDest(true);
                      return;
                    }
                    setShowCustomDest(false);
                    setRouteForm((p) => ({
                      ...p,
                      destination_city: val,
                      route_name:
                        !editingRouteId && p.origin_city && val
                          ? `${p.origin_city} → ${val}`
                          : p.route_name,
                    }));
                  }}
                  options={destSelectOptions}
                  testId="route-dest-select"
                />
                {showCustomDest && (
                  <input
                    type="text"
                    value={routeForm.destination_city}
                    onChange={(e) => {
                      markRouteTouched('destinationCity');
                      setRouteForm((p) => ({ ...p, destination_city: e.target.value }));
                    }}
                    placeholder="Type destination city, airport, or station…"
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                  />
                )}
                {showRouteFieldError('route', 'destinationCity') && (
                  <p
                    data-field-error="true"
                    className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {showRouteFieldError('route', 'destinationCity')}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                Route Title *
              </label>
              <input
                type="text"
                data-testid="route-title-input"
                value={routeForm.route_name}
                onBlur={() => markRouteTouched('routeName')}
                onChange={(e) => {
                  markRouteTouched('routeName');
                  setRouteForm((p) => ({ ...p, route_name: e.target.value }));
                }}
                placeholder="e.g. Lamka → Aizawl Morning Express"
                className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] ${
                  showRouteFieldError('route', 'routeName')
                    ? 'border-rose-500 ring-1 ring-rose-500/30'
                    : 'border-[var(--ps-border)]'
                }`}
              />
              {showRouteFieldError('route', 'routeName') && (
                <p
                  data-field-error="true"
                  data-testid="route-title-error"
                  className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                >
                  {showRouteFieldError('route', 'routeName')}
                </p>
              )}
            </div>

            {/* Base Fare + Intuitive Hours & Mins Duration (no raw 410 mins!) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Base Fare (₹) *
                </label>
                <input
                  type="number"
                  min={1}
                  data-testid="route-fare-input"
                  value={routeForm.base_fare_inr}
                  onBlur={() => markRouteTouched('baseFareInr')}
                  onChange={(e) => {
                    markRouteTouched('baseFareInr');
                    setRouteForm((p) => ({ ...p, base_fare_inr: e.target.value }));
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                />
                {showRouteFieldError('route', 'baseFareInr') && (
                  <p
                    data-field-error="true"
                    className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {showRouteFieldError('route', 'baseFareInr')}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <span className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  Est. Duration *
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={48}
                      aria-label="Duration hours"
                      data-testid="route-duration-hours-input"
                      value={routeForm.duration_hours}
                      onChange={(e) => {
                        markRouteTouched('duration');
                        setRouteForm((p) => ({ ...p, duration_hours: e.target.value }));
                      }}
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-3 pr-10 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      hrs
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={59}
                      aria-label="Duration minutes"
                      data-testid="route-duration-mins-input"
                      value={routeForm.duration_mins}
                      onChange={(e) => {
                        markRouteTouched('duration');
                        setRouteForm((p) => ({ ...p, duration_mins: e.target.value }));
                      }}
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-3 pr-10 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                      min
                    </span>
                  </div>
                </div>
                {showRouteFieldError('route', 'duration') && (
                  <p
                    data-field-error="true"
                    className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {showRouteFieldError('route', 'duration')}
                  </p>
                )}
              </div>
            </div>

            {/* Return Leg Link / Auto-Create Toggle */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              {editingRouteRecord?.return_route_id ? (
                <div className="flex items-center gap-2 text-[11px]">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span className="text-[var(--ps-text)]">
                    Linked Return Leg:{' '}
                    <strong>
                      {routes.find((r) => r.id === editingRouteRecord.return_route_id)
                        ?.route_name || 'Reverse route active'}
                    </strong>
                  </span>
                </div>
              ) : editingRouteRecord ? (
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <span className="text-[11px] text-[var(--ps-text-muted)]">
                    No linked return leg yet.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setIsRouteModalOpen(false);
                      void handleCreateReturnLeg(editingRouteRecord);
                    }}
                    className="text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                  >
                    + Create Return Leg →
                  </button>
                </div>
              ) : (
                <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2.5 text-[11px] font-semibold text-[var(--ps-text)]">
                  <input
                    type="checkbox"
                    checked={autoCreateReturnLeg}
                    onChange={(e) => setAutoCreateReturnLeg(e.target.checked)}
                    className="h-4 w-4 rounded accent-[var(--ps-accent)]"
                  />
                  <span>
                    Also auto-create reverse return leg ({routeForm.destination_city || 'Dest'} →{' '}
                    {routeForm.origin_city || 'Origin'})
                  </span>
                </label>
              )}
            </div>

            {/* v42n: Compact Reporting Time only (Departure Times & Weekdays live in Publish Departure and auto-remember) */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <label
                  htmlFor="route-reporting-time-input"
                  className="block text-[11px] font-extrabold text-[var(--ps-text)]"
                >
                  Reporting Time (mins before)
                </label>
                <p className="text-[10px] text-[var(--ps-text-muted)]">
                  Shown on boarding passes. Departure times &amp; weekdays are auto-remembered in Publish.
                </p>
              </div>
              <div className="relative w-full sm:w-32 shrink-0">
                <input
                  id="route-reporting-time-input"
                  data-testid="route-reporting-time-input"
                  type="number"
                  min={0}
                  max={180}
                  value={routeForm.reporting_time_mins}
                  onChange={(e) =>
                    setRouteForm((p) => ({ ...p, reporting_time_mins: e.target.value }))
                  }
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-3 pr-11 text-xs font-bold tabular-nums text-[var(--ps-text)]"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[var(--ps-text-muted)]">
                  min
                </span>
              </div>
            </div>
          </div>
        )}

        {/* ===================================================== */}
        {/* STEP 2: STOPS & WAYPOINTS                             */}
        {/* ===================================================== */}
        {routeModalStep === 'stops' && (
          <div data-testid="route-step-panel-stops" className="space-y-4 text-xs">
            {/* Corridor Strip Preview */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px]">
              <span className="shrink-0 rounded-full bg-[var(--ps-accent)] px-2.5 py-0.5 font-bold text-[var(--ps-accent-fg)]">
                {routeForm.origin_city || 'Origin'}
              </span>
              {routeForm.waypoints.map((wp, idx) => (
                <React.Fragment key={`${wp.stop_name}-${idx}`}>
                  <span className="text-[var(--ps-text-muted)]">→</span>
                  <span className="shrink-0 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-0.5 font-semibold text-[var(--ps-text)]">
                    {wp.stop_name} (+{wp.offset_mins}m)
                  </span>
                </React.Fragment>
              ))}
              <span className="text-[var(--ps-text-muted)]">→</span>
              <span className="shrink-0 rounded-full bg-[var(--ps-accent)]/15 border border-[var(--ps-accent)]/35 px-2.5 py-0.5 font-bold text-[var(--ps-text)]">
                {routeForm.destination_city || 'Destination'}
              </span>
            </div>

            {/* v43a: Interactive Zero-Billing Route Corridor Map Builder */}
            <RouteInteractiveMapBuilder
              originCity={routeForm.origin_city}
              destinationCity={routeForm.destination_city}
              originLat={routeForm.origin_lat}
              originLng={routeForm.origin_lng}
              destinationLat={routeForm.destination_lat}
              destinationLng={routeForm.destination_lng}
              waypoints={routeForm.waypoints}
              routePolyline={routeForm.route_polyline}
              routeDistanceKm={routeForm.route_distance_km}
              customPickupEnabled={routeForm.custom_pickup_enabled}
              customPickupRadiusKm={
                routeForm.custom_pickup_radius_km.trim()
                  ? Number(routeForm.custom_pickup_radius_km)
                  : null
              }
              customDropoffEnabled={routeForm.custom_dropoff_enabled}
              customDropoffRadiusKm={
                routeForm.custom_dropoff_radius_km.trim()
                  ? Number(routeForm.custom_dropoff_radius_km)
                  : null
              }
              onOriginChange={(lat, lng) =>
                setRouteForm((p) => ({ ...p, origin_lat: lat, origin_lng: lng }))
              }
              onDestinationChange={(lat, lng) =>
                setRouteForm((p) => ({ ...p, destination_lat: lat, destination_lng: lng }))
              }
              onWaypointPinChange={(idx, lat, lng) =>
                setRouteForm((p) => ({
                  ...p,
                  waypoints: p.waypoints.map((w, i) => (i === idx ? { ...w, lat, lng } : w)),
                }))
              }
              onAddWaypointFromMap={(lat, lng, suggestedName, insertIndex) => {
                const baseFare = Math.max(0, Math.round(Number(routeForm.base_fare_inr || 0)));
                setRouteForm((p) => {
                  const next = [...p.waypoints];
                  next.splice(insertIndex, 0, {
                    stop_name: suggestedName,
                    offset_mins: 60,
                    boarding_allowed: true,
                    dropping_allowed: true,
                    fare_mode: 'relative_delta',
                    fare_delta_inr: 0,
                    segment_fare_from_origin_inr: baseFare,
                    lat,
                    lng,
                  });
                  return { ...p, waypoints: next };
                });
                setEditingWaypointIdx(insertIndex);
              }}
              onRoadLegsComputed={(updates) => {
                setRouteForm((p) => {
                  const byIdx = new Map(updates.map((u) => [u.waypointIndex, u]));
                  return {
                    ...p,
                    waypoints: p.waypoints.map((w, i) => {
                      const u = byIdx.get(i);
                      if (!u) return w;
                      return {
                        ...w,
                        distance_km: u.distanceKm,
                        offset_mins: u.durationMins,
                      };
                    }),
                  };
                });
              }}
              onWaypointOffsetApply={(idx, mins) =>
                setRouteForm((p) => ({
                  ...p,
                  waypoints: p.waypoints.map((w, i) => (i === idx ? { ...w, offset_mins: mins } : w)),
                }))
              }
              onPolylineChange={(polyline, distanceKm, suggestedDurationMins) =>
                setRouteForm((p) => ({
                  ...p,
                  route_polyline: polyline,
                  route_distance_km: distanceKm,
                  ...(suggestedDurationMins && suggestedDurationMins >= 15
                    ? {
                        duration_hours: String(Math.floor(suggestedDurationMins / 60)),
                        duration_mins: String(suggestedDurationMins % 60),
                      }
                    : {}),
                }))
              }
            />

            {/* Dynamic {Origin} Boarding Points */}
            <div
              data-testid="route-boarding-section"
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
            >
              <span className="block font-extrabold text-[var(--ps-text)]">
                {routeForm.origin_city || 'Origin'} Boarding Points
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-5">
                  {isOriginConfiguredHub ? (
                    <LocalityTreeSelect
                      localities={hubLocalities || []}
                      value={newBoardingLocality}
                      onChange={setNewBoardingLocality}
                      valueMode="name"
                      hubId={hubId || activeHub?.id || null}
                      hubName={activeHub?.name || routeForm.origin_city}
                      compact
                      placeholder={`Pick ${routeForm.origin_city} area`}
                    />
                  ) : (
                    <input
                      type="text"
                      value={newBoardingLocality}
                      onChange={(e) => setNewBoardingLocality(e.target.value)}
                      placeholder="Counter / Gate / Stand name"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                    />
                  )}
                </div>
                <div className="sm:col-span-5">
                  <input
                    type="text"
                    value={newBoardingLandmark}
                    onChange={(e) => setNewBoardingLandmark(e.target.value)}
                    placeholder="Landmark (optional)"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddBoardingPoint}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ps-text)]"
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
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Ordered Waypoints with Inline Editing */}
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                  <Route className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                  <span>Intermediate Waypoints ({routeForm.waypoints.length})</span>
                </span>
                <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                  Tap Edit on any stop to update inline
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
                    placeholder="e.g. Moirang, Sairang Station"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                    +Mins
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={newWaypointOffset}
                    onChange={(e) => setNewWaypointOffset(e.target.value)}
                    placeholder="60"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-[10px] font-bold text-[var(--ps-text-muted)]">
                    Segment Fare ₹
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={newWaypointFare}
                    onChange={(e) => setNewWaypointFare(e.target.value)}
                    placeholder="Optional"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddWaypoint}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                  >
                    + Stop
                  </button>
                </div>
              </div>

              {routeForm.waypoints.length > 0 && (
                <div className="space-y-2">
                  {routeForm.waypoints.map((wp, idx) => {
                    const isEditing = editingWaypointIdx === idx;
                    const baseFareNum = Math.max(0, Math.round(Number(routeForm.base_fare_inr || 0)));
                    const wpFareMode = wp.fare_mode === 'fixed' ? 'fixed' : 'relative_delta';
                    const rawDelta =
                      wp.fare_delta_inr !== null && wp.fare_delta_inr !== undefined && Number.isFinite(Number(wp.fare_delta_inr))
                        ? Math.round(Number(wp.fare_delta_inr))
                        : wp.segment_fare_from_origin_inr !== null && wp.segment_fare_from_origin_inr !== undefined
                          ? Math.round(Number(wp.segment_fare_from_origin_inr) - baseFareNum)
                          : 0;
                    const resolvedStopFare = resolveWaypointFareInr(
                      { ...wp, fare_mode: wpFareMode, fare_delta_inr: rawDelta },
                      baseFareNum
                    );
                    const deltaSign: '-' | '+' = rawDelta > 0 ? '+' : '-';
                    const deltaAbs = Math.abs(rawDelta);
                    const wpErr =
                      showRouteFieldError('stops', `wp-${idx}-name`) ||
                      showRouteFieldError('stops', `wp-${idx}-offset`) ||
                      showRouteFieldError('stops', `wp-${idx}-fare`);
                    return (
                      <div
                        key={`wp-${idx}`}
                        data-testid={`route-waypoint-row-${idx}`}
                        className={`rounded-xl border bg-[var(--ps-surface)] p-2.5 text-[11px] space-y-2 ${
                          wpErr ? 'border-rose-500/60' : 'border-[var(--ps-border)]'
                        }`}
                      >
                        {isEditing ? (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                              <input
                                type="text"
                                value={wp.stop_name}
                                aria-label={`Waypoint ${idx + 1} name`}
                                placeholder="Stop name"
                                onChange={(e) =>
                                  setRouteForm((p) => ({
                                    ...p,
                                    waypoints: p.waypoints.map((item, i) =>
                                      i === idx ? { ...item, stop_name: e.target.value } : item
                                    ),
                                  }))
                                }
                                className="sm:col-span-6 min-h-[44px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold"
                              />
                              <div className="sm:col-span-3 relative">
                                <input
                                  type="number"
                                  min={1}
                                  value={wp.offset_mins}
                                  aria-label={`Waypoint ${idx + 1} offset minutes`}
                                  onChange={(e) =>
                                    setRouteForm((p) => ({
                                      ...p,
                                      waypoints: p.waypoints.map((item, i) =>
                                        i === idx
                                          ? { ...item, offset_mins: Number(e.target.value || 0) }
                                          : item
                                      ),
                                    }))
                                  }
                                  className="min-h-[44px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-2.5 pr-11 text-xs font-mono"
                                />
                                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[var(--ps-text-muted)]">
                                  min
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setEditingWaypointIdx(null)}
                                className="sm:col-span-3 min-h-[44px] rounded-lg bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                              >
                                Done
                              </button>
                            </div>

                            {/* Base-Relative (+ / -) vs Fixed Stop Fare */}
                            <div className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                                  <button
                                    type="button"
                                    data-testid={`wp-fare-mode-rel-${idx}`}
                                    onClick={() =>
                                      setRouteForm((p) => ({
                                        ...p,
                                        waypoints: p.waypoints.map((item, i) =>
                                          i === idx
                                            ? {
                                                ...item,
                                                fare_mode: 'relative_delta',
                                                fare_delta_inr: rawDelta,
                                                segment_fare_from_origin_inr: Math.max(0, baseFareNum + rawDelta),
                                              }
                                            : item
                                        ),
                                      }))
                                    }
                                    className={`min-h-[32px] rounded-md px-2.5 text-[10.5px] font-bold cursor-pointer ${
                                      wpFareMode === 'relative_delta'
                                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                        : 'text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    Base + / −
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`wp-fare-mode-fix-${idx}`}
                                    onClick={() =>
                                      setRouteForm((p) => ({
                                        ...p,
                                        waypoints: p.waypoints.map((item, i) =>
                                          i === idx
                                            ? {
                                                ...item,
                                                fare_mode: 'fixed',
                                                segment_fare_from_origin_inr: resolvedStopFare ?? baseFareNum,
                                              }
                                            : item
                                        ),
                                      }))
                                    }
                                    className={`min-h-[32px] rounded-md px-2.5 text-[10.5px] font-bold cursor-pointer ${
                                      wpFareMode === 'fixed'
                                        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                        : 'text-[var(--ps-text-muted)]'
                                    }`}
                                  >
                                    Fixed ₹
                                  </button>
                                </div>
                                <span
                                  data-testid={`wp-resolved-fare-${idx}`}
                                  className="rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent)]/10 px-2.5 py-1 text-[10.5px] font-extrabold text-[var(--ps-text)] tabular-nums"
                                >
                                  {wpFareMode === 'relative_delta'
                                    ? `Base ₹${baseFareNum.toLocaleString('en-IN')} ${deltaSign} ₹${deltaAbs.toLocaleString('en-IN')} = ₹${Math.max(0, baseFareNum + rawDelta).toLocaleString('en-IN')}`
                                    : `Fixed ₹${(resolvedStopFare ?? 0).toLocaleString('en-IN')}`}
                                </span>
                              </div>

                              {wpFareMode === 'relative_delta' ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5">
                                    {(['-', '+'] as const).map((sign) => (
                                      <button
                                        key={sign}
                                        type="button"
                                        data-testid={`wp-delta-sign-${idx}-${sign === '-' ? 'minus' : 'plus'}`}
                                        onClick={() => {
                                          const nextDelta = sign === '-' ? -deltaAbs : deltaAbs;
                                          setRouteForm((p) => ({
                                            ...p,
                                            waypoints: p.waypoints.map((item, i) =>
                                              i === idx
                                                ? {
                                                    ...item,
                                                    fare_mode: 'relative_delta',
                                                    fare_delta_inr: nextDelta,
                                                    segment_fare_from_origin_inr: Math.max(0, baseFareNum + nextDelta),
                                                  }
                                                : item
                                            ),
                                          }));
                                        }}
                                        className={`h-9 w-9 rounded-md font-mono text-sm font-black cursor-pointer ${
                                          deltaSign === sign
                                            ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                            : 'text-[var(--ps-text-muted)]'
                                        }`}
                                      >
                                        {sign === '-' ? '−' : '+'}
                                      </button>
                                    ))}
                                  </div>
                                  <div className="relative w-28">
                                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                                      ₹
                                    </span>
                                    <input
                                      type="number"
                                      min={0}
                                      data-testid={`wp-delta-input-${idx}`}
                                      value={deltaAbs}
                                      aria-label={`Waypoint ${idx + 1} fare adjustment from base`}
                                      onChange={(e) => {
                                        const mag = Math.max(0, Math.round(Number(e.target.value || 0)));
                                        const nextDelta = deltaSign === '-' ? -mag : mag;
                                        setRouteForm((p) => ({
                                          ...p,
                                          waypoints: p.waypoints.map((item, i) =>
                                            i === idx
                                              ? {
                                                  ...item,
                                                  fare_mode: 'relative_delta',
                                                  fare_delta_inr: nextDelta,
                                                  segment_fare_from_origin_inr: Math.max(0, baseFareNum + nextDelta),
                                                }
                                              : item
                                          ),
                                        }));
                                      }}
                                      className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-6 pr-2 text-xs font-mono font-bold tabular-nums"
                                    />
                                  </div>
                                  {[-1000, -500, 0].map((chip) => (
                                    <button
                                      key={chip}
                                      type="button"
                                      onClick={() =>
                                        setRouteForm((p) => ({
                                          ...p,
                                          waypoints: p.waypoints.map((item, i) =>
                                            i === idx
                                              ? {
                                                  ...item,
                                                  fare_mode: 'relative_delta',
                                                  fare_delta_inr: chip,
                                                  segment_fare_from_origin_inr: Math.max(0, baseFareNum + chip),
                                                }
                                              : item
                                          ),
                                        }))
                                      }
                                      className="min-h-[34px] rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[10.5px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer tabular-nums"
                                    >
                                      {chip === 0 ? '+₹0' : `−₹${Math.abs(chip).toLocaleString('en-IN')}`}
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <div className="relative w-36">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                                    ₹
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    value={wp.segment_fare_from_origin_inr ?? ''}
                                    aria-label={`Waypoint ${idx + 1} fixed segment fare`}
                                    placeholder="Fare ₹"
                                    onChange={(e) =>
                                      setRouteForm((p) => ({
                                        ...p,
                                        waypoints: p.waypoints.map((item, i) =>
                                          i === idx
                                            ? {
                                                ...item,
                                                fare_mode: 'fixed',
                                                segment_fare_from_origin_inr:
                                                  e.target.value.trim() === ''
                                                    ? null
                                                    : Math.max(0, Math.round(Number(e.target.value))),
                                              }
                                            : item
                                        ),
                                      }))
                                    }
                                    className="min-h-[40px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-6 pr-2 text-xs font-mono font-bold tabular-nums"
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="font-mono text-[10px] font-black text-[var(--ps-accent)]">
                                #{idx + 1}
                              </span>
                              <span className="font-bold text-[var(--ps-text)] truncate">
                                {wp.stop_name}
                              </span>
                              {wp.is_major_endpoint && (
                                <span
                                  data-testid={`wp-major-badge-${idx}`}
                                  className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-extrabold text-amber-700 dark:text-amber-300"
                                >
                                  <Star className="h-2.5 w-2.5 fill-current" />
                                  Major
                                </span>
                              )}
                              {wp.distance_km != null && wp.distance_km > 0 && (
                                <span className="rounded-md bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                                  {wp.distance_km.toFixed(1)} km
                                </span>
                              )}
                              <span className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                                +{wp.offset_mins}m
                              </span>
                              {resolvedStopFare !== null && (
                                <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)] tabular-nums">
                                  ₹{resolvedStopFare.toLocaleString('en-IN')}
                                  {wpFareMode === 'relative_delta' && (
                                    <span className="text-[var(--ps-text-muted)] ml-1">
                                      ({rawDelta === 0 ? 'Base' : `${deltaSign}₹${deltaAbs.toLocaleString('en-IN')}`})
                                    </span>
                                  )}
                                </span>
                              )}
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
                                        i === idx
                                          ? { ...item, boarding_allowed: e.target.checked }
                                          : item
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
                                        i === idx
                                          ? { ...item, dropping_allowed: e.target.checked }
                                          : item
                                      ),
                                    }))
                                  }
                                  className="h-3.5 w-3.5 rounded accent-[var(--ps-accent)]"
                                />
                                Drop
                              </label>
                              <button
                                type="button"
                                data-testid={`route-wp-major-toggle-${idx}`}
                                aria-pressed={Boolean(wp.is_major_endpoint)}
                                onClick={() =>
                                  setRouteForm((p) => ({
                                    ...p,
                                    waypoints: p.waypoints.map((item, i) =>
                                      i === idx
                                        ? { ...item, is_major_endpoint: !item.is_major_endpoint }
                                        : item
                                    ),
                                  }))
                                }
                                title="Highlight as a major endpoint in search & Explore"
                                className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[10px] font-bold cursor-pointer transition-colors ${
                                  wp.is_major_endpoint
                                    ? 'border-amber-500/50 bg-amber-500/14 text-amber-700 dark:text-amber-300'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)]'
                                }`}
                              >
                                <Star className={`h-3 w-3 ${wp.is_major_endpoint ? 'fill-current' : ''}`} />
                                <span className="hidden sm:inline">Major Endpoint</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingWaypointIdx(idx)}
                                data-testid={`route-wp-edit-${idx}`}
                                className="inline-flex h-8 items-center rounded-md border border-[var(--ps-border)] px-2 text-[10px] font-bold hover:border-[var(--ps-accent)] cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveWaypoint(idx, -1)}
                                className="inline-flex h-8 w-7 items-center justify-center rounded-md border border-[var(--ps-border)] text-[10px] font-bold disabled:opacity-40 cursor-pointer"
                                aria-label={`Move ${wp.stop_name} up`}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={idx === routeForm.waypoints.length - 1}
                                onClick={() => handleMoveWaypoint(idx, 1)}
                                className="inline-flex h-8 w-7 items-center justify-center rounded-md border border-[var(--ps-border)] text-[10px] font-bold disabled:opacity-40 cursor-pointer"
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
                                className="inline-flex h-8 w-7 items-center justify-center text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                        {wpErr && (
                          <p
                            data-field-error="true"
                            className="text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                          >
                            {wpErr}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Structured {Destination} Dropping Points Chip Adder */}
            <div
              data-testid="route-dropping-section"
              className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2.5"
            >
              <span className="block font-extrabold text-[var(--ps-text)]">
                {routeForm.destination_city || 'Destination'} Dropping Points
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-5">
                  <input
                    type="text"
                    value={newDroppingName}
                    onChange={(e) => setNewDroppingName(e.target.value)}
                    placeholder="Stop / Stand / Gate name"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                  />
                </div>
                <div className="sm:col-span-5">
                  <input
                    type="text"
                    value={newDroppingLandmark}
                    onChange={(e) => setNewDroppingLandmark(e.target.value)}
                    placeholder="Landmark (optional)"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddDroppingPoint}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
              </div>

              {routeForm.dropping_points.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {routeForm.dropping_points.map((pt, idx) => (
                    <span
                      key={`${pt.name}-${idx}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ps-text)]"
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
                            dropping_points: p.dropping_points.filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label={`Remove ${pt.name}`}
                        className="text-[var(--ps-text-muted)] hover:text-rose-600 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* v42j: Route-level return-leg stand / counter override */}
            <RouteStandOverrideCard
              parentStandLabel={parentVehicle?.stand_locality || null}
              value={{
                originStandId: routeForm.origin_stand_id,
                originCounterListingId: routeForm.origin_counter_listing_id,
                allowOriginCounterStaffOps: routeForm.allow_origin_counter_staff_ops,
                counterCommissionType: routeForm.counter_commission_type,
                counterCommissionValue: routeForm.counter_commission_value,
              }}
              onChange={(next) =>
                setRouteForm((p) => ({
                  ...p,
                  origin_stand_id: next.originStandId,
                  origin_counter_listing_id: next.originCounterListingId,
                  allow_origin_counter_staff_ops: next.allowOriginCounterStaffOps,
                  counter_commission_type: next.counterCommissionType,
                  counter_commission_value: next.counterCommissionValue,
                }))
              }
            />

            {/* v42m: Independent Custom Home Pickup & Drop-Off Policy */}
            <DoorstepPolicyCards
              originLabel={routeForm.origin_city}
              destinationLabel={routeForm.destination_city}
              pickup={{
                enabled: routeForm.custom_pickup_enabled,
                feeInr: routeForm.custom_pickup_fee_inr,
                feeMode: routeForm.custom_pickup_fee_mode,
                radiusKm: routeForm.custom_pickup_radius_km,
                areaNote: routeForm.custom_pickup_area_note,
              }}
              dropoff={{
                enabled: routeForm.custom_dropoff_enabled,
                feeInr: routeForm.custom_dropoff_fee_inr,
                feeMode: routeForm.custom_dropoff_fee_mode,
                radiusKm: routeForm.custom_dropoff_radius_km,
                areaNote: routeForm.custom_dropoff_area_note,
              }}
              onPickupChange={(next) =>
                setRouteForm((p) => ({
                  ...p,
                  custom_pickup_enabled: next.enabled,
                  custom_pickup_fee_inr: next.feeInr,
                  custom_pickup_fee_mode: next.feeMode,
                  custom_pickup_radius_km: next.radiusKm,
                  custom_pickup_area_note: next.areaNote,
                }))
              }
              onDropoffChange={(next) =>
                setRouteForm((p) => ({
                  ...p,
                  custom_dropoff_enabled: next.enabled,
                  custom_dropoff_fee_inr: next.feeInr,
                  custom_dropoff_fee_mode: next.feeMode,
                  custom_dropoff_radius_km: next.radiusKm,
                  custom_dropoff_area_note: next.areaNote,
                }))
              }
            />
          </div>
        )}

        {/* ===================================================== */}
        {/* STEP 3: SEATS & PRICING                               */}
        {/* ===================================================== */}
        {routeModalStep === 'seats' && (
          <div data-testid="route-step-panel-seats" className="space-y-4 text-xs">
            {/* 3-Way Seat Configuration Mode */}
            <div
              role="radiogroup"
              aria-label="Seat configuration mode"
              className="grid grid-cols-1 sm:grid-cols-3 gap-2"
            >
              {[
                {
                  id: 'inherit_vehicle' as const,
                  label: 'Use Vehicle Seat Map',
                  desc: parentVehicle?.seat_layout_json
                    ? `Inherits ${parentVehicle.seat_layout_json.cells.filter((c) => c.kind === 'seat').length}-seat map`
                    : 'No map saved on vehicle yet',
                  disabled: !effectiveSeatBuilderEnabled || !parentVehicle?.seat_layout_json,
                },
                {
                  id: 'custom_matrix' as const,
                  label: 'Customize Map for Route',
                  desc: '3-state 2D seat layout & fares',
                  disabled: !effectiveSeatBuilderEnabled,
                },
                {
                  id: 'per_person' as const,
                  label: 'Per-Person (Open)',
                  desc: 'Flat fare · All plans',
                  disabled: false,
                },
              ].map((opt) => {
                const active = seatConfigMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={opt.disabled}
                    data-testid={`route-seat-mode-${opt.id}`}
                    onClick={() => {
                      setSeatConfigMode(opt.id);
                      if (opt.id === 'per_person') {
                        setRouteForm((p) => ({
                          ...p,
                          seat_pricing_mode: 'per_person',
                          seat_layout: 'counter_quota',
                        }));
                      } else if (opt.id === 'inherit_vehicle') {
                        const inherited = buildVehicleInheritedMatrix(
                          Number(routeForm.base_fare_inr || 0)
                        );
                        if (inherited) {
                          setRouteForm((p) => ({
                            ...p,
                            seat_pricing_mode: 'per_seat',
                            seat_matrix_rows: inherited.rows,
                            seat_matrix_cols: inherited.cols,
                            seat_matrix_json: inherited.cells,
                            total_seats: String(
                              inherited.cells.filter((c) => c.cell_type === 'seat').length
                            ),
                          }));
                        }
                      } else {
                        setRouteForm((p) => ({
                          ...p,
                          seat_pricing_mode: 'per_seat',
                          seat_layout: p.seat_layout === 'counter_quota' ? '2x2_32' : p.seat_layout,
                        }));
                      }
                    }}
                    className={`min-h-[56px] rounded-xl border p-3 text-left transition-colors ${
                      opt.disabled
                        ? 'opacity-50 cursor-not-allowed border-[var(--ps-border)] bg-[var(--ps-surface-alt)]'
                        : active
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 cursor-pointer'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:bg-[var(--ps-surface-alt)] cursor-pointer'
                    }`}
                  >
                    <span className="block font-extrabold text-[var(--ps-text)]">
                      {opt.label}
                    </span>
                    <span className="block text-[10.5px] text-[var(--ps-text-muted)]">
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>

            {seatConfigMode === 'per_person' || !effectiveSeatBuilderEnabled ? (
              <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-4 space-y-2">
                <label className="block text-[11px] font-bold text-[var(--ps-text-muted)]">
                  Total Passenger Capacity *
                </label>
                <input
                  type="number"
                  min={1}
                  max={80}
                  data-testid="route-open-total-seats-input"
                  value={routeForm.total_seats}
                  onChange={(e) => {
                    markRouteTouched('totalSeats');
                    setRouteForm((p) => ({ ...p, total_seats: e.target.value }));
                  }}
                  className="min-h-[44px] w-36 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-xs tabular-nums text-[var(--ps-text)]"
                />
                <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                  Passengers book seats by count at ₹{Number(routeForm.base_fare_inr || 0).toLocaleString('en-IN')} per person.
                </p>
                {showRouteFieldError('seats', 'totalSeats') && (
                  <p
                    data-field-error="true"
                    className="text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                  >
                    {showRouteFieldError('seats', 'totalSeats')}
                  </p>
                )}
              </div>
            ) : (
              (() => {
                const assignedForRoute = editingRouteId
                  ? allRouteAssignments
                      .filter((a) => a.route_id === editingRouteId && a.is_active)
                      .map((a) => ({
                        assignment: a,
                        vehicle: ownerVehicles.find((v) => v.id === a.vehicle_listing_id) || null,
                      }))
                      .filter((x) => Boolean(x.vehicle))
                  : [];
                const activePreviewEntry =
                  assignedForRoute.find((x) => x.vehicle?.id === routePreviewVehicleId) ||
                  assignedForRoute.find((x) => x.vehicle?.id === parentVehicle?.id) ||
                  assignedForRoute[0] ||
                  null;
                const previewVeh = activePreviewEntry?.vehicle || parentVehicle;
                const previewAssign = activePreviewEntry?.assignment || null;

                const handleSaveRoutePreviewBlockedSeats = async (nextBlocked: string[]) => {
                  if (!previewAssign || !editingRouteId || !previewVeh) return;
                  setAllRouteAssignments((prev) =>
                    prev.map((a) =>
                      a.id === previewAssign.id
                        ? { ...a, default_blocked_seats: nextBlocked }
                        : a
                    )
                  );
                  const { error } = await supabase
                    .from('vehicle_route_assignments')
                    .update({ default_blocked_seats: nextBlocked })
                    .eq('id', previewAssign.id);
                  if (error) {
                    emitNotice('error', error.message || 'Unable to update default seat holds.');
                  } else {
                    emitNotice(
                      'success',
                      nextBlocked.length > 0
                        ? `Updated default holds (${nextBlocked.join(', ')}) for ${previewVeh.title}.`
                        : `Cleared default seat holds for ${previewVeh.title}.`
                    );
                  }
                };

                const handleSaveRoutePreviewSeatOverrides = async (
                  nextOverrides: Record<string, number>
                ) => {
                  if (!previewAssign) return;
                  setAllRouteAssignments((prev) =>
                    prev.map((a) =>
                      a.id === previewAssign.id
                        ? { ...a, seat_price_overrides_json: nextOverrides }
                        : a
                    )
                  );
                  const { error } = await supabase
                    .from('vehicle_route_assignments')
                    .update({ seat_price_overrides_json: nextOverrides })
                    .eq('id', previewAssign.id);
                  if (error) {
                    emitNotice('error', error.message || 'Unable to save seat price override.');
                  }
                };

                return (
                  <div className="space-y-2.5">
                    {assignedForRoute.length >= 1 && (
                      <div className="flex flex-wrap items-center gap-1.5" data-testid="route-step3-vehicle-switcher">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] mr-1">
                          Preview Vehicle:
                        </span>
                        {assignedForRoute.map(({ vehicle: v }) => {
                          if (!v) return null;
                          const active = previewVeh?.id === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              data-testid={`route-preview-veh-${v.id}`}
                              onClick={() => setRoutePreviewVehicleId(v.id)}
                              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold cursor-pointer transition-colors ${
                                active
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                              }`}
                            >
                              <span>{v.title}</span>
                              <span className="font-mono text-[10px] opacity-80">({v.total_seats})</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {seatConfigMode === 'inherit_vehicle' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/6 px-3 py-2 text-[11px]">
                        <span className="text-[var(--ps-text)]">
                          Using <strong>{previewVeh?.title || 'assigned vehicle'}</strong> seat map. Adjust tier fares, overrides &amp; holds below.
                        </span>
                        <button
                          type="button"
                          onClick={handleApplyRouteBaseFareToSeats}
                          className="rounded-lg bg-[var(--ps-accent)] px-2.5 py-1 text-[11px] font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                        >
                          ₹ Apply Base Fare (₹{Number(routeForm.base_fare_inr || 0).toLocaleString('en-IN')})
                        </button>
                      </div>
                    )}

                    <SeatMatrixBuilder
                      mode="route_pricing"
                      pricingMode="per_seat"
                      onPricingModeChange={() => {}}
                      rows={
                        previewVeh?.seat_matrix_rows && previewVeh.seat_matrix_rows > 0
                          ? previewVeh.seat_matrix_rows
                          : routeForm.seat_matrix_rows
                      }
                      cols={
                        previewVeh?.seat_matrix_cols && previewVeh.seat_matrix_cols > 0
                          ? previewVeh.seat_matrix_cols
                          : routeForm.seat_matrix_cols
                      }
                      cells={
                        previewVeh?.seat_matrix_json && previewVeh.seat_matrix_json.length > 0
                          ? previewVeh.seat_matrix_json
                          : routeForm.seat_matrix_json
                      }
                      baseFareInr={Number(routeForm.base_fare_inr || 0)}
                      tierFares={routeForm.tier_fares_json}
                      assignmentTierFares={previewAssign?.tier_fares_override_json}
                      seatPriceOverrides={previewAssign?.seat_price_overrides_json}
                      onSeatPriceOverridesChange={
                        previewAssign ? (next) => void handleSaveRoutePreviewSeatOverrides(next) : undefined
                      }
                      defaultBlockedSeats={previewAssign?.default_blocked_seats || []}
                      onDefaultBlockedSeatsChange={
                        previewAssign ? (next) => void handleSaveRoutePreviewBlockedSeats(next) : undefined
                      }
                      onTierFaresChange={(nextTiers) =>
                        setRouteForm((p) => ({ ...p, tier_fares_json: nextTiers }))
                      }
                      vehicleLabel={previewVeh?.title || listingTitle}
                      canUseSeatBuilder={effectiveSeatBuilderEnabled}
                      hideModeSwitcher
                      externalError={
                        routeMatrixDupes.length > 0
                          ? `Duplicate seat name(s): ${routeMatrixDupes.join(', ')}`
                          : showRouteFieldError('seats', 'seatMatrix')
                      }
                      onMatrixChange={() => {}}
                    />

                    {/* v43f: Segment Seat Reuse Policy, Min Segment Fare & Stop-to-Stop Fare Matrix */}
                    <div
                      data-testid="step3-segment-policy-card"
                      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={routeForm.allow_segment_seat_reuse}
                          data-testid="route-allow-seat-reuse-toggle"
                          onClick={() =>
                            setRouteForm((p) => ({
                              ...p,
                              allow_segment_seat_reuse: !p.allow_segment_seat_reuse,
                            }))
                          }
                          className="sm:col-span-8 flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 text-left cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[var(--ps-text)]">
                              Allow mid-route seat reuse
                            </p>
                            <p className="text-[10.5px] text-[var(--ps-text-muted)]">
                              Re-sell vacated seats on non-overlapping legs (e.g. 0→1 &amp; 1→4).
                            </p>
                          </div>
                          <span
                            className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${
                              routeForm.allow_segment_seat_reuse
                                ? 'bg-[var(--ps-accent)]'
                                : 'bg-[var(--ps-border)]'
                            }`}
                          >
                            <span
                              className={`block h-5 w-5 rounded-full bg-[var(--ps-surface)] shadow-xs transition-transform ${
                                routeForm.allow_segment_seat_reuse ? 'translate-x-5' : ''
                              }`}
                            />
                          </span>
                        </button>
                        <label className="sm:col-span-4 block space-y-1">
                          <span className="block text-[10.5px] font-bold text-[var(--ps-text-muted)]">
                            Min Segment Fare (₹)
                          </span>
                          <div className="relative">
                            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ps-text-muted)]">
                              ₹
                            </span>
                            <input
                              type="number"
                              min={0}
                              data-testid="route-min-segment-fare-input"
                              value={routeForm.min_segment_fare_inr}
                              onChange={(e) =>
                                setRouteForm((p) => ({
                                  ...p,
                                  min_segment_fare_inr: e.target.value,
                                }))
                              }
                              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-6 pr-2.5 font-mono text-xs font-bold tabular-nums text-[var(--ps-text)]"
                            />
                          </div>
                        </label>
                      </div>

                      {routeForm.waypoints.length > 0 && (() => {
                        const baseNum = Math.max(0, Math.round(Number(routeForm.base_fare_inr || 0)));
                        const minSegNum = Math.max(0, Math.round(Number(routeForm.min_segment_fare_inr || 0)));
                        const routeLike = {
                          origin_city: routeForm.origin_city || 'Origin',
                          destination_city: routeForm.destination_city || 'Destination',
                          waypoints: routeForm.waypoints,
                          base_fare_inr: baseNum,
                          route_distance_km: routeForm.route_distance_km,
                          min_segment_fare_inr: minSegNum,
                          stop_pair_fares_json: routeForm.stop_pair_fares_json || {},
                        };
                        const canonical = buildCanonicalRouteStops(routeLike, baseNum);
                        const pairs: Array<{
                          key: string;
                          boardName: string;
                          dropName: string;
                          isFull: boolean;
                          resolvedFare: number;
                          autoFare: number;
                          hasOverride: boolean;
                        }> = [];
                        for (let i = 0; i < canonical.length - 1; i += 1) {
                          if (!canonical[i].allowBoarding) continue;
                          for (let j = i + 1; j < canonical.length; j += 1) {
                            if (!canonical[j].allowDropping) continue;
                            const key = `${i}:${j}`;
                            const withOv = resolveSegmentBaseFare(routeLike, i, j, baseNum);
                            const withoutOv = resolveSegmentBaseFare(
                              { ...routeLike, stop_pair_fares_json: {} },
                              i,
                              j,
                              baseNum
                            );
                            pairs.push({
                              key,
                              boardName: canonical[i].name,
                              dropName: canonical[j].name,
                              isFull: i === 0 && j === canonical.length - 1,
                              resolvedFare: withOv.fareInr,
                              autoFare: withoutOv.fareInr,
                              hasOverride: withOv.isOverride,
                            });
                          }
                        }
                        const overrideCount = pairs.filter((pr) => pr.hasOverride).length;
                        return (
                          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] overflow-hidden">
                            <button
                              type="button"
                              data-testid="toggle-stop-pair-matrix-btn"
                              onClick={() => setStopPairMatrixOpen((v) => !v)}
                              className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left cursor-pointer"
                            >
                              <div className="min-w-0">
                                <span className="text-xs font-extrabold text-[var(--ps-text)]">
                                  Stop-to-Stop Fare Matrix (Auto + Overrides)
                                </span>
                                <span className="ml-2 rounded-full bg-[var(--ps-bg)] border border-[var(--ps-border)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                                  {pairs.length} pairs{overrideCount > 0 ? ` · ${overrideCount} custom` : ''}
                                </span>
                              </div>
                              <ChevronDown
                                className={`h-4 w-4 shrink-0 text-[var(--ps-text-muted)] transition-transform ${
                                  stopPairMatrixOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                            {stopPairMatrixOpen && (
                              <div
                                data-testid="stop-pair-matrix-panel"
                                className="border-t border-[var(--ps-border)] p-3 space-y-2 max-h-72 overflow-y-auto overscroll-contain"
                              >
                                {pairs.map((pr) => (
                                  <div
                                    key={pr.key}
                                    data-testid={`stop-pair-row-${pr.key}`}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 py-2 text-[11px]"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="font-bold text-[var(--ps-text)] truncate">
                                        {pr.boardName} → {pr.dropName}
                                      </p>
                                      <p className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                                        {pr.hasOverride
                                          ? `Custom override (Auto ₹${pr.autoFare.toLocaleString('en-IN')})`
                                          : pr.isFull
                                            ? `Full Route · ₹${pr.autoFare.toLocaleString('en-IN')}`
                                            : `Auto ₹${pr.autoFare.toLocaleString('en-IN')}`}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <div className="relative w-24">
                                        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-[var(--ps-text-muted)]">
                                          ₹
                                        </span>
                                        <input
                                          type="number"
                                          min={0}
                                          data-testid={`stop-pair-input-${pr.key}`}
                                          placeholder={String(pr.autoFare)}
                                          value={
                                            pr.hasOverride
                                              ? String(routeForm.stop_pair_fares_json[pr.key] ?? '')
                                              : ''
                                          }
                                          aria-label={`Override fare for ${pr.boardName} to ${pr.dropName}`}
                                          onChange={(e) => {
                                            const raw = e.target.value.trim();
                                            setRouteForm((p) => {
                                              const next = { ...(p.stop_pair_fares_json || {}) };
                                              if (raw === '') {
                                                delete next[pr.key];
                                              } else {
                                                const v = Math.max(0, Math.round(Number(raw) || 0));
                                                next[pr.key] = v;
                                              }
                                              return { ...p, stop_pair_fares_json: next };
                                            });
                                          }}
                                          className="min-h-[38px] w-full rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-5 pr-2 font-mono text-xs font-bold tabular-nums text-[var(--ps-text)]"
                                        />
                                      </div>
                                      {pr.hasOverride && (
                                        <button
                                          type="button"
                                          data-testid={`stop-pair-reset-${pr.key}`}
                                          onClick={() =>
                                            setRouteForm((p) => {
                                              const next = { ...(p.stop_pair_fares_json || {}) };
                                              delete next[pr.key];
                                              return { ...p, stop_pair_fares_json: next };
                                            })
                                          }
                                          className="min-h-[38px] rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 text-[10px] font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer whitespace-nowrap"
                                        >
                                          Reset to Auto
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* v43e: Read-only Waypoint Stop Fares Summary in Step 3 */}
                    {routeForm.waypoints.length > 0 && (
                      <div
                        data-testid="step3-waypoint-fares-summary"
                        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                            <span>Waypoint Stop Fares Summary</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setRouteModalStep('stops')}
                            className="text-[11px] font-bold text-[var(--ps-accent)] hover:underline cursor-pointer"
                          >
                            Edit stops →
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {routeForm.waypoints.map((wp, idx) => {
                            const baseNum = Math.max(0, Math.round(Number(routeForm.base_fare_inr || 0)));
                            const resolved = resolveWaypointFareInr(wp, baseNum) ?? baseNum;
                            const isRel = wp.fare_mode !== 'fixed' && wp.fare_delta_inr != null;
                            const d = Number(wp.fare_delta_inr || 0);
                            return (
                              <div
                                key={`sum-wp-${idx}`}
                                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 py-2 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <p className="font-bold text-[var(--ps-text)] truncate">
                                    #{idx + 1} {wp.stop_name}
                                  </p>
                                  <p className="text-[10px] text-[var(--ps-text-muted)] tabular-nums">
                                    {wp.distance_km ? `${wp.distance_km.toFixed(1)} km · ` : ''}+{wp.offset_mins}m
                                    {isRel ? ` · Base ${d >= 0 ? '+' : '−'}₹${Math.abs(d).toLocaleString('en-IN')}` : ' · Fixed'}
                                  </p>
                                </div>
                                <span className="shrink-0 font-mono text-xs font-extrabold text-[var(--ps-text)] tabular-nums">
                                  ₹{resolved.toLocaleString('en-IN')}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        )}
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
                      {formatHumanDepartureDate(counterModalSchedule.travel_date)} ·{' '}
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
      <PublishDepartureModal
        isOpen={publishModalState.open}
        onClose={() => setPublishModalState((prev) => ({ ...prev, open: false }))}
        initialMode={publishModalState.mode}
        initialRouteId={publishModalState.routeId}
        initialStartDate={publishModalState.initialStartDate}
        initialRangePreset={publishModalState.initialRangePreset}
        routes={routes}
        schedules={schedules}
        parentVehicle={parentVehicle}
        delegatedDrivers={delegatedDrivers}
        hubId={isRealHubUuid(hubId) ? hubId : isRealHubUuid(activeHub?.id) ? activeHub!.id : null}
        listingId={listingId}
        vehicleListingId={vehicleListingId}
        todayYmd={todayYmd}
        isRealHubUuid={isRealHubUuid}
        onNotify={emitNotice}
        onPublished={() => void loadBusOperations()}
      />
      <TicketStubPrintModal
        open={Boolean(printStub)}
        ticket={printStub}
        onClose={() => setPrintStub(null)}
      />

      <DeparturePickupDropMapModal
        isOpen={Boolean(dispatchModalState)}
        scheduleId={dispatchModalState?.scheduleId || null}
        initialLeg={dispatchModalState?.leg || 'pickup'}
        onClose={() => setDispatchModalState(null)}
        onStatusChanged={() => void loadBusOperations()}
      />

      <ExtendRouteScheduleModal
        open={Boolean(extendModalState)}
        onClose={() => setExtendModalState(null)}
        route={extendModalState?.route || null}
        returnRoute={extendModalState?.returnRoute || null}
        schedules={schedules}
        vehicleListingId={vehicleListingId}
        onExtended={(msg) => {
          emitNotice('success', msg);
          void loadBusOperations();
        }}
      />

      {/* v43a: Assign Existing Route Modal (M:N Library Link) */}
      <FormModal
        isOpen={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        title="Assign Existing Route"
        subtitle={parentVehicle ? `Link a route from your library to ${parentVehicle.title}` : 'Link a shared route'}
        submitLabel={isAssigningRoute ? 'Assigning...' : 'Assign Route'}
        isSubmitting={isAssigningRoute}
        isDirty={Boolean(assignSelectedRouteId || assignFareOverride || assignDurationOverride)}
        isValid={Boolean(assignSelectedRouteId)}
        maxWidthClassName="max-w-lg"
        onSubmit={() => void handleAssignExistingRoute()}
      >
        <div className="space-y-3.5 text-xs">
          <div>
            <label className="mb-1 block font-bold text-[var(--ps-text)]">
              Route From Your Library *
            </label>
            <CustomSelectModal
              value={assignSelectedRouteId}
              onChange={(val) => setAssignSelectedRouteId(val)}
              placeholder="Choose a route to share with this vehicle..."
              options={libraryRoutes
                .filter((lr) => !routes.some((r) => r.id === lr.id))
                .map((lr) => ({
                  value: lr.id,
                  label: lr.route_name,
                  description: `${lr.origin_city} → ${lr.destination_city} · ₹${lr.base_fare_inr}${lr.return_route_id ? ' · Has linked return' : ''}`,
                }))}
            />
            {libraryRoutes.filter((lr) => !routes.some((r) => r.id === lr.id)).length === 0 && (
              <p className="mt-1 text-[11px] text-[var(--ps-text-muted)]">
                All routes in your library are already assigned to this vehicle.
              </p>
            )}
          </div>

          <label className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 cursor-pointer">
            <div>
              <span className="block font-bold text-[var(--ps-text)]">Include linked return leg</span>
              <span className="block text-[10px] text-[var(--ps-text-muted)]">
                Assign both outbound &amp; return legs in one step
              </span>
            </div>
            <input
              type="checkbox"
              checked={assignIncludeReturn}
              onChange={(e) => setAssignIncludeReturn(e.target.checked)}
              className="h-4 w-4 accent-[var(--ps-accent)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Base Fare Override (₹)
              </label>
              <input
                type="number"
                min={0}
                inputMode="numeric"
                value={assignFareOverride}
                onChange={(e) => setAssignFareOverride(e.target.value)}
                placeholder="Use route default"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-xs font-bold text-[var(--ps-text)]"
              />
            </div>
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                Duration Override (mins)
              </label>
              <input
                type="number"
                min={15}
                inputMode="numeric"
                value={assignDurationOverride}
                onChange={(e) => setAssignDurationOverride(e.target.value)}
                placeholder="e.g. 480 (optional)"
                className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-xs font-bold text-[var(--ps-text)]"
              />
            </div>
          </div>
        </div>
      </FormModal>

      {/* v43a: Per-Vehicle Route Overrides Modal */}
      <FormModal
        isOpen={Boolean(overrideModalRoute)}
        onClose={() => setOverrideModalRoute(null)}
        title="Vehicle Overrides"
        subtitle={
          overrideModalRoute
            ? `${parentVehicle?.title || 'This vehicle'} on ${overrideModalRoute.route_name}`
            : ''
        }
        submitLabel={isSavingOverride ? 'Saving...' : 'Save Overrides'}
        isSubmitting={isSavingOverride}
        isDirty={true}
        isValid={true}
        maxWidthClassName="max-w-xl"
        onSubmit={() => void handleSaveVehicleOverride()}
      >
        {overrideModalRoute && (
          <div className="space-y-3.5 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                  Base Fare Override (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  data-testid="override-fare-input"
                  value={overrideFareInr}
                  onChange={(e) => setOverrideFareInr(e.target.value)}
                  placeholder={`Route default ₹${overrideModalRoute.base_fare_inr}`}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-xs font-bold text-[var(--ps-text)]"
                />
              </div>
              <div>
                <label className="mb-1 block font-bold text-[var(--ps-text-muted)]">
                  Duration Override (mins)
                </label>
                <input
                  type="number"
                  min={15}
                  inputMode="numeric"
                  data-testid="override-duration-input"
                  value={overrideDurationMins}
                  onChange={(e) => setOverrideDurationMins(e.target.value)}
                  placeholder={`Route default ${overrideModalRoute.estimated_duration_mins || 120}m`}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-mono text-xs font-bold text-[var(--ps-text)]"
                />
              </div>
            </div>

            <SeatMatrixBuilder
              mode="route_pricing"
              pricingMode="per_seat"
              onPricingModeChange={() => {}}
              rows={parentVehicle?.seat_matrix_rows || overrideModalRoute.seat_matrix_rows || 3}
              cols={parentVehicle?.seat_matrix_cols || overrideModalRoute.seat_matrix_cols || 4}
              cells={
                parentVehicle?.seat_matrix_json && parentVehicle.seat_matrix_json.length > 0
                  ? parentVehicle.seat_matrix_json
                  : overrideModalRoute.seat_matrix_json || []
              }
              baseFareInr={
                overrideFareInr.trim() !== ''
                  ? Number(overrideFareInr)
                  : overrideModalRoute.base_fare_inr
              }
              tierFares={overrideModalRoute.tier_fares_json || {}}
              assignmentTierFares={overrideTierFares}
              onTierFaresChange={setOverrideTierFares}
              seatPriceOverrides={overrideSeatPrices}
              onSeatPriceOverridesChange={setOverrideSeatPrices}
              defaultBlockedSeats={overrideDefaultBlockedSeats}
              onDefaultBlockedSeatsChange={setOverrideDefaultBlockedSeats}
              vehicleLabel={parentVehicle?.title || listingTitle}
              canUseSeatBuilder={true}
              hideModeSwitcher
              onMatrixChange={() => {}}
            />
          </div>
        )}
      </FormModal>

      {/* v43a: Backup Vehicle Swap Modal */}
      <FormModal
        isOpen={Boolean(swapModalSchedule)}
        onClose={() => setSwapModalSchedule(null)}
        title="Swap Vehicle"
        subtitle={
          swapModalSchedule
            ? `${swapModalSchedule.travel_date} · ${formatClockTime12h(swapModalSchedule.departure_time)}`
            : ''
        }
        submitLabel={isSwappingVehicle ? 'Swapping...' : 'Confirm Swap'}
        isSubmitting={isSwappingVehicle}
        isDirty={Boolean(swapTargetVehicleId)}
        isValid={Boolean(swapTargetVehicleId)}
        maxWidthClassName="max-w-md"
        onSubmit={() => void handleSwapScheduleVehicle()}
      >
        {swapModalSchedule && (
          <div className="space-y-3.5 text-xs">
            <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[11px] text-[var(--ps-text-muted)]">
              Swapping is blocked automatically if the replacement vehicle has fewer seats or is missing an already-booked seat label.
            </div>
            <div>
              <label className="mb-1 block font-bold text-[var(--ps-text)]">
                Replacement Vehicle *
              </label>
              <CustomSelectModal
                value={swapTargetVehicleId}
                onChange={setSwapTargetVehicleId}
                placeholder="Choose another vehicle in your fleet..."
                options={ownerVehicles
                  .filter((v) => v.id !== swapModalSchedule.vehicle_listing_id)
                  .map((v) => ({
                    value: v.id,
                    label: v.title,
                    description: `${v.vehicle_reg_no || 'No reg'} · ${v.total_seats} seats`,
                  }))}
              />
            </div>

            {swapModalSchedule.schedule_group_id && (
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'single', label: 'This trip only' },
                    { id: 'future_series', label: 'This & future series' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSwapScope(opt.id)}
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                      swapScope === opt.id
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </FormModal>

      {/* v43d: Assign / Swap Driver Modal */}
      <FormModal
        isOpen={Boolean(driverModalSchedule)}
        onClose={() => setDriverModalSchedule(null)}
        title="Assign / Swap Driver"
        subtitle={
          driverModalSchedule
            ? `${driverModalSchedule.travel_date} · ${formatClockTime12h(driverModalSchedule.departure_time)}`
            : ''
        }
        submitLabel={isAssigningDriver ? 'Saving...' : 'Assign Driver'}
        isSubmitting={isAssigningDriver}
        isDirty={Boolean(driverTargetUserId)}
        isValid={Boolean(driverTargetUserId)}
        maxWidthClassName="max-w-md"
        onSubmit={() => void handleAssignScheduleDriver()}
      >
        {driverModalSchedule && (
          <div className="space-y-3 text-xs">
            <p className="text-[var(--ps-text-muted)]">
              The assigned driver gets trip access in <strong>Staff &amp; Crew → My Assigned Trips</strong> to broadcast live GPS, update trip status, and scan boarding QRs.
            </p>
            <div>
              <CustomSelectModal
                label="Select Driver *"
                value={driverTargetUserId}
                onChange={setDriverTargetUserId}
                testId="assign-driver-select"
                options={[
                  ...(parentVehicle?.owner_id
                    ? [
                        {
                          value: parentVehicle.owner_id,
                          label: 'Owner (Self)',
                          description: 'Primary vehicle owner account',
                        },
                      ]
                    : []),
                  ...delegatedDrivers
                    .filter((d) => d.id !== parentVehicle?.owner_id)
                    .map((d) => ({
                      value: d.id,
                      label: d.name,
                      description:
                        d.role === 'vehicle_driver'
                          ? 'Bus / Vehicle Driver'
                          : d.role === 'conductor'
                            ? 'Conductor'
                            : d.role === 'station_manager'
                              ? 'Station Manager'
                              : d.email || 'Active Crew',
                    })),
                ]}
              />
            </div>

            {driverModalSchedule.schedule_group_id && (
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'single', label: 'Only this trip' },
                    { id: 'future_series', label: 'This & future in series' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`assign-driver-scope-${opt.id}`}
                    onClick={() => setDriverScope(opt.id)}
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                      driverScope === opt.id
                        ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </FormModal>

      <ArchiveHistoryModal
        open={archiveModalOpen}
        onClose={() => setArchiveModalOpen(false)}
        archivedSchedules={archivedSchedules}
        archivedRoutes={archivedRoutes}
        tickets={tickets}
        vehicleTitle={parentVehicle?.title || listingTitle || null}
        isStaffMode={isStaffMode}
        restoringRouteId={restoringRouteId}
        onRestoreRoute={(rt) => void handleRestoreRoute(rt)}
        onPrintStub={(stub) => setPrintStub(stub)}
      />

      {isHydrated &&
        seriesScopeDialog &&
        createPortal(
          <AnimatePresence>
            <div
              role="dialog"
              aria-modal="true"
              aria-label={
                seriesScopeDialog.action === 'cancel'
                  ? 'Cancel departure scope'
                  : 'Shift delay buffer scope'
              }
              data-testid="series-scope-dialog"
              className="fixed inset-0 z-[115] flex items-end sm:items-center justify-center p-0 sm:p-4"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setSeriesScopeDialog(null)}
                className="absolute inset-0 bg-black/55 backdrop-blur-xs"
              />
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 20, scale: 0.98 }}
                transition={{ duration: 0.16 }}
                className="relative z-10 w-full max-w-sm rounded-t-2xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 shadow-2xl space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-extrabold text-[var(--ps-text)]">
                      {seriesScopeDialog.action === 'cancel'
                        ? 'Cancel Departure'
                        : 'Shift Delay Buffer (+30m)'}
                    </h4>
                    <p className="text-xs text-[var(--ps-text-muted)] mt-0.5">
                      Apply to only{' '}
                      <strong className="text-[var(--ps-text)]">
                        {formatHumanDepartureDate(seriesScopeDialog.schedule.travel_date)}
                      </strong>{' '}
                      or this and all future trips in the series?
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSeriesScopeDialog(null)}
                    aria-label="Close scope dialog"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] text-[var(--ps-text-muted)] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    data-testid="scope-single-btn"
                    onClick={() => {
                      const { schedule, action } = seriesScopeDialog;
                      setSeriesScopeDialog(null);
                      if (action === 'cancel') {
                        void handleSeriesAction(schedule, 'single', 'cancel');
                      } else {
                        void handleSeriesAction(schedule, 'single', 'shift_buffer', {
                          delay_buffer_mins: Number(schedule.delay_buffer_mins || 0) + 30,
                        });
                      }
                    }}
                    className={`w-full min-h-[44px] rounded-xl border px-3 text-xs font-extrabold cursor-pointer ${
                      seriesScopeDialog.action === 'cancel'
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                    }`}
                  >
                    Only this trip
                  </button>
                  <button
                    type="button"
                    data-testid="scope-future-series-btn"
                    onClick={() => {
                      const { schedule, action } = seriesScopeDialog;
                      setSeriesScopeDialog(null);
                      if (action === 'cancel') {
                        void handleSeriesAction(schedule, 'future_series', 'cancel');
                      } else {
                        void handleSeriesAction(schedule, 'future_series', 'shift_buffer', {
                          delay_buffer_mins: Number(schedule.delay_buffer_mins || 0) + 30,
                        });
                      }
                    }}
                    className={`w-full min-h-[44px] rounded-xl px-3 text-xs font-extrabold cursor-pointer ${
                      seriesScopeDialog.action === 'cancel'
                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                        : 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    }`}
                  >
                    This &amp; future in series
                  </button>
                </div>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
