'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import {
  BedDouble,
  Bus,
  CalendarDays,
  MapPin,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { getActiveModalLockCount, useModalLock } from '@/hooks/useModalLock';
import {
  UnifiedBookingFlow,
  type UnifiedBookingResolvedMeta,
} from '@/components/bookings/UnifiedBookingFlow';
import type {
  BusScheduleRecord,
  ListingBookingMode,
} from '@/lib/bookings/bus-types';

export interface UnifiedBookingModalProps {
  isOpen?: boolean;
  open?: boolean;
  onClose: () => void;
  listingId?: string | null;
  initialMode?: ListingBookingMode | string | null;
  initialScheduleId?: string | null;
  initialResourceId?: string | null;
  initialCheckIn?: string | null;
  initialCheckOut?: string | null;
  initialHour?: number | null;
  listingTitle?: string | null;
  listingVertical?: string | null;
  hubId?: string | null;
  initialSchedule?: BusScheduleRecord | null;
  onBooked?: () => void;
}

export function UnifiedBookingModal({
  isOpen,
  open,
  onClose,
  listingId,
  initialMode,
  initialScheduleId,
  initialResourceId,
  initialCheckIn,
  initialCheckOut,
  initialHour = null,
  listingTitle,
  listingVertical,
  initialSchedule,
  onBooked,
}: UnifiedBookingModalProps) {
  const isHydrated = useHydrated();
  const effectiveOpen = Boolean(isOpen ?? open);

  useModalLock(effectiveOpen, onClose);

  const [resolvedMeta, setResolvedMeta] = useState<UnifiedBookingResolvedMeta>({
    title: listingTitle || 'Book Listing',
    locality: 'Churachandpur',
    flowType:
      initialMode === 'per_seat_matrix' || initialMode === 'per_person'
        ? 'seat_matrix'
        : initialMode === 'nightly_stay' || listingVertical === 'hotel_stay'
          ? 'hotel_stay'
          : 'booking_venue',
    stayTypeLabel: null,
  });

  // Reset initial meta hint when a new listing is opened
  useEffect(() => {
    if (!effectiveOpen) return;
    setResolvedMeta({
      title: listingTitle || 'Book Listing',
      locality: 'Churachandpur',
      flowType:
        initialMode === 'per_seat_matrix' || initialMode === 'per_person'
          ? 'seat_matrix'
          : initialMode === 'nightly_stay' || listingVertical === 'hotel_stay'
            ? 'hotel_stay'
            : 'booking_venue',
      stayTypeLabel: null,
    });
  }, [effectiveOpen, listingId, listingTitle, initialMode, listingVertical]);

  // Escape closes unless a stacked child modal (payment / date picker / bus seats) owns it
  useEffect(() => {
    if (!effectiveOpen || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (getActiveModalLockCount() > 1) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectiveOpen, onClose]);

  const handleMetaChange = useCallback((next: UnifiedBookingResolvedMeta) => {
    setResolvedMeta((prev) =>
      prev.title === next.title &&
      prev.locality === next.locality &&
      prev.flowType === next.flowType &&
      prev.stayTypeLabel === next.stayTypeLabel
        ? prev
        : next
    );
  }, []);

  if (!isHydrated || !effectiveOpen) return null;

  const badge =
    resolvedMeta.flowType === 'seat_matrix' ? (
      <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-800 dark:text-sky-300">
        <Bus className="h-3 w-3" aria-hidden="true" />
        Inter-City &amp; Seat Booking
      </span>
    ) : resolvedMeta.flowType === 'hotel_stay' ? (
      <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-800 dark:text-indigo-300">
        <BedDouble className="h-3 w-3" aria-hidden="true" />
        {resolvedMeta.stayTypeLabel || 'Stay & Hotel Room'}
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
        <CalendarDays className="h-3 w-3" aria-hidden="true" />
        Turf &amp; Venue Slot
      </span>
    );

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unified-booking-modal-title"
      data-testid="unified-booking-modal"
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden overscroll-none"
    >
      {/* Backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-black/65 backdrop-blur-xs touch-none"
      />

      {/* Modal Dialog Card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 18 }}
        transition={{ duration: 0.18 }}
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 flex w-full max-w-4xl max-h-[92dvh] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] shadow-2xl"
      >
        {/* Sticky Modal Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-4 py-3.5 sm:px-5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">{badge}</div>
            <h2
              id="unified-booking-modal-title"
              className="text-base sm:text-lg font-black text-[var(--ps-text)] truncate"
            >
              {resolvedMeta.title}
            </h2>
            <p className="text-xs text-[var(--ps-text-muted)] flex items-center gap-1 truncate">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{resolvedMeta.locality}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close booking modal"
            data-testid="unified-booking-modal-close"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y p-3.5 sm:p-5">
          <UnifiedBookingFlow
            listingId={listingId}
            listingTitle={listingTitle}
            listingVertical={listingVertical}
            initialMode={initialMode}
            initialResourceId={initialResourceId}
            initialScheduleId={initialScheduleId}
            initialSchedule={initialSchedule}
            initialCheckIn={initialCheckIn}
            initialCheckOut={initialCheckOut}
            initialHour={initialHour}
            embeddedInModal
            onClose={onClose}
            onBooked={onBooked}
            onResolvedMetaChange={handleMetaChange}
          />
        </div>
      </motion.div>
    </div>,
    document.body
  );
}

export default UnifiedBookingModal;
