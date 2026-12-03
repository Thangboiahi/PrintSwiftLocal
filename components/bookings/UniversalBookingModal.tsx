'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  BedDouble,
  Bus,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  KeyRound,
  Layers,
  Loader2,
  MapPin,
  Minus,
  Phone,
  Plus,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { CustomDateTimeInput } from '@/components/ui/CustomDateTimeInput';
import {
  CustomSelectModal,
  type CustomSelectOption,
} from '@/components/ui/CustomSelectModal';
import { PhoneInput, isValidCountryPhone } from '@/components/ui/PhoneInput';
import { toast } from '@/components/ui/ToastProvider';
import { UniversalPaymentModal } from '@/components/payments/UniversalPaymentModal';
import { BusSeatBookingModal } from '@/components/verticals/bookings/BusSeatBookingModal';
import {
  addDaysToYmd,
  diffYmdDays,
  formatBookingInr,
  getBookingUnitShortLabel,
  getTodayIstYmd,
  type ApiAvailabilityResponse,
  type ApiSlotAvailability,
} from '@/lib/bookings/client-helpers';
import type {
  BusRouteRecord,
  BusScheduleRecord,
  ListingBookingMode,
} from '@/lib/bookings/bus-types';
import type {
  ListingBookingResource,
  ListingHotelProfile,
  ResourceBooking,
  ResourceVertical,
} from '@/lib/bookings/types';
import type { PaymentIntentRecord } from '@/lib/payments/types';
import { useAuth } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';

export interface UniversalBookingModalProps {
  isOpen?: boolean;
  open?: boolean;
  onClose: () => void;
  listingId?: string | null;
  initialMode?: ListingBookingMode | string | null;
  initialScheduleId?: string | null;
  initialResourceId?: string | null;
  listingTitle?: string | null;
  listingVertical?: string | null;
  hubId?: string | null;
  initialSchedule?: BusScheduleRecord | null;
  onBooked?: () => void;
}

export function UniversalBookingModal({
  isOpen,
  open,
  onClose,
  listingId,
  initialMode,
  initialScheduleId,
  initialResourceId,
  listingTitle,
  listingVertical,
  hubId,
  initialSchedule,
  onBooked,
}: UniversalBookingModalProps) {
  const isHydrated = useHydrated();
  const effectiveOpen = Boolean(isOpen ?? open);
  useModalLock(effectiveOpen, onClose);

  const { user, fullName } = useAuth();
  const todayYmd = useMemo(() => getTodayIstYmd(), []);

  // Listing metadata state
  const [resolvedListingTitle, setResolvedListingTitle] = useState<string>(
    listingTitle || 'Booking Service'
  );
  const [resolvedLocality, setResolvedLocality] = useState<string>('Lamka');
  const [resolvedPhone, setResolvedPhone] = useState<string>('');
  const [resolvedMode, setResolvedMode] = useState<ListingBookingMode>(() => {
    if (
      initialMode &&
      [
        'slot_hourly',
        'day_hall',
        'nightly_stay',
        'per_seat_matrix',
        'per_person',
        'appointment_slot',
      ].includes(initialMode)
    ) {
      return initialMode as ListingBookingMode;
    }
    if (listingVertical === 'hotel_stay') return 'nightly_stay';
    return 'slot_hourly';
  });

  // Resources state (for venue/turf/stay)
  const [resources, setResources] = useState<ListingBookingResource[]>([]);
  const [selectedResourceId, setSelectedResourceId] = useState<string>(
    initialResourceId || ''
  );
  const [hotelProfile, setHotelProfile] = useState<ListingHotelProfile | null>(
    null
  );

  // Bus routes & schedules state (for per_seat_matrix / per_person)
  const [busSchedules, setBusSchedules] = useState<BusScheduleRecord[]>([]);
  const [activeBusSchedule, setActiveBusSchedule] =
    useState<BusScheduleRecord | null>(initialSchedule || null);
  const [busModalOpen, setBusModalOpen] = useState<boolean>(false);

  // Loading & error state
  const [isLoadingMetadata, setIsLoadingMetadata] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Mode 1: Venue/Turf selection
  const [venueDate, setVenueDate] = useState<string>(todayYmd);
  const [slotRange, setSlotRange] = useState<{
    startIdx: number;
    endIdx: number;
  } | null>(null);

  // Mode 2: Hotel stay selection
  const [checkIn, setCheckIn] = useState<string>(todayYmd);
  const [checkOut, setCheckOut] = useState<string>(() =>
    addDaysToYmd(todayYmd, 1)
  );
  const [roomsCount, setRoomsCount] = useState<number>(1);
  const [guestsCount, setGuestsCount] = useState<number>(2);

  // Shared booking guest info
  const [guestName, setGuestName] = useState<string>(fullName || '');
  const [guestPhone, setGuestPhone] = useState<string>('');
  const [teamName, setTeamName] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  // Live availability for venue/stay
  const [availability, setAvailability] =
    useState<ApiAvailabilityResponse | null>(null);
  const [isLoadingAvail, setIsLoadingAvail] = useState<boolean>(false);

  // Confirmation & Payment state
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [confirmedBooking, setConfirmedBooking] =
    useState<ResourceBooking | null>(null);
  const [confirmedOtp, setConfirmedOtp] = useState<string>('');
  const [copiedOtp, setCopiedOtp] = useState<boolean>(false);
  const [paymentIntent, setPaymentIntent] =
    useState<PaymentIntentRecord | null>(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState<boolean>(false);

  // Pre-fill profile name/phone
  useEffect(() => {
    if (fullName && !guestName) setGuestName(fullName);
  }, [fullName, guestName]);

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured()) return;
    let active = true;
    supabase
      .from('profiles')
      .select('full_name, phone')
      .eq('id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        const p = data as { full_name?: string | null; phone?: string | null };
        if (p.full_name && !guestName) setGuestName(p.full_name);
        if (p.phone && !guestPhone) setGuestPhone(p.phone);
      });
    return () => {
      active = false;
    };
  }, [user?.id, guestName, guestPhone]);

  // Fetch listing data whenever listingId or effectiveOpen changes
  useEffect(() => {
    if (!effectiveOpen || !listingId || !isSupabaseConfigured()) return;
    let cancelled = false;
    setIsLoadingMetadata(true);
    setLoadError(null);

    async function loadData() {
      try {
        const [listingRes, resRes, hotelRes, routesRes] = await Promise.all([
          supabase
            .from('listings')
            .select(
              'id, title, locality, contact_phone, listing_vertical, booking_mode, booking_enabled, hub_id'
            )
            .eq('id', listingId)
            .maybeSingle(),
          supabase
            .from('listing_booking_resources')
            .select('*')
            .eq('listing_id', listingId)
            .eq('is_active', true)
            .order('sort_order', { ascending: true }),
          supabase
            .from('listing_hotel_profiles')
            .select('*')
            .eq('listing_id', listingId)
            .maybeSingle(),
          supabase
            .from('bus_routes')
            .select('*')
            .eq('listing_id', listingId)
            .eq('is_active', true),
        ]);

        if (cancelled) return;

        if (listingRes.data) {
          const l = listingRes.data as {
            title?: string;
            locality?: string;
            contact_phone?: string;
            listing_vertical?: string;
            booking_mode?: ListingBookingMode;
            hub_id?: string;
          };
          if (l.title) setResolvedListingTitle(l.title);
          if (l.locality) setResolvedLocality(l.locality);
          if (l.contact_phone) setResolvedPhone(l.contact_phone);

          if (
            l.booking_mode &&
            l.booking_mode !== 'none' &&
            [
              'slot_hourly',
              'day_hall',
              'nightly_stay',
              'per_seat_matrix',
              'per_person',
              'appointment_slot',
            ].includes(l.booking_mode)
          ) {
            setResolvedMode(l.booking_mode);
          } else if (l.listing_vertical === 'hotel_stay') {
            setResolvedMode('nightly_stay');
          }
        }

        if (Array.isArray(resRes.data) && resRes.data.length > 0) {
          const mapped = resRes.data as ListingBookingResource[];
          setResources(mapped);
          if (!selectedResourceId && mapped[0]?.id) {
            setSelectedResourceId(mapped[0].id);
          }
        }

        if (hotelRes.data) {
          setHotelProfile(hotelRes.data as ListingHotelProfile);
        }

        if (Array.isArray(routesRes.data) && routesRes.data.length > 0) {
          const routes = routesRes.data as BusRouteRecord[];
          const routeIds = routes.map((r) => r.id);
          const { data: scheds } = await supabase
            .from('bus_schedules')
            .select('*')
            .in('route_id', routeIds)
            .in('status', ['scheduled'])
            .gte('travel_date', todayYmd)
            .order('travel_date', { ascending: true })
            .order('departure_time', { ascending: true });

          if (!cancelled && Array.isArray(scheds)) {
            const routesMap = new Map<string, BusRouteRecord>(
              routes.map((r) => [r.id, r])
            );
            const enriched: BusScheduleRecord[] = (scheds as BusScheduleRecord[]).map(
              (s) => ({
                ...s,
                route: routesMap.get(s.route_id),
                seat_pricing_mode:
                  s.seat_pricing_mode ||
                  routesMap.get(s.route_id)?.seat_pricing_mode ||
                  'per_seat',
                seat_matrix_snapshot:
                  s.seat_matrix_snapshot ||
                  routesMap.get(s.route_id)?.seat_matrix_json ||
                  undefined,
              })
            );
            setBusSchedules(enriched);

            // If initialScheduleId was passed, match it; else if 1 schedule, auto-target
            if (initialScheduleId) {
              const matched = enriched.find((s) => s.id === initialScheduleId);
              if (matched) setActiveBusSchedule(matched);
            } else if (!activeBusSchedule && enriched.length === 1) {
              setActiveBusSchedule(enriched[0]);
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Could not load booking options.'
          );
        }
      } finally {
        if (!cancelled) setIsLoadingMetadata(false);
      }
    }

    void loadData();

    return () => {
      cancelled = true;
    };
  }, [
    effectiveOpen,
    listingId,
    initialScheduleId,
    selectedResourceId,
    activeBusSchedule,
    todayYmd,
  ]);

  // Selected resource object
  const selectedResource = useMemo(
    () =>
      resources.find((r) => r.id === selectedResourceId) || resources[0] || null,
    [resources, selectedResourceId]
  );

  // Fetch live slot availability when in slot_hourly / day_hall mode
  useEffect(() => {
    if (
      !effectiveOpen ||
      !listingId ||
      resolvedMode === 'per_seat_matrix' ||
      resolvedMode === 'per_person' ||
      !selectedResource
    ) {
      return;
    }

    let cancelled = false;
    setIsLoadingAvail(true);

    const params = new URLSearchParams({ listingId });
    if (resolvedMode === 'nightly_stay') {
      params.set('checkIn', checkIn);
      params.set('checkOut', checkOut);
    } else {
      params.set('resourceId', selectedResource.id);
      params.set('date', venueDate);
    }

    fetch(`/api/bookings/availability?${params.toString()}`, {
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Live availability check failed');
        return (await res.json()) as ApiAvailabilityResponse;
      })
      .then((data) => {
        if (!cancelled) {
          setAvailability(data);
          setSlotRange(null);
        }
      })
      .catch(() => {
        if (!cancelled) setAvailability(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingAvail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    effectiveOpen,
    listingId,
    resolvedMode,
    selectedResource,
    venueDate,
    checkIn,
    checkOut,
  ]);

  const liveSlots = useMemo<ApiSlotAvailability[]>(() => {
    if (!availability || !selectedResource) return [];
    const match = availability.resources.find(
      (r) => r.resourceId === selectedResource.id
    );
    return match?.slots || [];
  }, [availability, selectedResource]);

  // Slot range selection handler
  const handleSlotClick = (idx: number) => {
    const clicked = liveSlots[idx];
    if (!clicked || !clicked.isAvailable) return;

    if (!slotRange) {
      setSlotRange({ startIdx: idx, endIdx: idx });
      return;
    }

    if (slotRange.startIdx === idx && slotRange.endIdx === idx) {
      setSlotRange(null);
      return;
    }

    const lo = Math.min(slotRange.startIdx, idx);
    const hi = Math.max(slotRange.endIdx, idx);

    let allAvailable = true;
    for (let i = lo; i <= hi; i += 1) {
      if (!liveSlots[i]?.isAvailable) {
        allAvailable = false;
        break;
      }
    }

    if (allAvailable && hi - lo < 8) {
      setSlotRange({ startIdx: lo, endIdx: hi });
    } else {
      setSlotRange({ startIdx: idx, endIdx: idx });
    }
  };

  // Pricing calculation
  const calculatedQuote = useMemo(() => {
    if (!selectedResource) return null;

    if (resolvedMode === 'nightly_stay') {
      const nights = Math.max(1, diffYmdDays(checkIn, checkOut));
      const totalAmount =
        Number(selectedResource.base_rate_inr || 0) * nights * roomsCount;
      const advPct = Math.max(0, Math.min(100, selectedResource.advance_percent));
      const advanceAmount =
        advPct > 0 ? Math.round((totalAmount * advPct) / 100) : 0;
      const balanceDue = Math.max(0, totalAmount - advanceAmount);
      return {
        totalAmount,
        advanceAmount,
        balanceDue,
        advancePercent: advPct,
        label: `${nights} ${nights === 1 ? 'night' : 'nights'} · ${roomsCount} ${
          roomsCount === 1 ? 'room' : 'rooms'
        }`,
      };
    }

    if (!slotRange || liveSlots.length === 0) return null;
    let sumTotal = 0;
    for (let i = slotRange.startIdx; i <= slotRange.endIdx; i += 1) {
      sumTotal += Number(liveSlots[i]?.rateInr || selectedResource.base_rate_inr);
    }
    const count = slotRange.endIdx - slotRange.startIdx + 1;
    const advPct = Math.max(0, Math.min(100, selectedResource.advance_percent));
    const advanceAmount =
      advPct > 0 ? Math.round((sumTotal * advPct) / 100) : 0;
    const balanceDue = Math.max(0, sumTotal - advanceAmount);

    return {
      totalAmount: sumTotal,
      advanceAmount,
      balanceDue,
      advancePercent: advPct,
      label: `${count} ${count === 1 ? 'slot' : 'slots'} (${liveSlots[slotRange.startIdx]?.label.split('–')[0]?.trim()} – ${liveSlots[slotRange.endIdx]?.label.split('–')[1]?.trim()})`,
    };
  }, [
    selectedResource,
    resolvedMode,
    checkIn,
    checkOut,
    roomsCount,
    slotRange,
    liveSlots,
  ]);

  // Submit booking for venue/stay
  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setBookingError(null);

    if (!user) {
      setBookingError('Please sign in to confirm your booking.');
      return;
    }
    if (!selectedResource || !calculatedQuote) {
      setBookingError('Please select your date and time slot / room.');
      return;
    }
    if (guestName.trim().length < 2) {
      setBookingError('Please enter your full name (2+ characters).');
      return;
    }
    if (guestPhone.trim() && !isValidCountryPhone(guestPhone)) {
      setBookingError('Please enter a valid 10-digit Indian phone (+91).');
      return;
    }

    setIsSubmitting(true);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');

      let startAt: string;
      let endAt: string;

      if (resolvedMode === 'nightly_stay') {
        startAt = `${checkIn}T12:00:00+05:30`;
        endAt = `${checkOut}T11:00:00+05:30`;
      } else {
        if (!slotRange) throw new Error('Please select a time slot.');
        startAt = liveSlots[slotRange.startIdx].startAt;
        endAt = liveSlots[slotRange.endIdx].endAt;
      }

      const res = await fetch('/api/bookings/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          listingId,
          resourceId: selectedResource.id,
          startAt,
          endAt,
          unitsBooked: resolvedMode === 'nightly_stay' ? roomsCount : 1,
          guestsCount:
            resolvedMode === 'nightly_stay'
              ? guestsCount
              : selectedResource.max_guests,
          teamName: teamName.trim() || undefined,
          slotLabel: calculatedQuote.label,
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        booking?: ResourceBooking;
        paymentIntent?: PaymentIntentRecord;
        checkinOtp?: string;
        error?: string;
      };

      if (!res.ok || !json.booking) {
        throw new Error(json.error || 'Failed to reserve booking.');
      }

      const otp =
        json.checkinOtp ||
        json.booking.checkin_otp_display_for_customer ||
        '----';
      setConfirmedOtp(otp);
      setConfirmedBooking(json.booking);

      if (json.paymentIntent) {
        setPaymentIntent(json.paymentIntent);
        setPaymentModalOpen(true);
      } else {
        toast.success(`Booking Confirmed! Check-in OTP: ${otp}`);
        if (onBooked) onBooked();
      }
    } catch (err) {
      setBookingError(
        err instanceof Error ? err.message : 'Failed to create booking.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyOtp = async (otp: string) => {
    try {
      await navigator.clipboard.writeText(otp);
      setCopiedOtp(true);
      toast.success('OTP copied to clipboard');
      window.setTimeout(() => setCopiedOtp(false), 2000);
    } catch {
      toast.error('Unable to copy OTP');
    }
  };

  if (!isHydrated || !effectiveOpen) return null;

  // If in bus seat / passenger mode and a schedule is active, delegate directly to BusSeatBookingModal
  if (
    (resolvedMode === 'per_seat_matrix' || resolvedMode === 'per_person') &&
    activeBusSchedule
  ) {
    return (
      <BusSeatBookingModal
        open={effectiveOpen}
        schedule={activeBusSchedule}
        onClose={() => {
          setActiveBusSchedule(null);
          onClose();
        }}
        onBooked={() => {
          if (onBooked) onBooked();
        }}
      />
    );
  }

  const resourceSelectOptions: CustomSelectOption[] = resources.map((r) => ({
    value: r.id,
    label: r.name,
    description: `₹${r.base_rate_inr}/${getBookingUnitShortLabel(r.booking_unit)} · Up to ${r.max_guests} pax`,
  }));

  const modeBadge =
    resolvedMode === 'per_seat_matrix' || resolvedMode === 'per_person' ? (
      <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">
        <Bus className="h-3 w-3" />
        Inter-City &amp; Vehicle Seats
      </span>
    ) : resolvedMode === 'nightly_stay' ? (
      <span className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-800 dark:text-indigo-300">
        <BedDouble className="h-3 w-3" />
        Stay &amp; Hotel Room
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
        <Trophy className="h-3 w-3" />
        Turf &amp; Venue Slot
      </span>
    );

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="universal-booking-title"
      className="fixed inset-0 z-[96] flex items-center justify-center p-3 sm:p-4 overflow-hidden overscroll-none"
    >
      {/* Backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-xs touch-none"
      />

      {/* Modal Dialog Card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        className="relative z-10 w-full max-w-xl max-h-[90vh] overflow-y-auto overscroll-contain touch-pan-y rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-6 shadow-2xl space-y-4"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--ps-border)] pb-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">{modeBadge}</div>
            <h2
              id="universal-booking-title"
              className="text-base sm:text-lg font-black text-[var(--ps-text)] truncate"
            >
              {resolvedListingTitle}
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)] flex items-center gap-1">
              <MapPin className="h-3 w-3 shrink-0" />
              <span>{resolvedLocality}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close booking modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Loading / Error states */}
        {isLoadingMetadata ? (
          <div className="py-12 text-center space-y-3">
            <Loader2 className="mx-auto h-7 w-7 animate-spin text-[var(--ps-accent)]" />
            <p className="text-xs text-[var(--ps-text-muted)]">
              Loading available booking slots &amp; departures...
            </p>
          </div>
        ) : loadError ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{loadError}</span>
          </div>
        ) : confirmedBooking ? (
          /* CONFIRMED STATE */
          <div className="space-y-4 py-2">
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-xs">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-[var(--ps-text)]">
                  Booking Reserved Successfully!
                </h3>
                <p className="text-xs text-[var(--ps-text-muted)]">
                  Present your 4-digit check-in OTP upon arrival at the venue.
                </p>
              </div>

              {/* OTP Pill */}
              <div className="mx-auto inline-flex items-center gap-3 rounded-2xl border border-emerald-500/40 bg-[var(--ps-surface)] px-5 py-3 shadow-xs">
                <div className="text-left">
                  <span className="block text-[9px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                    Check-In OTP
                  </span>
                  <span className="font-mono text-2xl font-black tracking-widest text-[var(--ps-text)]">
                    {confirmedOtp}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyOtp(confirmedOtp)}
                  className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold hover:bg-[var(--ps-surface-alt)] transition"
                >
                  {copiedOtp ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              {Number(confirmedBooking.balance_at_venue_inr || 0) > 0 && (
                <p className="text-xs text-[var(--ps-text-muted)]">
                  Remaining balance of{' '}
                  <strong className="font-mono text-[var(--ps-text)]">
                    {formatBookingInr(
                      Number(confirmedBooking.balance_at_venue_inr)
                    )}
                  </strong>{' '}
                  is payable directly at the venue counter.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full h-11 rounded-xl bg-[var(--btn-primary-bg)] text-xs font-extrabold text-[var(--btn-primary-fg)] shadow-xs transition hover:opacity-90"
            >
              Done
            </button>
          </div>
        ) : resolvedMode === 'per_seat_matrix' ||
          resolvedMode === 'per_person' ? (
          /* BUS / VEHICLE SCHEDULE SELECTION */
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--ps-text-muted)]">
                Select Upcoming Departure
              </span>
              <span className="text-[11px] font-semibold text-[var(--ps-text-muted)]">
                {busSchedules.length}{' '}
                {busSchedules.length === 1 ? 'departure' : 'departures'}
              </span>
            </div>

            {busSchedules.length === 0 ? (
              <div className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-6 text-center space-y-3">
                <Bus className="mx-auto h-8 w-8 text-[var(--ps-text-muted)]" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-[var(--ps-text)]">
                    No Upcoming Departures Scheduled
                  </p>
                  <p className="text-xs text-[var(--ps-text-muted)] max-w-sm mx-auto">
                    The operator has not published departures for this route yet.
                    Contact the counter directly for offline booking.
                  </p>
                </div>
                {resolvedPhone && (
                  <a
                    href={`tel:${resolvedPhone.replace(/[^+\d]/g, '')}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-sky-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-sky-700 transition"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>Call Counter ({resolvedPhone})</span>
                  </a>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 max-h-[360px] overflow-y-auto pr-1">
                {busSchedules.map((sched) => {
                  const fare = Number(sched.fare_inr || 0);
                  const isPerSeat = sched.seat_pricing_mode === 'per_seat';
                  return (
                    <button
                      key={sched.id}
                      type="button"
                      onClick={() => setActiveBusSchedule(sched)}
                      className="group rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-left hover:border-sky-500/50 hover:bg-sky-500/5 transition flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-[var(--ps-text)]">
                            {sched.travel_date} · {sched.departure_time}
                          </span>
                          <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[9px] font-bold text-sky-800 dark:text-sky-300">
                            {isPerSeat ? '2D Matrix Seats' : 'Open Seating'}
                          </span>
                        </div>
                        {sched.route && (
                          <p className="text-xs font-semibold text-[var(--ps-text)] truncate">
                            {sched.route.origin_city} →{' '}
                            {sched.route.destination_city}
                          </p>
                        )}
                        <p className="text-[11px] text-[var(--ps-text-muted)]">
                          {sched.available_seats_count ?? (sched.total_seats - (sched.booked_seats_count ?? 0))} seats left · Coach{' '}
                          {sched.vehicle_reg_no || 'Standard'}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="block font-mono text-sm font-black text-sky-700 dark:text-sky-300 tabular-nums">
                          ₹{fare.toLocaleString('en-IN')}
                        </span>
                        <span className="text-[10px] text-[var(--ps-text-muted)] font-bold">
                          {isPerSeat ? '/seat' : '/person'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* VENUE / TURF / STAY BOOKING FORM */
          <form onSubmit={handleSubmitBooking} className="space-y-4">
            {/* Resource Selector */}
            {resources.length > 1 && (
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Select Space / Unit
                </label>
                <CustomSelectModal
                  value={selectedResourceId}
                  onChange={(val) => setSelectedResourceId(val)}
                  options={resourceSelectOptions}
                  label="Select Space / Unit"
                  hideLabel={true}
                />
              </div>
            )}

            {/* Date Selection */}
            {resolvedMode === 'nightly_stay' ? (
              <div className="grid grid-cols-2 gap-2">
                <CustomDateTimeInput
                  label="Check-In"
                  mode="date"
                  value={checkIn}
                  onChange={(v) => {
                    if (!v) return;
                    setCheckIn(v < todayYmd ? todayYmd : v);
                    if (v >= checkOut) setCheckOut(addDaysToYmd(v, 1));
                  }}
                  clearable={false}
                />
                <CustomDateTimeInput
                  label="Check-Out"
                  mode="date"
                  value={checkOut}
                  onChange={(v) => {
                    if (!v) return;
                    setCheckOut(v <= checkIn ? addDaysToYmd(checkIn, 1) : v);
                  }}
                  clearable={false}
                />
              </div>
            ) : (
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[var(--ps-text)]">
                  Booking Date
                </label>
                <CustomDateTimeInput
                  label="Booking Date"
                  hideLabel
                  mode="date"
                  value={venueDate}
                  onChange={(v) => {
                    if (!v) return;
                    setVenueDate(v < todayYmd ? todayYmd : v);
                  }}
                  clearable={false}
                />
              </div>
            )}

            {/* Stay Steppers */}
            {resolvedMode === 'nightly_stay' && selectedResource && (
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3">
                <div className="space-y-1">
                  <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                    Rooms
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={roomsCount <= 1}
                      onClick={() => setRoomsCount((c) => Math.max(1, c - 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-xs font-bold disabled:opacity-40"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="font-mono text-sm font-black text-[var(--ps-text)] w-6 text-center">
                      {roomsCount}
                    </span>
                    <button
                      type="button"
                      disabled={roomsCount >= selectedResource.total_units}
                      onClick={() =>
                        setRoomsCount((c) =>
                          Math.min(selectedResource.total_units, c + 1)
                        )
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-xs font-bold disabled:opacity-40"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] font-bold uppercase text-[var(--ps-text-muted)]">
                    Guests
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={guestsCount <= 1}
                      onClick={() => setGuestsCount((c) => Math.max(1, c - 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-xs font-bold disabled:opacity-40"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="font-mono text-sm font-black text-[var(--ps-text)] w-6 text-center">
                      {guestsCount}
                    </span>
                    <button
                      type="button"
                      disabled={
                        guestsCount >= selectedResource.max_guests * roomsCount
                      }
                      onClick={() =>
                        setGuestsCount((c) =>
                          Math.min(selectedResource.max_guests * roomsCount, c + 1)
                        )
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] text-xs font-bold disabled:opacity-40"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Slots Grid (For Venue/Turf) */}
            {resolvedMode !== 'nightly_stay' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--ps-text)]">
                    Available Time Slots
                  </span>
                  <span className="text-[10px] text-[var(--ps-text-muted)]">
                    Click to select contiguous slot(s)
                  </span>
                </div>

                {isLoadingAvail ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div
                        key={i}
                        className="h-12 animate-pulse rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]"
                      />
                    ))}
                  </div>
                ) : liveSlots.length === 0 ? (
                  <p className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 text-xs text-[var(--ps-text-muted)] text-center">
                    No time slots configured for this date.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[220px] overflow-y-auto pr-1">
                    {liveSlots.map((slot, idx) => {
                      const isSelected =
                        Boolean(slotRange) &&
                        idx >= (slotRange?.startIdx ?? -1) &&
                        idx <= (slotRange?.endIdx ?? -1);
                      return (
                        <button
                          key={slot.startAt}
                          type="button"
                          disabled={!slot.isAvailable}
                          onClick={() => handleSlotClick(idx)}
                          className={`rounded-xl border p-2 text-left transition-all cursor-pointer ${
                            isSelected
                              ? 'border-emerald-600 bg-emerald-500/15 ring-1 ring-emerald-500/40 text-[var(--ps-text)]'
                              : slot.isAvailable
                                ? 'border-[var(--ps-border)] bg-[var(--ps-bg)] hover:border-emerald-500/40 text-[var(--ps-text)]'
                                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] opacity-40 cursor-not-allowed text-[var(--ps-text-muted)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-bold truncate">
                              {slot.label}
                            </span>
                            {slot.isPeak && (
                              <Sparkles className="h-2.5 w-2.5 shrink-0 text-amber-500" />
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between text-[10px]">
                            <span className="font-mono font-extrabold text-emerald-700 dark:text-emerald-300">
                              {formatBookingInr(slot.rateInr)}
                            </span>
                            <span className="text-[9px] font-semibold text-[var(--ps-text-muted)]">
                              {slot.isAvailable
                                ? isSelected
                                  ? 'Selected'
                                  : 'Open'
                                : slot.isPast
                                  ? 'Past'
                                  : 'Booked'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Guest Details */}
            <div className="space-y-2.5 pt-1 border-t border-[var(--ps-border)]">
              <span className="text-xs font-bold text-[var(--ps-text)]">
                Guest / Booker Details
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <input
                    type="text"
                    required
                    placeholder="Full Name"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    className="w-full h-10 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-emerald-500 focus:outline-hidden"
                  />
                </div>
                <div>
                  <PhoneInput
                    value={guestPhone}
                    onChange={(val) => setGuestPhone(val)}
                    placeholder="Phone number (+91)"
                  />
                </div>
              </div>

              {resolvedMode !== 'nightly_stay' && (
                <input
                  type="text"
                  placeholder="Team / Group Name (Optional)"
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  className="w-full h-10 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs text-[var(--ps-text)] focus:border-emerald-500 focus:outline-hidden"
                />
              )}
            </div>

            {/* Price Quote Summary */}
            {calculatedQuote && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--ps-text-muted)]">
                    {calculatedQuote.label}
                  </span>
                  <span className="font-mono text-sm font-black text-[var(--ps-text)]">
                    {formatBookingInr(calculatedQuote.totalAmount)}
                  </span>
                </div>
                {calculatedQuote.advancePercent > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-[var(--ps-text-muted)] pt-1 border-t border-emerald-500/20">
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="h-3 w-3 text-emerald-600" />
                      <span>{calculatedQuote.advancePercent}% Advance Deposit</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-800 dark:text-emerald-300">
                      {formatBookingInr(calculatedQuote.advanceAmount)}
                    </span>
                  </div>
                )}
                {calculatedQuote.balanceDue > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-[var(--ps-text-muted)]">
                    <span>Balance at Venue</span>
                    <span className="font-mono font-bold text-[var(--ps-text)]">
                      {formatBookingInr(calculatedQuote.balanceDue)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {bookingError && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{bookingError}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 h-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-xs font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !calculatedQuote}
                className="flex-1 h-11 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-black text-white hover:bg-emerald-700 shadow-xs transition disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Reserving...</span>
                  </>
                ) : calculatedQuote && calculatedQuote.advanceAmount > 0 ? (
                  <span>
                    Pay Advance · {formatBookingInr(calculatedQuote.advanceAmount)}
                  </span>
                ) : (
                  <span>Confirm Slot Reservation</span>
                )}
              </button>
            </div>
          </form>
        )}
      </motion.div>

      {/* Universal Payment Modal for Advance Escrow */}
      {paymentIntent && (
        <UniversalPaymentModal
          open={paymentModalOpen}
          onClose={() => {
            setPaymentModalOpen(false);
            if (onBooked) onBooked();
          }}
          intent={paymentIntent}
          onSubmitted={() => {
            setPaymentModalOpen(false);
            toast.success(`Advance Paid & Slot Confirmed! Check-in OTP: ${confirmedOtp}`);
            if (onBooked) onBooked();
          }}
        />
      )}
    </div>,
    document.body
  );
}

export default UniversalBookingModal;
