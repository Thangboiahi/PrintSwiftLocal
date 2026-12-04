'use client';

/**
 * Floating expandable Booking HUD for Fullscreen Map Mode on /explore.
 *
 * Mirrors PickNDropFullscreenHud.tsx:
 * - Collapsed bar (`bottom-4 inset-x-3 z-40`): listing name, selected
 *   resource/date/slot summary (or "Select slot"), live total price, expand
 *   chevron `^`, and explicit `×` close button.
 * - Expanded card: hosts the exact same <UnifiedBookingFlow /> inside a
 *   scrollable floating card with a sticky header (`listing name`, collapse `v`,
 *   close `×`) and a sticky confirm/checkout footer so the user can complete
 *   booking without leaving fullscreen map mode.
 *
 * Keeps <UnifiedBookingFlow /> mounted (visually hidden while collapsed) so
 * selected slots, dates, and guest form input survive collapse/expand.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BedDouble,
  Bus,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';
import {
  UnifiedBookingFlow,
  type UnifiedBookingLiveSummary,
} from '@/components/bookings/UnifiedBookingFlow';
import { getActiveModalLockCount, useModalLock } from '@/hooks/useModalLock';
import { formatBookingInr } from '@/lib/bookings/client-helpers';

export interface BookingFullscreenHudProps {
  listingId: string;
  listingTitle: string;
  listingVertical?: string | null;
  initialMode?: string | null;
  initialResourceId?: string | null;
  initialScheduleId?: string | null;
  initialCheckIn?: string | null;
  initialCheckOut?: string | null;
  /** Whether the HUD starts expanded (true when opening booking in fullscreen or transferring from inline drawer). */
  defaultExpanded?: boolean;
  /** Monotonic signal from parent to expand the HUD sheet. */
  expandSignal?: number;
  /** Visually hide while preserving mounted booking state. */
  isSuppressed?: boolean;
  /** Explicit close action (HUD × button). */
  onClose: () => void;
  /** Optional callback after booking succeeds. */
  onBooked?: () => void;
  /** Reports whether the expanded fullscreen HUD sheet is open so floating chips can hide. */
  onExpandedChange?: (expanded: boolean) => void;
  /** Reports latest live summary upward so exiting fullscreen can preserve selections. */
  onLiveSummaryChange?: (summary: UnifiedBookingLiveSummary) => void;
}

export function BookingFullscreenHud({
  listingId,
  listingTitle,
  listingVertical = null,
  initialMode = null,
  initialResourceId = null,
  initialScheduleId = null,
  initialCheckIn = null,
  initialCheckOut = null,
  defaultExpanded = true,
  expandSignal = 0,
  isSuppressed = false,
  onClose,
  onBooked,
  onExpandedChange,
  onLiveSummaryChange,
}: BookingFullscreenHudProps) {
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [liveSummary, setLiveSummary] =
    useState<UnifiedBookingLiveSummary | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  const isSheetOpen = isExpanded && !isSuppressed;
  const collapse = useCallback(() => setIsExpanded(false), []);

  useEffect(() => {
    onExpandedChange?.(isSheetOpen);
  }, [isSheetOpen, onExpandedChange]);

  useEffect(() => {
    return () => {
      onExpandedChange?.(false);
    };
  }, [onExpandedChange]);

  // Reset scroll to top (Step 1) when opening/switching listing in fullscreen HUD
  useEffect(() => {
    if (!isSheetOpen) return;
    if (bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = 0;
    }
    const rafId = requestAnimationFrame(() => {
      if (bodyScrollRef.current) {
        bodyScrollRef.current.scrollTop = 0;
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [isSheetOpen, listingId]);

  // Body-portaled modals (UniversalPaymentModal, BusSeatBookingModal, CustomDateTimeInput)
  // cannot paint over a native-fullscreen element; drop native fullscreen layer while
  // keeping CSS viewport-fill fullscreen active whenever the HUD opens expanded.
  useEffect(() => {
    if (!isSheetOpen) return;
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, [isSheetOpen]);

  // Scroll lock + Android hardware/gesture back collapses the expanded HUD card.
  useModalLock(isSheetOpen, collapse);

  // Escape collapses — unless a nested modal stacked above (payment, seat picker, date picker) owns it.
  useEffect(() => {
    if (!isSheetOpen || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (getActiveModalLockCount() > 1) return;
      setIsExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSheetOpen]);

  const handleExpand = useCallback(() => {
    setIsExpanded(true);
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (expandSignal > 0) {
      handleExpand();
    }
  }, [expandSignal, handleExpand]);

  const handleLiveSummary = useCallback(
    (next: UnifiedBookingLiveSummary) => {
      setLiveSummary(next);
      onLiveSummaryChange?.(next);
    },
    [onLiveSummaryChange]
  );

  const resolvedFlowType: 'booking_venue' | 'hotel_stay' | 'seat_matrix' =
    liveSummary?.flowType ??
    (initialMode === 'per_seat_matrix' || initialMode === 'per_person'
      ? 'seat_matrix'
      : initialMode === 'nightly_stay' || listingVertical === 'hotel_stay'
        ? 'hotel_stay'
        : 'booking_venue');

  const displayTitle = liveSummary?.listingTitle || listingTitle || 'Booking';
  const summarySubtitle =
    liveSummary?.selectionSummary ||
    (resolvedFlowType === 'hotel_stay'
      ? 'Select room & dates'
      : resolvedFlowType === 'seat_matrix'
        ? 'Select departure'
        : 'Select slot');

  const totalPriceText =
    liveSummary?.totalInr !== null && liveSummary?.totalInr !== undefined
      ? formatBookingInr(liveSummary.totalInr)
      : null;

  const payNowText =
    liveSummary?.payNowInr !== null && liveSummary?.payNowInr !== undefined
      ? liveSummary.payNowInr > 0
        ? formatBookingInr(liveSummary.payNowInr)
        : '₹0 (Pay at Venue)'
      : null;

  const iconAccentBg =
    resolvedFlowType === 'hotel_stay'
      ? 'bg-indigo-600 text-white'
      : resolvedFlowType === 'seat_matrix'
        ? 'bg-sky-600 text-white'
        : 'bg-emerald-600 text-white';

  const ctaButtonClass =
    resolvedFlowType === 'hotel_stay'
      ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
      : resolvedFlowType === 'seat_matrix'
        ? 'bg-sky-600 hover:bg-sky-700 text-white'
        : 'bg-emerald-600 hover:bg-emerald-700 text-white';

  const priceAccentText =
    resolvedFlowType === 'hotel_stay'
      ? 'text-indigo-700 dark:text-indigo-300'
      : resolvedFlowType === 'seat_matrix'
        ? 'text-sky-700 dark:text-sky-300'
        : 'text-emerald-700 dark:text-emerald-300';

  const handlePinnedCheckoutClick = useCallback(() => {
    const container = bodyScrollRef.current;
    if (!container) return;

    if (!liveSummary?.canSubmit) {
      container.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const submitBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="booking-submit-btn"]'
    );
    const checkoutAnchor = container.querySelector<HTMLElement>(
      '[data-testid="booking-checkout-anchor"]'
    );

    if (submitBtn && !submitBtn.disabled) {
      const containerRect = container.getBoundingClientRect();
      const btnRect = submitBtn.getBoundingClientRect();
      const isSubmitVisible =
        btnRect.top >= containerRect.top &&
        btnRect.bottom <= containerRect.bottom + 24;
      if (isSubmitVisible) {
        submitBtn.click();
        return;
      }
    }

    if (checkoutAnchor) {
      checkoutAnchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (submitBtn) {
      submitBtn.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [liveSummary?.canSubmit]);

  const showStickyFooter =
    isSheetOpen &&
    resolvedFlowType !== 'seat_matrix' &&
    !liveSummary?.isConfirmed &&
    !liveSummary?.isBlocked;

  return (
    <div
      data-testid="booking-fullscreen-hud"
      data-state={isSheetOpen ? 'expanded' : 'collapsed'}
      className={`pointer-events-auto absolute bottom-4 inset-x-3 z-40 mx-auto max-w-xl flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl transition-all duration-200 ${
        isSuppressed ? 'hidden' : ''
      } ${
        isSheetOpen
          ? 'max-h-[min(84dvh,calc(100%-2rem))] [@media(max-height:500px)_and_(min-width:600px)]:inset-x-auto [@media(max-height:500px)_and_(min-width:600px)]:left-auto [@media(max-height:500px)_and_(min-width:600px)]:right-3 [@media(max-height:500px)_and_(min-width:600px)]:top-3 [@media(max-height:500px)_and_(min-width:600px)]:bottom-3 [@media(max-height:500px)_and_(min-width:600px)]:w-[360px] [@media(max-height:500px)_and_(min-width:600px)]:max-w-[48vw] [@media(max-height:500px)_and_(min-width:600px)]:max-h-none [@media(max-height:500px)_and_(min-width:600px)]:mx-0'
          : ''
      }`}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      role="region"
      aria-label={`Booking for ${displayTitle}`}
    >
      {/* Sticky Header / Collapsed Bar */}
      <div className="flex shrink-0 items-center gap-1.5 px-2.5 py-1">
        <button
          type="button"
          onClick={isSheetOpen ? collapse : handleExpand}
          aria-expanded={isSheetOpen}
          aria-controls="booking-fullscreen-hud-body"
          data-testid="booking-fullscreen-hud-toggle"
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl px-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer"
        >
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl shadow-2xs ${iconAccentBg}`}
          >
            {resolvedFlowType === 'hotel_stay' ? (
              <BedDouble className="h-4 w-4" aria-hidden="true" />
            ) : resolvedFlowType === 'seat_matrix' ? (
              <Bus className="h-4 w-4" aria-hidden="true" />
            ) : (
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="truncate text-[13px] font-bold text-[var(--ps-text)] leading-tight">
              {displayTitle}
            </p>
            <p className="truncate text-[11px] font-medium leading-tight text-[var(--ps-text-muted)]">
              {liveSummary?.isLoading ? (
                <span
                  className="dd-shimmer inline-block h-3 w-28 rounded align-middle"
                  aria-label="Loading availability"
                />
              ) : (
                summarySubtitle
              )}
            </p>
          </div>
          {totalPriceText ? (
            <span
              data-testid="booking-fullscreen-hud-header-price"
              className="shrink-0 rounded-lg bg-[var(--ps-accent)] px-2 py-1 text-[13px] font-bold tabular-nums text-[var(--ps-accent-fg)]"
            >
              {totalPriceText}
            </span>
          ) : liveSummary?.isLoading ? (
            <span
              className="dd-shimmer inline-block h-6 w-12 shrink-0 rounded-lg"
              aria-label="Loading price"
            />
          ) : null}
        </button>

        <button
          type="button"
          onClick={isSheetOpen ? collapse : handleExpand}
          aria-label={
            isSheetOpen ? 'Collapse booking panel' : 'Expand booking panel'
          }
          title={isSheetOpen ? 'Collapse' : 'Expand to book'}
          data-testid="booking-fullscreen-hud-chevron"
          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer"
        >
          {isSheetOpen ? (
            <ChevronDown className="h-5 w-5" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-5 w-5" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close booking"
          title="Close booking"
          data-testid="booking-fullscreen-hud-close-btn"
          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Always mounted: keeps slot/date selection & guest inputs alive while collapsed */}
      <div
        ref={bodyScrollRef}
        id="booking-fullscreen-hud-body"
        data-testid="booking-fullscreen-hud-body"
        className={
          isSheetOpen
            ? 'w-full flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain border-t border-[var(--ps-border)] pt-4 pb-6 px-4'
            : 'hidden'
        }
      >
        <UnifiedBookingFlow
          key={listingId}
          listingId={listingId}
          listingTitle={listingTitle}
          listingVertical={listingVertical}
          initialMode={initialMode}
          initialResourceId={initialResourceId}
          initialScheduleId={initialScheduleId}
          initialCheckIn={initialCheckIn}
          initialCheckOut={initialCheckOut}
          embeddedInModal
          compactSingleColumn
          onClose={onClose}
          onBooked={onBooked}
          onLiveSummaryChange={handleLiveSummary}
        />
      </div>

      {/* Sticky Confirm / Checkout Footer */}
      {showStickyFooter && (
        <div
          data-testid="booking-fullscreen-hud-sticky-footer"
          className="shrink-0 border-t border-[var(--ps-border)] bg-[var(--ps-surface)]/98 backdrop-blur-md px-3 py-2.5 flex items-center justify-between gap-2.5 shadow-[0_-6px_18px_rgba(15,23,42,0.08)]"
        >
          <div className="min-w-0 shrink-0">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              {totalPriceText ? 'Total' : 'Live Quote'}
            </span>
            {totalPriceText ? (
              <div className="flex items-baseline gap-1.5">
                <span
                  data-testid="booking-fullscreen-hud-footer-total"
                  className={`font-mono text-base font-extrabold tabular-nums leading-tight ${priceAccentText}`}
                >
                  {totalPriceText}
                </span>
                {payNowText &&
                  liveSummary?.payNowInr !== liveSummary?.totalInr && (
                    <span className="text-[10px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                      ({payNowText} now)
                    </span>
                  )}
              </div>
            ) : liveSummary?.isLoading ? (
              <span
                aria-label="Calculating quote"
                className="dd-shimmer mt-0.5 inline-block h-5 w-14 rounded-md"
              />
            ) : (
              <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                {resolvedFlowType === 'hotel_stay'
                  ? 'Select room'
                  : 'Select slot'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handlePinnedCheckoutClick}
            disabled={Boolean(liveSummary?.isSubmitting)}
            data-testid="booking-fullscreen-hud-confirm-btn"
            className={`inline-flex min-h-[44px] h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-extrabold shadow-sm transition-colors disabled:opacity-60 cursor-pointer ${ctaButtonClass}`}
          >
            <span className="truncate">
              {liveSummary?.isSubmitting
                ? 'Locking Slot...'
                : !liveSummary?.canSubmit
                  ? resolvedFlowType === 'hotel_stay'
                    ? 'Choose Room & Dates'
                    : 'Select Slot to Book'
                  : liveSummary.payNowInr && liveSummary.payNowInr > 0
                    ? `Confirm & Pay ${formatBookingInr(liveSummary.payNowInr)}`
                    : 'Confirm Booking'}
            </span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export default BookingFullscreenHud;
