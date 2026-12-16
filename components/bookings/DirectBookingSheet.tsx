'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Car,
  CheckCircle2,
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
  Ticket,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { UnifiedBookingModal } from '@/components/bookings/UnifiedBookingModal';
import { BusSeatBookingModal } from '@/components/verticals/bookings/BusSeatBookingModal';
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
  formatHour12Full,
  formatHour12Short,
  type DirectBookingRequest,
} from '@/components/bookings/bookings-schedule-types';

export interface DirectBookingSheetProps {
  request: DirectBookingRequest | null;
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

function buildIsoForYmdHour(ymd: string, hour: number, minute = 0): string {
  const safeH = Math.max(0, Math.min(23, Math.floor(hour)));
  const safeM = Math.max(0, Math.min(59, Math.floor(minute)));
  return `${ymd}T${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:00+05:30`;
}

export function DirectBookingSheet({
  request,
  onClose,
  onBooked,
}: DirectBookingSheetProps) {
  const isHydrated = useHydrated();
  const { user, fullName, phone: authPhone } = useAuth();

  const item = request?.item ?? null;
  const isUnifiedNativeModal = Boolean(
    item &&
      item.entitled &&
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
  const [seatingPref, setSeatingPref] = useState<string>('');
  const [eventTier, setEventTier] = useState<string>('general');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [paymentIntent, setPaymentIntent] = useState<PaymentIntentRecord | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationPayload | null>(null);

  // Reset state whenever a new booking request opens
  useEffect(() => {
    if (!request) return;
    setFormError(null);
    setConfirmation(null);
    setPaymentIntent(null);
    setIsSubmitting(false);
    setGuestName(fullName || '');
    setGuestPhone(authPhone || '');
    setNotes('');
    setSeatingPref('');
    setEventTier('general');
    setPickupLoc(request.item.locality || '');
    setDropoffLoc('');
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
  }, [request, fullName, authPhone]);

  useEffect(() => {
    if (!useCustomSheet || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !paymentIntent) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [useCustomSheet, paymentIntent, onClose]);

  const hourSelectOptions = useMemo<CustomSelectOption[]>(
    () =>
      TIMELINE_HOURS.map((h) => ({
        value: String(h),
        label: formatHour12Short(h),
      })),
    []
  );

  // 1. Direct mount for entitled Turf / Venue / Stay -> existing UnifiedBookingModal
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

  // Submit Event RSVP Pass
  const handleSubmitEventRsvp = () => {
    if (!guestName.trim()) {
      setFormError('Please enter attendee name for the event pass.');
      return;
    }
    const tierLabel =
      EVENT_TICKET_TIERS.find((t) => t.id === eventTier)?.label ||
      'General Entry';
    const passCode = `EVT-${item.entityId.slice(0, 4).toUpperCase()}-${String(
      Date.now()
    ).slice(-4)}`;
    setConfirmation({
      code: passCode,
      title: item.title,
      whenLabel: `${formatShortIstDate(request.dateYmd)} · ${formatHour12Short(selectedHour)}`,
      detailLine: `${partyOrSeatCount} × ${tierLabel} · ${guestName.trim()}`,
      crossVerticalHref: item.pickNDropHref || '/explore?mode=pick_n_drop',
      crossVerticalLabel: 'Arrange Pick N Drop to Event',
    });
    onBooked?.();
  };

  const isCallEnquiryFallback =
    !item.entitled &&
    (item.kind === 'turf' || item.kind === 'hall' || item.kind === 'stay');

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
                  {item.categoryPill}
                </span>
                <h2
                  id="direct-booking-sheet-title"
                  className="mt-1 truncate text-base font-black text-[var(--ps-text)]"
                >
                  {item.title}
                </h2>
                <p className="flex items-center gap-1 truncate text-xs text-[var(--ps-text-muted)]">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {item.locality} · {formatShortIstDate(request.dateYmd)}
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

      {/* Stacked UniversalPaymentModal when vehicle booking intent requires payment */}
      {paymentIntent && (
        <UniversalPaymentModal
          intent={paymentIntent}
          title={`Pay for ${item.title}`}
          subtitle={`${formatShortIstDate(request.dateYmd)} · ${formatHour12Short(selectedHour)}`}
          onSubmitted={() => {
            const refCode = paymentIntent.reference_id
              ? paymentIntent.reference_id.slice(0, 8).toUpperCase()
              : 'PAID';
            setPaymentIntent(null);
            setConfirmation({
              code: refCode,
              title: item.title,
              whenLabel: `${formatShortIstDate(request.dateYmd)} · ${formatHour12Short(selectedHour)}`,
              detailLine: 'Payment submitted — check pass & OTP in Activity',
              crossVerticalHref: '/bookings?tab=stays',
              crossVerticalLabel: 'Book a Stay Nearby',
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
