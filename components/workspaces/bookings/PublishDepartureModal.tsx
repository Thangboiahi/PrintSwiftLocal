'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeftRight,
  BusFront,
  CalendarDays,
  CalendarOff,
  CalendarRange,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Pencil,
  Plus,
  Sparkles,
  Tag,
  UserCheck,
  X,
} from 'lucide-react';
import { FormModal } from '@/components/ui/FormModal';
import { CustomSelectModal, type CustomSelectOption } from '@/components/ui/CustomSelectModal';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import { CustomTimePicker } from '@/components/ui/CustomTimePicker';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';
import { supabase } from '@/lib/supabase/client';
import { formatClockTime12h, type BusRouteRecord, type BusScheduleRecord } from '@/lib/bookings/bus-types';
import {
  addDaysYmd,
  addMinutesToClock,
  daysBetweenInclusive,
  deriveRouteTimeline,
  formatDurationCompact,
  getEffectiveRouteSeatCount,
  getRouteFareRange,
  isDepartureInPastIst,
  type FareAdjustmentMode,
} from '@/lib/bookings/schedule-time';

export type PublishDepartureMode = 'single' | 'bulk';

export interface DelegatedDriverOption {
  id: string;
  name: string;
  email?: string | null;
  role?: string | null;
}

export interface PublishDepartureModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: PublishDepartureMode;
  initialRouteId?: string;
  initialStartDate?: string;
  initialRangePreset?: '7' | '14' | '30' | 'custom';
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

const BUFFER_PRESETS = [0, 30, 60] as const;

function normalizeTimeHHMM(raw?: string | null): string {
  if (!raw) return '06:30';
  const match = raw.match(/(\d{1,2}):(\d{2})/);
  if (!match) return '06:30';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function getRouteDefaultTimes(rt?: BusRouteRecord | null): string[] {
  const arr = Array.isArray(rt?.default_departure_times)
    ? rt!.default_departure_times.map(normalizeTimeHHMM).filter(Boolean)
    : [];
  if (arr.length > 0) return Array.from(new Set(arr)).sort();
  return ['06:30'];
}

function getRouteDefaultWeekdays(rt?: BusRouteRecord | null): number[] {
  const arr = Array.isArray(rt?.default_operating_weekdays)
    ? rt!.default_operating_weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    : [];
  if (arr.length > 0) return Array.from(new Set(arr)).sort((a, b) => a - b);
  return [1, 2, 3, 4, 5, 6];
}

function roundUpTo5Mins(totalMins: number): number {
  return Math.ceil(totalMins / 5) * 5;
}

function clockToMins(hhmm: string): number {
  const clean = normalizeTimeHHMM(hhmm);
  const [h, m] = clean.split(':').map(Number);
  return (Number.isFinite(h) ? h : 6) * 60 + (Number.isFinite(m) ? m : 0);
}

function suggestReturnClock(
  outboundRoute: BusRouteRecord | null | undefined,
  returnRoute: BusRouteRecord | null | undefined,
  outboundHHMM: string,
  bufferMins: number
): { timeHHMM: string; dayOffset: 0 | 1 } {
  const dur = Math.max(15, Number(outboundRoute?.estimated_duration_mins || 120));
  const turn = Math.max(30, Number(outboundRoute?.default_turnaround_mins ?? 120));
  const minReadyTotalMins = clockToMins(outboundHHMM) + dur + bufferMins + turn;

  // Prefer the return route's own configured default departure time when present
  const retDefaults = Array.isArray(returnRoute?.default_departure_times)
    ? returnRoute!.default_departure_times.map(normalizeTimeHHMM).filter(Boolean)
    : [];

  if (retDefaults.length > 0) {
    const retTime = retDefaults[0];
    const retMins = clockToMins(retTime);
    const sameDayPossible = retMins >= minReadyTotalMins;
    return {
      timeHHMM: retTime,
      dayOffset: sameDayPossible ? 0 : 1,
    };
  }

  // Otherwise round outbound arrival + turnaround neatly to 5-min precision
  const roundedTotal = roundUpTo5Mins(minReadyTotalMins);
  const dayOffset: 0 | 1 = Math.floor(roundedTotal / 1440) > 0 ? 1 : 0;
  const modMins = ((roundedTotal % 1440) + 1440) % 1440;
  const outH = Math.floor(modMins / 60);
  const outM = modMins % 60;
  return {
    timeHHMM: `${String(outH).padStart(2, '0')}:${String(outM).padStart(2, '0')}`,
    dayOffset,
  };
}

function formatPublishError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    const msg = typeof e.message === 'string' && e.message.trim() ? e.message.trim() : '';
    const details = typeof e.details === 'string' && e.details.trim() ? e.details.trim() : '';
    const hint = typeof e.hint === 'string' && e.hint.trim() ? e.hint.trim() : '';
    const code = typeof e.code === 'string' && e.code.trim() ? e.code.trim() : '';
    if (msg) {
      const extra = [details, hint].filter(Boolean).join(' · ');
      const suffix = code ? ` [${code}]` : '';
      return extra ? `${msg} (${extra})${suffix}` : `${msg}${suffix}`;
    }
  }
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return 'Could not publish departures. Please check route settings and try again.';
}

function formatShortDate(ymd: string): string {
  try {
    const d = new Date(`${ymd}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return ymd;
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  } catch {
    return ymd;
  }
}

interface SnapshotShape {
  mode: PublishDepartureMode;
  routeId: string;
  selectedDates: string;
  startDate: string;
  endDate: string;
  weekdays: string;
  departureTimes: string;
  skipDates: string;
  delayBufferMins: number;
  fareMode: FareAdjustmentMode;
  fareDeltaValue: string;
  includeReturn: boolean;
  returnDepartureTime: string;
  returnDayOffset: 0 | 1;
  vehicleRegNo: string;
  selectedDriverId: string;
  driverName: string;
  driverPhone: string;
}

export function PublishDepartureModal({
  isOpen,
  onClose,
  initialMode = 'single',
  initialRouteId,
  initialStartDate,
  initialRangePreset = '14',
  routes,
  schedules,
  parentVehicle,
  vehicleListingId,
  delegatedDrivers = [],
  todayYmd,
  onNotify,
  onPublished,
}: PublishDepartureModalProps) {
  const [mode, setMode] = useState<PublishDepartureMode>(initialMode);
  const [routeId, setRouteId] = useState<string>('');
  const [isRoutePickerOpen, setIsRoutePickerOpen] = useState<boolean>(false);
  const [selectedDates, setSelectedDates] = useState<string[]>([todayYmd]);
  const [dateToAdd, setDateToAdd] = useState<string>(todayYmd);
  const [startDate, setStartDate] = useState<string>(todayYmd);
  const [endDate, setEndDate] = useState<string>(addDaysYmd(todayYmd, 13));
  const [activeRangePreset, setActiveRangePreset] = useState<'7' | '14' | '30' | 'custom'>(initialRangePreset);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [departureTimes, setDepartureTimes] = useState<string[]>(['06:30']);
  const [skipDates, setSkipDates] = useState<string[]>([]);
  const [skipDateInput, setSkipDateInput] = useState<string>('');
  const [selectedRunIdx, setSelectedRunIdx] = useState<number>(0);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [delayBufferMins, setDelayBufferMins] = useState<number>(0);
  const [showCustomBuffer, setShowCustomBuffer] = useState<boolean>(false);
  const [customBufferInput, setCustomBufferInput] = useState<string>('0');
  const [showFareAdjust, setShowFareAdjust] = useState<boolean>(false);
  const [showDoorstepOverride, setShowDoorstepOverride] = useState<boolean>(false);
  const [pausePickupForBatch, setPausePickupForBatch] = useState<boolean>(false);
  const [pauseDropoffForBatch, setPauseDropoffForBatch] = useState<boolean>(false);
  const [fareMode, setFareMode] = useState<FareAdjustmentMode>('route_default');
  const [fareDeltaSign, setFareDeltaSign] = useState<1 | -1>(1);
  const [fareDeltaValue, setFareDeltaValue] = useState<string>('0');
  const [includeReturn, setIncludeReturn] = useState<boolean>(false);
  const [returnDepartureTime, setReturnDepartureTime] = useState<string>('15:30');
  const [returnDayOffset, setReturnDayOffset] = useState<0 | 1>(0);
  const [vehicleRegNo, setVehicleRegNo] = useState<string>('');
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');
  const [driverPhone, setDriverPhone] = useState<string>('');
  const [isCrewExpanded, setIsCrewExpanded] = useState<boolean>(false);
  const [isAddTimePickerOpen, setIsAddTimePickerOpen] = useState<boolean>(false);
  const [editingTimeIdx, setEditingTimeIdx] = useState<number | null>(null);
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
      if (rt) {
        const match = schedules.find((s) => s.route_id === rt.id && s.vehicle_reg_no);
        if (match?.vehicle_reg_no) return match.vehicle_reg_no;
      }
      return '';
    },
    [parentVehicle, schedules]
  );

  // Initialize cleanly once per open transition (true normalized isDirty === false)
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const rt = routes.find((r) => r.id === initialRouteId) || routes[0] || null;
      const clampedStart =
        initialStartDate && initialStartDate >= todayYmd ? initialStartDate : todayYmd;
      const initTimes = getRouteDefaultTimes(rt);
      const initWeekdays = getRouteDefaultWeekdays(rt);
      const initReg = defaultRegNoForRoute(rt);
      const presetDays =
        initialRangePreset === '7' ? 6 : initialRangePreset === '30' ? 29 : 13;
      const initEnd = addDaysYmd(clampedStart, presetDays);
      const initRetRoute = rt?.return_route_id
        ? routes.find((r) => r.id === rt.return_route_id) || null
        : null;
      const suggestedRet = suggestReturnClock(rt, initRetRoute, initTimes[0], 0);

      setMode(initialMode);
      setRouteId(rt?.id || '');
      setIsRoutePickerOpen(false);
      setSelectedDates([clampedStart]);
      setDateToAdd(clampedStart);
      setStartDate(clampedStart);
      setEndDate(initEnd);
      setActiveRangePreset(initialRangePreset);
      setWeekdays(initWeekdays);
      setDepartureTimes(initTimes);
      setSelectedRunIdx(0);
      setPublishError(null);
      setSkipDates([]);
      setSkipDateInput('');
      setDelayBufferMins(0);
      setShowCustomBuffer(false);
      setCustomBufferInput('0');
      setShowFareAdjust(false);
      setShowDoorstepOverride(false);
      setPausePickupForBatch(false);
      setPauseDropoffForBatch(false);
      setFareMode('route_default');
      setFareDeltaSign(1);
      setFareDeltaValue('0');
      setIncludeReturn(false);
      setReturnDepartureTime(suggestedRet.timeHHMM);
      setReturnDayOffset(suggestedRet.dayOffset);
      setVehicleRegNo(initReg);
      setSelectedDriverId('');
      setDriverName('');
      setDriverPhone('');
      setIsCrewExpanded(false);
      setIsAddTimePickerOpen(false);
      setEditingTimeIdx(null);
      setSubmitAttempted(false);
      setTouched({});

      const snap: SnapshotShape = {
        mode: initialMode,
        routeId: rt?.id || '',
        selectedDates: [clampedStart].join(','),
        startDate: clampedStart,
        endDate: initEnd,
        weekdays: initWeekdays.join(','),
        departureTimes: initTimes.join(','),
        skipDates: '',
        delayBufferMins: 0,
        fareMode: 'route_default',
        fareDeltaValue: '0',
        includeReturn: false,
        returnDepartureTime: suggestedRet.timeHHMM,
        returnDayOffset: suggestedRet.dayOffset,
        vehicleRegNo: initReg,
        selectedDriverId: '',
        driverName: '',
        driverPhone: '',
      };
      initialSnapshotRef.current = JSON.stringify(snap);
    }
    wasOpenRef.current = isOpen;
  }, [
    isOpen,
    initialMode,
    initialRouteId,
    initialStartDate,
    initialRangePreset,
    routes,
    todayYmd,
    defaultRegNoForRoute,
  ]);

  const effectiveFareDelta = useMemo(() => {
    const raw = Math.abs(Number(fareDeltaValue || 0));
    if (!Number.isFinite(raw) || fareMode === 'route_default') return 0;
    return fareDeltaSign * raw;
  }, [fareDeltaValue, fareMode, fareDeltaSign]);

  const currentSnapshot = useMemo<string>(() => {
    const snap: SnapshotShape = {
      mode,
      routeId,
      selectedDates: [...selectedDates].sort().join(','),
      startDate,
      endDate,
      weekdays: [...weekdays].sort((a, b) => a - b).join(','),
      departureTimes: [...departureTimes].sort().join(','),
      skipDates: [...skipDates].sort().join(','),
      delayBufferMins,
      fareMode,
      fareDeltaValue: String(effectiveFareDelta),
      includeReturn,
      returnDepartureTime,
      returnDayOffset,
      vehicleRegNo,
      selectedDriverId,
      driverName,
      driverPhone,
    };
    return JSON.stringify(snap);
  }, [
    mode,
    routeId,
    selectedDates,
    startDate,
    endDate,
    weekdays,
    departureTimes,
    skipDates,
    delayBufferMins,
    fareMode,
    effectiveFareDelta,
    includeReturn,
    returnDepartureTime,
    returnDayOffset,
    vehicleRegNo,
    selectedDriverId,
    driverName,
    driverPhone,
  ]);

  const isDirty = Boolean(
    isOpen && initialSnapshotRef.current && currentSnapshot !== initialSnapshotRef.current
  );

  const handleSelectRoute = (nextRouteId: string) => {
    setRouteId(nextRouteId);
    setPublishError(null);
    setTouched((t) => ({ ...t, routeId: true }));
    const rt = routes.find((r) => r.id === nextRouteId) || null;
    if (rt) {
      const nextTimes = getRouteDefaultTimes(rt);
      const nextWeekdays = getRouteDefaultWeekdays(rt);
      setDepartureTimes(nextTimes);
      setSelectedRunIdx(0);
      setWeekdays(nextWeekdays);
      const retRt = rt.return_route_id
        ? routes.find((r) => r.id === rt.return_route_id) || null
        : null;
      const sug = suggestReturnClock(rt, retRt, nextTimes[0], delayBufferMins);
      setReturnDepartureTime(sug.timeHHMM);
      setReturnDayOffset(sug.dayOffset);
      if (!vehicleRegNo) setVehicleRegNo(defaultRegNoForRoute(rt));
      if (!rt.return_route_id) setIncludeReturn(false);
    }
  };

  // True route seat count & fare range (NOT parent vehicle total_seats!)
  const trueSeatCount = useMemo(
    () => getEffectiveRouteSeatCount(selectedRoute),
    [selectedRoute]
  );

  const routeFareRange = useMemo(
    () => getRouteFareRange(selectedRoute, fareMode, effectiveFareDelta),
    [selectedRoute, fareMode, effectiveFareDelta]
  );

  const primaryDepDate = mode === 'single' ? selectedDates[0] || todayYmd : startDate || todayYmd;
  const safeRunIdx = selectedRunIdx < departureTimes.length ? selectedRunIdx : 0;
  const primaryDepTime = departureTimes[safeRunIdx] || departureTimes[0] || '06:30';

  const outboundTimeline = useMemo(
    () =>
      deriveRouteTimeline(
        selectedRoute,
        primaryDepDate,
        primaryDepTime,
        delayBufferMins,
        fareMode,
        effectiveFareDelta
      ),
    [selectedRoute, primaryDepDate, primaryDepTime, delayBufferMins, fareMode, effectiveFareDelta]
  );

  const returnArrivalClock = useMemo(() => {
    if (!returnRoute) return null;
    const baseDate = addDaysYmd(primaryDepDate, returnDayOffset);
    const dur = Math.max(15, Number(returnRoute.estimated_duration_mins || 120));
    return addMinutesToClock(baseDate, returnDepartureTime, dur + delayBufferMins);
  }, [returnRoute, primaryDepDate, returnDayOffset, returnDepartureTime, delayBufferMins]);

  const routeOptions = useMemo<CustomSelectOption[]>(
    () =>
      routes.map((rt) => {
        const seats = getEffectiveRouteSeatCount(rt);
        const fr = getRouteFareRange(rt);
        return {
          value: rt.id,
          label: rt.route_name,
          description: `${seats} seats · ${formatDurationCompact(rt.estimated_duration_mins)} · ${fr.fullLabel}`,
        };
      }),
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

  // Live combined impact preview (matches SQL RPC logic exactly!)
  const publishPreview = useMemo(() => {
    const empty = {
      outboundNew: 0,
      returnNew: 0,
      skippedExisting: 0,
      skippedPast: 0,
      totalNew: 0,
      rangeDays: 0,
    };
    if (!selectedRoute || departureTimes.length === 0) return empty;

    let targetDates: string[] = [];
    let rangeDays = 0;

    if (mode === 'single') {
      targetDates = Array.from(new Set(selectedDates)).sort();
      rangeDays = targetDates.length;
    } else {
      if (!startDate || !endDate || weekdays.length === 0) return empty;
      rangeDays = daysBetweenInclusive(startDate, endDate);
      if (rangeDays <= 0 || rangeDays > 60) return { ...empty, rangeDays };
      const wdSet = new Set(weekdays);
      const skipSet = new Set(skipDates);
      for (let i = 0; i < rangeDays; i += 1) {
        const ymd = addDaysYmd(startDate, i);
        const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
        if (wdSet.has(dow) && !skipSet.has(ymd)) {
          targetDates.push(ymd);
        }
      }
    }

    const existingOut = new Set(
      schedules
        .filter((s) => s.route_id === selectedRoute.id)
        .map((s) => `${s.travel_date}|${normalizeTimeHHMM(s.departure_time)}`)
    );
    const existingRet = returnRoute
      ? new Set(
          schedules
            .filter((s) => s.route_id === returnRoute.id)
            .map((s) => `${s.travel_date}|${normalizeTimeHHMM(s.departure_time)}`)
        )
      : new Set<string>();

    let outboundNew = 0;
    let returnNew = 0;
    let skippedExisting = 0;
    let skippedPast = 0;
    const retKey = normalizeTimeHHMM(returnDepartureTime);

    for (const ymd of targetDates) {
      for (const dep of departureTimes) {
        const depKey = normalizeTimeHHMM(dep);
        if (isDepartureInPastIst(ymd, depKey)) {
          skippedPast += 1;
        } else if (existingOut.has(`${ymd}|${depKey}`)) {
          skippedExisting += 1;
        } else {
          outboundNew += 1;
        }
      }
      if (includeReturn && returnRoute) {
        const retDate = addDaysYmd(ymd, returnDayOffset);
        if (isDepartureInPastIst(retDate, retKey)) {
          skippedPast += 1;
        } else if (existingRet.has(`${retDate}|${retKey}`)) {
          skippedExisting += 1;
        } else {
          returnNew += 1;
        }
      }
    }

    return {
      outboundNew,
      returnNew,
      skippedExisting,
      skippedPast,
      totalNew: outboundNew + returnNew,
      rangeDays,
    };
  }, [
    selectedRoute,
    returnRoute,
    mode,
    selectedDates,
    startDate,
    endDate,
    weekdays,
    skipDates,
    departureTimes,
    includeReturn,
    returnDepartureTime,
    returnDayOffset,
    schedules,
  ]);

  // Validation
  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!routeId || !selectedRoute) errs.routeId = 'Select a route to publish.';
    if (departureTimes.length === 0) errs.departureTimes = 'Add at least one departure time.';
    if (driverPhone.trim() && !isValidCountryPhone(driverPhone)) {
      errs.driverPhone = 'Enter a valid 10-digit driver phone number.';
    }
    if (mode === 'single') {
      if (selectedDates.length === 0) errs.selectedDates = 'Pick at least one travel date.';
      else if (selectedDates.some((d) => d < todayYmd)) {
        errs.selectedDates = 'Travel dates cannot be in the past.';
      }
    } else {
      if (!startDate) errs.startDate = 'Select a start date.';
      else if (startDate < todayYmd) errs.startDate = 'Start date cannot be in the past.';
      if (!endDate) errs.endDate = 'Select an end date.';
      else if (startDate && endDate < startDate) errs.endDate = 'End date must be on or after start date.';
      else if (startDate && daysBetweenInclusive(startDate, endDate) > 60) {
        errs.endDate = 'Recurring range cannot exceed 60 days.';
      }
      if (weekdays.length === 0) errs.weekdays = 'Pick at least one operating day.';
    }
    return errs;
  }, [routeId, selectedRoute, departureTimes, driverPhone, mode, selectedDates, todayYmd, startDate, endDate, weekdays]);

  const errorList = useMemo(() => Object.values(fieldErrors), [fieldErrors]);
  const isValid = errorList.length === 0;
  const showErr = (k: string) => Boolean((touched[k] || submitAttempted) && fieldErrors[k]);

  const addDepartureTime = (hhmm: string) => {
    setTouched((t) => ({ ...t, departureTimes: true }));
    setDepartureTimes((prev) => Array.from(new Set([...prev, hhmm])).sort());
  };

  const replaceDepartureTime = (idx: number, hhmm: string) => {
    setDepartureTimes((prev) => {
      const copy = [...prev];
      copy[idx] = hhmm;
      return Array.from(new Set(copy)).sort();
    });
  };

  const removeDepartureTime = (idx: number) => {
    setDepartureTimes((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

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

  const handleToggleReturn = () => {
    setPublishError(null);
    setIncludeReturn((prev) => {
      const next = !prev;
      if (next && selectedRoute) {
        const sug = suggestReturnClock(
          selectedRoute,
          returnRoute,
          departureTimes[0] || '06:30',
          delayBufferMins
        );
        setReturnDepartureTime(sug.timeHHMM);
        setReturnDayOffset(sug.dayOffset);
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    setSubmitAttempted(true);
    setPublishError(null);
    if (!isValid || !selectedRoute) {
      onNotify('error', errorList[0] || 'Please fix the highlighted fields.');
      return;
    }

    setIsSubmitting(true);
    try {
      const cleanReg = vehicleRegNo.trim() || null;
      const cleanDriverName = driverName.trim() || null;
      const cleanDriverPhone = driverPhone.trim() || null;
      const safeFareMode: FareAdjustmentMode = fareMode;
      const safeFareVal = safeFareMode === 'route_default' ? 0 : effectiveFareDelta;

      if (mode === 'single') {
        const sortedDates = Array.from(new Set(selectedDates)).sort();
        let totalOut = 0;
        let totalRet = 0;
        let totalSkipExist = 0;
        let totalSkipPast = 0;

        for (const d of sortedDates) {
          const { data, error } = await supabase.rpc('generate_recurring_bus_schedules', {
            p_route_id: selectedRoute.id,
            p_start_date: d,
            p_end_date: d,
            p_weekdays: [0, 1, 2, 3, 4, 5, 6],
            p_departure_times: departureTimes,
            p_skip_dates: [],
            p_delay_buffer_mins: delayBufferMins,
            p_fare_adjustment_mode: safeFareMode,
            p_fare_adjustment_value: safeFareVal,
            p_include_return_leg: Boolean(includeReturn && returnRoute),
            p_return_departure_time:
              includeReturn && returnRoute ? `${returnDepartureTime}:00` : null,
            p_return_day_offset: returnDayOffset,
            p_vehicle_reg_no: cleanReg,
            p_driver_name: cleanDriverName,
            p_driver_phone: cleanDriverPhone,
            p_custom_pickup_enabled:
              selectedRoute.custom_pickup_enabled && pausePickupForBatch ? false : null,
            p_custom_dropoff_enabled:
              selectedRoute.custom_dropoff_enabled && pauseDropoffForBatch ? false : null,
            p_vehicle_listing_id: vehicleListingId || selectedRoute.vehicle_listing_id || null,
            p_driver_user_id:
              selectedDriverId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selectedDriverId)
                ? selectedDriverId
                : null,
          });
          if (error) throw error;
          const r = (data || {}) as Record<string, number>;
          totalOut += Number(r.outbound_created ?? 0);
          totalRet += Number(r.return_created ?? 0);
          totalSkipExist += Number(r.skipped_existing ?? 0);
          totalSkipPast += Number(r.skipped_past ?? 0);
        }

        const total = totalOut + totalRet;
        const skipped = totalSkipExist + totalSkipPast;
        onNotify(
          'success',
          `Published ${total} ${total === 1 ? 'departure' : 'departures'}${
            totalRet > 0 ? ` (${totalOut} outbound + ${totalRet} return)` : ''
          }${skipped > 0 ? ` · ${skipped} skipped` : ''}`
        );
      } else {
        const { data, error } = await supabase.rpc('generate_recurring_bus_schedules', {
          p_route_id: selectedRoute.id,
          p_start_date: startDate,
          p_end_date: endDate,
          p_weekdays: weekdays,
          p_departure_times: departureTimes,
          p_skip_dates: skipDates,
          p_delay_buffer_mins: delayBufferMins,
          p_fare_adjustment_mode: safeFareMode,
          p_fare_adjustment_value: safeFareVal,
          p_include_return_leg: Boolean(includeReturn && returnRoute),
          p_return_departure_time:
            includeReturn && returnRoute ? `${returnDepartureTime}:00` : null,
          p_return_day_offset: returnDayOffset,
          p_vehicle_reg_no: cleanReg,
          p_driver_name: cleanDriverName,
          p_driver_phone: cleanDriverPhone,
          p_custom_pickup_enabled:
            selectedRoute.custom_pickup_enabled && pausePickupForBatch ? false : null,
          p_custom_dropoff_enabled:
            selectedRoute.custom_dropoff_enabled && pauseDropoffForBatch ? false : null,
          p_vehicle_listing_id: vehicleListingId || selectedRoute.vehicle_listing_id || null,
          p_driver_user_id:
            selectedDriverId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selectedDriverId)
              ? selectedDriverId
              : null,
        });
        if (error) throw error;

        const r = (data || {}) as Record<string, number>;
        const outC = Number(r.outbound_created ?? 0);
        const retC = Number(r.return_created ?? 0);
        const total = outC + retC;
        const skipped = Number(r.skipped_existing ?? 0) + Number(r.skipped_past ?? 0);
        onNotify(
          'success',
          `Published ${total} ${total === 1 ? 'departure' : 'departures'}${
            retC > 0 ? ` (${outC} outbound + ${retC} return)` : ''
          }${skipped > 0 ? ` · ${skipped} skipped` : ''}`
        );
      }

      // v42n: silently auto-remember last-used schedule onto bus_routes (no Route modal overlap)
      try {
        const cleanTimes = Array.from(new Set(departureTimes.map((t) => t.slice(0, 5)))).sort();
        const rememberPatch: Record<string, unknown> = {
          default_departure_times: cleanTimes.length > 0 ? cleanTimes : ['06:30'],
        };
        if (mode === 'bulk' && weekdays.length > 0) {
          rememberPatch.default_operating_weekdays = Array.from(new Set(weekdays)).sort(
            (a, b) => a - b
          );
        }
        void supabase.from('bus_routes').update(rememberPatch).eq('id', selectedRoute.id);
      } catch {
        // Best-effort convenience update only; never block publish completion
      }

      await onPublished();
      onClose();
    } catch (err) {
      const msg = formatPublishError(err);
      setPublishError(msg);
      onNotify('error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const seatModeLabel =
    selectedRoute?.seat_pricing_mode === 'per_person' ? 'Open' : '2D Map';

  const submitLabel =
    publishPreview.totalNew > 0
      ? `Publish ${publishPreview.totalNew} ${publishPreview.totalNew === 1 ? 'Departure' : 'Departures'}`
      : 'Publish Departures';

  return (
    <FormModal
      isOpen={isOpen}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      title="Publish Departure"
      subtitle="Make seats live for online and counter booking."
      isDirty={isDirty}
      hideDirtyBadge
      isValid={isValid}
      validationSummary={submitAttempted ? errorList : []}
      onSubmit={handleSubmit}
      submitLabel={submitLabel}
      footerNote="Existing dates & times are skipped automatically."
      confirmSubmitTitle={submitLabel + '?'}
      confirmSubmitDescription="Selected dates and times will go live for online and counter booking. Existing duplicates are skipped automatically."
      successToastMessage={false}
      isSubmitting={isSubmitting}
      maxWidthClassName="max-w-xl"
    >
      <div className="space-y-4 text-xs" data-testid="publish-departure-modal-body">
        {/* 2 Clean Modes */}
        <div
          className="grid grid-cols-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-1"
          role="tablist"
          aria-label="Departure publishing mode"
        >
          {(
            [
              { id: 'single', label: 'Single / Selected Dates', shortLabel: 'Single Dates', icon: CalendarDays },
              { id: 'bulk', label: 'Recurring (Multiple Days)', shortLabel: 'Recurring', icon: CalendarRange },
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
                className={`relative min-h-[42px] rounded-xl px-2 text-[11px] sm:text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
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
                <span className="relative z-10 sm:hidden whitespace-nowrap">{tab.shortLabel}</span>
                <span className="relative z-10 hidden sm:inline truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* v42n: Single Deduplicated Route Summary Selector Card */}
        <div className="space-y-1.5">
          {selectedRoute ? (
            <div
              data-testid="publish-route-summary-card"
              className="flex items-start justify-between gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/80 px-3.5 py-2.5 text-[11px] text-[var(--ps-text-muted)]"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <BusFront className="h-4 w-4 shrink-0 text-[var(--ps-accent)] mt-0.5" />
                <div className="min-w-0 leading-snug space-y-0.5">
                  <div className="font-extrabold text-xs text-[var(--ps-text)] truncate">
                    {selectedRoute.route_name}
                  </div>
                  <div className="leading-snug">
                    {vehicleRegNo || parentVehicle?.vehicle_reg_no ? (
                      <>
                        <span className="font-mono font-bold text-[var(--ps-text)]">
                          {vehicleRegNo || parentVehicle?.vehicle_reg_no}
                        </span>
                        {' · '}
                      </>
                    ) : null}
                    <strong className="text-[var(--ps-text)]">{trueSeatCount} seats</strong>{' '}
                    ({seatModeLabel}) · {formatDurationCompact(selectedRoute.estimated_duration_mins)} ·{' '}
                    <strong className="text-[var(--ps-text)]">{routeFareRange.fullLabel}</strong>
                  </div>
                </div>
              </div>
              {routes.length > 1 && (
                <button
                  type="button"
                  data-testid="publish-route-change-btn"
                  onClick={() => setIsRoutePickerOpen(true)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/60 transition-colors cursor-pointer"
                >
                  <span>Change</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              data-testid="publish-route-change-btn"
              onClick={() => setIsRoutePickerOpen(true)}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-semibold text-[var(--ps-text-muted)] cursor-pointer"
            >
              <span>Choose a saved route *</span>
              <ChevronDown className="h-4 w-4 shrink-0" />
            </button>
          )}
          <CustomSelectModal
            hideTrigger
            isOpen={isRoutePickerOpen}
            onOpenChange={setIsRoutePickerOpen}
            label="Select Route"
            value={routeId}
            onChange={handleSelectRoute}
            options={routeOptions}
            placeholder="Choose a saved route"
            testId="publish-route-select"
          />
          {showErr('routeId') && (
            <p className="text-[11px] font-semibold text-rose-500">{fieldErrors.routeId}</p>
          )}
        </div>

        {/* Single / Selected Dates */}
        {mode === 'single' && (
          <div className="space-y-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { label: 'Today', offset: 0 },
                  { label: 'Tomorrow', offset: 1 },
                  { label: '+2d', offset: 2 },
                ] as const
              ).map((chip) => {
                const target = addDaysYmd(todayYmd, chip.offset);
                const active = selectedDates.includes(target);
                return (
                  <button
                    key={chip.label}
                    type="button"
                    data-testid={`publish-quick-date-${chip.offset}`}
                    onClick={() => {
                      setTouched((t) => ({ ...t, selectedDates: true }));
                      setSelectedDates((prev) =>
                        prev.includes(target) && prev.length > 1
                          ? prev.filter((d) => d !== target)
                          : Array.from(new Set([...prev, target])).sort()
                      );
                    }}
                    className={`min-h-[38px] rounded-full border px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <CustomDateTimeInput
                  id="publish-add-date"
                  label="Add Travel Date"
                  mode="date"
                  value={dateToAdd}
                  onChange={(val) => {
                    const clean = val && val >= todayYmd ? val : todayYmd;
                    setDateToAdd(clean);
                    setSelectedDates((prev) => Array.from(new Set([...prev, clean])).sort());
                    setTouched((t) => ({ ...t, selectedDates: true }));
                  }}
                  clearable={false}
                />
              </div>
            </div>

            {selectedDates.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedDates.map((d) => (
                  <span
                    key={d}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] tabular-nums"
                  >
                    {formatShortDate(d)}
                    {selectedDates.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove ${d}`}
                        onClick={() => setSelectedDates((prev) => prev.filter((x) => x !== d))}
                        className="ml-0.5 rounded-full p-0.5 hover:bg-[var(--ps-surface)] cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
            {showErr('selectedDates') && (
              <p className="text-[11px] font-semibold text-rose-500">{fieldErrors.selectedDates}</p>
            )}
          </div>
        )}

        {/* Recurring (Multiple Days) */}
        {mode === 'bulk' && (
          <div className="space-y-3 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)]/50 p-3">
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
                Custom
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <CustomDateTimeInput
                  id="bulk-start-date"
                  label="Start Date * (IST)"
                  mode="date"
                  value={startDate}
                  onChange={(val) => {
                    const next = val && val >= todayYmd ? val : todayYmd;
                    setStartDate(next);
                    if (endDate < next) setEndDate(next);
                    setActiveRangePreset('custom');
                    setTouched((t) => ({ ...t, startDate: true }));
                  }}
                  clearable={false}
                />
                {showErr('startDate') && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-500">{fieldErrors.startDate}</p>
                )}
              </div>
              <div>
                <CustomDateTimeInput
                  id="bulk-end-date"
                  label="End Date * (max 60d)"
                  mode="date"
                  value={endDate}
                  onChange={(val) => {
                    setEndDate(val || startDate || todayYmd);
                    setActiveRangePreset('custom');
                    setTouched((t) => ({ ...t, endDate: true }));
                  }}
                  clearable={false}
                />
                {showErr('endDate') && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-500">{fieldErrors.endDate}</p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-[var(--ps-text)]">Operating Days *</span>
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

            {/* Skip Dates (Holidays / Bandhs) */}
            <div className="space-y-1.5 pt-1 border-t border-[var(--ps-border)]/70">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text-muted)]">
                <CalendarOff className="h-3.5 w-3.5 shrink-0" />
                <span>Skip Dates (Optional holidays / bandhs)</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <CustomDateTimeInput
                    id="bulk-skip-date-input"
                    mode="date"
                    value={skipDateInput}
                    placeholder="Pick a holiday / bandh date to skip..."
                    onChange={(val) => {
                      if (!val) return;
                      setSkipDates((prev) => Array.from(new Set([...prev, val])).sort());
                      setSkipDateInput('');
                    }}
                    clearable={false}
                    testId="bulk-skip-date-picker"
                  />
                </div>
              </div>
              {skipDates.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {skipDates.map((sd) => {
                    const dow = new Date(`${sd}T00:00:00Z`).getUTCDay();
                    const matchesOperatingDay = weekdays.includes(dow);
                    const dowShort = WEEKDAYS.find((w) => w.id === dow)?.label || '';
                    return (
                      <span
                        key={sd}
                        data-testid={`bulk-skip-chip-${sd}`}
                        title={
                          matchesOperatingDay
                            ? `${formatShortDate(sd)} (${dowShort}) will be skipped`
                            : `${formatShortDate(sd)} (${dowShort}) is not an operating day`
                        }
                        className={`inline-flex min-h-[32px] items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold tabular-nums ${
                          matchesOperatingDay
                            ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {formatShortDate(sd)}
                        {!matchesOperatingDay && (
                          <span className="text-[10px] font-semibold opacity-85">
                            ({dowShort} off)
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove skip date ${sd}`}
                          onClick={() => setSkipDates((prev) => prev.filter((x) => x !== sd))}
                          className="ml-0.5 rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              {skipDates.some((sd) => !weekdays.includes(new Date(`${sd}T00:00:00Z`).getUTCDay())) && (
                <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Note: highlighted skip date(s) don&apos;t fall on your selected operating days.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Multiple Departure Time Chips (5-min CustomTimePicker) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-[var(--ps-text)]">Departure Time(s) *</span>
            <span className="text-[10px] text-[var(--ps-text-muted)]">5-min precision</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {departureTimes.map((t, idx) => (
              <span
                key={`${t}-${idx}`}
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] overflow-hidden"
              >
                <button
                  type="button"
                  data-testid={`publish-dep-time-chip-${idx}`}
                  title="Tap to edit departure time"
                  onClick={() => setEditingTimeIdx(idx)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 px-3 text-xs font-extrabold text-[var(--ps-text)] hover:text-[var(--ps-accent)] tabular-nums cursor-pointer"
                >
                  <Clock className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                  <span>{formatClockTime12h(t)}</span>
                  <Pencil className="h-3 w-3 text-[var(--ps-text-muted)] opacity-75 shrink-0" />
                </button>
                {departureTimes.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove departure time ${formatClockTime12h(t)}`}
                    onClick={() => removeDepartureTime(idx)}
                    className="inline-flex min-h-[40px] w-8 items-center justify-center border-l border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:text-rose-500 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
            <button
              type="button"
              data-testid="publish-add-dep-time-btn"
              onClick={() => setIsAddTimePickerOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-dashed border-[var(--ps-accent)]/60 bg-[var(--ps-accent-soft)]/50 px-3 text-xs font-bold text-[var(--ps-accent)] hover:bg-[var(--ps-accent-soft)] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Time</span>
            </button>
          </div>
          {showErr('departureTimes') && (
            <p className="text-[11px] font-semibold text-rose-500">{fieldErrors.departureTimes}</p>
          )}
        </div>

        {/* Derived Read-Only Vertical Corridor Timeline + Hill / Delay Buffer */}
        {selectedRoute && (
          <div
            data-testid="publish-derived-timeline"
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/55 p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-extrabold text-[var(--ps-text)]">
                Trip Timeline ({formatClockTime12h(primaryDepTime)} run)
              </span>
              <div className="flex items-center gap-1 flex-wrap">
                <span className="text-[10px] font-bold text-[var(--ps-text-muted)] mr-0.5">
                  Buffer:
                </span>
                {BUFFER_PRESETS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    data-testid={`publish-buffer-${b}`}
                    onClick={() => {
                      setDelayBufferMins(b);
                      setShowCustomBuffer(false);
                      setCustomBufferInput(String(b));
                    }}
                    className={`min-h-[30px] rounded-full border px-2 text-[10px] font-extrabold tabular-nums transition-colors cursor-pointer ${
                      !showCustomBuffer && delayBufferMins === b
                        ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    +{b}m
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="publish-buffer-custom"
                  onClick={() => setShowCustomBuffer((v) => !v)}
                  className={`min-h-[30px] rounded-full border px-2 text-[10px] font-extrabold transition-colors cursor-pointer ${
                    showCustomBuffer
                      ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  Custom
                </button>
              </div>
            </div>

            {departureTimes.length > 1 && (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Preview departure run">
                {departureTimes.map((rtTime, rIdx) => {
                  const active = rIdx === safeRunIdx;
                  return (
                    <button
                      key={`${rtTime}-${rIdx}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedRunIdx(rIdx)}
                      className={`min-h-[30px] rounded-lg border px-2.5 text-[10px] font-extrabold tabular-nums transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                      }`}
                    >
                      {formatClockTime12h(rtTime)} run
                    </button>
                  );
                })}
              </div>
            )}

            {showCustomBuffer && (
              <div className="flex items-center gap-2">
                <label className="text-[10px] font-bold text-[var(--ps-text-muted)]">
                  Hill / Delay Buffer (mins):
                </label>
                <input
                  type="number"
                  min={-60}
                  max={240}
                  step={5}
                  value={customBufferInput}
                  onChange={(e) => {
                    setCustomBufferInput(e.target.value);
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) setDelayBufferMins(Math.max(-60, Math.min(240, Math.round(n))));
                  }}
                  className="min-h-[36px] w-24 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-xs font-bold text-[var(--ps-text)] tabular-nums"
                />
              </div>
            )}

            <ol className="relative space-y-0 pl-1" aria-label="Derived trip corridor timeline">
              {/* Report row */}
              <li className="relative flex items-center justify-between gap-3 pb-2.5">
                <span
                  aria-hidden="true"
                  className="absolute left-[7px] top-4 bottom-0 w-px bg-[var(--ps-border)]"
                />
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="relative z-10 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-dashed border-[var(--ps-text-muted)]/60 bg-[var(--ps-surface)]" />
                  <span className="text-[11px] font-semibold text-[var(--ps-text-muted)] truncate">
                    Report
                  </span>
                </div>
                <span className="shrink-0 text-[11px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                  {outboundTimeline.reportingLabel}
                </span>
              </li>

              {outboundTimeline.stops.map((stop, idx) => {
                const isFirst = stop.kind === 'origin';
                const isLast = stop.kind === 'destination';
                return (
                  <li
                    key={`${stop.kind}-${stop.stopName}-${idx}`}
                    className={`relative flex items-center justify-between gap-3 ${isLast ? 'pt-0.5' : 'pb-2.5'}`}
                  >
                    {!isLast && (
                      <span
                        aria-hidden="true"
                        className="absolute left-[7px] top-4 bottom-0 w-px bg-[var(--ps-border)]"
                      />
                    )}
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`relative z-10 h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                          isLast
                            ? 'border-[var(--ps-accent)] bg-theme-primary'
                            : isFirst
                              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)]'
                              : 'border-[var(--ps-border)] bg-[var(--ps-surface)]'
                        }`}
                      />
                      <span
                        className={`truncate text-[11px] ${
                          isLast || isFirst
                            ? 'font-extrabold text-[var(--ps-text)]'
                            : 'font-semibold text-[var(--ps-text)]'
                        }`}
                      >
                        {stop.stopName}
                        {isFirst && (
                          <span className="font-semibold text-[var(--ps-text-muted)]">
                            {' '}· Depart
                          </span>
                        )}
                        {isLast && (
                          <span className="font-semibold text-[var(--ps-accent)]">
                            {' '}· Arrive
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                      {!isFirst && !isLast && stop.segmentFareInr !== null && stop.segmentFareInr > 0 && (
                        <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                          ₹{stop.segmentFareInr.toLocaleString('en-IN')}
                        </span>
                      )}
                      <span
                        data-testid={isLast ? 'publish-derived-arrival' : undefined}
                        className={`text-[11px] ${
                          isLast
                            ? 'rounded-md bg-theme-primary px-2 py-0.5 font-extrabold text-[hsl(var(--color-primary-foreground))]'
                            : isFirst
                              ? 'font-extrabold text-[var(--ps-text)]'
                              : 'font-semibold text-[var(--ps-text-muted)]'
                        }`}
                      >
                        {stop.etaLabel12h}
                        {stop.dayOffset > 0 && (
                          <span className="ml-1 text-[10px] opacity-90">+{stop.dayOffset}d</span>
                        )}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {/* Linked Return Leg Toggle */}
        {returnRoute && (
          <div className="rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/50 p-3 space-y-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={includeReturn}
              data-testid="publish-include-return-toggle"
              onClick={handleToggleReturn}
              className="flex min-h-[40px] w-full items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                  <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                  <span>Also publish Return Leg</span>
                </div>
                <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                  1 return/day · {returnRoute.route_name}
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
              <div className="space-y-2.5 pt-2 border-t border-[var(--ps-border)]/70">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <CustomTimePicker
                    label="Return Departure Time"
                    value={returnDepartureTime}
                    onChange={setReturnDepartureTime}
                    testId="publish-return-time-picker"
                    title="Return Departure Time"
                  />
                  <div className="space-y-1">
                    <span className="block text-xs font-bold text-[var(--ps-text-muted)]">
                      Return Day
                    </span>
                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-1">
                      {(
                        [
                          { id: 0, label: 'Same day' },
                          { id: 1, label: 'Next day (+1)' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`publish-return-day-${opt.id}`}
                          onClick={() => setReturnDayOffset(opt.id)}
                          className={`min-h-[34px] rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            returnDayOffset === opt.id
                              ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                              : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                {returnArrivalClock && (
                  <p
                    data-testid="publish-return-summary-line"
                    className="rounded-lg border border-[var(--ps-border)]/80 bg-[var(--ps-surface)]/80 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ps-text)] tabular-nums"
                  >
                    {returnRoute.origin_city} {formatClockTime12h(returnDepartureTime)} →{' '}
                    {returnRoute.destination_city} {returnArrivalClock.label12h}{' '}
                    <span className="text-[var(--ps-text-muted)] font-normal">
                      ({returnDayOffset === 1 ? 'Next day' : 'Same day'}
                      {returnArrivalClock.dayOffset > 0 ? `, +${returnArrivalClock.dayOffset}d arrive` : ''})
                    </span>
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Inherited Doorstep Pickup & Drop-Off Policy (Optional batch pause) */}
        {selectedRoute && (selectedRoute.custom_pickup_enabled || selectedRoute.custom_dropoff_enabled) && (
          <div
            data-testid="publish-doorstep-pill"
            className="rounded-2xl border border-[var(--ps-accent)]/30 bg-[var(--ps-accent-soft)]/35 overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setShowDoorstepOverride((v) => !v)}
              className="flex min-h-[42px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)] min-w-0">
                {selectedRoute.custom_pickup_enabled && (
                  <span className={pausePickupForBatch ? 'line-through opacity-55' : ''}>
                    Home Pickup{' '}
                    {Number(selectedRoute.custom_pickup_fee_inr || 0) > 0
                      ? `+₹${Number(selectedRoute.custom_pickup_fee_inr)}`
                      : 'Free'}
                  </span>
                )}
                {selectedRoute.custom_pickup_enabled && selectedRoute.custom_dropoff_enabled && (
                  <span className="text-[var(--ps-text-muted)]">·</span>
                )}
                {selectedRoute.custom_dropoff_enabled && (
                  <span className={pauseDropoffForBatch ? 'line-through opacity-55' : ''}>
                    Home Drop{' '}
                    {Number(selectedRoute.custom_dropoff_fee_inr || 0) > 0
                      ? `+₹${Number(selectedRoute.custom_dropoff_fee_inr)}`
                      : 'Free'}
                  </span>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--ps-accent)] shrink-0">
                {showDoorstepOverride ? 'Hide' : 'Adjust'}
                {showDoorstepOverride ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </span>
            </button>

            {showDoorstepOverride && (
              <div className="space-y-2 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] p-3 text-[11px]">
                <p className="text-[var(--ps-text-muted)]">
                  Pause doorstep service for this publish batch only (route defaults stay unchanged):
                </p>
                {selectedRoute.custom_pickup_enabled && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pausePickupForBatch}
                    onClick={() => setPausePickupForBatch((v) => !v)}
                    className="flex min-h-[38px] w-full items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 cursor-pointer"
                  >
                    <span className="font-bold text-[var(--ps-text)]">Pause Home Pickup for this batch</span>
                    <span
                      className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                        pausePickupForBatch ? 'bg-amber-600' : 'bg-[var(--ps-border)]'
                      }`}
                    >
                      <span
                        className={`h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                          pausePickupForBatch ? 'translate-x-4' : ''
                        }`}
                      />
                    </span>
                  </button>
                )}
                {selectedRoute.custom_dropoff_enabled && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pauseDropoffForBatch}
                    onClick={() => setPauseDropoffForBatch((v) => !v)}
                    className="flex min-h-[38px] w-full items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 cursor-pointer"
                  >
                    <span className="font-bold text-[var(--ps-text)]">Pause Home Drop-Off for this batch</span>
                    <span
                      className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                        pauseDropoffForBatch ? 'bg-amber-600' : 'bg-[var(--ps-border)]'
                      }`}
                    >
                      <span
                        className={`h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                          pauseDropoffForBatch ? 'translate-x-4' : ''
                        }`}
                      />
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Collapsed Optional Special Fare Adjustment */}
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowFareAdjust((v) => !v)}
            data-testid="publish-fare-adjust-toggle"
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left cursor-pointer"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--ps-text)]">
                <Tag className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                <span>Special Fare Adjustment (Peak / Discount)</span>
              </div>
              {!showFareAdjust && (
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {fareMode === 'route_default'
                    ? `Using route fares (${routeFareRange.label})`
                    : `${fareDeltaSign > 0 ? '+' : '−'}${fareDeltaValue}${fareMode === 'percent_delta' ? '%' : ' ₹'} → ${routeFareRange.label}`}
                </p>
              )}
            </div>
            {showFareAdjust ? (
              <ChevronUp className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[var(--ps-text-muted)] shrink-0" />
            )}
          </button>

          {showFareAdjust && (
            <div className="border-t border-[var(--ps-border)] bg-[var(--ps-surface)] p-3.5 space-y-2.5">
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'route_default', label: 'Route Fares' },
                    { id: 'flat_delta', label: '+ / − ₹' },
                    { id: 'percent_delta', label: '+ / − %' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`publish-fare-mode-${opt.id}`}
                    onClick={() => setFareMode(opt.id)}
                    className={`min-h-[38px] rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
                      fareMode === opt.id
                        ? 'border-[var(--ps-accent)] bg-theme-primary text-[hsl(var(--color-primary-foreground))]'
                        : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {fareMode !== 'route_default' && (
                <div className="flex items-center gap-2">
                  <div className="grid grid-cols-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFareDeltaSign(1)}
                      className={`min-h-[38px] w-10 rounded-lg text-sm font-black cursor-pointer ${
                        fareDeltaSign === 1 ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]' : 'text-[var(--ps-text-muted)]'
                      }`}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      onClick={() => setFareDeltaSign(-1)}
                      className={`min-h-[38px] w-10 rounded-lg text-sm font-black cursor-pointer ${
                        fareDeltaSign === -1 ? 'bg-theme-primary text-[hsl(var(--color-primary-foreground))]' : 'text-[var(--ps-text-muted)]'
                      }`}
                    >
                      −
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={fareMode === 'percent_delta' ? 100 : 5000}
                    value={fareDeltaValue}
                    onChange={(e) => setFareDeltaValue(e.target.value)}
                    placeholder={fareMode === 'percent_delta' ? '10' : '50'}
                    className="min-h-[42px] flex-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold text-[var(--ps-text)] tabular-nums"
                  />
                </div>
              )}
              <p className="text-[11px] font-semibold text-[var(--ps-accent)]">
                Effective published range: {routeFareRange.label}
              </p>
            </div>
          )}
        </div>

        {/* Collapsible Vehicle & Driver (Optional) */}
        <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/45 overflow-hidden">
          <button
            type="button"
            onClick={() => setIsCrewExpanded((v) => !v)}
            data-testid="publish-crew-toggle"
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left cursor-pointer"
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
          )}
        </div>

        {/* Inline real Postgres/API error banner */}
        {publishError && (
          <div
            role="alert"
            data-testid="publish-error-banner"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="min-w-0 leading-snug">
              <div className="font-extrabold">Could not publish departures</div>
              <p className="mt-0.5 break-words opacity-95">{publishError}</p>
            </div>
          </div>
        )}

        {/* Live Combined Publish Impact Banner */}
        <div
          data-testid="bulk-live-preview-banner"
          className="flex items-start gap-2.5 rounded-2xl border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)]/55 px-3.5 py-2.5 text-xs text-[var(--ps-text)]"
        >
          {publishPreview.totalNew > 0 ? (
            <Sparkles className="h-4 w-4 shrink-0 text-[var(--ps-accent)] mt-0.5" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)] mt-0.5" />
          )}
          <div className="min-w-0 leading-snug">
            {mode === 'bulk' && publishPreview.rangeDays > 60 ? (
              <span className="font-bold text-rose-500">
                Date range exceeds 60 days — narrow your dates to continue.
              </span>
            ) : (
              <span className="font-bold">
                {includeReturn && returnRoute
                  ? `${publishPreview.outboundNew} outbound + ${publishPreview.returnNew} return = ${publishPreview.totalNew} ${
                      publishPreview.totalNew === 1 ? 'departure' : 'departures'
                    }`
                  : `${publishPreview.outboundNew} ${
                      publishPreview.outboundNew === 1 ? 'departure' : 'departures'
                    } will be published`}
                {publishPreview.skippedExisting > 0
                  ? ` · ${publishPreview.skippedExisting} existing skipped`
                  : ''}
                {publishPreview.skippedPast > 0
                  ? ` · ${publishPreview.skippedPast} past skipped`
                  : ''}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Portal 5-min time pickers (z-[116], Escape closes only picker) */}
      <CustomTimePicker
        hideTrigger
        isOpen={isAddTimePickerOpen}
        onOpenChange={setIsAddTimePickerOpen}
        value="14:00"
        onChange={addDepartureTime}
        title="Add Departure Time"
        testId="publish-add-time-picker"
      />
      <CustomTimePicker
        hideTrigger
        isOpen={editingTimeIdx !== null}
        onOpenChange={(open) => {
          if (!open) setEditingTimeIdx(null);
        }}
        value={editingTimeIdx !== null ? departureTimes[editingTimeIdx] || '06:30' : '06:30'}
        onChange={(hhmm) => {
          if (editingTimeIdx !== null) replaceDepartureTime(editingTimeIdx, hhmm);
        }}
        title="Edit Departure Time"
        testId="publish-edit-time-picker"
      />
    </FormModal>
  );
}
