'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeftRight,
  BusFront,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelectModal, type CustomSelectOption } from '@/components/ui/CustomSelectModal';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';
import { supabase } from '@/lib/supabase/client';
import { formatClockTime12h, type BusRouteRecord, type BusScheduleRecord } from '@/lib/bookings/bus-types';

export type PublishDepartureMode = 'single' | 'bulk';

export interface DelegatedDriverOption {
  id: string;
  name: string;
  email?: string | null;
}

export interface PublishDepartureModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: PublishDepartureMode;
  initialRouteId?: string;
  routes: BusRouteRecord[];
  schedules: BusScheduleRecord[];
  parentVehicle?: {
    id: string;
    title: string;
    vehicle_reg_no?: string | null;
    total_seats: number;
  } | null;
  delegatedDrivers?: DelegatedDriverOption[];
  hubId?: string | null;
  listingId?: string | null;
  vehicleListingId?: string | null;
  todayYmd: string;
  isRealHubUuid: (val?: string | null) => boolean;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  onPublished: () => Promise<void> | void;
}

const WEEKDAYS: ReadonlyArray<{ id: number; short: string; label: string }> = [
  { id: 0, short: 'S', label: 'Sun' },
  { id: 1, short: 'M', label: 'Mon' },
  { id: 2, short: 'T', label: 'Tue' },
  { id: 3, short: 'W', label: 'Wed' },
  { id: 4, short: 'T', label: 'Thu' },
  { id: 5, short: 'F', label: 'Fri' },
  { id: 6, short: 'S', label: 'Sat' },
];

const BASE_TIME_OPTIONS: CustomSelectOption[] = Array.from({ length: 48 }).map((_, idx) => {
  const h = Math.floor(idx / 2);
  const m = idx % 2 === 0 ? 0 : 30;
  const val = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return { value: val, label: formatClockTime12h(val) };
});

function addDaysYmd(baseYmd: string, days: number): string {
  const d = new Date(`${baseYmd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return baseYmd;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetweenInclusive(startYmd: string, endYmd: string): number {
  const s = new Date(`${startYmd}T00:00:00Z`);
  const e = new Date(`${endYmd}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
  return Math.floor((e.getTime() - s.getTime()) / 86400000) + 1;
}

function formatDurationCompact(mins?: number | null): string {
  const m = Math.max(0, Math.round(Number(mins || 0)));
  if (m === 0) return 'Duration unset';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}m`;
}

function computeArrivalFromDeparture(
  depHHMM: string,
  durationMins?: number | null
): { hhmm: string; dayOffset: number } {
  const parts = (depHHMM || '06:30').split(':');
  const h = Number(parts[0] ?? 6);
  const m = Number(parts[1] ?? 30);
  const dur = Number.isFinite(Number(durationMins)) && Number(durationMins) > 0
    ? Math.round(Number(durationMins))
    : 120;
  const total = h * 60 + m + dur;
  const dayOffset = Math.floor(total / 1440);
  const mod = ((total % 1440) + 1440) % 1440;
  const ah = Math.floor(mod / 60);
  const am = mod % 60;
  return {
    hhmm: `${String(ah).padStart(2, '0')}:${String(am).padStart(2, '0')}`,
    dayOffset,
  };
}

function withDynamicTimeOption(
  options: CustomSelectOption[],
  value: string,
  dayOffset = 0
): CustomSelectOption[] {
  const normalized = (value || '').slice(0, 5);
  if (!normalized || !/^\d{2}:\d{2}$/.test(normalized)) return options;
  const suffix = dayOffset > 0 ? ` (+${dayOffset}d)` : '';
  const exists = options.some((o) => o.value === normalized);
  if (exists && !suffix) return options;
  if (exists && suffix) {
    return options.map((o) =>
      o.value === normalized ? { ...o, label: `${formatClockTime12h(normalized)}${suffix}` } : o
    );
  }
  return [
    ...options,
    { value: normalized, label: `${formatClockTime12h(normalized)}${suffix}` },
  ].sort((a, b) => a.value.localeCompare(b.value));
}

function normalizeTimeHHMM(raw?: string | null): string {
  if (!raw) return '';
  return raw.slice(0, 5);
}

interface SnapshotShape {
  mode: PublishDepartureMode;
  routeId: string;
  travelDate: string;
  startDate: string;
  endDate: string;
  weekdays: string;
  departureTime: string;
  arrivalTime: string;
  fareInr: string;
  vehicleRegNo: string;
  selectedDriverId: string;
  driverName: string;
  driverPhone: string;
  includeReturn: boolean;
  returnDepartureTime: string;
}

export function PublishDepartureModal({
  isOpen,
  onClose,
  initialMode = 'single',
  initialRouteId,
  routes,
  schedules,
  parentVehicle,
  delegatedDrivers = [],
  hubId,
  listingId,
  vehicleListingId,
  todayYmd,
  isRealHubUuid,
  onNotify,
  onPublished,
}: PublishDepartureModalProps) {
  const [mode, setMode] = useState<PublishDepartureMode>(initialMode);
  const [routeId, setRouteId] = useState<string>('');
  const [travelDate, setTravelDate] = useState<string>(todayYmd);
  const [startDate, setStartDate] = useState<string>(todayYmd);
  const [endDate, setEndDate] = useState<string>(addDaysYmd(todayYmd, 13));
  const [activeRangePreset, setActiveRangePreset] = useState<'7' | '14' | '30' | 'custom'>('14');
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [departureTime, setDepartureTime] = useState<string>('06:30');
  const [arrivalTime, setArrivalTime] = useState<string>('08:30');
  const [arrivalManualOverride, setArrivalManualOverride] = useState<boolean>(false);
  const [fareInr, setFareInr] = useState<string>('');
  const [vehicleRegNo, setVehicleRegNo] = useState<string>('');
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');
  const [driverPhone, setDriverPhone] = useState<string>('');
  const [includeReturn, setIncludeReturn] = useState<boolean>(false);
  const [returnDepartureTime, setReturnDepartureTime] = useState<string>('14:00');
  const [isCrewExpanded, setIsCrewExpanded] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitAttempted, setSubmitAttempted] = useState<boolean>(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const initialSnapshotRef = useRef<string>('');
  const wasOpenRef = useRef<boolean>(false);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === routeId) || null,
    [routes, routeId]
  );

  const returnRoute = useMemo(
    () =>
      selectedRoute?.return_route_id
        ? routes.find((r) => r.id === selectedRoute.return_route_id) || null
        : null,
    [routes, selectedRoute]
  );

  const defaultRegNoForRoute = useCallback(
    (rt?: BusRouteRecord | null): string => {
      if (parentVehicle?.vehicle_reg_no) return parentVehicle.vehicle_reg_no;
      if (rt?.vehicle_listing_id) {
        const match = schedules.find(
          (s) => s.route_id === rt.id && s.vehicle_reg_no
        );
        if (match?.vehicle_reg_no) return match.vehicle_reg_no;
      }
      return '';
    },
    [parentVehicle, schedules]
  );

  // Initialize cleanly once per open transition (guarantees clean isDirty === false)
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const rt =
        routes.find((r) => r.id === initialRouteId) || routes[0] || null;
      const initDep = '06:30';
      const arr = computeArrivalFromDeparture(
        initDep,
        rt?.estimated_duration_mins
      );
      const initReg = defaultRegNoForRoute(rt);
      const initFare = rt ? String(rt.base_fare_inr) : '';
      const initEnd = addDaysYmd(todayYmd, 13);
      const initWeekdays = [1, 2, 3, 4, 5, 6];
      const initRetTime = '14:00';

      setMode(initialMode);
      setRouteId(rt?.id || '');
      setTravelDate(todayYmd);
      setStartDate(todayYmd);
      setEndDate(initEnd);
      setActiveRangePreset('14');
      setWeekdays(initWeekdays);
      setDepartureTime(initDep);
      setArrivalTime(arr.hhmm);
      setArrivalManualOverride(false);
      setFareInr(initFare);
      setVehicleRegNo(initReg);
      setSelectedDriverId('');
      setDriverName('');
      setDriverPhone('');
      setIncludeReturn(false);
      setReturnDepartureTime(initRetTime);
      setIsCrewExpanded(false);
      setSubmitAttempted(false);
      setTouched({});

      const snap: SnapshotShape = {
        mode: initialMode,
        routeId: rt?.id || '',
        travelDate: todayYmd,
        startDate: todayYmd,
        endDate: initEnd,
        weekdays: initWeekdays.join(','),
        departureTime: initDep,
        arrivalTime: arr.hhmm,
        fareInr: initFare,
        vehicleRegNo: initReg,
        selectedDriverId: '',
        driverName: '',
        driverPhone: '',
        includeReturn: false,
        returnDepartureTime: initRetTime,
      };
      initialSnapshotRef.current = JSON.stringify(snap);
    }
    wasOpenRef.current = isOpen;
  }, [
    isOpen,
    initialMode,
    initialRouteId,
    routes,
    todayYmd,
    defaultRegNoForRoute,
  ]);

  const currentSnapshot = useMemo<string>(() => {
    const snap: SnapshotShape = {
      mode,
      routeId,
      travelDate,
      startDate,
      endDate,
      weekdays: [...weekdays].sort((a, b) => a - b).join(','),
      departureTime,
      arrivalTime,
      fareInr,
      vehicleRegNo,
      selectedDriverId,
      driverName,
      driverPhone,
      includeReturn,
      returnDepartureTime,
    };
    return JSON.stringify(snap);
  }, [
    mode,
    routeId,
    travelDate,
    startDate,
    endDate,
    weekdays,
    departureTime,
    arrivalTime,
    fareInr,
    vehicleRegNo,
    selectedDriverId,
    driverName,
    driverPhone,
    includeReturn,
    returnDepartureTime,
  ]);

  const isDirty = Boolean(
    isOpen && initialSnapshotRef.current && currentSnapshot !== initialSnapshotRef.current
  );

  // Auto-calculate arrival when departure or route changes (unless manually overridden)
  const autoArrival = useMemo(
    () => computeArrivalFromDeparture(departureTime, selectedRoute?.estimated_duration_mins),
    [departureTime, selectedRoute?.estimated_duration_mins]
  );

  const effectiveDayOffset = useMemo(() => {
    if (!arrivalManualOverride) return autoArrival.dayOffset;
    const [dh, dm] = departureTime.split(':').map(Number);
    const [ah, am] = arrivalTime.split(':').map(Number);
    if ([dh, dm, ah, am].some((n) => !Number.isFinite(n))) return 0;
    return ah * 60 + am < dh * 60 + dm ? 1 : 0;
  }, [arrivalManualOverride, autoArrival.dayOffset, departureTime, arrivalTime]);

  const arrivalTimeOptions = useMemo(
    () => withDynamicTimeOption(BASE_TIME_OPTIONS, arrivalTime, effectiveDayOffset),
    [arrivalTime, effectiveDayOffset]
  );

  const returnAutoArrival = useMemo(
    () =>
      computeArrivalFromDeparture(
        returnDepartureTime,
        returnRoute?.estimated_duration_mins ?? selectedRoute?.estimated_duration_mins
      ),
    [returnDepartureTime, returnRoute?.estimated_duration_mins, selectedRoute?.estimated_duration_mins]
  );

  const handleSelectRoute = (nextRouteId: string) => {
    setRouteId(nextRouteId);
    setTouched((t) => ({ ...t, routeId: true }));
    const rt = routes.find((r) => r.id === nextRouteId) || null;
    if (rt) {
      setFareInr(String(rt.base_fare_inr));
      const arr = computeArrivalFromDeparture(departureTime, rt.estimated_duration_mins);
      setArrivalTime(arr.hhmm);
      setArrivalManualOverride(false);
      if (!vehicleRegNo) {
        setVehicleRegNo(defaultRegNoForRoute(rt));
      }
      if (!rt.return_route_id) {
        setIncludeReturn(false);
      }
    }
  };

  const handleDepartureChange = (nextDep: string) => {
    setDepartureTime(nextDep);
    if (!arrivalManualOverride) {
      const arr = computeArrivalFromDeparture(nextDep, selectedRoute?.estimated_duration_mins);
      setArrivalTime(arr.hhmm);
    }
  };

  const routeOptions = useMemo<CustomSelectOption[]>(
    () =>
      routes.map((rt) => ({
        value: rt.id,
        label: rt.route_name,
        description: `${rt.origin_city} → ${rt.destination_city} · ${rt.total_seats} seats · ₹${rt.base_fare_inr}`,
      })),
    [routes]
  );

  const driverOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: '', label: 'Custom / Unassigned driver' },
      ...delegatedDrivers.map((d) => ({
        value: d.id,
        label: d.name,
        description: d.email || 'Linked staff/driver',
      })),
    ],
    [delegatedDrivers]
  );

  // Live bulk schedule preview (computes exact publish vs skip count before submit)
  const bulkPreview = useMemo(() => {
    if (!startDate || !endDate || weekdays.length === 0) {
      return { totalDates: 0, toPublish: 0, toSkip: 0, returnToPublish: 0, returnToSkip: 0, rangeDays: 0 };
    }
    const rangeDays = daysBetweenInclusive(startDate, endDate);
    if (rangeDays <= 0 || rangeDays > 60) {
      return { totalDates: 0, toPublish: 0, toSkip: 0, returnToPublish: 0, returnToSkip: 0, rangeDays };
    }
    const existingSet = new Set(
      schedules
        .filter((s) => s.route_id === routeId)
        .map((s) => `${s.travel_date}|${normalizeTimeHHMM(s.departure_time)}`)
    );
    const existingRetSet = returnRoute
      ? new Set(
          schedules
            .filter((s) => s.route_id === returnRoute.id)
            .map((s) => `${s.travel_date}|${normalizeTimeHHMM(s.departure_time)}`)
        )
      : new Set<string>();

    const depKey = normalizeTimeHHMM(departureTime);
    const retKey = normalizeTimeHHMM(returnDepartureTime);
    const weekdaySet = new Set(weekdays);

    let toPublish = 0;
    let toSkip = 0;
    let returnToPublish = 0;
    let returnToSkip = 0;

    for (let i = 0; i < rangeDays; i += 1) {
      const ymd = addDaysYmd(startDate, i);
      const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
      if (!weekdaySet.has(dow)) continue;
      if (existingSet.has(`${ymd}|${depKey}`)) {
        toSkip += 1;
      } else {
        toPublish += 1;
      }
      if (includeReturn && returnRoute) {
        if (existingRetSet.has(`${ymd}|${retKey}`)) {
          returnToSkip += 1;
        } else {
          returnToPublish += 1;
        }
      }
    }

    return {
      totalDates: toPublish + toSkip,
      toPublish: toPublish + returnToPublish,
      toSkip: toSkip + returnToSkip,
      returnToPublish,
      returnToSkip,
      rangeDays,
    };
  }, [
    startDate,
    endDate,
    weekdays,
    schedules,
    routeId,
    returnRoute,
    departureTime,
    returnDepartureTime,
    includeReturn,
  ]);

  // Strict field validation
  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!routeId || !selectedRoute) {
      errs.routeId = 'Select a route to publish.';
    }
    const parsedFare = Number(fareInr);
    if (!fareInr.trim() || !Number.isFinite(parsedFare) || parsedFare <= 0) {
      errs.fareInr = 'Enter a valid seat fare greater than ₹0.';
    }
    if (!departureTime || !/^\d{2}:\d{2}$/.test(departureTime)) {
      errs.departureTime = 'Select a valid departure time.';
    }
    if (driverPhone.trim() && !isValidCountryPhone(driverPhone)) {
      errs.driverPhone = 'Enter a valid 10-digit driver phone number.';
    }
    if (mode === 'single') {
      if (!travelDate) {
        errs.travelDate = 'Select a travel date.';
      } else if (travelDate < todayYmd) {
        errs.travelDate = 'Travel date cannot be in the past.';
      }
    } else {
      if (!startDate) errs.startDate = 'Select a start date.';
      else if (startDate < todayYmd) errs.startDate = 'Start date cannot be in the past.';
      if (!endDate) errs.endDate = 'Select an end date.';
      else if (startDate && endDate < startDate) {
        errs.endDate = 'End date must be on or after start date.';
      } else if (startDate && daysBetweenInclusive(startDate, endDate) > 60) {
        errs.endDate = 'Bulk range cannot exceed 60 days.';
      }
      if (weekdays.length === 0) {
        errs.weekdays = 'Pick at least one operating weekday.';
      }
    }
    return errs;
  }, [
    routeId,
    selectedRoute,
    fareInr,
    departureTime,
    driverPhone,
    mode,
    travelDate,
    todayYmd,
    startDate,
    endDate,
    weekdays,
  ]);

  const errorList = useMemo(() => Object.values(fieldErrors), [fieldErrors]);
  const isValid = errorList.length === 0;

  const showErr = (field: string) =>
    Boolean((touched[field] || submitAttempted) && fieldErrors[field]);

  const toggleWeekday = (dayId: number) => {
    setTouched((t) => ({ ...t, weekdays: true }));
    setWeekdays((prev) =>
      prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId].sort((a, b) => a - b)
    );
  };

  const applyRangePreset = (days: 7 | 14 | 30) => {
    const base = startDate && startDate >= todayYmd ? startDate : todayYmd;
    setStartDate(base);
    setEndDate(addDaysYmd(base, days - 1));
    setActiveRangePreset(String(days) as '7' | '14' | '30');
    setTouched((t) => ({ ...t, startDate: true, endDate: true }));
  };

  const persistExtraScheduleFields = async (
    targetRouteId: string,
    sDate: string,
    eDate: string,
    depHHMM: string,
    arrHHMM: string,
    reg: string | null,
    drvName: string | null,
    drvPhone: string | null
  ) => {
    const updatePayload: Record<string, string | null> = {
      arrival_time: arrHHMM ? `${arrHHMM}:00` : null,
      vehicle_reg_no: reg,
      driver_name: drvName,
      driver_phone: drvPhone,
    };
    await supabase
      .from('bus_schedules')
      .update(updatePayload)
      .eq('route_id', targetRouteId)
      .gte('travel_date', sDate)
      .lte('travel_date', eDate)
      .eq('departure_time', `${depHHMM}:00`);
  };

  const handleSubmit = async () => {
    setSubmitAttempted(true);
    if (!isValid || !selectedRoute) {
      onNotify('error', errorList[0] || 'Please fix the highlighted fields.');
      return;
    }

    setIsSubmitting(true);
    try {
      const resolvedFare = Math.max(0, Number(fareInr || selectedRoute.base_fare_inr || 0));
      const cleanReg = vehicleRegNo.trim() || null;
      const cleanDriverName = driverName.trim() || null;
      const cleanDriverPhone = driverPhone.trim() || null;

      if (mode === 'single') {
        const resolvedHubId = isRealHubUuid(selectedRoute.hub_id)
          ? selectedRoute.hub_id
          : isRealHubUuid(hubId)
            ? hubId
            : null;

        const insertSingle = async (
          rt: BusRouteRecord,
          depHHMM: string,
          arrHHMM: string
        ) => {
          const basePayload = {
            route_id: rt.id,
            listing_id: rt.listing_id ?? listingId ?? null,
            vehicle_listing_id: rt.vehicle_listing_id ?? vehicleListingId ?? null,
            hub_id: isRealHubUuid(rt.hub_id) ? rt.hub_id : resolvedHubId,
            travel_date: travelDate,
            departure_time: `${depHHMM}:00`,
            arrival_time: arrHHMM ? `${arrHHMM}:00` : null,
            fare_inr: resolvedFare,
            total_seats: rt.total_seats,
            vehicle_reg_no: cleanReg,
            driver_name: cleanDriverName,
            driver_phone: cleanDriverPhone,
            status: 'scheduled',
          };
          const fullPayload = {
            ...basePayload,
            seat_pricing_mode: rt.seat_pricing_mode || 'per_seat',
            seat_matrix_snapshot:
              rt.seat_pricing_mode === 'per_person' ? [] : rt.seat_matrix_json || [],
          };
          let { error } = await supabase.from('bus_schedules').insert(fullPayload);
          if (error && /seat_pricing_mode|seat_matrix_snapshot/i.test(error.message || '')) {
            const retry = await supabase.from('bus_schedules').insert(basePayload);
            error = retry.error;
          }
          if (error) throw error;
        };

        await insertSingle(selectedRoute, departureTime, arrivalTime);

        if (includeReturn && returnRoute) {
          await insertSingle(returnRoute, returnDepartureTime, returnAutoArrival.hhmm);
          onNotify(
            'success',
            `Published outbound (${formatClockTime12h(departureTime)}) & return (${formatClockTime12h(returnDepartureTime)}) departures for ${travelDate}.`
          );
        } else {
          onNotify(
            'success',
            `Published departure for ${travelDate} at ${formatClockTime12h(departureTime)}.`
          );
        }
      } else {
        const { data, error } = await supabase.rpc('generate_recurring_bus_schedules', {
          p_route_id: selectedRoute.id,
          p_start_date: startDate,
          p_end_date: endDate,
          p_weekdays: weekdays,
          p_departure_time: departureTime,
          p_fare_inr: resolvedFare,
          p_include_return_leg: Boolean(includeReturn && returnRoute),
          p_return_departure_time:
            includeReturn && returnRoute ? returnDepartureTime : null,
        });
        if (error) throw error;

        // Best-effort sync for arrival_time, vehicle_reg_no, driver_name & driver_phone
        await persistExtraScheduleFields(
          selectedRoute.id,
          startDate,
          endDate,
          departureTime,
          arrivalTime,
          cleanReg,
          cleanDriverName,
          cleanDriverPhone
        );
        if (includeReturn && returnRoute) {
          await persistExtraScheduleFields(
            returnRoute.id,
            startDate,
            endDate,
            returnDepartureTime,
            returnAutoArrival.hhmm,
            cleanReg,
            cleanDriverName,
            cleanDriverPhone
          );
        }

        const res = (data || {}) as { total_created?: number; total_skipped?: number };
        const created = Number(res.total_created ?? 0);
        const skipped = Number(res.total_skipped ?? 0);
        onNotify(
          'success',
          `Published ${created} ${created === 1 ? 'departure' : 'departures'}${
            skipped > 0 ? ` (${skipped} skipped)` : ''
          }`
        );
      }

      await onPublished();
      onClose();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Failed to publish departure.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const seatModeLabel =
    selectedRoute?.seat_pricing_mode === 'per_person' ? 'Open' : '2D Map';

  const submitLabel =
    mode === 'bulk'
      ? bulkPreview.toPublish > 0
        ? `Publish ${bulkPreview.toPublish} ${bulkPreview.toPublish === 1 ? 'Departure' : 'Departures'}`
        : 'Publish Departures'
      : includeReturn && returnRoute
        ? 'Publish Both Legs'
        : 'Publish Departure';

  return (
    <FormModal
      isOpen={isOpen}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      title="Publish Departure"
      subtitle="Make seats live for online and counter booking."
      isDirty={isDirty}
      isValid={isValid}
      validationSummary={submitAttempted ? errorList : []}
      onSubmit={handleSubmit}
      submitLabel={submitLabel}
      isSubmitting={isSubmitting}
      maxWidthClassName="max-w-xl"
    >
      <div className="space-y-4 text-xs" data-testid="publish-departure-modal-body">
        {/* Segmented Mode Toggle (layoutId) */}
        <div
          className="grid grid-cols-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-1"
          role="tablist"
          aria-label="Departure publishing mode"
        >
          {(
            [
              { id: 'single', label: 'Single Date', icon: CalendarDays },
              { id: 'bulk', label: 'Multiple Days (Bulk)', icon: CalendarRange },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`publish-mode-tab-${tab.id}`}
                onClick={() => setMode(tab.id)}
                className={`relative min-h-[42px] rounded-xl px-2.5 text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  active
                    ? 'text-[hsl(var(--color-primary-foreground))]'
                    : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="publish-departure-mode-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-theme-primary shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                <span className="relative z-10 truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Route Selector + Read-Only Summary Pill */}
        <div className="space-y-2">
          <CustomSelectModal
            label="Select Route *"
            value={routeId}
            onChange={handleSelectRoute}
            options={routeOptions}
            placeholder="Choose a saved route"
            testId="publish-route-select"
          />
          {showErr('routeId') && (
            <p className="text-[11px] font-semibold text-rose-500">{fieldErrors.routeId}</p>
          )}

          {selectedRoute && (
            <div
              data-testid="publish-route-summary-pill"
              className="flex items-start gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/75 px-3 py-2 text-[11px] text-[var(--ps-text-muted)]"
            >
              <BusFront className="h-4 w-4 shrink-0 text-[var(--ps-accent)] mt-0.5" />
              <div className="min-w-0 leading-snug">
                <span className="font-bold text-[var(--ps-text)]">
                  {parentVehicle?.title || selectedRoute.vehicle_title || selectedRoute.route_name}
                </span>
                {vehicleRegNo || parentVehicle?.vehicle_reg_no ? (
                  <>
                    {' '}
                    ·{' '}
                    <span className="font-mono font-semibold text-[var(--ps-text)]">
                      {vehicleRegNo || parentVehicle?.vehicle_reg_no}
                    </span>
                  </>
                ) : null}
                {' '}
                · {selectedRoute.total_seats} seats ({seatModeLabel}) ·{' '}
                {formatDurationCompact(selectedRoute.estimated_duration_mins)} · Base ₹
                {selectedRoute.base_fare_inr}
              </div>
            </div>
          )}
        </div>

        {/* Single Date Controls */}
        {mode === 'single' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { label: 'Today', offset: 0 },
                  { label: 'Tomorrow', offset: 1 },
                  { label: '+2 Days', offset: 2 },
                ] as const
              ).map((chip) => {
                const targetYmd = addDaysYmd(todayYmd, chip.offset);
                const active = travelDate === targetYmd;
                return (
                  <button
                    key={chip.label}
                    type="button"
                    data-testid={`publish-quick-date-${chip.offset}`}
                    onClick={() => {
                      setTravelDate(targetYmd);
                      setTouched((t) => ({ ...t, travelDate: true }));
                    }}
                    className={`min-h-[38px] rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            <div>
              <CustomDateTimeInput
                id="publish-single-date"
                label="Travel Date *"
                mode="date"
                value={travelDate}
                onChange={(val) => {
                  setTravelDate(val || todayYmd);
                  setTouched((t) => ({ ...t, travelDate: true }));
                }}
                clearable={false}
              />
              {showErr('travelDate') && (
                <p className="mt-1 text-[11px] font-semibold text-rose-500">
                  {fieldErrors.travelDate}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Multiple Days (Bulk) Controls */}
        {mode === 'bulk' && (
          <div className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/60 p-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: '7', label: 'Next 7d', days: 7 },
                  { id: '14', label: 'Next 14d', days: 14 },
                  { id: '30', label: 'Next 30d', days: 30 },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`bulk-preset-${preset.days}d`}
                  onClick={() => applyRangePreset(preset.days)}
                  className={`min-h-[38px] rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                    activeRangePreset === preset.id
                      ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                data-testid="bulk-preset-custom"
                onClick={() => setActiveRangePreset('custom')}
                className={`min-h-[38px] rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                  activeRangePreset === 'custom'
                    ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                }`}
              >
                Custom Range
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <CustomDateTimeInput
                  id="bulk-start-date"
                  label="Start Date *"
                  mode="date"
                  value={startDate}
                  onChange={(val) => {
                    setStartDate(val || todayYmd);
                    setActiveRangePreset('custom');
                    setTouched((t) => ({ ...t, startDate: true }));
                  }}
                  clearable={false}
                />
                {showErr('startDate') && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-500">
                    {fieldErrors.startDate}
                  </p>
                )}
              </div>
              <div>
                <CustomDateTimeInput
                  id="bulk-end-date"
                  label="End Date * (max 60d)"
                  mode="date"
                  value={endDate}
                  onChange={(val) => {
                    setEndDate(val || todayYmd);
                    setActiveRangePreset('custom');
                    setTouched((t) => ({ ...t, endDate: true }));
                  }}
                  clearable={false}
                />
                {showErr('endDate') && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-500">
                    {fieldErrors.endDate}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-[var(--ps-text)]">
                  Operating Days *
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setWeekdays([0, 1, 2, 3, 4, 5, 6]);
                      setTouched((t) => ({ ...t, weekdays: true }));
                    }}
                    className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 text-[10px] font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    Every Day
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWeekdays([1, 2, 3, 4, 5, 6]);
                      setTouched((t) => ({ ...t, weekdays: true }));
                    }}
                    className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 text-[10px] font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    Mon–Sat
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWeekdays([0, 6]);
                      setTouched((t) => ({ ...t, weekdays: true }));
                    }}
                    className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2 py-1 text-[10px] font-bold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
                  >
                    Weekends
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1">
                {WEEKDAYS.map((w) => {
                  const active = weekdays.includes(w.id);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      data-testid={`bulk-weekday-${w.id}`}
                      aria-label={w.label}
                      aria-pressed={active}
                      onClick={() => toggleWeekday(w.id)}
                      className={`min-h-[42px] rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                      }`}
                    >
                      {w.short}
                    </button>
                  );
                })}
              </div>
              {showErr('weekdays') && (
                <p className="text-[11px] font-semibold text-rose-500">{fieldErrors.weekdays}</p>
              )}
            </div>
          </div>
        )}

        {/* Shared Departure, Auto-Calculated Arrival & Fare Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <CustomSelectModal
              label="Departure Time *"
              value={departureTime}
              onChange={(val) => {
                handleDepartureChange(val);
                setTouched((t) => ({ ...t, departureTime: true }));
              }}
              options={BASE_TIME_OPTIONS}
              testId="publish-departure-time-select"
            />
            {showErr('departureTime') && (
              <p className="mt-1 text-[11px] font-semibold text-rose-500">
                {fieldErrors.departureTime}
              </p>
            )}
          </div>

          <div>
            <CustomSelectModal
              label={`Est. Arrival Time${effectiveDayOffset > 0 ? ` (+${effectiveDayOffset} day)` : ''}`}
              value={arrivalTime}
              onChange={(val) => {
                setArrivalTime(val);
                setArrivalManualOverride(true);
              }}
              options={arrivalTimeOptions}
              testId="publish-arrival-time-select"
            />
            <p className="mt-1 flex items-center gap-1 text-[10px] text-[var(--ps-text-muted)]">
              <Clock className="h-3 w-3 shrink-0" />
              {arrivalManualOverride ? (
                <button
                  type="button"
                  onClick={() => {
                    setArrivalManualOverride(false);
                    setArrivalTime(autoArrival.hhmm);
                  }}
                  className="font-semibold text-[var(--ps-accent)] hover:underline cursor-pointer"
                >
                  Reset to auto ({formatClockTime12h(autoArrival.hhmm)})
                </button>
              ) : (
                <span>
                  Auto +{formatDurationCompact(selectedRoute?.estimated_duration_mins)}
                </span>
              )}
            </p>
          </div>

          <div>
            <label
              htmlFor="publish-seat-fare"
              className="mb-1 block font-bold text-[var(--ps-text-muted)]"
            >
              Seat Fare (₹) *
            </label>
            <input
              id="publish-seat-fare"
              data-testid="publish-seat-fare-input"
              type="number"
              min={1}
              step="1"
              value={fareInr}
              onChange={(e) => {
                setFareInr(e.target.value);
                setTouched((t) => ({ ...t, fareInr: true }));
              }}
              placeholder={selectedRoute ? String(selectedRoute.base_fare_inr) : '350'}
              className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)]"
            />
            <p className="mt-1 text-[10px] text-[var(--ps-text-muted)]">
              {showErr('fareInr') ? (
                <span className="font-semibold text-rose-500">{fieldErrors.fareInr}</span>
              ) : (
                'Override for peak/holiday'
              )}
            </p>
          </div>
        </div>

        {/* Linked Return Leg Toggle */}
        {returnRoute && (
          <div className="rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/50 p-3 space-y-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={includeReturn}
              data-testid="publish-include-return-toggle"
              onClick={() => setIncludeReturn((v) => !v)}
              className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                  <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                  <span>Also publish Return Leg</span>
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {returnRoute.route_name}
                </p>
              </div>
              <span
                className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  includeReturn ? 'bg-theme-primary' : 'bg-[var(--ps-border)]'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                    includeReturn ? 'translate-x-5' : ''
                  }`}
                />
              </span>
            </button>

            {includeReturn && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-[var(--ps-border)]/70">
                <CustomSelectModal
                  label="Return Departure Time"
                  value={returnDepartureTime}
                  onChange={setReturnDepartureTime}
                  options={BASE_TIME_OPTIONS}
                  testId="publish-return-time-select"
                />
                <div className="flex flex-col justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    Return Est. Arrival
                  </span>
                  <span className="text-xs font-extrabold text-[var(--ps-text)] tabular-nums">
                    {formatClockTime12h(returnAutoArrival.hhmm)}
                    {returnAutoArrival.dayOffset > 0
                      ? ` (+${returnAutoArrival.dayOffset} day)`
                      : ''}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Collapsible Vehicle & Driver (Optional) */}
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/55 overflow-hidden">
          <button
            type="button"
            onClick={() => setIsCrewExpanded((v) => !v)}
            data-testid="publish-crew-toggle"
            className="flex min-h-[46px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left cursor-pointer"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                <UserCheck className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                <span>Vehicle &amp; Driver (Optional)</span>
              </div>
              {!isCrewExpanded && (
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  {vehicleRegNo || 'No reg. no. set'}
                  {driverName ? ` · Driver: ${driverName}` : ' · Optional driver swap'}
                </p>
              )}
            </div>
            {isCrewExpanded ? (
              <ChevronUp className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
            )}
          </button>

          {isCrewExpanded && (
            <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-3">
              <div>
                <label
                  htmlFor="publish-vehicle-reg"
                  className="mb-1 block font-bold text-[var(--ps-text-muted)]"
                >
                  Vehicle Reg. No.
                </label>
                <input
                  id="publish-vehicle-reg"
                  data-testid="publish-vehicle-reg-input"
                  type="text"
                  value={vehicleRegNo}
                  onChange={(e) => setVehicleRegNo(e.target.value.toUpperCase())}
                  placeholder={parentVehicle?.vehicle_reg_no || 'Enter vehicle plate'}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 font-mono text-xs text-[var(--ps-text)]"
                />
              </div>

              {delegatedDrivers.length > 0 && (
                <CustomSelectModal
                  label="Select Assigned Staff / Driver"
                  value={selectedDriverId}
                  onChange={(val) => {
                    setSelectedDriverId(val);
                    const picked = delegatedDrivers.find((d) => d.id === val);
                    if (picked) setDriverName(picked.name);
                  }}
                  options={driverOptions}
                  testId="publish-driver-select"
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="publish-driver-name"
                    className="mb-1 block font-bold text-[var(--ps-text-muted)]"
                  >
                    Driver Name
                  </label>
                  <input
                    id="publish-driver-name"
                    data-testid="publish-driver-name-input"
                    type="text"
                    value={driverName}
                    onChange={(e) => {
                      setDriverName(e.target.value);
                      if (selectedDriverId) setSelectedDriverId('');
                    }}
                    placeholder="e.g. Paokhomang"
                    className="min-h-[44px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)]"
                  />
                </div>
                <div>
                  <PhoneInput
                    id="publish-driver-phone"
                    label="Driver Phone"
                    value={driverPhone}
                    onChange={(val) => {
                      setDriverPhone(val);
                      setTouched((t) => ({ ...t, driverPhone: true }));
                    }}
                    error={showErr('driverPhone') ? fieldErrors.driverPhone : undefined}
                    testId="publish-driver-phone-input"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bulk Live Impact Preview Banner */}
        {mode === 'bulk' && (
          <div
            data-testid="bulk-live-preview-banner"
            className="flex items-start gap-2.5 rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/55 px-3.5 py-2.5 text-xs text-[var(--ps-text)]"
          >
            {bulkPreview.toPublish > 0 ? (
              <Sparkles className="h-4 w-4 shrink-0 text-[var(--ps-accent)] mt-0.5" />
            ) : (
              <Info className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)] mt-0.5" />
            )}
            <div className="min-w-0 leading-snug">
              {bulkPreview.rangeDays > 60 ? (
                <span className="font-bold text-rose-500">
                  Date range exceeds 60 days — narrow your dates to continue.
                </span>
              ) : (
                <span className="font-bold">
                  {bulkPreview.toPublish}{' '}
                  {bulkPreview.toPublish === 1 ? 'departure' : 'departures'} will be published
                  {bulkPreview.toSkip > 0
                    ? ` · ${bulkPreview.toSkip} existing ${
                        bulkPreview.toSkip === 1 ? 'date' : 'dates'
                      } will be skipped`
                    : ''}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </FormModal>
  );
}
