'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Armchair,
  Bus,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Home,
  KeyRound,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Ticket,
  User,
  Users,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import {
  DoorstepPinPickerModal,
  type DoorstepPinValue,
} from '@/components/vehicles/DoorstepPinPickerModal';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';
import { toast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/lib/store';
import { supabase } from '@/lib/supabase/client';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import {
  getActiveTiersFromCells,
  normalizeSeatTier,
  SEAT_TIER_META,
} from '@/lib/vehicles/seat-pricing';
import {
  buildCanonicalRouteStops,
  resolveSeatFareForSegment,
  resolveSegmentBaseFare,
} from '@/lib/vehicles/segment-pricing';
import {
  BUS_SEAT_LAYOUT_LABELS,
  BUS_VEHICLE_CATEGORY_LABELS,
  buildBusSeatLayoutGrid,
  buildOrderedRouteStops,
  formatClockTime12h,
  getMatrixDimensions,
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  normalizeSeatMatrix,
  type BusScheduleRecord,
  type BusTicketBookingRecord,
  type SeatMatrixCell,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import { buildPickNDropRideHref } from '@/lib/discovery/pnd-bridge';

export interface BusSeatBookingModalProps {
  open: boolean;
  schedule: BusScheduleRecord | null;
  initialBoardStopIdx?: number | null;
  initialDropStopIdx?: number | null;
  onClose: () => void;
  onBooked?: (booking: BusTicketBookingRecord) => void;
  onViewMyPasses?: () => void;
}

interface SeatMapRpcPayload {
  ok?: boolean;
  booked_seats?: string[];
  blocked_seats?: string[];
  total_seats?: number;
  booked_count?: number;
  available_count?: number;
  seat_pricing_mode?: SeatPricingMode;
  seat_matrix_snapshot?: SeatMatrixCell[];
  allow_segment_seat_reuse?: boolean;
  min_segment_fare_inr?: number;
}

export function BusSeatBookingModal({
  open,
  schedule,
  initialBoardStopIdx = null,
  initialDropStopIdx = null,
  onClose,
  onBooked,
  onViewMyPasses,
}: BusSeatBookingModalProps) {
  const isHydrated = useHydrated();
  const { user, fullName } = useAuth();

  useModalLock(open, onClose);

  const [bookedSeats, setBookedSeats] = useState<string[]>([]);
  const [blockedSeats, setBlockedSeats] = useState<string[]>([]);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [passengerCount, setPassengerCount] = useState<number>(1);
  const [liveAvailableCount, setLiveAvailableCount] = useState<number | null>(null);
  const [livePricingMode, setLivePricingMode] = useState<SeatPricingMode | null>(null);
  const [liveMatrixCells, setLiveMatrixCells] = useState<SeatMatrixCell[]>([]);
  const [isLoadingSeats, setIsLoadingSeats] = useState(false);
  const [seatLoadError, setSeatLoadError] = useState<string | null>(null);

  const [boardingPoint, setBoardingPoint] = useState('');
  const [droppingPoint, setDroppingPoint] = useState('');
  const [allowSegmentReuse, setAllowSegmentReuse] = useState<boolean>(true);
  const [passengerName, setPassengerName] = useState('');
  const [passengerPhone, setPassengerPhone] = useState('');
  const [passengerAge, setPassengerAge] = useState('');
  const [notes, setNotes] = useState('');

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [activeIntent, setActiveIntent] = useState<PaymentIntentRecord | null>(null);
  const [pickupMode, setPickupMode] = useState<'standard_stop' | 'custom_home'>('standard_stop');
  const [pickupPin, setPickupPin] = useState<DoorstepPinValue | null>(null);
  const [pickupLandmark, setPickupLandmark] = useState('');
  const [pickupMapOpen, setPickupMapOpen] = useState(false);
  const [dropoffMode, setDropoffMode] = useState<'standard_stop' | 'custom_home'>('standard_stop');
  const [dropoffPin, setDropoffPin] = useState<DoorstepPinValue | null>(null);
  const [dropoffLandmark, setDropoffLandmark] = useState('');
  const [dropoffMapOpen, setDropoffMapOpen] = useState(false);

  // Explicit Escape-key dismissal (placed after child overlay states to avoid TDZ)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !activeIntent && !pickupMapOpen && !dropoffMapOpen) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose, activeIntent, pickupMapOpen, dropoffMapOpen]);
  const [pendingBooking, setPendingBooking] = useState<BusTicketBookingRecord | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<BusTicketBookingRecord | null>(null);
  const [copiedOtp, setCopiedOtp] = useState(false);

  const route = schedule?.route;
  const farePerSeat = Number(schedule?.fare_inr ?? route?.base_fare_inr ?? 0);
  const customPickupEnabled = Boolean(
    schedule?.custom_pickup_enabled ?? route?.custom_pickup_enabled ?? false
  );
  const customPickupFeeUnit = Math.max(
    0,
    Number(schedule?.custom_pickup_fee_inr ?? route?.custom_pickup_fee_inr ?? 0)
  );
  const customPickupFeeMode: 'per_booking' | 'per_seat' =
    (schedule?.custom_pickup_fee_mode || route?.custom_pickup_fee_mode) === 'per_seat'
      ? 'per_seat'
      : 'per_booking';
  const customDropoffEnabled = Boolean(
    schedule?.custom_dropoff_enabled ?? route?.custom_dropoff_enabled ?? false
  );
  const customDropoffFeeUnit = Math.max(
    0,
    Number(schedule?.custom_dropoff_fee_inr ?? route?.custom_dropoff_fee_inr ?? 0)
  );
  const customDropoffFeeMode: 'per_booking' | 'per_seat' =
    (schedule?.custom_dropoff_fee_mode || route?.custom_dropoff_fee_mode) === 'per_seat'
      ? 'per_seat'
      : 'per_booking';

  useEffect(() => {
    if (open) {
      setPickupMode('standard_stop');
      setPickupPin(null);
      setPickupLandmark('');
      setPickupMapOpen(false);
      setDropoffMode('standard_stop');
      setDropoffPin(null);
      setDropoffLandmark('');
      setDropoffMapOpen(false);
    }
  }, [open, schedule?.id]);

  const effectivePricingMode: SeatPricingMode = useMemo(() => {
    if (livePricingMode) return livePricingMode;
    if (schedule?.seat_pricing_mode === 'per_person') return 'per_person';
    if (route?.seat_pricing_mode === 'per_person') return 'per_person';
    if (route?.seat_layout === 'counter_quota') return 'per_person';
    return 'per_seat';
  }, [livePricingMode, schedule, route]);

  const activeMatrixCells = useMemo<SeatMatrixCell[]>(() => {
    if (liveMatrixCells.length > 0) return liveMatrixCells;
    if (schedule?.seat_matrix_snapshot && schedule.seat_matrix_snapshot.length > 0) {
      return schedule.seat_matrix_snapshot;
    }
    if (route?.seat_matrix_json && route.seat_matrix_json.length > 0) {
      return route.seat_matrix_json;
    }
    return [];
  }, [liveMatrixCells, schedule, route]);

  const customMatrixInfo = useMemo(() => {
    if (activeMatrixCells.length === 0) return null;
    const dims = getMatrixDimensions(activeMatrixCells);
    if (dims.rows <= 0 || dims.cols <= 0) return null;
    const byCoord = new Map<string, SeatMatrixCell>();
    for (const cell of activeMatrixCells) {
      byCoord.set(`${cell.row}:${cell.col}`, cell);
    }
    return { rows: dims.rows, cols: dims.cols, byCoord };
  }, [activeMatrixCells]);

  const maxPerPersonSelectable = useMemo(() => {
    const avail =
      liveAvailableCount ??
      schedule?.available_seats_count ??
      schedule?.total_seats ??
      6;
    return Math.max(0, Math.min(6, avail));
  }, [liveAvailableCount, schedule?.available_seats_count, schedule?.total_seats]);

  const orderedRouteStops = useMemo(() => {
    const wps = normalizeBusRouteWaypoints(route?.waypoints);
    if (!route || wps.length === 0) return [];
    return buildOrderedRouteStops(route, schedule?.departure_time);
  }, [route, schedule?.departure_time]);

  const canonicalStops = useMemo(
    () => buildCanonicalRouteStops(route, farePerSeat),
    [route, farePerSeat]
  );

  const resolvedBoardIdx = useMemo(() => {
    if (canonicalStops.length < 2) return 0;
    const found = canonicalStops.find(
      (s) => s.name.trim().toLowerCase() === boardingPoint.trim().toLowerCase()
    );
    return found ? found.index : 0;
  }, [canonicalStops, boardingPoint]);

  const resolvedDropIdx = useMemo(() => {
    if (canonicalStops.length < 2) return 1;
    const found = canonicalStops.find(
      (s) =>
        s.index > resolvedBoardIdx &&
        s.name.trim().toLowerCase() === droppingPoint.trim().toLowerCase()
    );
    return found ? found.index : canonicalStops.length - 1;
  }, [canonicalStops, resolvedBoardIdx, droppingPoint]);

  const boardingOptions = useMemo<CustomSelectOption[]>(() => {
    if (orderedRouteStops.length > 0) {
      return orderedRouteStops
        .filter((st) => st.boarding_allowed && st.kind !== 'destination')
        .map((st) => ({
          value: st.stop_name,
          label: `${st.stop_name}${st.is_major_endpoint ? ' ★' : ''}`,
          description: st.estimated_time_label
            ? `Est. ${st.estimated_time_label}${st.offset_mins > 0 ? ` (+${st.offset_mins}m)` : ''}${
                st.distance_km ? ` · ${st.distance_km.toFixed(0)} km` : ''
              }`
            : st.kind === 'origin'
              ? 'Main departure point'
              : `Via stop (+${st.offset_mins}m)`,
        }));
    }
    const pts = normalizeBusRoutePoints(route?.boarding_points);
    if (pts.length === 0) {
      const origin = route?.origin_city || 'Churachandpur (Lamka) Bus Counter';
      return [{ value: origin, label: origin, description: 'Main departure point' }];
    }
    return pts.map((pt) => ({
      value: pt.name,
      label: pt.name,
      description: pt.landmark
        ? `${pt.landmark}${pt.time_offset_mins ? ` · +${pt.time_offset_mins}m` : ''}`
        : pt.time_offset_mins
          ? `+${pt.time_offset_mins} mins after departure`
          : undefined,
    }));
  }, [orderedRouteStops, route?.boarding_points, route?.origin_city]);

  let droppingOptions: CustomSelectOption[];
  if (orderedRouteStops.length > 0) {
    const validDrops = orderedRouteStops.filter(
      (st) => st.dropping_allowed && st.index > resolvedBoardIdx
    );
    droppingOptions = validDrops.map((st) => {
      const seg = resolveSegmentBaseFare(route, resolvedBoardIdx, st.index, farePerSeat);
      return {
        value: st.stop_name,
        label: `${st.stop_name}${st.is_major_endpoint ? ' ★' : ''}`,
        description: `${st.estimated_time_label ? `Est. ${st.estimated_time_label}` : `+${st.offset_mins}m`} · ₹${seg.fareInr.toLocaleString('en-IN')}/seat${
          seg.isOverride ? ' (special)' : ''
        }`,
      };
    });
  } else {
    const pts = normalizeBusRoutePoints(route ? route.dropping_points : undefined);
    if (pts.length === 0) {
      const dest = (route ? route.destination_city : '') || 'Destination Stand';
      droppingOptions = [{ value: dest, label: dest, description: 'Final drop point' }];
    } else {
      droppingOptions = pts.map((pt) => ({
        value: pt.name,
        label: pt.name,
        description: pt.landmark || undefined,
      }));
    }
  }

  // Auto-advance dropping station if boarding moves past it along ordered waypoints
  useEffect(() => {
    if (orderedRouteStops.length === 0 || droppingOptions.length === 0) return;
    if (!droppingOptions.some((o) => o.value === droppingPoint)) {
      setDroppingPoint(droppingOptions[droppingOptions.length - 1]?.value || droppingOptions[0].value);
    }
  }, [orderedRouteStops, droppingOptions, droppingPoint]);

  const segmentBaseFareInfo = useMemo(
    () => resolveSegmentBaseFare(route, resolvedBoardIdx, resolvedDropIdx, farePerSeat),
    [route, resolvedBoardIdx, resolvedDropIdx, farePerSeat]
  );
  const isPartialSegment =
    canonicalStops.length >= 2 &&
    !(resolvedBoardIdx === 0 && resolvedDropIdx === canonicalStops.length - 1);
  const segmentFareInfo = useMemo(
    () => ({
      fareInr: segmentBaseFareInfo.fareInr,
      isSegmentFare: isPartialSegment || segmentBaseFareInfo.isOverride,
    }),
    [segmentBaseFareInfo, isPartialSegment]
  );

  const seatGrid = useMemo(() => {
    const layout = route?.seat_layout || '2x2_32';
    return buildBusSeatLayoutGrid(layout, schedule?.total_seats || route?.total_seats || 32);
  }, [route?.seat_layout, route?.total_seats, schedule?.total_seats]);

  const loadLiveSeatMap = useCallback(
    async (overrideBoardIdx?: number, overrideDropIdx?: number) => {
      if (!schedule?.id) return;
      setIsLoadingSeats(true);
      setSeatLoadError(null);
      try {
        const bIdx = overrideBoardIdx ?? resolvedBoardIdx;
        const dIdx = overrideDropIdx ?? resolvedDropIdx;
        const rpcArgs: {
          p_schedule_id: string;
          p_boarding_stop_index?: number;
          p_dropping_stop_index?: number;
        } = {
          p_schedule_id: schedule.id,
        };
        if (canonicalStops.length >= 2 && bIdx >= 0 && dIdx > bIdx) {
          rpcArgs.p_boarding_stop_index = bIdx;
          rpcArgs.p_dropping_stop_index = dIdx;
        }
        const { data, error } = await supabase.rpc('get_bus_schedule_seat_map', rpcArgs);
        if (error) throw error;
        const payload = (data || {}) as SeatMapRpcPayload;
        const nextBooked = Array.isArray(payload.booked_seats)
          ? payload.booked_seats.map((s) => String(s).toUpperCase())
          : [];
        setBookedSeats(nextBooked);
        setSelectedSeats((prev) => prev.filter((s) => !nextBooked.includes(s.toUpperCase())));
        setBlockedSeats(
          Array.isArray(payload.blocked_seats)
            ? payload.blocked_seats.map((s) => String(s).toUpperCase())
            : Array.isArray(schedule.blocked_seats)
              ? schedule.blocked_seats.map((s) => String(s).toUpperCase())
              : []
        );
        if (typeof payload.allow_segment_seat_reuse === 'boolean') {
          setAllowSegmentReuse(payload.allow_segment_seat_reuse);
        }
        if (typeof payload.available_count === 'number') {
          setLiveAvailableCount(payload.available_count);
        }
        if (
          payload.seat_pricing_mode === 'per_person' ||
          payload.seat_pricing_mode === 'per_seat'
        ) {
          setLivePricingMode(payload.seat_pricing_mode);
        }
        if (Array.isArray(payload.seat_matrix_snapshot)) {
          setLiveMatrixCells(
            normalizeSeatMatrix(payload.seat_matrix_snapshot, schedule.fare_inr)
          );
        }
      } catch (err) {
        setSeatLoadError(
          err instanceof Error ? err.message : 'Unable to load live seat availability.'
        );
        setBlockedSeats(
          Array.isArray(schedule.blocked_seats)
            ? schedule.blocked_seats.map((s) => String(s).toUpperCase())
            : []
        );
      } finally {
        setIsLoadingSeats(false);
      }
    },
    [schedule, resolvedBoardIdx, resolvedDropIdx, canonicalStops.length]
  );

  // Reset modal state on open / schedule switch (respecting pre-selected stops from Explore!)
  const scheduleIdForReset = schedule?.id ?? null;
  useEffect(() => {
    if (!open || !scheduleIdForReset || !schedule) return;
    setSelectedSeats([]);
    setPassengerCount(1);
    setLiveAvailableCount(schedule.available_seats_count ?? null);
    setLivePricingMode(schedule.seat_pricing_mode ?? null);
    setLiveMatrixCells(schedule.seat_matrix_snapshot ?? []);
    setAllowSegmentReuse(schedule.route?.allow_segment_seat_reuse !== false);
    setTouched({});
    setSubmitAttempted(false);
    setSubmitError(null);
    setActiveIntent(null);
    setPendingBooking(null);
    setConfirmedBooking(null);

    const stops = buildCanonicalRouteStops(schedule.route, schedule.fare_inr);
    let initBoardName = boardingOptions[0]?.value || '';
    let initDropName = droppingOptions[droppingOptions.length - 1]?.value || droppingOptions[0]?.value || '';
    let initBIdx = 0;
    let initDIdx = Math.max(1, stops.length - 1);

    if (stops.length >= 2) {
      if (
        initialBoardStopIdx != null &&
        initialBoardStopIdx >= 0 &&
        initialBoardStopIdx < stops.length - 1 &&
        stops[initialBoardStopIdx]?.allowBoarding
      ) {
        initBIdx = initialBoardStopIdx;
        initBoardName = stops[initBIdx].name;
      } else {
        initBoardName = stops[0].name;
        initBIdx = 0;
      }
      if (
        initialDropStopIdx != null &&
        initialDropStopIdx > initBIdx &&
        initialDropStopIdx < stops.length &&
        stops[initialDropStopIdx]?.allowDropping
      ) {
        initDIdx = initialDropStopIdx;
        initDropName = stops[initDIdx].name;
      } else {
        const lastDrop = [...stops].reverse().find((s) => s.index > initBIdx && s.allowDropping);
        if (lastDrop) {
          initDIdx = lastDrop.index;
          initDropName = lastDrop.name;
        }
      }
    }

    setBoardingPoint(initBoardName);
    setDroppingPoint(initDropName);
    setPassengerName((prev) => prev || fullName || '');
    void loadLiveSeatMap(initBIdx, initDIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scheduleIdForReset, initialBoardStopIdx, initialDropStopIdx]);

  // Dynamically re-fetch segment seat occupancy whenever Board At or Drop At changes
  useEffect(() => {
    if (!open || !scheduleIdForReset || canonicalStops.length < 2) return;
    if (resolvedDropIdx <= resolvedBoardIdx) return;
    void loadLiveSeatMap(resolvedBoardIdx, resolvedDropIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedBoardIdx, resolvedDropIdx]);

  // Prefill phone from signed-in profile
  useEffect(() => {
    if (!open || !user?.id) return;
    let active = true;
    supabase
      .from('profiles')
      .select('full_name, phone')
      .eq('id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        const row = data as { full_name?: string | null; phone?: string | null };
        if (row.full_name) setPassengerName((prev) => prev || row.full_name || '');
        if (row.phone) setPassengerPhone((prev) => prev || row.phone || '');
      });
    return () => {
      active = false;
    };
  }, [open, user?.id]);

  const bookedSet = useMemo(() => new Set(bookedSeats), [bookedSeats]);
  const blockedSet = useMemo(() => new Set(blockedSeats), [blockedSeats]);

  const toggleSeat = (seatNo: string) => {
    const upper = seatNo.toUpperCase();
    if (bookedSet.has(upper) || blockedSet.has(upper)) return;
    setSelectedSeats((prev) => {
      if (prev.includes(upper)) {
        return prev.filter((s) => s !== upper);
      }
      if (prev.length >= 6) {
        toast.info('Maximum 6 seats per online booking.');
        return prev;
      }
      return [...prev, upper];
    });
  };

  const effectiveSeatCount =
    effectivePricingMode === 'per_person' ? passengerCount : selectedSeats.length;

  const baseSeatsFare = useMemo(() => {
    if (effectivePricingMode === 'per_person') {
      return Math.round(segmentFareInfo.fareInr * passengerCount * 100) / 100;
    }
    if (activeMatrixCells.length > 0) {
      const priceMap = new Map<string, number>();
      for (const cell of activeMatrixCells) {
        if (cell.cell_type !== 'seat' || !cell.seat_label.trim()) continue;
        const resolved = resolveSeatFareForSegment(
          cell,
          route,
          null,
          resolvedBoardIdx,
          resolvedDropIdx,
          farePerSeat
        );
        priceMap.set(cell.seat_label.trim().toUpperCase(), resolved.priceInr);
      }
      const sum = selectedSeats.reduce(
        (acc, label) => acc + (priceMap.get(label.trim().toUpperCase()) ?? segmentFareInfo.fareInr),
        0
      );
      return Math.round(sum * 100) / 100;
    }
    return Math.round(segmentFareInfo.fareInr * selectedSeats.length * 100) / 100;
  }, [
    segmentFareInfo,
    effectivePricingMode,
    farePerSeat,
    passengerCount,
    activeMatrixCells,
    selectedSeats,
    route,
    resolvedBoardIdx,
    resolvedDropIdx,
  ]);

  const pickupFeeInr = useMemo(() => {
    if (!customPickupEnabled || pickupMode !== 'custom_home') return 0;
    const raw =
      customPickupFeeMode === 'per_seat'
        ? customPickupFeeUnit * Math.max(1, effectiveSeatCount)
        : customPickupFeeUnit;
    return Math.round(raw * 100) / 100;
  }, [customPickupEnabled, pickupMode, customPickupFeeMode, customPickupFeeUnit, effectiveSeatCount]);

  const dropoffFeeInr = useMemo(() => {
    if (!customDropoffEnabled || dropoffMode !== 'custom_home') return 0;
    const raw =
      customDropoffFeeMode === 'per_seat'
        ? customDropoffFeeUnit * Math.max(1, effectiveSeatCount)
        : customDropoffFeeUnit;
    return Math.round(raw * 100) / 100;
  }, [customDropoffEnabled, dropoffMode, customDropoffFeeMode, customDropoffFeeUnit, effectiveSeatCount]);

  const totalFare = Math.round((baseSeatsFare + pickupFeeInr + dropoffFeeInr) * 100) / 100;

  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (effectivePricingMode === 'per_person') {
      if (maxPerPersonSelectable < 1) {
        errs.seats = 'No seats remaining on this departure.';
      } else if (passengerCount < 1 || passengerCount > maxPerPersonSelectable) {
        errs.seats = `Choose between 1 and ${maxPerPersonSelectable} passenger(s).`;
      }
    } else if (selectedSeats.length === 0) {
      errs.seats = 'Select at least 1 available seat on the cabin map.';
    }
    if (passengerName.trim().length < 2) {
      errs.passengerName = 'Enter passenger full name (at least 2 characters).';
    }
    if (!passengerPhone.trim() || !isValidCountryPhone(passengerPhone)) {
      errs.passengerPhone = 'Enter a valid 10-digit mobile number (+91).';
    }
    if (pickupMode === 'custom_home') {
      if (!pickupPin) {
        errs.pickupPin = 'Pin your exact pickup location on the map.';
      }
      if (pickupLandmark.trim().length < 3) {
        errs.pickupLandmark = 'Add a short house / gate landmark note.';
      }
    } else if (!boardingPoint.trim()) {
      errs.boardingPoint = 'Choose a boarding point.';
    }
    if (dropoffMode === 'custom_home') {
      if (!dropoffPin) {
        errs.dropoffPin = 'Pin your exact drop-off location on the map.';
      }
      if (dropoffLandmark.trim().length < 3) {
        errs.dropoffLandmark = 'Add a short drop-off landmark note.';
      }
    }
    if (passengerAge.trim()) {
      const ageNum = Number(passengerAge);
      if (!Number.isFinite(ageNum) || ageNum < 1 || ageNum > 110) {
        errs.passengerAge = 'Enter a valid passenger age (1–110).';
      }
    }
    return errs;
  }, [
    effectivePricingMode,
    maxPerPersonSelectable,
    passengerCount,
    selectedSeats.length,
    passengerName,
    passengerPhone,
    pickupMode,
    pickupPin,
    pickupLandmark,
    dropoffMode,
    dropoffPin,
    dropoffLandmark,
    boardingPoint,
    passengerAge,
  ]);

  const showError = (field: string) =>
    (touched[field] || submitAttempted) && Boolean(fieldErrors[field]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    setSubmitError(null);

    if (!user) {
      setSubmitError('Please sign in to reserve inter-city bus seats.');
      toast.error('Please sign in to book bus seats.');
      return;
    }
    if (!schedule) return;

    if (Object.keys(fieldErrors).length > 0) {
      setSubmitError('Please review the highlighted fields before continuing.');
      return;
    }

    setIsSubmitting(true);
    try {
      const ageVal = passengerAge.trim() ? Math.floor(Number(passengerAge)) : null;
      const seatPayload =
        effectivePricingMode === 'per_person'
          ? Array.from({ length: passengerCount }, (_, i) => `PAX-${i + 1}`)
          : selectedSeats;

      const { data, error } = await supabase.rpc('create_bus_ticket_booking', {
        p_schedule_id: schedule.id,
        p_seat_numbers: seatPayload,
        p_passenger_name: passengerName.trim(),
        p_passenger_phone: passengerPhone.trim(),
        p_boarding_point:
          pickupMode === 'custom_home'
            ? pickupPin?.address?.trim() || pickupLandmark.trim() || 'Home Pickup'
            : boardingPoint.trim(),
        p_dropping_point:
          dropoffMode === 'custom_home'
            ? dropoffPin?.address?.trim() || dropoffLandmark.trim() || 'Home Drop-Off'
            : droppingPoint.trim() || null,
        p_passenger_age: ageVal,
        p_booking_source: 'online',
        p_notes: notes.trim() || null,
        p_seat_count: effectivePricingMode === 'per_person' ? passengerCount : null,
        p_pickup_mode: pickupMode,
        p_custom_pickup_lat: pickupMode === 'custom_home' ? pickupPin?.lat ?? null : null,
        p_custom_pickup_lng: pickupMode === 'custom_home' ? pickupPin?.lng ?? null : null,
        p_custom_pickup_address:
          pickupMode === 'custom_home' ? pickupPin?.address?.trim() || pickupLandmark.trim() || null : null,
        p_custom_pickup_landmark:
          pickupMode === 'custom_home' ? pickupLandmark.trim() || null : null,
        p_dropoff_mode: dropoffMode,
        p_custom_dropoff_lat: dropoffMode === 'custom_home' ? dropoffPin?.lat ?? null : null,
        p_custom_dropoff_lng: dropoffMode === 'custom_home' ? dropoffPin?.lng ?? null : null,
        p_custom_dropoff_address:
          dropoffMode === 'custom_home' ? dropoffPin?.address?.trim() || dropoffLandmark.trim() || null : null,
        p_custom_dropoff_landmark:
          dropoffMode === 'custom_home' ? dropoffLandmark.trim() || null : null,
        p_boarding_stop_index: canonicalStops.length >= 2 ? resolvedBoardIdx : 0,
        p_dropping_stop_index: canonicalStops.length >= 2 ? resolvedDropIdx : null,
      });

      if (error) throw error;
      const res = (data || {}) as {
        ok?: boolean;
        booking?: BusTicketBookingRecord;
        payment_intent?: PaymentIntentRecord | null;
      };

      if (!res.booking) {
        throw new Error('Could not create bus ticket booking. Please try again.');
      }

      // v37d-part2e: the row never stores the boarding OTP. The RPC hands it to
      // the caller in its response; fall back to the customer-only vault.
      let boardingOtp = res.booking.boarding_otp ?? null;
      if (!boardingOtp) {
        const { data: vaultRow } = await supabase
          .from('vertical_order_customer_otps')
          .select('otp_display')
          .eq('order_table', 'bus_ticket_bookings')
          .eq('order_id', res.booking.id)
          .maybeSingle();
        boardingOtp = (vaultRow as { otp_display?: string } | null)?.otp_display ?? null;
      }

      const hydratedBooking: BusTicketBookingRecord = {
        ...res.booking,
        boarding_otp: boardingOtp,
        route_name: route?.route_name,
        origin_city: route?.origin_city,
        destination_city: route?.destination_city,
        travel_date: schedule.travel_date,
        departure_time: schedule.departure_time,
        arrival_time: schedule.arrival_time,
        vehicle_category: route?.vehicle_category,
        operator_name: route?.listing_title,
      };

      if (res.payment_intent) {
        setPendingBooking(hydratedBooking);
        setActiveIntent(res.payment_intent);
      } else {
        setConfirmedBooking(hydratedBooking);
        toast.success(`Seats ${selectedSeats.join(', ')} reserved!`);
        onBooked?.(hydratedBooking);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reserve selected seats.';
      setSubmitError(msg);
      toast.error(msg);
      void loadLiveSeatMap();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyOtp = async (otp: string) => {
    try {
      await navigator.clipboard.writeText(otp);
      setCopiedOtp(true);
      toast.success('4-digit Boarding OTP copied.');
      window.setTimeout(() => setCopiedOtp(false), 1800);
    } catch {
      toast.error('Unable to copy OTP.');
    }
  };

  if (!isHydrated || !open || !schedule) return null;

  return createPortal(
    <>
      <AnimatePresence>
        <div
          className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bus-seat-modal-title"
          data-testid="bus-seat-booking-modal"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
          >
            {/* Sticky Compact Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5 sm:px-6">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                    <Bus className="h-3 w-3" />
                    {route?.vehicle_category
                      ? BUS_VEHICLE_CATEGORY_LABELS[route.vehicle_category]
                      : 'Inter-City Coach'}
                  </span>
                  {route?.listing_verified && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck className="h-3 w-3" />
                      Verified Operator
                    </span>
                  )}
                </div>
                <h2
                  id="bus-seat-modal-title"
                  className="text-sm sm:text-base font-extrabold text-[var(--ps-text)] truncate"
                >
                  {route?.origin_city || 'Churachandpur (Lamka)'} →{' '}
                  {route?.destination_city || 'Destination'}
                </h2>
                <p className="text-[11px] text-[var(--ps-text-muted)] flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  <span>{route?.listing_title || route?.route_name}</span>
                  <span>·</span>
                  <span className="font-semibold text-[var(--ps-text)]">
                    {schedule.travel_date} · {formatClockTime12h(schedule.departure_time)}
                  </span>
                  <span>·</span>
                  <span className="font-mono font-extrabold text-[var(--ps-accent)]">
                    ₹{farePerSeat.toLocaleString('en-IN')}/seat
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close seat booking modal"
                className="inline-flex min-h-[44px] min-w-[44px] h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
              {confirmedBooking ? (
                /* DIGITAL BOARDING PASS CONFIRMATION */
                <div
                  data-testid="bus-boarding-pass-confirmed"
                  className="mx-auto max-w-xl space-y-4 py-2"
                >
                  <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-5 space-y-4">
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white">
                        <CheckCircle2 className="h-6 w-6" />
                      </div>
                      <div className="min-w-0">
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-200">
                          {confirmedBooking.status === 'confirmed'
                            ? 'Digital Boarding Pass Confirmed'
                            : 'Payment Submitted · Pending Verification'}
                        </span>
                        <h3 className="mt-1 text-base font-extrabold text-[var(--ps-text)]">
                          {confirmedBooking.origin_city} → {confirmedBooking.destination_city}
                        </h3>
                        <p className="text-xs text-[var(--ps-text-muted)]">
                          PNR:{' '}
                          <span className="font-mono font-extrabold text-[var(--ps-text)]">
                            {confirmedBooking.booking_code}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-xs">
                      <div>
                        <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          Seats
                        </p>
                        <p className="font-mono font-extrabold text-[var(--ps-text)]">
                          {confirmedBooking.seat_numbers.join(', ')}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          Departure
                        </p>
                        <p className="font-bold text-[var(--ps-text)]">
                          {confirmedBooking.travel_date} ·{' '}
                          {formatClockTime12h(confirmedBooking.departure_time)}
                        </p>
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <p className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                          Boarding Point
                        </p>
                        <p className="font-bold text-[var(--ps-text)] truncate">
                          {confirmedBooking.boarding_point}
                        </p>
                      </div>
                    </div>

                    {confirmedBooking.boarding_otp && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-[var(--ps-surface)] p-3.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white">
                            <KeyRound className="h-5 w-5" />
                          </div>
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                              4-Digit Boarding OTP
                            </p>
                            <p className="font-mono text-2xl font-black tracking-[0.25em] text-[var(--ps-text)]">
                              {confirmedBooking.boarding_otp}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyOtp(confirmedBooking.boarding_otp!)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 text-xs font-bold text-emerald-800 dark:text-emerald-200 cursor-pointer"
                        >
                          {copiedOtp ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Copy OTP</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Link
                        href={buildPickNDropRideHref({
                          dropoffListingId: route?.listing_id || null,
                          dropoffLabel:
                            confirmedBooking.boarding_point ||
                            route?.origin_city ||
                            'Bus Boarding Point',
                          notes: `Drop to bus boarding point (${confirmedBooking.booking_code})`,
                        })}
                        onClick={onClose}
                        data-testid="bus-pass-pnd-ride-btn"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-4 text-xs font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/18 transition-colors"
                      >
                        <Car className="h-4 w-4 shrink-0" />
                        <span>Need a Pick N Drop ride there?</span>
                      </Link>
                      {onViewMyPasses && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onViewMyPasses();
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)] cursor-pointer"
                        >
                          <Ticket className="h-4 w-4" />
                          <span>Open My Tickets &amp; Passes</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onClose}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <form
                  id="bus-seat-booking-form"
                  onSubmit={handleSubmit}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
                >
                  {/* LEFT: Interactive Cabin Seat Map OR Per-Person Counter */}
                  <div className="lg:col-span-6 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          {effectivePricingMode === 'per_person'
                            ? '1. Choose Passengers'
                            : '1. Select Seats'}
                        </h3>
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {effectivePricingMode === 'per_person'
                            ? 'Open Seating · Flat fare per passenger'
                            : customMatrixInfo
                              ? `Custom ${customMatrixInfo.rows}×${customMatrixInfo.cols} Cabin Matrix · Per-Seat Pricing`
                              : route?.seat_layout
                                ? BUS_SEAT_LAYOUT_LABELS[route.seat_layout]
                                : 'Cabin Layout'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadLiveSeatMap()}
                        disabled={isLoadingSeats}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] cursor-pointer"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${isLoadingSeats ? 'animate-spin' : ''}`}
                        />
                        <span>Refresh</span>
                      </button>
                    </div>

                    {seatLoadError && (
                      <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>{seatLoadError}</span>
                      </div>
                    )}

                    {/* v43f: Live segment indicator */}
                    {canonicalStops.length >= 2 && (
                      <div
                        data-testid="bus-active-segment-banner"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/8 px-3 py-2 text-[11px]"
                      >
                        <span className="font-bold text-[var(--ps-text)] truncate">
                          {boardingPoint || canonicalStops[resolvedBoardIdx]?.name} →{' '}
                          {droppingPoint || canonicalStops[resolvedDropIdx]?.name}
                        </span>
                        <span className="shrink-0 font-mono font-extrabold text-[var(--ps-accent)] tabular-nums">
                          ₹{segmentFareInfo.fareInr.toLocaleString('en-IN')}/seat
                          {allowSegmentReuse && isPartialSegment ? ' · Leg-filtered' : ''}
                        </span>
                      </div>
                    )}

                    {effectivePricingMode === 'per_person' ? (
                      <div
                        data-testid="bus-per-person-selector"
                        className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-5 space-y-4"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-300">
                              <Users className="h-5 w-5" />
                            </div>
                            <div>
                              <p className="text-sm font-extrabold text-[var(--ps-text)]">
                                Number of Passengers
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)]">
                                ₹{farePerSeat.toLocaleString('en-IN')} / person ·{' '}
                                <strong className="text-emerald-700 dark:text-emerald-300">
                                  {liveAvailableCount ??
                                    schedule.available_seats_count ??
                                    schedule.total_seats}{' '}
                                  seats available
                                </strong>
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
                          <button
                            type="button"
                            aria-label="Decrease passengers"
                            disabled={passengerCount <= 1}
                            onClick={() =>
                              setPassengerCount((c) => Math.max(1, c - 1))
                            }
                            data-testid="bus-pax-minus-btn"
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="h-4 w-4" />
                          </button>

                          <div className="text-center">
                            <p
                              data-testid="bus-pax-count"
                              className="font-mono text-2xl font-black text-[var(--ps-text)] tabular-nums"
                            >
                              {passengerCount}
                            </p>
                            <p className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                              ₹{farePerSeat.toLocaleString('en-IN')} × {passengerCount} ={' '}
                              <strong className="font-mono text-[var(--ps-text)]">
                                ₹{totalFare.toLocaleString('en-IN')}
                              </strong>
                            </p>
                          </div>

                          <button
                            type="button"
                            aria-label="Increase passengers"
                            disabled={passengerCount >= maxPerPersonSelectable}
                            onClick={() =>
                              setPassengerCount((c) =>
                                Math.min(maxPerPersonSelectable, c + 1)
                              )
                            }
                            data-testid="bus-pax-plus-btn"
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>

                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          Open seating — seats are assigned smoothly at boarding upon verifying your 4-digit Boarding OTP.
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* Seat Legend */}
                        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-3.5 w-3.5 rounded border border-emerald-500/60 bg-emerald-500/12" />
                            Available
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-3.5 w-3.5 rounded bg-[var(--ps-accent)]" />
                            Selected
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-3.5 w-3.5 rounded bg-slate-300 dark:bg-slate-700" />
                            Booked
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-3.5 w-3.5 rounded border border-amber-500/60 bg-amber-500/20" />
                            Counter Hold
                          </span>
                        </div>

                        {/* v43a: Resolved Seat Tier Legend Strip */}
                        {customMatrixInfo && (() => {
                          const seatCells = Array.from(customMatrixInfo.byCoord.values()).filter(
                            (c) => c.cell_type === 'seat'
                          );
                          const tiers = getActiveTiersFromCells(seatCells);
                          if (tiers.length <= 1) return null;
                          return (
                            <div
                              data-testid="bus-seat-tier-legend"
                              className="flex flex-wrap items-center gap-1.5"
                            >
                              {tiers.map((tier) => {
                                const meta = SEAT_TIER_META[tier];
                                const prices = seatCells
                                  .filter((c) => normalizeSeatTier(c.tier) === tier)
                                  .map((c) =>
                                    Number.isFinite(c.price_inr) && c.price_inr >= 0
                                      ? c.price_inr
                                      : farePerSeat
                                  );
                                const minP = prices.length ? Math.min(...prices) : farePerSeat;
                                return (
                                  <span
                                    key={tier}
                                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${meta.badgeClass}`}
                                  >
                                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                                    {meta.label} · ₹{minP}
                                  </span>
                                );
                              })}
                            </div>
                          );
                        })()}

                        {/* Cabin Frame */}
                        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 space-y-2 overflow-x-auto">
                          {isLoadingSeats ? (
                            <div className="grid grid-cols-4 gap-2 py-4">
                              {Array.from({ length: 12 }).map((_, idx) => (
                                <div
                                  key={idx}
                                  className="dd-shimmer h-11 rounded-xl border border-[var(--ps-border)]"
                                />
                              ))}
                            </div>
                          ) : customMatrixInfo ? (
                            <div
                              data-testid="bus-custom-2d-matrix"
                              className="grid gap-1.5 min-w-fit"
                              style={{
                                gridTemplateColumns: `repeat(${customMatrixInfo.cols}, minmax(54px, 1fr))`,
                              }}
                            >
                              {Array.from({ length: customMatrixInfo.rows }).map((_, rIdx) =>
                                Array.from({ length: customMatrixInfo.cols }).map((__, cIdx) => {
                                  const cell = customMatrixInfo.byCoord.get(`${rIdx}:${cIdx}`);
                                  if (!cell || cell.cell_type === 'pathway') {
                                    return (
                                      <div
                                        key={`path-${rIdx}-${cIdx}`}
                                        className="min-h-[50px] flex items-center justify-center text-[9px] font-bold text-[var(--ps-text-muted)]/35 select-none"
                                      >
                                        ·
                                      </div>
                                    );
                                  }
                                  if (cell.cell_type === 'driver') {
                                    return (
                                      <div
                                        key={`drv-${rIdx}-${cIdx}`}
                                        className="flex min-h-[50px] items-center justify-center rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]"
                                      >
                                        Driver
                                      </div>
                                    );
                                  }

                                  const seatLabel = cell.seat_label.trim();
                                  const seatNo = seatLabel.toUpperCase();
                                  const segCellFare = resolveSeatFareForSegment(
                                    cell,
                                    route,
                                    null,
                                    resolvedBoardIdx,
                                    resolvedDropIdx,
                                    farePerSeat
                                  );
                                  const seatTier = segCellFare.tier;
                                  const tierMeta = SEAT_TIER_META[seatTier];
                                  const seatPrice = segCellFare.priceInr;
                                  const isBooked = bookedSet.has(seatNo);
                                  const isHeld = blockedSet.has(seatNo);
                                  const isSelected = selectedSeats.includes(seatNo);
                                  const disabled = isBooked || isHeld;

                                  return (
                                    <button
                                      key={`${rIdx}-${cIdx}-${seatNo}`}
                                      type="button"
                                      disabled={disabled}
                                      onClick={() => toggleSeat(seatNo)}
                                      data-testid={`bus-seat-${seatNo}`}
                                      data-seat-tier={seatTier}
                                      title={
                                        isBooked
                                          ? `Seat ${seatLabel} (${tierMeta.label}) — Booked`
                                          : isHeld
                                            ? `Seat ${seatLabel} (${tierMeta.label}) — Held at Counter`
                                            : `Seat ${seatLabel} (${tierMeta.label}) — ₹${seatPrice}`
                                      }
                                      className={`min-h-[54px] rounded-xl border px-1 py-1 text-xs font-extrabold transition-all flex flex-col items-center justify-center leading-none gap-0.5 ${
                                        isSelected
                                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs cursor-pointer'
                                          : isHeld
                                            ? 'border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-300 cursor-not-allowed opacity-80'
                                            : isBooked
                                              ? 'border-[var(--ps-border)] bg-slate-200/80 dark:bg-slate-800/80 text-[var(--ps-text-muted)] cursor-not-allowed opacity-55'
                                              : 'border-emerald-500/45 bg-emerald-500/10 text-[var(--ps-text)] hover:border-emerald-600 hover:bg-emerald-500/20 cursor-pointer'
                                      }`}
                                    >
                                      <span className="font-mono text-[11px] font-black truncate max-w-full">
                                        {seatLabel}
                                      </span>
                                      <span
                                        className={`font-mono text-[9px] font-bold tabular-nums ${
                                          isSelected
                                            ? 'text-[var(--ps-accent-fg)]/90'
                                            : 'text-[var(--ps-text-muted)]'
                                        }`}
                                      >
                                        ₹{seatPrice}
                                      </span>
                                      {seatTier !== 'standard' && (
                                        <span
                                          className={`text-[8px] font-bold uppercase tracking-wide ${
                                            isSelected
                                              ? 'text-[var(--ps-accent-fg)]/80'
                                              : 'text-[var(--ps-accent)]'
                                          }`}
                                        >
                                          {tierMeta.shortLabel}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {seatGrid.rows.map((row, rowIdx) => (
                                <div
                                  key={rowIdx}
                                  className="grid gap-1.5 items-center"
                                  style={{
                                    gridTemplateColumns:
                                      seatGrid.columns === 5
                                        ? 'repeat(2, minmax(0, 1fr)) 22px repeat(2, minmax(0, 1fr))'
                                        : 'repeat(4, minmax(0, 1fr))',
                                  }}
                                >
                                  {row.map((cell, colIdx) => {
                                    if (cell.kind === 'aisle') {
                                      return (
                                        <div
                                          key={`aisle-${rowIdx}-${colIdx}`}
                                          className="h-9 flex items-center justify-center text-[9px] font-bold text-[var(--ps-text-muted)]/50 select-none"
                                        >
                                          ·
                                        </div>
                                      );
                                    }
                                    if (cell.kind === 'empty') {
                                      return (
                                        <div key={`empty-${rowIdx}-${colIdx}`} className="h-11" />
                                      );
                                    }
                                    if (cell.kind === 'driver') {
                                      return (
                                        <div
                                          key={`driver-${rowIdx}-${colIdx}`}
                                          className="flex h-11 items-center justify-center rounded-xl border border-dashed border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]"
                                        >
                                          Driver
                                        </div>
                                      );
                                    }

                                    const seatNo = (cell.seatNo || '').toUpperCase();
                                    const isBooked = bookedSet.has(seatNo);
                                    const isHeld = blockedSet.has(seatNo);
                                    const isSelected = selectedSeats.includes(seatNo);
                                    const disabled = isBooked || isHeld;

                                    return (
                                      <button
                                        key={seatNo}
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => toggleSeat(seatNo)}
                                        data-testid={`bus-seat-${seatNo}`}
                                        title={
                                          isBooked
                                            ? `Seat ${seatNo} — Booked`
                                            : isHeld
                                              ? `Seat ${seatNo} — Held at Counter`
                                              : `Seat ${seatNo} — ₹${farePerSeat}`
                                        }
                                        className={`min-h-[44px] h-11 rounded-xl border text-xs font-extrabold transition-all flex flex-col items-center justify-center leading-none gap-0.5 ${
                                          isSelected
                                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs cursor-pointer'
                                            : isHeld
                                              ? 'border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-300 cursor-not-allowed opacity-80'
                                              : isBooked
                                                ? 'border-[var(--ps-border)] bg-slate-200/80 dark:bg-slate-800/80 text-[var(--ps-text-muted)] cursor-not-allowed opacity-55'
                                                : 'border-emerald-500/45 bg-emerald-500/10 text-[var(--ps-text)] hover:border-emerald-600 hover:bg-emerald-500/20 cursor-pointer'
                                        }`}
                                      >
                                        <Armchair className="h-3 w-3 opacity-80" />
                                        <span className="font-mono text-[11px]">{seatNo}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {showError('seats') && (
                      <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                        {fieldErrors.seats}
                      </p>
                    )}
                  </div>

                  {/* RIGHT: Boarding Point & Passenger Details */}
                  <div className="lg:col-span-6 space-y-3.5">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      2. Boarding &amp; Passenger Details
                    </h3>

                    {/* Boarding Point (Standard Stop | Home Pickup) */}
                    <div className="space-y-2.5">
                      {customPickupEnabled && (
                        <div className="space-y-1.5">
                          <span className="block text-[11px] font-bold text-[var(--ps-text-muted)]">
                            Pickup Option *
                          </span>
                          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
                            <button
                              type="button"
                              data-testid="bus-pickup-mode-standard"
                              onClick={() => setPickupMode('standard_stop')}
                              className={`min-h-[40px] rounded-lg px-2 text-[11px] font-extrabold transition-colors cursor-pointer ${
                                pickupMode === 'standard_stop'
                                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              Standard Stop
                            </button>
                            <button
                              type="button"
                              data-testid="bus-pickup-mode-home"
                              onClick={() => setPickupMode('custom_home')}
                              className={`min-h-[40px] rounded-lg px-2 text-[11px] font-extrabold transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                                pickupMode === 'custom_home'
                                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              <Home className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                Home Pickup{' '}
                                {customPickupFeeUnit > 0
                                  ? `(+₹${customPickupFeeUnit}${customPickupFeeMode === 'per_seat' ? '/seat' : ''})`
                                  : '(Free)'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}

                      {pickupMode === 'custom_home' && customPickupEnabled ? (
                        <div className="rounded-2xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)]/35 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold text-[var(--ps-text)]">
                                {pickupPin ? 'Pickup Location Pinned' : 'Pin Your Pickup Gate'}
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                                {pickupPin
                                  ? `${pickupPin.address || `${pickupPin.lat.toFixed(4)}, ${pickupPin.lng.toFixed(4)}`}`
                                  : route?.custom_pickup_area_note ||
                                    `Tap map to pin near ${route?.origin_city || 'origin'}`}
                              </p>
                            </div>
                            <button
                              type="button"
                              data-testid="bus-pin-pickup-btn"
                              onClick={() => setPickupMapOpen(true)}
                              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-theme-primary px-3 text-[11px] font-extrabold text-[hsl(var(--color-primary-foreground))] cursor-pointer"
                            >
                              <MapPin className="h-3.5 w-3.5" />
                              <span>{pickupPin ? 'Change Pin' : 'Pin Pickup on Map'}</span>
                            </button>
                          </div>
                          {showError('pickupPin') && (
                            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              {fieldErrors.pickupPin}
                            </p>
                          )}
                          <div>
                            <label
                              htmlFor="bus-pickup-landmark"
                              className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                            >
                              Landmark / House Note *
                            </label>
                            <input
                              id="bus-pickup-landmark"
                              data-testid="bus-pickup-landmark-input"
                              type="text"
                              value={pickupLandmark}
                              onChange={(e) => setPickupLandmark(e.target.value)}
                              onBlur={() => setTouched((t) => ({ ...t, pickupLandmark: true }))}
                              placeholder="e.g. Near Elim Veng Church gate"
                              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                            />
                            {showError('pickupLandmark') && (
                              <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                                {fieldErrors.pickupLandmark}
                              </p>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <CustomSelectModal
                            label="Boarding Point *"
                            value={boardingPoint}
                            onChange={(val) => {
                              setBoardingPoint(val);
                              setTouched((t) => ({ ...t, boardingPoint: true }));
                            }}
                            options={boardingOptions}
                            placeholder={`Select ${route?.origin_city || ''} boarding point`}
                            testId="bus-boarding-point-select"
                          />
                          {showError('boardingPoint') && (
                            <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              {fieldErrors.boardingPoint}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Dropping Point (Standard Stop | Home Drop-Off) */}
                      {customDropoffEnabled && (
                        <div className="space-y-1.5">
                          <span className="block text-[11px] font-bold text-[var(--ps-text-muted)]">
                            Drop-Off Option
                          </span>
                          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-1">
                            <button
                              type="button"
                              data-testid="bus-dropoff-mode-standard"
                              onClick={() => setDropoffMode('standard_stop')}
                              className={`min-h-[40px] rounded-lg px-2 text-[11px] font-extrabold transition-colors cursor-pointer ${
                                dropoffMode === 'standard_stop'
                                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              Standard Stop
                            </button>
                            <button
                              type="button"
                              data-testid="bus-dropoff-mode-home"
                              onClick={() => setDropoffMode('custom_home')}
                              className={`min-h-[40px] rounded-lg px-2 text-[11px] font-extrabold transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                                dropoffMode === 'custom_home'
                                  ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                              }`}
                            >
                              <MapPin className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                Home Drop{' '}
                                {customDropoffFeeUnit > 0
                                  ? `(+₹${customDropoffFeeUnit}${customDropoffFeeMode === 'per_seat' ? '/seat' : ''})`
                                  : '(Free)'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}

                      {dropoffMode === 'custom_home' && customDropoffEnabled ? (
                        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/55 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold text-[var(--ps-text)]">
                                {dropoffPin ? 'Drop-Off Location Pinned' : 'Pin Your Drop-Off Spot'}
                              </p>
                              <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                                {dropoffPin
                                  ? `${dropoffPin.address || `${dropoffPin.lat.toFixed(4)}, ${dropoffPin.lng.toFixed(4)}`}`
                                  : route?.custom_dropoff_area_note ||
                                    `Tap map to pin near ${route?.destination_city || 'destination'}`}
                              </p>
                            </div>
                            <button
                              type="button"
                              data-testid="bus-pin-dropoff-btn"
                              onClick={() => setDropoffMapOpen(true)}
                              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-3 text-[11px] font-extrabold text-[var(--ps-accent)] cursor-pointer"
                            >
                              <MapPin className="h-3.5 w-3.5" />
                              <span>{dropoffPin ? 'Change Pin' : 'Pin Drop on Map'}</span>
                            </button>
                          </div>
                          {showError('dropoffPin') && (
                            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              {fieldErrors.dropoffPin}
                            </p>
                          )}
                          <div>
                            <label
                              htmlFor="bus-dropoff-landmark"
                              className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                            >
                              Drop-Off Landmark Note *
                            </label>
                            <input
                              id="bus-dropoff-landmark"
                              data-testid="bus-dropoff-landmark-input"
                              type="text"
                              value={dropoffLandmark}
                              onChange={(e) => setDropoffLandmark(e.target.value)}
                              onBlur={() => setTouched((t) => ({ ...t, dropoffLandmark: true }))}
                              placeholder="e.g. Opposite Zarkawt Traffic Point"
                              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs text-[var(--ps-text)]"
                            />
                            {showError('dropoffLandmark') && (
                              <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                                {fieldErrors.dropoffLandmark}
                              </p>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <CustomSelectModal
                            label="Dropping Point"
                            value={droppingPoint}
                            onChange={setDroppingPoint}
                            options={droppingOptions}
                            placeholder="Select drop point"
                            testId="bus-dropping-point-select"
                          />
                        </div>
                      )}
                    </div>

                    <div className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5">
                      <div>
                        <label
                          htmlFor="bus-passenger-name"
                          className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                        >
                          Passenger Full Name *
                        </label>
                        <div className="relative">
                          <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ps-text-muted)]" />
                          <input
                            id="bus-passenger-name"
                            type="text"
                            value={passengerName}
                            onChange={(e) => setPassengerName(e.target.value)}
                            onBlur={() => setTouched((t) => ({ ...t, passengerName: true }))}
                            placeholder="e.g. Manglian Guite"
                            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] pl-9 pr-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                          />
                        </div>
                        {showError('passengerName') && (
                          <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            {fieldErrors.passengerName}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]">
                            Mobile Number *
                          </label>
                          <PhoneInput
                            value={passengerPhone}
                            onChange={(v) => {
                              setPassengerPhone(v);
                              setTouched((t) => ({ ...t, passengerPhone: true }));
                            }}
                          />
                          {showError('passengerPhone') && (
                            <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              {fieldErrors.passengerPhone}
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor="bus-passenger-age"
                            className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                          >
                            Age (Optional)
                          </label>
                          <input
                            id="bus-passenger-age"
                            type="number"
                            min={1}
                            max={110}
                            value={passengerAge}
                            onChange={(e) => setPassengerAge(e.target.value)}
                            onBlur={() => setTouched((t) => ({ ...t, passengerAge: true }))}
                            placeholder="28"
                            className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                          />
                          {showError('passengerAge') && (
                            <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              {fieldErrors.passengerAge}
                            </p>
                          )}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="bus-passenger-notes"
                          className="mb-1 block text-[11px] font-bold text-[var(--ps-text-muted)]"
                        >
                          Luggage / Pickup Note (Optional)
                        </label>
                        <input
                          id="bus-passenger-notes"
                          type="text"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="e.g. Waiting near Lamka Police Station Gate"
                          className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-medium text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Fare Summary Box */}
                    <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/50 p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--ps-text-muted)]">
                          {effectivePricingMode === 'per_person'
                            ? 'Passengers'
                            : 'Selected Seats'}
                        </span>
                        <span className="font-mono font-extrabold text-[var(--ps-text)]">
                          {effectivePricingMode === 'per_person'
                            ? `${passengerCount} passenger${passengerCount === 1 ? '' : 's'} (Open Seating)`
                            : selectedSeats.length > 0
                              ? selectedSeats.join(', ')
                              : 'None yet'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--ps-text-muted)]">
                          {effectivePricingMode === 'per_person'
                            ? `Seats (${passengerCount} × ₹${farePerSeat.toLocaleString('en-IN')})`
                            : activeMatrixCells.length > 0
                              ? `Seats Subtotal (${selectedSeats.length} seat${selectedSeats.length === 1 ? '' : 's'})`
                              : `Seats (${selectedSeats.length} × ₹${farePerSeat.toLocaleString('en-IN')})`}
                        </span>
                        <span className="font-mono font-bold text-[var(--ps-text)]">
                          ₹{baseSeatsFare.toLocaleString('en-IN')}
                        </span>
                      </div>
                      {pickupMode === 'custom_home' && customPickupEnabled && (
                        <div className="flex items-center justify-between" data-testid="bus-fare-pickup-line">
                          <span className="text-[var(--ps-text-muted)]">Home Pickup</span>
                          <span className="font-mono font-bold text-[var(--ps-accent)]">
                            {pickupFeeInr > 0 ? `+₹${pickupFeeInr.toLocaleString('en-IN')}` : 'Free'}
                          </span>
                        </div>
                      )}
                      {dropoffMode === 'custom_home' && customDropoffEnabled && (
                        <div className="flex items-center justify-between" data-testid="bus-fare-dropoff-line">
                          <span className="text-[var(--ps-text-muted)]">Home Drop-Off</span>
                          <span className="font-mono font-bold text-[var(--ps-accent)]">
                            {dropoffFeeInr > 0 ? `+₹${dropoffFeeInr.toLocaleString('en-IN')}` : 'Free'}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-1.5 border-t border-[var(--ps-border)]/70">
                        <span className="font-extrabold text-[var(--ps-text)]">Total Payable</span>
                        <span className="font-mono text-sm font-black text-[var(--ps-text)]" data-testid="bus-fare-total">
                          ₹{totalFare.toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)] pt-1 border-t border-[var(--ps-border)]/70">
                        <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                        <span>
                          Instant Digital Boarding Pass &amp; 4-digit OTP issued on checkout.
                        </span>
                      </div>
                    </div>

                    {submitAttempted && submitError && (
                      <div
                        role="alert"
                        className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-start gap-2"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{submitError}</span>
                      </div>
                    )}
                  </div>
                </form>
              )}
            </div>

            {/* Sticky Footer */}
            {!confirmedBooking && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3 sm:px-6">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Total Payable
                  </p>
                  <p className="font-mono text-base font-black text-[var(--ps-text)] tabular-nums">
                    ₹{totalFare.toLocaleString('en-IN')}{' '}
                    <span className="text-xs font-semibold text-[var(--ps-text-muted)]">
                      ({effectiveSeatCount}{' '}
                      {effectivePricingMode === 'per_person'
                        ? effectiveSeatCount === 1
                          ? 'passenger'
                          : 'passengers'
                        : effectiveSeatCount === 1
                          ? 'seat'
                          : 'seats'}
                      )
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    form="bus-seat-booking-form"
                    disabled={
                      isSubmitting ||
                      effectiveSeatCount === 0 ||
                      (effectivePricingMode === 'per_person' &&
                        maxPerPersonSelectable < 1)
                    }
                    data-testid="bus-seat-proceed-payment-btn"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-5 text-xs font-extrabold text-[var(--ps-accent-fg)] shadow-xs disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Reserving…</span>
                      </>
                    ) : (
                      <>
                        <MapPin className="h-4 w-4" />
                        <span>Proceed to Pay ₹{totalFare.toLocaleString('en-IN')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      </AnimatePresence>

      {/* Universal Payment Checkout Modal */}
      {activeIntent && (
        <UniversalPaymentModal
          open={Boolean(activeIntent)}
          intent={activeIntent}
          title={`${route?.origin_city || 'Lamka'} → ${route?.destination_city || 'Bus Ticket'}`}
          subtitle={
            effectivePricingMode === 'per_person'
              ? `${passengerCount} Passenger(s) · ${schedule.travel_date} · ${formatClockTime12h(schedule.departure_time)}`
              : `Seats ${selectedSeats.join(', ')} · ${schedule.travel_date} · ${formatClockTime12h(schedule.departure_time)}`
          }
          onSubmitted={(updatedIntent) => {
            setActiveIntent(null);
            if (pendingBooking) {
              const finalStatus =
                updatedIntent.status === 'succeeded' ? 'confirmed' : pendingBooking.status;
              const nextBooking: BusTicketBookingRecord = {
                ...pendingBooking,
                status: finalStatus,
              };
              setConfirmedBooking(nextBooking);
              toast.success(
                finalStatus === 'confirmed'
                  ? `Boarding Pass ${nextBooking.booking_code} confirmed!`
                  : `Payment proof submitted for ${nextBooking.booking_code}.`
              );
              onBooked?.(nextBooking);
            }
          }}
          onClose={() => {
            setActiveIntent(null);
            void loadLiveSeatMap();
          }}
        />
      )}
      {/* v42m: z-[116] Doorstep Map Pin Pickers (Escape closes only the picker!) */}
      <DoorstepPinPickerModal
        isOpen={pickupMapOpen}
        leg="pickup"
        title="Pin Home Pickup Location"
        subtitle={`Drop pin at your house or gate near ${route?.origin_city || 'origin'}`}
        initialCoords={pickupPin}
        anchor={
          route?.origin_city
            ? { lat: 24.3422, lng: 93.7048, label: route.origin_city }
            : null
        }
        radiusKm={route?.custom_pickup_radius_km ?? null}
        areaNote={route?.custom_pickup_area_note ?? null}
        onConfirm={(pin) => {
          setPickupPin(pin);
          setTouched((t) => ({ ...t, pickupPin: true }));
        }}
        onClose={() => setPickupMapOpen(false)}
      />
      <DoorstepPinPickerModal
        isOpen={dropoffMapOpen}
        leg="dropoff"
        title="Pin Home Drop-Off Location"
        subtitle={`Drop pin at your destination gate near ${route?.destination_city || 'destination'}`}
        initialCoords={dropoffPin}
        anchor={null}
        radiusKm={route?.custom_dropoff_radius_km ?? null}
        areaNote={route?.custom_dropoff_area_note ?? null}
        onConfirm={(pin) => {
          setDropoffPin(pin);
          setTouched((t) => ({ ...t, dropoffPin: true }));
        }}
        onClose={() => setDropoffMapOpen(false)}
      />
    </>,
    document.body
  );
}
