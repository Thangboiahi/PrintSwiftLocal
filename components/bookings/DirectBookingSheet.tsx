'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Armchair,
  ArrowRight,
  CalendarDays,
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  MessageCircle,
  Minus,
  Navigation,
  Phone,
  Plus,
  QrCode,
  Repeat,
  Sparkles,
  Tag,
  Ticket,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { UnifiedBookingModal } from '@/components/bookings/UnifiedBookingModal';
import { BusSeatBookingModal } from '@/components/verticals/bookings/BusSeatBookingModal';
import { BookingsDatePickerModal } from '@/components/bookings/BookingsDatePickerModal';
import { SlotRangePicker } from '@/components/bookings/SlotRangePicker';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';
import { useAuth } from '@/lib/store';
import { supabase } from '@/lib/supabase/client';
import {
  addDaysToYmd,
  formatShortIstDate,
} from '@/lib/bookings/client-helpers';
import { buildWhatsAppUrl } from '@/lib/utils/whatsapp';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import {
  TIMELINE_HOURS,
  computeItemHourlyCells,
  extractNormalizedDeskSeats,
  formatHour12Full,
  formatHour12Short,
  formatSlotHoursSummary,
  getCurrentIstNow,
  getIstDayOfWeek,
  hasStudyHallResources,
  isStudyHallResource,
  type DirectBookingRequest,
  type ListingResourceSummary,
  type RecurrenceFrequency,
  type RecurringPreviewResponse,
  type ResourceOccupancySlice,
} from '@/components/bookings/bookings-schedule-types';

export interface DirectBookingSheetProps {
  request: DirectBookingRequest | null;
  occupancyByResource?: Map<string, ResourceOccupancySlice[]>;
  onClose: () => void;
  onBooked?: () => void;
}

interface ConfirmationPayload {
  code: string;
  title: string;
  whenLabel: string;
  detailLine: string;
  crossVerticalHref?: string | null;
  crossVerticalLabel?: string;
}

type MonthlySchedulePreset = 'every_day' | 'mon_sat' | 'mon_fri' | 'custom';

const TABLE_SLOTS: ReadonlyArray<{ hour: number; minute: number }> = [
  { hour: 12, minute: 0 },
  { hour: 12, minute: 30 },
  { hour: 13, minute: 0 },
  { hour: 13, minute: 30 },
  { hour: 14, minute: 0 },
  { hour: 18, minute: 30 },
  { hour: 19, minute: 0 },
  { hour: 19, minute: 30 },
  { hour: 20, minute: 0 },
  { hour: 20, minute: 30 },
  { hour: 21, minute: 0 },
  { hour: 21, minute: 30 },
];

const SEATING_PREFERENCE_CHIPS = [
  'Indoor',
  'Outdoor',
  'Window',
  'Family Booth',
  'Quiet Corner',
] as const;

const EVENT_TICKET_TIERS = [
  { id: 'general', label: 'General Entry', subtitle: 'Standard access' },
  { id: 'vip', label: 'VIP / Front', subtitle: 'Priority seating' },
  { id: 'group', label: 'Group Pass', subtitle: 'Best for friends' },
] as const;

const WEEKDAY_CHIPS: ReadonlyArray<{ dow: number; short: string; full: string }> = [
  { dow: 0, short: 'S', full: 'Sundays' },
  { dow: 1, short: 'M', full: 'Mondays' },
  { dow: 2, short: 'T', full: 'Tuesdays' },
  { dow: 3, short: 'W', full: 'Wednesdays' },
  { dow: 4, short: 'T', full: 'Thursdays' },
  { dow: 5, short: 'F', full: 'Fridays' },
  { dow: 6, short: 'S', full: 'Saturdays' },
];

const REPEAT_FREQ_TABS: ReadonlyArray<{ id: RecurrenceFrequency; label: string }> = [
  { id: 'once', label: 'Once' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'custom', label: 'Custom' },
];

function buildIsoForYmdHour(ymd: string, hour: number, minute = 0): string {
  const safeH = Math.max(0, Math.min(23, Math.floor(hour)));
  const safeM = Math.max(0, Math.min(59, Math.floor(minute)));
  return `${ymd}T${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:00+05:30`;
}

function formatSeriesHeading(
  frequency: RecurrenceFrequency,
  weekdays: number[],
  monthlyPreset: MonthlySchedulePreset,
  availableCount: number,
  totalCount: number,
  bookingDateYmd: string
): string {
  if (frequency === 'once') {
    return formatShortIstDate(bookingDateYmd);
  }
  if (frequency === 'weekly' && weekdays.length === 1) {
    const wdName =
      WEEKDAY_CHIPS.find((w) => w.dow === weekdays[0])?.full || 'Days';
    return `${totalCount} ${wdName}`;
  }
  if (frequency === 'monthly') {
    const presetLabel =
      monthlyPreset === 'every_day'
        ? 'Daily'
        : monthlyPreset === 'mon_sat'
        ? 'Mon–Sat'
        : monthlyPreset === 'mon_fri'
        ? 'Mon–Fri'
        : 'Custom';
    return `${availableCount} days (${presetLabel})`;
  }
  return `${totalCount} day${totalCount === 1 ? '' : 's'}`;
}

export function DirectBookingSheet({
  request,
  occupancyByResource,
  onClose,
  onBooked,
}: DirectBookingSheetProps) {
  const isHydrated = useHydrated();
  const { user, fullName, phone: authPhone } = useAuth();
  const nowIst = useMemo(() => getCurrentIstNow(), []);

  const item = request?.item ?? null;
  const activeResources = useMemo<ListingResourceSummary[]>(
    () => (item ? item.resources.filter((r) => r.is_active !== false) : []),
    [item]
  );

  // Determine whether this request should use the new Multi-Slot + Recurring + Desk Seat sheet
  const isSlotRecurringSheet = useMemo(() => {
    if (!request || !item || !item.entitled) return false;
    if (activeResources.length === 0) return false;
    if (item.kind === 'turf') return true;
    if (item.kind === 'hall') {
      if (
        request.period === 'morning_half' ||
        request.period === 'evening_half' ||
        request.period === 'full_day'
      ) {
        return false;
      }
      if (
        request.period === 'hourly' ||
        Boolean(request.slotHours?.length) ||
        Boolean(request.openRecurring) ||
        hasStudyHallResources(item)
      ) {
        return true;
      }
      const targetRes =
        activeResources.find((r) => r.id === request.resourceId) ||
        activeResources[0];
      if (
        targetRes &&
        (targetRes.booking_unit === 'hourly' ||
          targetRes.booking_unit === 'slot' ||
          isStudyHallResource(targetRes))
      ) {
        return true;
      }
    }
    return false;
  }, [request, item, activeResources]);

  const isUnifiedNativeModal = Boolean(
    item &&
      item.entitled &&
      !isSlotRecurringSheet &&
      (item.kind === 'turf' || item.kind === 'hall' || item.kind === 'stay')
  );
  const isBusSeatModal = Boolean(
    item && item.kind === 'bus' && (request?.busSchedule || item.busSchedule)
  );
  const useCustomSheet = Boolean(
    request && !isUnifiedNativeModal && !isBusSeatModal
  );

  useModalLock(useCustomSheet, onClose);

  // Shared sheet form state
  const [selectedHour, setSelectedHour] = useState<number>(request?.hour ?? 19);
  const [selectedMinute, setSelectedMinute] = useState<number>(request?.minute ?? 0);
  const [partyOrSeatCount, setPartyOrSeatCount] = useState<number>(request?.guests ?? 2);
  const [guestName, setGuestName] = useState<string>('');
  const [guestPhone, setGuestPhone] = useState<string>('');
  const [pickupLoc, setPickupLoc] = useState<string>('');
  const [dropoffLoc, setDropoffLoc] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [promoCode, setPromoCode] = useState<string>('');
  const [seatingPref, setSeatingPref] = useState<string>('');
  const [eventTier, setEventTier] = useState<string>('general');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [paymentIntent, setPaymentIntent] = useState<PaymentIntentRecord | null>(null);
  const [paymentSubtitle, setPaymentSubtitle] = useState<string>('');
  const [confirmation, setConfirmation] = useState<ConfirmationPayload | null>(null);

  // Multi-Slot + Recurring + Desk Seat state
  const [selectedResourceId, setSelectedResourceId] = useState<string>('');
  const [bookingDateYmd, setBookingDateYmd] = useState<string>(request?.dateYmd || nowIst.ymd);
  const [selectedSlotHours, setSelectedSlotHours] = useState<number[]>([]);
  const [selectedSeatLabel, setSelectedSeatLabel] = useState<string | null>(null);
  const [repeatExpanded, setRepeatExpanded] = useState<boolean>(false);
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('once');
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>([0]);
  const [weeklyWeeks, setWeeklyWeeks] = useState<number>(4);
  const [useWeeklyCustomEnd, setUseWeeklyCustomEnd] = useState<boolean>(false);
  const [monthlyPreset, setMonthlyPreset] = useState<MonthlySchedulePreset>('mon_sat');
  const [monthlyMonths, setMonthlyMonths] = useState<number>(1);
  const [dailyDays, setDailyDays] = useState<number>(7);
  const [customEndDate, setCustomEndDate] = useState<string>(() =>
    addDaysToYmd(nowIst.ymd, 28)
  );
  const [skipConflicts, setSkipConflicts] = useState<boolean>(true);
  const [payMode, setPayMode] = useState<'deposit' | 'full'>('deposit');
  const [showDateChips, setShowDateChips] = useState<boolean>(false);
  const [datePickerTarget, setDatePickerTarget] = useState<null | 'start' | 'end'>(null);

  // Server preview state
  const [previewData, setPreviewData] = useState<RecurringPreviewResponse | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewReqSeqRef = useRef<number>(0);

  // Active resource for slot/recurring sheet
  const activeResource = useMemo<ListingResourceSummary | null>(() => {
    if (activeResources.length === 0) return null;
    if (selectedResourceId) {
      const found = activeResources.find((r) => r.id === selectedResourceId);
      if (found) return found;
    }
    return activeResources[0];
  }, [activeResources, selectedResourceId]);

  const parsedDeskSeats = useMemo(
    () => extractNormalizedDeskSeats(activeResource?.seat_matrix_json),
    [activeResource]
  );

  const hasNumberedSeats = parsedDeskSeats.seats.length > 0;
  const supportsRecurrence = activeResource?.supports_recurrence !== false;

  // Compute hourly cells for active resource on bookingDateYmd
  const slotPickerCells = useMemo(() => {
    if (!isSlotRecurringSheet || !item || !activeResource) return [];
    const allCells = computeItemHourlyCells(
      item,
      bookingDateYmd,
      occupancyByResource || new Map(),
      nowIst,
      activeResource.id
    );
    const openH = Number.isFinite(activeResource.open_hour)
      ? activeResource.open_hour
      : 6;
    const closeH = Number.isFinite(activeResource.close_hour)
      ? activeResource.close_hour
      : 22;
    return allCells.filter((c) => c.hour >= openH && c.hour < closeH);
  }, [isSlotRecurringSheet, item, activeResource, bookingDateYmd, occupancyByResource, nowIst]);

  // Reset state whenever a new booking request opens
  useEffect(() => {
    if (!request) return;
    setFormError(null);
    setConfirmation(null);
    setPaymentIntent(null);
    setPaymentSubtitle('');
    setIsSubmitting(false);
    setGuestName(fullName || '');
    setGuestPhone(authPhone || '');
    setNotes('');
    setPromoCode('');
    setSeatingPref('');
    setEventTier('general');
    setPickupLoc(request.item.locality || '');
    setDropoffLoc('');
    setDatePickerTarget(null);
    setShowDateChips(false);
    setPreviewData(null);
    setPreviewError(null);

    const initDate = request.dateYmd || nowIst.ymd;
    setBookingDateYmd(initDate);
    const dow = getIstDayOfWeek(initDate);
    setSelectedWeekdays([dow]);
    setWeeklyWeeks(4);
    setUseWeeklyCustomEnd(false);
    setMonthlyPreset('mon_sat');
    setMonthlyMonths(1);
    setDailyDays(7);
    setCustomEndDate(addDaysToYmd(initDate, 28));
    setSkipConflicts(true);

    const reqResList = request.item.resources.filter((r) => r.is_active !== false);
    const initialRes =
      reqResList.find((r) => r.id === request.resourceId) || reqResList[0] || null;
    setSelectedResourceId(initialRes?.id || '');
    setPayMode(
      initialRes && initialRes.advance_percent > 0 && initialRes.advance_percent < 100
        ? 'deposit'
        : 'full'
    );
    setSelectedSeatLabel(request.seatLabel || null);

    // Pre-fill selected slot hours
    if (request.slotHours && request.slotHours.length > 0) {
      setSelectedSlotHours(
        Array.from(new Set(request.slotHours)).sort((a, b) => a - b)
      );
    } else if (typeof request.hour === 'number') {
      setSelectedSlotHours([request.hour]);
    } else {
      setSelectedSlotHours([]);
    }

    // Auto-open repeat drawer if explicitly requested (e.g. Monthly Pass badge)
    const shouldExpandRepeat = Boolean(request.openRecurring);
    setRepeatExpanded(shouldExpandRepeat);
    setFrequency(
      shouldExpandRepeat
        ? initialRes?.recurrence_pass_rules?.monthly_pass_inr
          ? 'monthly'
          : 'weekly'
        : 'once'
    );

    if (request.item.kind === 'table') {
      const h = request.hour ?? 19;
      const m = request.minute ?? 0;
      const hasSlot = TABLE_SLOTS.some((s) => s.hour === h && s.minute === m);
      setSelectedHour(hasSlot ? h : 19);
      setSelectedMinute(hasSlot ? m : 0);
      setPartyOrSeatCount(Math.max(1, Math.min(16, request.guests ?? 2)));
    } else if (request.item.kind === 'vehicle') {
      setSelectedHour(request.hour ?? 8);
      setSelectedMinute(0);
      setPartyOrSeatCount(1);
    } else if (request.item.kind === 'event') {
      setSelectedHour(request.hour ?? request.item.eventHour ?? 18);
      setSelectedMinute(0);
      setPartyOrSeatCount(1);
    }
  }, [request, fullName, authPhone, nowIst.ymd]);

  // If no hours are selected yet on slot sheet, auto-pick first open slot on date change
  useEffect(() => {
    if (!isSlotRecurringSheet || selectedSlotHours.length > 0) return;
    const firstOpen = slotPickerCells.find(
      (c) => c.status === 'available' || c.status === 'limited'
    );
    if (firstOpen) {
      setSelectedSlotHours([firstOpen.hour]);
    }
  }, [isSlotRecurringSheet, selectedSlotHours.length, slotPickerCells]);

  // Build exact SQL parameters for preview_recurring_resource_slots
  const recurrenceRpcParams = useMemo(() => {
    if (!activeResource || selectedSlotHours.length === 0) return null;

    if (frequency === 'once') {
      return {
        p_resource_id: activeResource.id,
        p_start_date: bookingDateYmd,
        p_slot_hours: selectedSlotHours,
        p_frequency: 'once' as const,
        p_weekdays: null as number[] | null,
        p_occurrences: 1,
        p_end_date: null as string | null,
        p_seat_label: selectedSeatLabel,
      };
    }

    if (frequency === 'daily') {
      const safeDays = Math.max(2, Math.min(30, dailyDays));
      return {
        p_resource_id: activeResource.id,
        p_start_date: bookingDateYmd,
        p_slot_hours: selectedSlotHours,
        p_frequency: 'daily' as const,
        p_weekdays: null as number[] | null,
        p_occurrences: safeDays,
        p_end_date: addDaysToYmd(bookingDateYmd, safeDays - 1),
        p_seat_label: selectedSeatLabel,
      };
    }

    if (frequency === 'weekly') {
      const wds =
        selectedWeekdays.length > 0
          ? [...selectedWeekdays].sort((a, b) => a - b)
          : [getIstDayOfWeek(bookingDateYmd)];
      if (useWeeklyCustomEnd && customEndDate >= bookingDateYmd) {
        return {
          p_resource_id: activeResource.id,
          p_start_date: bookingDateYmd,
          p_slot_hours: selectedSlotHours,
          p_frequency: 'weekly' as const,
          p_weekdays: wds,
          p_occurrences: 60,
          p_end_date: customEndDate,
          p_seat_label: selectedSeatLabel,
        };
      }
      const totalOcc = Math.min(60, Math.max(1, weeklyWeeks * wds.length));
      return {
        p_resource_id: activeResource.id,
        p_start_date: bookingDateYmd,
        p_slot_hours: selectedSlotHours,
        p_frequency: 'weekly' as const,
        p_weekdays: wds,
        p_occurrences: totalOcc,
        p_end_date: null as string | null,
        p_seat_label: selectedSeatLabel,
      };
    }

    if (frequency === 'monthly') {
      // CRITICAL SQL behavior: 'daily' + weekdays + 30*months end_date evaluates every matching day (up to 60 dates / 90 days) and triggers monthly_pass pricing!
      const wds =
        monthlyPreset === 'every_day'
          ? null
          : monthlyPreset === 'mon_sat'
          ? [1, 2, 3, 4, 5, 6]
          : monthlyPreset === 'mon_fri'
          ? [1, 2, 3, 4, 5]
          : selectedWeekdays.length > 0
          ? [...selectedWeekdays].sort((a, b) => a - b)
          : [1, 2, 3, 4, 5, 6];
      const safeMonths = Math.max(1, Math.min(3, monthlyMonths));
      const endYmd = addDaysToYmd(bookingDateYmd, safeMonths * 30 - 1);
      return {
        p_resource_id: activeResource.id,
        p_start_date: bookingDateYmd,
        p_slot_hours: selectedSlotHours,
        p_frequency: 'daily' as const,
        p_weekdays: wds,
        p_occurrences: 60,
        p_end_date: endYmd,
        p_seat_label: selectedSeatLabel,
      };
    }

    // Custom: weekdays + custom end date
    const wds =
      selectedWeekdays.length > 0
        ? [...selectedWeekdays].sort((a, b) => a - b)
        : [getIstDayOfWeek(bookingDateYmd)];
    const safeEnd =
      customEndDate >= bookingDateYmd
        ? customEndDate
        : addDaysToYmd(bookingDateYmd, 28);
    return {
      p_resource_id: activeResource.id,
      p_start_date: bookingDateYmd,
      p_slot_hours: selectedSlotHours,
      p_frequency: 'custom' as const,
      p_weekdays: wds,
      p_occurrences: 60,
      p_end_date: safeEnd,
      p_seat_label: selectedSeatLabel,
    };
  }, [
    activeResource,
    selectedSlotHours,
    frequency,
    bookingDateYmd,
    selectedSeatLabel,
    dailyDays,
    selectedWeekdays,
    useWeeklyCustomEnd,
    customEndDate,
    weeklyWeeks,
    monthlyPreset,
    monthlyMonths,
  ]);

  // Debounced (~200ms) live server conflict & pricing preview
  useEffect(() => {
    if (!isSlotRecurringSheet || !recurrenceRpcParams) {
      setPreviewData(null);
      setPreviewError(null);
      setIsLoadingPreview(false);
      return;
    }

    const seq = ++previewReqSeqRef.current;
    setIsLoadingPreview(true);
    setPreviewError(null);

    const timer = window.setTimeout(async () => {
      try {
        const { data, error } = await supabase.rpc(
          'preview_recurring_resource_slots',
          recurrenceRpcParams
        );
        if (seq !== previewReqSeqRef.current) return;
        if (error) {
          throw new Error(error.message || 'Could not preview slot availability.');
        }
        const parsed = data as RecurringPreviewResponse | null;
        if (parsed && parsed.ok) {
          setPreviewData(parsed);
          setPreviewError(null);
        } else {
          setPreviewData(null);
        }
      } catch (err) {
        if (seq !== previewReqSeqRef.current) return;
        setPreviewError(
          err instanceof Error ? err.message : 'Preview unavailable.'
        );
      } finally {
        if (seq === previewReqSeqRef.current) {
          setIsLoadingPreview(false);
        }
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isSlotRecurringSheet, recurrenceRpcParams]);

  // Case-insensitive Set of seats booked on any date/hour in preview OR live occupancy slices
  const takenSeatsLowerSet = useMemo(() => {
    const set = new Set<string>();
    const list = previewData?.taken_seats || [];
    for (const s of list) {
      if (typeof s === 'string' && s.trim()) {
        set.add(s.trim().toLowerCase());
      }
    }
    if (activeResource?.id && occupancyByResource && selectedSlotHours.length > 0) {
      const slices = occupancyByResource.get(activeResource.id) || [];
      const minH = Math.min(...selectedSlotHours);
      const maxH = Math.max(...selectedSlotHours) + 1;
      const reqStartMs = Date.parse(`${bookingDateYmd}T${String(minH).padStart(2, '0')}:00:00+05:30`);
      const reqEndMs = Date.parse(`${bookingDateYmd}T${String(maxH).padStart(2, '0')}:00:00+05:30`);
      if (Number.isFinite(reqStartMs) && Number.isFinite(reqEndMs)) {
        for (const sl of slices) {
          if (!sl.booked_seat_labels || sl.booked_seat_labels.length === 0) continue;
          const sMs = Date.parse(sl.start_at);
          const eMs = Date.parse(sl.end_at);
          if (Number.isFinite(sMs) && Number.isFinite(eMs) && sMs < reqEndMs && eMs > reqStartMs) {
            for (const lbl of sl.booked_seat_labels) {
              if (lbl.trim()) set.add(lbl.trim().toLowerCase());
            }
          }
        }
      }
    }
    return set;
  }, [previewData, activeResource, occupancyByResource, selectedSlotHours, bookingDateYmd]);

  // Auto-clear selected desk seat if it becomes taken under new date/hour/repeat selection
  useEffect(() => {
    if (
      selectedSeatLabel &&
      takenSeatsLowerSet.has(selectedSeatLabel.trim().toLowerCase())
    ) {
      setSelectedSeatLabel(null);
    }
  }, [selectedSeatLabel, takenSeatsLowerSet]);

  // Escape key handler
  useEffect(() => {
    if (!useCustomSheet || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !paymentIntent && !datePickerTarget) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [useCustomSheet, paymentIntent, datePickerTarget, onClose]);

  const hourSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      TIMELINE_HOURS.map((h) => ({
        value: String(h),
        label: formatHour12Short(h),
      })),
    []
  );

  // 1. Direct mount for entitled Stay / Half-Day or Full-Day Hall -> existing UnifiedBookingModal
  if (isUnifiedNativeModal && request && item) {
    const checkOut =
      item.kind === 'stay'
        ? request.checkOutYmd || addDaysToYmd(request.dateYmd, 1)
        : null;
    return (
      <UnifiedBookingModal
        open
        onClose={onClose}
        listingId={item.entityId}
        listingTitle={item.title}
        listingVertical={item.kind === 'stay' ? 'hotel_stay' : 'booking_venue'}
        initialMode={item.kind === 'stay' ? 'nightly_stay' : 'slot_hourly'}
        initialResourceId={request.resourceId || item.resources[0]?.id || null}
        initialCheckIn={request.dateYmd}
        initialCheckOut={checkOut}
        initialHour={item.kind === 'stay' ? null : request.hour ?? null}
        hubId={item.hubId}
        onBooked={() => {
          onBooked?.();
        }}
      />
    );
  }

  // 2. Direct mount for scheduled Bus -> existing BusSeatBookingModal
  if (isBusSeatModal && request && item) {
    const schedule = request.busSchedule || item.busSchedule || null;
    return (
      <BusSeatBookingModal
        open
        schedule={schedule}
        onClose={onClose}
        onBooked={() => {
          onBooked?.();
        }}
      />
    );
  }

  if (!isHydrated || !useCustomSheet || !request || !item) return null;

  const toggleWeekday = (dow: number) => {
    setSelectedWeekdays((prev) => {
      if (prev.includes(dow)) {
        return prev.length > 1 ? prev.filter((d) => d !== dow) : prev;
      }
      return [...prev, dow].sort((a, b) => a - b);
    });
  };

  // Submit Multi-Slot / Recurring / Desk Seat Booking -> RPC create_recurring_resource_booking
  const handleSubmitRecurringSlot = async () => {
    if (!activeResource) return;
    if (!user?.id) {
      setFormError('Please sign in first to confirm your booking.');
      return;
    }
    if (selectedSlotHours.length === 0) {
      setFormError('Select at least one open time slot to continue.');
      return;
    }
    if (hasNumberedSeats && !selectedSeatLabel) {
      setFormError('Please select an available seat/desk from the map.');
      return;
    }
    if (!guestName.trim()) {
      setFormError('Please enter your name for this booking.');
      return;
    }
    if (guestPhone.trim() && !isValidCountryPhone(guestPhone)) {
      setFormError('Please enter a valid phone number.');
      return;
    }

    const occurrences = previewData?.occurrences || [];
    const availableDates = occurrences
      .filter((o) => o.status === 'available')
      .map((o) => o.date);
    const requestedDates =
      occurrences.length > 0
        ? occurrences.map((o) => o.date)
        : [bookingDateYmd];

    const conflictTotal =
      (previewData?.summary.conflict_count ?? 0) +
      (previewData?.summary.off_day_count ?? 0);

    if (occurrences.length > 0 && availableDates.length === 0) {
      setFormError('All selected dates have conflicts or fall on off-days. Pick another date or slot.');
      return;
    }
    if (conflictTotal > 0 && !skipConflicts) {
      setFormError(
        'Enable "Skip conflicting dates" or adjust your selected hours/days to proceed.'
      );
      return;
    }

    const datesToSubmit =
      skipConflicts && availableDates.length > 0
        ? availableDates
        : requestedDates;

    setIsSubmitting(true);
    setFormError(null);
    try {
      const rulePayload: Record<string, unknown> = {
        frequency,
        pay_mode: payMode,
        weekdays:
          frequency === 'weekly' || frequency === 'custom'
            ? selectedWeekdays
            : frequency === 'monthly'
            ? monthlyPreset === 'every_day'
              ? null
              : monthlyPreset === 'mon_sat'
              ? [1, 2, 3, 4, 5, 6]
              : monthlyPreset === 'mon_fri'
              ? [1, 2, 3, 4, 5]
              : selectedWeekdays
            : null,
        monthly_preset: frequency === 'monthly' ? monthlyPreset : null,
        duration_months: frequency === 'monthly' ? monthlyMonths : null,
      };

      const { data, error } = await supabase.rpc(
        'create_recurring_resource_booking',
        {
          p_resource_id: activeResource.id,
          p_dates: datesToSubmit,
          p_slot_hours: selectedSlotHours,
          p_recurrence_rule: rulePayload,
          p_seat_label: selectedSeatLabel || null,
          p_customer_name: guestName.trim(),
          p_customer_phone: guestPhone.trim() || null,
          p_notes: notes.trim() || null,
          p_promo_code: promoCode.trim() || null,
          p_skip_conflicts: skipConflicts,
        }
      );

      if (error) {
        throw new Error(error.message || 'Could not complete slot booking.');
      }

      const resPayload = (Array.isArray(data) ? data[0] : data) as {
        ok?: boolean;
        booking_ids?: string[];
        booked_dates?: string[];
        skipped_dates?: string[];
        checkin_otp?: string;
        payment_intent?: PaymentIntentRecord | null;
        pricing_summary?: {
          booked_dates_count?: number;
          final_total_inr?: number;
          pay_now_inr?: number;
          pricing_mode?: string;
          seat_label?: string | null;
        };
      } | null;

      const bookedCount =
        resPayload?.pricing_summary?.booked_dates_count ||
        resPayload?.booked_dates?.length ||
        datesToSubmit.length;
      const hoursLabel = formatSlotHoursSummary(selectedSlotHours);
      const seatPrefix = selectedSeatLabel ? `Seat ${selectedSeatLabel} · ` : '';
      const heading = formatSeriesHeading(
        frequency,
        selectedWeekdays,
        monthlyPreset,
        bookedCount,
        bookedCount,
        bookingDateYmd
      );
      const seriesSummary = `${seatPrefix}${heading} · ${hoursLabel}`;
      setPaymentSubtitle(seriesSummary);

      if (resPayload?.payment_intent && resPayload.payment_intent.id) {
        setPaymentIntent(resPayload.payment_intent);
        return;
      }

      const code =
        resPayload?.checkin_otp ||
        resPayload?.booking_ids?.[0]?.slice(0, 8).toUpperCase() ||
        'CONFIRMED';
      setConfirmation({
        code,
        title: `${item.title} · ${activeResource.name}`,
        whenLabel: seriesSummary,
        detailLine:
          bookedCount > 1
            ? `${bookedCount} dates booked · Show pass QR in Activity`
            : `${selectedSlotHours.length} hr${selectedSlotHours.length === 1 ? '' : 's'} reserved`,
        crossVerticalHref: item.pickNDropHref || '/explore?mode=pick_n_drop',
        crossVerticalLabel: 'Book Pick N Drop Ride to Venue',
      });
      onBooked?.();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Booking could not be completed.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Table Reservation -> POST /api/commerce/table-reservations
  const handleSubmitTable = async () => {
    if (!user?.id) {
      setFormError('Please sign in first to confirm your table reservation.');
      return;
    }
    if (!guestName.trim()) {
      setFormError('Please enter your name for the table booking.');
      return;
    }
    if (guestPhone.trim() && !isValidCountryPhone(guestPhone)) {
      setFormError('Please enter a valid phone number.');
      return;
    }
    setIsSubmitting(true);
    setFormError(null);
    try {
      const reservedFor = buildIsoForYmdHour(
        request.dateYmd,
        selectedHour,
        selectedMinute
      );
      const combinedRequest = [
        seatingPref ? `Seating: ${seatingPref}` : '',
        notes.trim(),
      ]
        .filter(Boolean)
        .join(' · ');
      const res = await fetch('/api/commerce/table-reservations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          listingId: item.entityId,
          partySize: partyOrSeatCount,
          reservedFor,
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim() || undefined,
          specialRequest: combinedRequest || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        reservation?: { reservation_code?: string };
      };
      if (!res.ok) {
        throw new Error(json.error || 'Could not complete table reservation.');
      }
      setConfirmation({
        code: json.reservation?.reservation_code || 'CONFIRMED',
        title: item.title,
        whenLabel: `${formatShortIstDate(request.dateYmd)} · ${formatHour12Full(selectedHour, selectedMinute)}`,
        detailLine: `Table hold for ${partyOrSeatCount} guest${partyOrSeatCount === 1 ? '' : 's'}`,
        crossVerticalHref: item.pickNDropHref || '/explore?mode=pick_n_drop',
        crossVerticalLabel: 'Book Pick N Drop Ride to Venue',
      });
      onBooked?.();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Table reservation failed.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Scheduled Vehicle -> RPC create_vehicle_booking_with_intent + /api/payments/create-intent
  const handleSubmitVehicle = async () => {
    if (!user?.id) {
      setFormError('Please sign in first to reserve this vehicle.');
      return;
    }
    if (!pickupLoc.trim()) {
      setFormError('Please enter your pickup location.');
      return;
    }
    setIsSubmitting(true);
    setFormError(null);
    try {
      const raw = item.vehicleRaw || {};
      const bookingMode =
        request.period === 'hourly'
          ? 'hourly'
          : request.period === 'full_day'
          ? 'full_vehicle'
          : String(raw.booking_mode || 'full_vehicle');
      const unitFare =
        request.period === 'hourly' && item.charterHourlyRate
          ? item.charterHourlyRate
          : request.period === 'full_day' && item.charterDailyRate
          ? item.charterDailyRate
          : item.numericPrice < 999999 && item.numericPrice > 0
          ? item.numericPrice
          : 500;
      const totalFare =
        bookingMode === 'per_seat' ? unitFare * partyOrSeatCount : unitFare;
      const startIso = buildIsoForYmdHour(request.dateYmd, selectedHour);
      const endIso = buildIsoForYmdHour(
        request.dateYmd,
        Math.min(23, selectedHour + 2)
      );

      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'create_vehicle_booking_with_intent',
        {
          p_vehicle_listing_id: item.entityId,
          p_booking_mode: bookingMode,
          p_seats_booked: bookingMode === 'per_seat' ? partyOrSeatCount : 1,
          p_seat_labels: [],
          p_start_time: startIso,
          p_end_time: endIso,
          p_pickup_location: pickupLoc.trim(),
          p_dropoff_location: dropoffLoc.trim() || item.routeLine || item.locality,
          p_instructions: notes.trim() || null,
          p_total_fare_inr: totalFare,
          p_pricing_key: bookingMode,
          p_estimated_km: null,
        }
      );

      if (rpcErr) {
        throw new Error(rpcErr.message || 'Could not create vehicle booking.');
      }

      const payload = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as
        | Record<string, unknown>
        | null;
      const bookingId = String(
        payload?.booking_id || payload?.id || ''
      ).trim();

      if (bookingId) {
        const intentRes = await fetch('/api/payments/create-intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            purpose: 'vehicle_booking',
            referenceId: bookingId,
            hubId: item.hubId || undefined,
          }),
        });
        const intentJson = (await intentRes.json().catch(() => ({}))) as {
          intent?: PaymentIntentRecord;
          error?: string;
        };
        if (intentRes.ok && intentJson.intent) {
          setPaymentSubtitle(
            `${formatShortIstDate(request.dateYmd)} · ${formatHour12Short(selectedHour)}`
          );
          setPaymentIntent(intentJson.intent);
          return;
        }
      }

      setConfirmation({
        code: bookingId ? bookingId.slice(0, 8).toUpperCase() : 'RESERVED',
        title: item.title,
        whenLabel: `${formatShortIstDate(request.dateYmd)} · ${formatHour12Short(selectedHour)}`,
        detailLine: `${pickupLoc.trim()} → ${dropoffLoc.trim() || item.routeLine || item.locality}`,
        crossVerticalHref: '/bookings?tab=stays',
        crossVerticalLabel: 'Need a Stay at Your Destination?',
      });
      onBooked?.();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Vehicle booking could not be created.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Event RSVP / Ticket Checkout via real POST /api/bookings/create
  const handleSubmitEventRsvp = async () => {
    setFormError(null);
    if (!guestName.trim()) {
      setFormError('Please enter attendee name for the event pass.');
      return;
    }
    if (!user?.id) {
      setFormError('Please sign in first to reserve your event pass.');
      return;
    }

    const eventResource =
      activeResources.find((r) => r.id === request.resourceId) ||
      activeResources.find((r) =>
        r.name
          .toLowerCase()
          .includes(
            eventTier === 'vip' ? 'vip' : eventTier === 'group' ? 'group' : 'free'
          )
      ) ||
      activeResources[0] ||
      null;

    if (!eventResource || !item.entityId) {
      // External-link / bulletin-only events open cleanly without fabricating a fake EVT-... pass
      if (item.primaryHref) {
        if (typeof window !== 'undefined') {
          window.location.assign(item.primaryHref);
        }
        onClose();
        return;
      }
      setFormError('This event has no online ticket tier configured yet.');
      return;
    }

    const tierLabel = eventResource.name || 'General Entry';
    const targetYmd = request.dateYmd || nowIst.ymd;
    const startH = Number.isFinite(eventResource.open_hour)
      ? eventResource.open_hour
      : selectedHour;
    const endH =
      Number.isFinite(eventResource.close_hour) && eventResource.close_hour > startH
        ? eventResource.close_hour
        : Math.min(23, startH + 2);

    setIsSubmitting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const res = await fetch('/api/bookings/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          listingId: item.entityId,
          resourceId: eventResource.id,
          startAt: buildIsoForYmdHour(targetYmd, startH, 0),
          endAt: buildIsoForYmdHour(targetYmd, endH, 0),
          unitsBooked: partyOrSeatCount,
          guestsCount: partyOrSeatCount,
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim() || undefined,
          notes: `Event tier: ${tierLabel}`,
          paymentRail:
            Number(eventResource.base_rate_inr || 0) > 0
              ? 'platform_escrow'
              : 'direct_counter',
          payFullUpfront: Number(eventResource.base_rate_inr || 0) > 0,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        booking?: { id?: string; booking_code?: string };
        paymentIntent?: PaymentIntentRecord;
        checkinOtp?: string;
        error?: string;
      };

      if (!res.ok) {
        setFormError(json.error || 'Could not reserve event pass. Please try again.');
        return;
      }

      if (json.paymentIntent) {
        setPaymentSubtitle(
          `${formatShortIstDate(targetYmd)} · ${partyOrSeatCount} × ${tierLabel}`
        );
        setPaymentIntent(json.paymentIntent);
        return;
      }

      const realCode = json.booking?.booking_code || 'CONFIRMED';
      setConfirmation({
        code: realCode,
        title: item.title,
        whenLabel: `${formatShortIstDate(targetYmd)} · ${formatHour12Short(startH)}`,
        detailLine: `${partyOrSeatCount} × ${tierLabel} · ${guestName.trim()}${
          json.checkinOtp ? ` · Gate OTP: ${json.checkinOtp}` : ''
        }`,
        crossVerticalHref: '/bookings?tab=my_tickets',
        crossVerticalLabel: 'View Event Pass QR',
      });
      onBooked?.();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to reserve event pass right now.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const isCallEnquiryFallback =
    !item.entitled &&
    (item.kind === 'turf' || item.kind === 'hall' || item.kind === 'stay');

  // Derived preview summary values for Slot + Recurring Sheet
  const previewSummary = previewData?.summary ?? null;
  const previewOccurrences = previewData?.occurrences ?? [];
  const firstConflictOcc = previewOccurrences.find((o) => o.status !== 'available');
  const conflictCount =
    (previewSummary?.conflict_count ?? 0) + (previewSummary?.off_day_count ?? 0);
  const availableCount = previewSummary?.available_count ?? 0;
  const finalTotalInr = previewSummary?.final_total_inr ?? 0;
  const baseTotalInr = previewSummary?.base_total_inr ?? 0;
  const passDiscountInr = previewSummary?.pass_discount_inr ?? 0;
  const advancePct =
    activeResource && activeResource.advance_percent > 0 && activeResource.advance_percent < 100
      ? activeResource.advance_percent
      : 100;
  const payNowEstimate =
    payMode === 'deposit' && advancePct < 100
      ? Math.round((finalTotalInr * advancePct) / 100)
      : Math.round(finalTotalInr);

  const passRules = activeResource?.recurrence_pass_rules ?? null;

  return createPortal(
    <>
      <AnimatePresence>
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="direct-booking-sheet-title"
          className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden overscroll-none"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs touch-none"
          />

          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 flex w-full max-w-lg max-h-[90dvh] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl"
          >
            {/* Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--ps-border)] px-4 py-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                    {item.kind === 'table' && (
                      <UtensilsCrossed className="h-3 w-3" aria-hidden="true" />
                    )}
                    {item.kind === 'vehicle' && (
                      <Car className="h-3 w-3" aria-hidden="true" />
                    )}
                    {item.kind === 'event' && (
                      <Ticket className="h-3 w-3" aria-hidden="true" />
                    )}
                    {isCallEnquiryFallback && (
                      <Phone className="h-3 w-3" aria-hidden="true" />
                    )}
                    {isSlotRecurringSheet && hasNumberedSeats && (
                      <Armchair className="h-3 w-3" aria-hidden="true" />
                    )}
                    {item.categoryPill}
                  </span>
                  {isSlotRecurringSheet && passRules?.monthly_pass_inr && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                      <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                      Monthly Pass ₹{Math.round(passRules.monthly_pass_inr).toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
                <h2
                  id="direct-booking-sheet-title"
                  className="mt-1 truncate text-base font-black text-[var(--ps-text)]"
                >
                  {item.title}
                </h2>
                <p className="flex items-center gap-1 truncate text-xs text-[var(--ps-text-muted)]">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {item.locality} · {formatShortIstDate(isSlotRecurringSheet ? bookingDateYmd : request.dateYmd)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close booking sheet"
                className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
              {confirmation ? (
                <div className="space-y-4 py-2 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      Booking Confirmed
                    </p>
                    <h3 className="text-lg font-black text-[var(--ps-text)]">
                      {confirmation.title}
                    </h3>
                    <p className="text-xs font-semibold text-[var(--ps-text-muted)]">
                      {confirmation.whenLabel} · {confirmation.detailLine}
                    </p>
                  </div>
                  <div className="mx-auto inline-flex items-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-4 py-2 text-xs font-black tracking-widest text-[var(--ps-text)]">
                    <QrCode className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
                    {confirmation.code}
                  </div>
                  <div className="flex flex-col gap-2 pt-2">
                    <Link
                      href="/activity"
                      onClick={onClose}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95"
                    >
                      <QrCode className="h-4 w-4" aria-hidden="true" />
                      View Pass QR in Activity
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    {confirmation.crossVerticalHref && confirmation.crossVerticalLabel && (
                      <Link
                        href={confirmation.crossVerticalHref}
                        onClick={onClose}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                      >
                        <Navigation className="h-3.5 w-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
                        {confirmation.crossVerticalLabel}
                      </Link>
                    )}
                  </div>
                </div>
              ) : isSlotRecurringSheet && activeResource ? (
                <div className="space-y-4">
                  {formError && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {/* Resource Switcher + Start Date Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {activeResources.length >= 2 ? (
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        {activeResources.map((res) => {
                          const isAct = res.id === activeResource.id;
                          return (
                            <button
                              key={res.id}
                              type="button"
                              onClick={() => {
                                setSelectedResourceId(res.id);
                                setSelectedSeatLabel(null);
                              }}
                              className={`min-h-[38px] shrink-0 rounded-xl border px-3 text-xs font-extrabold transition cursor-pointer ${
                                isAct
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-text)]/35'
                              }`}
                            >
                              {res.name}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-extrabold text-[var(--ps-text)]">
                          {activeResource.name}
                        </p>
                        <p className="text-[11px] font-medium text-[var(--ps-text-muted)]">
                          {activeResource.total_units > 1 && !hasNumberedSeats
                            ? `${activeResource.total_units} shared seats/units`
                            : hasNumberedSeats
                            ? `${parsedDeskSeats.seats.length} numbered desks`
                            : `₹${Math.round(activeResource.base_rate_inr).toLocaleString('en-IN')}/hr base`}
                        </p>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setDatePickerTarget('start')}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-xs font-extrabold text-[var(--ps-text)] transition hover:border-[var(--ps-accent)] cursor-pointer"
                    >
                      <CalendarDays className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
                      <span>{formatShortIstDate(bookingDateYmd)}</span>
                    </button>
                  </div>

                  {/* Multi-Slot Hold-to-Drag / Tap Selector */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Time Slots
                      </label>
                      {selectedSlotHours.length > 0 && (
                        <span className="text-[11px] font-extrabold text-[var(--ps-text)]">
                          {formatSlotHoursSummary(selectedSlotHours)} · {selectedSlotHours.length}h
                        </span>
                      )}
                    </div>

                    {slotPickerCells.length > 0 ? (
                      <SlotRangePicker
                        cells={slotPickerCells}
                        selectedHours={selectedSlotHours}
                        onChangeHours={(hrs) => {
                          setFormError(null);
                          setSelectedSlotHours(hrs);
                        }}
                        totalUnits={activeResource.total_units}
                        hasNumberedSeats={hasNumberedSeats}
                        showFloatingBar={false}
                        showHint
                        layout="grid"
                      />
                    ) : (
                      <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 p-3 text-xs font-semibold text-[var(--ps-text-muted)]">
                        No operational slots available on {formatShortIstDate(bookingDateYmd)}. Tap the date pill above to pick another day.
                      </div>
                    )}
                  </div>

                  {/* Numbered Desk / Seat Map (when seat_matrix_json is configured) */}
                  {hasNumberedSeats && (
                    <div className="space-y-2 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Armchair className="h-4 w-4 text-[var(--ps-accent)]" aria-hidden="true" />
                          <span className="text-xs font-extrabold text-[var(--ps-text)]">
                            Choose Desk / Seat
                          </span>
                        </div>
                        <span className="text-[11px] font-bold text-[var(--ps-text-muted)]">
                          {selectedSeatLabel
                            ? `Selected: ${selectedSeatLabel}`
                            : `${Math.max(0, parsedDeskSeats.seats.length - takenSeatsLowerSet.size)} open`}
                        </span>
                      </div>

                      <div className="space-y-1.5 overflow-x-auto overscroll-contain pb-0.5">
                        {parsedDeskSeats.rows.map((row, rIdx) => (
                          <div
                            key={`desk-row-${rIdx}`}
                            className="flex items-center gap-1.5"
                          >
                            {row.map((cell) => {
                              if (cell.isGap) {
                                return (
                                  <div
                                    key={cell.key}
                                    aria-hidden="true"
                                    className="h-10 w-4 shrink-0"
                                  />
                                );
                              }
                              const isTaken =
                                cell.isDisabled ||
                                takenSeatsLowerSet.has(cell.label.toLowerCase());
                              const isPicked =
                                selectedSeatLabel?.toLowerCase() ===
                                cell.label.toLowerCase();
                              return (
                                <button
                                  key={cell.key}
                                  type="button"
                                  disabled={isTaken}
                                  onClick={() => {
                                    setFormError(null);
                                    setSelectedSeatLabel(isPicked ? null : cell.label);
                                  }}
                                  className={`flex min-h-[42px] min-w-[64px] flex-1 flex-col items-center justify-center rounded-xl border px-2 py-1 text-center transition ${
                                    isTaken
                                      ? 'cursor-not-allowed border-[var(--ps-border)]/40 bg-[var(--ps-surface-alt)]/45 text-[var(--ps-text-muted)]/50 line-through'
                                      : isPicked
                                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs cursor-pointer'
                                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer'
                                  }`}
                                >
                                  <span className="text-[11px] font-extrabold leading-tight">
                                    {cell.label}
                                  </span>
                                  {cell.zone && (
                                    <span
                                      className={`text-[9px] font-semibold leading-none ${
                                        isPicked ? 'opacity-85' : 'text-[var(--ps-text-muted)]'
                                      }`}
                                    >
                                      {cell.zone}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Collapsible Repeat Builder */}
                  {supportsRecurrence && (
                    <div className="overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                      <button
                        type="button"
                        onClick={() => setRepeatExpanded((prev) => !prev)}
                        aria-expanded={repeatExpanded}
                        className="flex min-h-[46px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-[var(--ps-surface-alt)]/50 cursor-pointer"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Repeat className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" aria-hidden="true" />
                          <div className="min-w-0">
                            <span className="block text-xs font-extrabold text-[var(--ps-text)]">
                              Repeat Schedule
                            </span>
                            <span className="block truncate text-[11px] font-semibold text-[var(--ps-text-muted)]">
                              {frequency === 'once'
                                ? 'One-time slot · Tap to book Weekly or Monthly pass'
                                : frequency === 'weekly'
                                ? `Weekly · ${selectedWeekdays.length} day${selectedWeekdays.length === 1 ? '' : 's'}/wk`
                                : frequency === 'monthly'
                                ? `Monthly Pass · ${monthlyMonths} mo (${monthlyPreset === 'every_day' ? 'Every Day' : monthlyPreset === 'mon_sat' ? 'Mon–Sat' : monthlyPreset === 'mon_fri' ? 'Mon–Fri' : 'Custom'})`
                                : frequency === 'daily'
                                ? `Daily · ${dailyDays} days`
                                : `Custom until ${formatShortIstDate(customEndDate)}`}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {passRules?.weekly_discount_pct && frequency === 'once' && (
                            <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--ps-text)]">
                              -{passRules.weekly_discount_pct}%
                            </span>
                          )}
                          {repeatExpanded ? (
                            <ChevronUp className="h-4 w-4 text-[var(--ps-text-muted)]" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-[var(--ps-text-muted)]" aria-hidden="true" />
                          )}
                        </div>
                      </button>

                      <AnimatePresence initial={false}>
                        {repeatExpanded && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.16 }}
                            className="overflow-hidden border-t border-[var(--ps-border)]"
                          >
                            <div className="space-y-3 p-3.5">
                              {/* Frequency Segmented Control */}
                              <div className="grid grid-cols-5 gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-1">
                                {REPEAT_FREQ_TABS.map((tab) => {
                                  const act = frequency === tab.id;
                                  return (
                                    <button
                                      key={tab.id}
                                      type="button"
                                      onClick={() => {
                                        setFrequency(tab.id);
                                        if (tab.id === 'weekly' && selectedWeekdays.length === 0) {
                                          setSelectedWeekdays([getIstDayOfWeek(bookingDateYmd)]);
                                        }
                                      }}
                                      className={`min-h-[36px] rounded-lg px-1 text-[11px] font-extrabold transition cursor-pointer ${
                                        act
                                          ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-xs'
                                          : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                                      }`}
                                    >
                                      {tab.label}
                                    </button>
                                  );
                                })}
                              </div>

                              {/* DAILY controls */}
                              {frequency === 'daily' && (
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2">
                                  <div>
                                    <p className="text-xs font-extrabold text-[var(--ps-text)]">
                                      Number of Days
                                    </p>
                                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                                      2 to 30 consecutive days
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setDailyDays((d) => Math.max(2, d - 1))}
                                      aria-label="Decrease days"
                                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] cursor-pointer"
                                    >
                                      <Minus className="h-3.5 w-3.5" />
                                    </button>
                                    <span className="w-8 text-center text-sm font-black text-[var(--ps-text)]">
                                      {dailyDays}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setDailyDays((d) => Math.min(30, d + 1))}
                                      aria-label="Increase days"
                                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] cursor-pointer"
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* WEEKLY controls */}
                              {frequency === 'weekly' && (
                                <div className="space-y-2.5">
                                  <div className="space-y-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                      Repeat On
                                    </span>
                                    <div className="grid grid-cols-7 gap-1">
                                      {WEEKDAY_CHIPS.map((wd) => {
                                        const act = selectedWeekdays.includes(wd.dow);
                                        return (
                                          <button
                                            key={wd.dow}
                                            type="button"
                                            aria-pressed={act}
                                            aria-label={wd.full}
                                            onClick={() => toggleWeekday(wd.dow)}
                                            className={`min-h-[40px] rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                                              act
                                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                                            }`}
                                          >
                                            {wd.short}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  <div className="space-y-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                      Duration
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {[2, 4, 8].map((wks) => {
                                        const act = !useWeeklyCustomEnd && weeklyWeeks === wks;
                                        return (
                                          <button
                                            key={wks}
                                            type="button"
                                            onClick={() => {
                                              setUseWeeklyCustomEnd(false);
                                              setWeeklyWeeks(wks);
                                            }}
                                            className={`min-h-[38px] rounded-xl border px-3 text-xs font-extrabold transition cursor-pointer ${
                                              act
                                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                            }`}
                                          >
                                            {wks} wks
                                          </button>
                                        );
                                      })}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setUseWeeklyCustomEnd(true);
                                          setDatePickerTarget('end');
                                        }}
                                        className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-3 text-xs font-extrabold transition cursor-pointer ${
                                          useWeeklyCustomEnd
                                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                            : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                        }`}
                                      >
                                        <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                                        {useWeeklyCustomEnd
                                          ? `Until ${formatShortIstDate(customEndDate)}`
                                          : 'End Date'}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* MONTHLY controls */}
                              {frequency === 'monthly' && (
                                <div className="space-y-2.5">
                                  <div className="space-y-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                      Days Included
                                    </span>
                                    <div className="flex flex-wrap gap-1.5">
                                      {(
                                        [
                                          { id: 'every_day', label: 'Every Day' },
                                          { id: 'mon_sat', label: 'Mon–Sat' },
                                          { id: 'mon_fri', label: 'Mon–Fri' },
                                          { id: 'custom', label: 'Custom' },
                                        ] as const
                                      ).map((p) => {
                                        const act = monthlyPreset === p.id;
                                        return (
                                          <button
                                            key={p.id}
                                            type="button"
                                            onClick={() => setMonthlyPreset(p.id)}
                                            className={`min-h-[38px] rounded-xl border px-3 text-xs font-extrabold transition cursor-pointer ${
                                              act
                                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                            }`}
                                          >
                                            {p.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  {monthlyPreset === 'custom' && (
                                    <div className="grid grid-cols-7 gap-1">
                                      {WEEKDAY_CHIPS.map((wd) => {
                                        const act = selectedWeekdays.includes(wd.dow);
                                        return (
                                          <button
                                            key={wd.dow}
                                            type="button"
                                            aria-pressed={act}
                                            aria-label={wd.full}
                                            onClick={() => toggleWeekday(wd.dow)}
                                            className={`min-h-[40px] rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                                              act
                                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                            }`}
                                          >
                                            {wd.short}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}

                                  <div className="space-y-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                      Pass Duration
                                    </span>
                                    <div className="grid grid-cols-3 gap-1.5">
                                      {[
                                        { m: 1, label: '1 Month (30d)' },
                                        { m: 2, label: '2 Months' },
                                        { m: 3, label: '3 Months' },
                                      ].map((opt) => {
                                        const act = monthlyMonths === opt.m;
                                        return (
                                          <button
                                            key={opt.m}
                                            type="button"
                                            onClick={() => setMonthlyMonths(opt.m)}
                                            className={`min-h-[40px] rounded-xl border px-2 text-xs font-extrabold transition cursor-pointer ${
                                              act
                                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                            }`}
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* CUSTOM controls */}
                              {frequency === 'custom' && (
                                <div className="space-y-2.5">
                                  <div className="space-y-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                                      Select Weekdays
                                    </span>
                                    <div className="grid grid-cols-7 gap-1">
                                      {WEEKDAY_CHIPS.map((wd) => {
                                        const act = selectedWeekdays.includes(wd.dow);
                                        return (
                                          <button
                                            key={wd.dow}
                                            type="button"
                                            aria-pressed={act}
                                            aria-label={wd.full}
                                            onClick={() => toggleWeekday(wd.dow)}
                                            className={`min-h-[40px] rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                                              act
                                                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                            }`}
                                          >
                                            {wd.short}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setDatePickerTarget('end')}
                                    className="flex min-h-[42px] w-full items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-extrabold text-[var(--ps-text)] cursor-pointer"
                                  >
                                    <span className="inline-flex items-center gap-1.5">
                                      <CalendarDays className="h-3.5 w-3.5 opacity-75" />
                                      End Date
                                    </span>
                                    <span>{formatShortIstDate(customEndDate)}</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Live Server Conflict & Pricing Summary Card */}
                  {selectedSlotHours.length > 0 && (
                    <div className="space-y-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/65 p-3.5">
                      {isLoadingPreview ? (
                        <div className="flex items-center gap-2 text-xs font-bold text-[var(--ps-text-muted)]">
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Checking live availability &amp; pricing...</span>
                        </div>
                      ) : previewError ? (
                        <div className="flex items-start gap-2 text-xs font-semibold text-rose-600 dark:text-rose-300">
                          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{previewError}</span>
                        </div>
                      ) : previewSummary ? (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-black text-[var(--ps-text)]">
                                {formatSeriesHeading(
                                  frequency,
                                  selectedWeekdays,
                                  monthlyPreset,
                                  availableCount,
                                  previewSummary.total_requested,
                                  bookingDateYmd
                                )}{' '}
                                · {formatSlotHoursSummary(selectedSlotHours)}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                                  <Check className="h-3 w-3" aria-hidden="true" />
                                  {availableCount} open
                                </span>
                                {conflictCount > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-amber-800 dark:text-amber-300">
                                    {conflictCount} conflict
                                    {firstConflictOcc
                                      ? ` (${formatShortIstDate(firstConflictOcc.date)})`
                                      : ''}
                                  </span>
                                )}
                                {selectedSeatLabel && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface)] px-1.5 py-0.5 text-[var(--ps-text)]">
                                    Seat {selectedSeatLabel}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="shrink-0 text-right">
                              <div className="text-base font-black text-[var(--ps-text)]">
                                ₹{Math.round(finalTotalInr).toLocaleString('en-IN')}
                              </div>
                              {passDiscountInr > 0 && (
                                <div className="text-[10px] font-bold text-[var(--ps-text-muted)] line-through">
                                  ₹{Math.round(baseTotalInr).toLocaleString('en-IN')}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Pass / Bundle Savings Pill */}
                          {passDiscountInr > 0 && (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-300">
                              <span className="inline-flex items-center gap-1.5">
                                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                                {previewSummary.pricing_mode === 'monthly_pass'
                                  ? `Monthly Pass · ₹${Math.round(passRules?.monthly_pass_inr || finalTotalInr).toLocaleString('en-IN')}/mo`
                                  : `Weekly Discount Applied`}
                              </span>
                              <span>
                                Save ₹{Math.round(passDiscountInr).toLocaleString('en-IN')}
                              </span>
                            </div>
                          )}

                          {/* 1-Tap Skip Conflicting Dates Toggle */}
                          {conflictCount > 0 && availableCount > 0 && (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={skipConflicts}
                              onClick={() => setSkipConflicts((prev) => !prev)}
                              className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                                skipConflicts
                                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)]/10 text-[var(--ps-text)]'
                                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                              }`}
                            >
                              <span>Skip conflicting dates (Book {availableCount})</span>
                              <span
                                className={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition ${
                                  skipConflicts
                                    ? 'bg-[var(--ps-accent)] justify-end'
                                    : 'bg-[var(--ps-border)] justify-start'
                                }`}
                              >
                                <span className="h-4 w-4 rounded-full bg-[var(--ps-surface)] shadow-xs" />
                              </span>
                            </button>
                          )}

                          {/* Expandable Mini-Date Chips (for multi-date schedules) */}
                          {previewOccurrences.length > 1 && (
                            <div className="pt-0.5">
                              <button
                                type="button"
                                onClick={() => setShowDateChips((v) => !v)}
                                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[var(--ps-text)] underline underline-offset-2 cursor-pointer"
                              >
                                {showDateChips
                                  ? 'Hide date breakdown'
                                  : `View all ${previewOccurrences.length} dates`}
                              </button>
                              {showDateChips && (
                                <div className="mt-2 flex flex-wrap gap-1.5 max-h-36 overflow-y-auto overscroll-contain">
                                  {previewOccurrences.map((occ) => {
                                    const ok = occ.status === 'available';
                                    return (
                                      <span
                                        key={occ.date}
                                        title={occ.reason || (ok ? 'Open' : occ.status)}
                                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-extrabold ${
                                          ok
                                            ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                                            : 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300 line-through opacity-80'
                                        }`}
                                      >
                                        <span>{formatShortIstDate(occ.date)}</span>
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Advance Deposit vs Full Payment Switch */}
                          {advancePct < 100 && finalTotalInr > 0 && (
                            <div className="grid grid-cols-2 gap-1.5 pt-1">
                              <button
                                type="button"
                                onClick={() => setPayMode('deposit')}
                                className={`min-h-[38px] rounded-xl border px-2 text-[11px] font-extrabold transition cursor-pointer ${
                                  payMode === 'deposit'
                                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                }`}
                              >
                                Pay {advancePct}% Advance (₹{Math.round((finalTotalInr * advancePct) / 100).toLocaleString('en-IN')})
                              </button>
                              <button
                                type="button"
                                onClick={() => setPayMode('full')}
                                className={`min-h-[38px] rounded-xl border px-2 text-[11px] font-extrabold transition cursor-pointer ${
                                  payMode === 'full'
                                    ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                                }`}
                              >
                                Pay Full (₹{Math.round(finalTotalInr).toLocaleString('en-IN')})
                              </button>
                            </div>
                          )}
                        </>
                      ) : null}
                    </div>
                  )}

                  {/* Guest Details & Optional Promo/Notes */}
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Booking Name *
                      </label>
                      <input
                        type="text"
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Your full name"
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                    <PhoneInput
                      label="Contact Phone"
                      value={guestPhone}
                      onChange={setGuestPhone}
                    />
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          <Tag className="h-3 w-3" aria-hidden="true" />
                          Promo Code
                        </label>
                        <input
                          type="text"
                          value={promoCode}
                          onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                          placeholder="Optional code"
                          className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-bold uppercase text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                          Note (Optional)
                        </label>
                        <input
                          type="text"
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="Team name, exam prep..."
                          className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Primary Confirm CTA */}
                  <button
                    type="button"
                    disabled={
                      isSubmitting ||
                      isLoadingPreview ||
                      selectedSlotHours.length === 0 ||
                      (hasNumberedSeats && !selectedSeatLabel) ||
                      (previewSummary !== null && availableCount === 0)
                    }
                    onClick={handleSubmitRecurringSlot}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95 disabled:opacity-55 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    )}
                    {isSubmitting
                      ? 'Confirming Booking...'
                      : hasNumberedSeats && !selectedSeatLabel
                      ? 'Select a Desk / Seat to Continue'
                      : payNowEstimate > 0
                      ? `Confirm & Pay ₹${payNowEstimate.toLocaleString('en-IN')}`
                      : `Confirm ${availableCount > 1 ? `${availableCount} Dates` : 'Slot Booking'}`}
                  </button>
                </div>
              ) : isCallEnquiryFallback ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/70 p-3.5 text-xs text-[var(--ps-text-muted)] space-y-1">
                    <p className="font-extrabold text-[var(--ps-text)]">
                      Direct Partner Enquiry
                    </p>
                    <p>
                      Online instant slot checkout is not enabled for this venue yet. Call or message the partner directly to confirm your slot.
                    </p>
                  </div>

                  <div className="flex flex-col gap-2">
                    {item.phone && (
                      <a
                        href={`tel:${item.phone}`}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)]"
                      >
                        <Phone className="h-4 w-4" aria-hidden="true" />
                        Call {item.phone}
                      </a>
                    )}
                    {item.phone && (
                      <a
                        href={buildWhatsAppUrl(
                          item.phone,
                          `Hi, I saw ${item.title} on DD oodle and would like to book for ${formatShortIstDate(request.dateYmd)}.`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-4 text-xs font-extrabold text-emerald-800 dark:text-emerald-300"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        WhatsApp Enquiry
                      </a>
                    )}
                    <Link
                      href={item.primaryHref}
                      onClick={onClose}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
                    >
                      Open Full Listing Page
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ) : item.kind === 'table' ? (
                <div className="space-y-3.5">
                  {formError && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {/* Party Size Stepper */}
                  <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5">
                    <div>
                      <p className="text-xs font-extrabold text-[var(--ps-text)]">
                        Party Size
                      </p>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        Free instant table hold
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPartyOrSeatCount((c) => Math.max(1, c - 1))}
                        aria-label="Decrease guests"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] cursor-pointer"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="w-8 text-center text-sm font-black text-[var(--ps-text)]">
                        {partyOrSeatCount}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPartyOrSeatCount((c) => Math.min(16, c + 1))}
                        aria-label="Increase guests"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] cursor-pointer"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Time Slot Pills (30-min intervals) */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Select Dining Time
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {TABLE_SLOTS.map((slot) => {
                        const active =
                          selectedHour === slot.hour && selectedMinute === slot.minute;
                        return (
                          <button
                            key={`${slot.hour}:${slot.minute}`}
                            type="button"
                            onClick={() => {
                              setSelectedHour(slot.hour);
                              setSelectedMinute(slot.minute);
                            }}
                            className={`min-h-[44px] rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                            }`}
                          >
                            {formatHour12Full(slot.hour, slot.minute)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Seating Preference Chips */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Seating Preference
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {SEATING_PREFERENCE_CHIPS.map((pref) => {
                        const active = seatingPref === pref;
                        return (
                          <button
                            key={pref}
                            type="button"
                            onClick={() =>
                              setSeatingPref((cur) => (cur === pref ? '' : pref))
                            }
                            className={`min-h-[38px] rounded-xl border px-3 text-xs font-bold transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                            }`}
                          >
                            {pref}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Guest Name & Phone */}
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Guest Name *
                      </label>
                      <input
                        type="text"
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Your full name"
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                    <PhoneInput
                      label="Contact Phone"
                      value={guestPhone}
                      onChange={setGuestPhone}
                    />
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Special Request (Optional)
                      </label>
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Window table, baby chair, birthday..."
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleSubmitTable}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
                    )}
                    {isSubmitting
                      ? 'Confirming Table...'
                      : `Confirm Table for ${partyOrSeatCount} · ${formatHour12Full(selectedHour, selectedMinute)}`}
                  </button>
                </div>
              ) : item.kind === 'vehicle' ? (
                <div className="space-y-3.5">
                  {formError && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <CustomSelectModal
                      label="Departure / Pickup Hour"
                      value={String(selectedHour)}
                      onChange={(v) => setSelectedHour(Number(v) || 8)}
                      options={hourSelectOptions}
                    />
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-[var(--ps-text)]">
                        Seats / Qty
                      </label>
                      <div className="flex h-11 items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2">
                        <button
                          type="button"
                          onClick={() => setPartyOrSeatCount((c) => Math.max(1, c - 1))}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--ps-surface-alt)] text-[var(--ps-text)] cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span className="text-sm font-black text-[var(--ps-text)]">
                          {partyOrSeatCount}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPartyOrSeatCount((c) => Math.min(12, c + 1))}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--ps-surface-alt)] text-[var(--ps-text)] cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Pickup Point *
                      </label>
                      <input
                        type="text"
                        value={pickupLoc}
                        onChange={(e) => setPickupLoc(e.target.value)}
                        placeholder="e.g. Lamka Stand / New Lamka"
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Drop-off / Destination
                      </label>
                      <input
                        type="text"
                        value={dropoffLoc}
                        onChange={(e) => setDropoffLoc(e.target.value)}
                        placeholder={item.routeLine || 'Destination landmark'}
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Driver Note (Optional)
                      </label>
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Luggage count, landmark..."
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/60 px-3.5 py-2.5 text-xs">
                    <span className="font-semibold text-[var(--ps-text-muted)]">
                      Estimated Fare
                    </span>
                    <span className="font-black text-[var(--ps-text)]">
                      {item.priceLabel}
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleSubmitVehicle}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Car className="h-4 w-4" aria-hidden="true" />
                    )}
                    {isSubmitting ? 'Creating Booking...' : 'Proceed to Booking'}
                  </button>
                </div>
              ) : (
                /* Event RSVP / Pass Selector */
                <div className="space-y-3.5">
                  {formError && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]/70 p-3 text-xs text-[var(--ps-text-muted)] space-y-1">
                    <div className="flex items-center gap-1.5 font-extrabold text-[var(--ps-text)]">
                      <CalendarDays className="h-3.5 w-3.5 text-[var(--ps-accent)]" aria-hidden="true" />
                      <span>{item.scheduleLine}</span>
                    </div>
                    {item.routeLine && <p>{item.routeLine}</p>}
                  </div>

                  {/* Ticket Tier Selector */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                      Select Ticket Tier
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {EVENT_TICKET_TIERS.map((tier) => {
                        const active = eventTier === tier.id;
                        return (
                          <button
                            key={tier.id}
                            type="button"
                            onClick={() => setEventTier(tier.id)}
                            className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--ps-accent)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                            }`}
                          >
                            <span className="text-[11px] font-extrabold leading-tight">
                              {tier.label}
                            </span>
                            <span
                              className={`text-[9px] font-semibold leading-tight ${
                                active
                                  ? 'text-[var(--btn-primary-fg)]/80'
                                  : 'text-[var(--ps-text-muted)]'
                              }`}
                            >
                              {tier.subtitle}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 py-2.5">
                    <div>
                      <p className="text-xs font-extrabold text-[var(--ps-text)]">
                        RSVP Passes
                      </p>
                      <p className="text-[11px] text-[var(--ps-text-muted)]">
                        {item.priceLabel}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPartyOrSeatCount((c) => Math.max(1, c - 1))}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] cursor-pointer"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="w-8 text-center text-sm font-black text-[var(--ps-text)]">
                        {partyOrSeatCount}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPartyOrSeatCount((c) => Math.min(10, c + 1))}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] cursor-pointer"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                        Attendee Name *
                      </label>
                      <input
                        type="text"
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Full name on pass"
                        className="h-11 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-sm text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus:outline-none"
                      />
                    </div>
                    <PhoneInput
                      label="Contact Phone"
                      value={guestPhone}
                      onChange={setGuestPhone}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSubmitEventRsvp}
                      className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)] hover:opacity-95 cursor-pointer"
                    >
                      <Clock className="h-4 w-4" aria-hidden="true" />
                      Confirm {partyOrSeatCount} RSVP Pass{partyOrSeatCount === 1 ? '' : 'es'}
                    </button>
                    <Link
                      href="/bulletin"
                      onClick={onClose}
                      className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)]"
                    >
                      Bulletin
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </div>
      </AnimatePresence>

      {/* Nested Custom Date Picker for Start Date / Recurrence End Date */}
      <BookingsDatePickerModal
        open={datePickerTarget !== null}
        mode="single"
        zIndexClass="z-[115]"
        selectedDate={datePickerTarget === 'end' ? customEndDate : bookingDateYmd}
        title={
          datePickerTarget === 'end'
            ? 'Select Repeat End Date'
            : 'Select Booking Date'
        }
        onClose={() => setDatePickerTarget(null)}
        onSelectDate={(ymd) => {
          if (datePickerTarget === 'end') {
            setCustomEndDate(ymd >= bookingDateYmd ? ymd : bookingDateYmd);
          } else {
            setBookingDateYmd(ymd);
            setSelectedWeekdays([getIstDayOfWeek(ymd)]);
            if (customEndDate < ymd) {
              setCustomEndDate(addDaysToYmd(ymd, 28));
            }
          }
          setDatePickerTarget(null);
        }}
      />

      {/* Stacked UniversalPaymentModal when slot/recurring or vehicle intent requires payment */}
      {paymentIntent && (
        <UniversalPaymentModal
          intent={paymentIntent}
          title={`Pay for ${item.title}`}
          subtitle={
            paymentSubtitle ||
            `${formatShortIstDate(request.dateYmd)} · ${formatHour12Short(selectedHour)}`
          }
          onSubmitted={() => {
            const refCode = paymentIntent.reference_id
              ? paymentIntent.reference_id.slice(0, 8).toUpperCase()
              : 'PAID';
            setPaymentIntent(null);
            setConfirmation({
              code: refCode,
              title: item.title,
              whenLabel:
                paymentSubtitle ||
                `${formatShortIstDate(request.dateYmd)} · ${formatHour12Short(selectedHour)}`,
              detailLine: 'Payment submitted — check pass & OTP in Activity',
              crossVerticalHref: item.pickNDropHref || '/bookings?tab=stays',
              crossVerticalLabel: item.pickNDropHref
                ? 'Book Pick N Drop Ride'
                : 'Book a Stay Nearby',
            });
            onBooked?.();
          }}
          onClose={() => setPaymentIntent(null)}
        />
      )}
    </>,
    document.body
  );
}

export default DirectBookingSheet;
