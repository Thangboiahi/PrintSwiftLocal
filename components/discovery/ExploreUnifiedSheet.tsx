'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Globe,
  MapPin,
  Minus,
  Package,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  PickNDropPanel,
  type PickNDropPanelProps,
} from '@/components/pickndrop/PickNDropPanel';
import {
  UnifiedBookingFlow,
  type UnifiedBookingLiveSummary,
} from '@/components/bookings/UnifiedBookingFlow';
import { UniversalActionBody } from '@/components/actions/UniversalActionBody';
import {
  UniversalActionGlyph,
  getUniversalActionSubtitle,
} from '@/components/actions/action-icons';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { getActiveModalLockCount, useModalLock } from '@/hooks/useModalLock';
import { formatBookingInr } from '@/lib/bookings/client-helpers';
import type { UniversalActionTarget } from '@/lib/discovery/listing-actions';
import {
  FALLBACK_VEHICLE_TYPES,
  SERVICE_MODE_META,
  type DeliveryServiceMode,
  type DeliveryTripType,
  type PickNDropPoint,
} from '@/lib/pick-n-drop/types';

export type ExploreSheetSize = 'collapsed' | 'half' | 'expanded';
export type ExploreSheetMode = 'list' | 'pnd' | 'action';
export type ExploreSheetPresentation =
  | 'drawer'
  | 'sidebar'
  | 'fullscreen-floating';

export interface ExploreSheetSizeToggleProps {
  value: ExploreSheetSize;
  onChange: (next: ExploreSheetSize) => void;
  ariaLabel?: string;
  dataTestIdPrefix?: string;
}

export function ExploreSheetSizeToggle({
  value,
  onChange,
  ariaLabel = 'Panel size',
  dataTestIdPrefix = 'sheet',
}: ExploreSheetSizeToggleProps) {
  const stopProp = (e: React.SyntheticEvent) => e.stopPropagation();

  const btnClass = (active: boolean) =>
    `relative inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer after:content-[''] after:absolute after:-inset-y-2 after:inset-x-0 ${
      active
        ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
        : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
    }`;

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid={`${dataTestIdPrefix}-size-control`}
      onClick={stopProp}
      onPointerDown={stopProp}
      onMouseDown={stopProp}
      className="inline-flex items-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] p-0.5 gap-0.5 shrink-0"
    >
      <button
        type="button"
        onClick={() => onChange('collapsed')}
        aria-pressed={value === 'collapsed'}
        aria-label="Collapse panel"
        title="Collapse"
        data-testid={`${dataTestIdPrefix}-collapse-btn`}
        className={btnClass(value === 'collapsed')}
      >
        <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => onChange('half')}
        aria-pressed={value === 'half'}
        aria-label="Half height panel"
        title="Half height"
        data-testid={`${dataTestIdPrefix}-partial-btn`}
        className={btnClass(value === 'half')}
      >
        <Minus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => onChange('expanded')}
        aria-pressed={value === 'expanded'}
        aria-label="Full height panel"
        title="Expand"
        data-testid={`${dataTestIdPrefix}-expand-btn`}
        className={btnClass(value === 'expanded')}
      >
        <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      </button>
    </div>
  );
}

type PndDraftMeta = {
  serviceType: DeliveryServiceMode;
  tripMode: DeliveryTripType;
  vehicleTypeSlug: string | null;
};

function shortPointLabel(point: PickNDropPoint | null, fallback: string): string {
  const raw = point?.label?.trim();
  if (!raw) return fallback;
  const first = raw.split(',')[0]?.trim();
  return first || raw;
}

function formatDistance(km: number): string {
  if (!Number.isFinite(km) || km <= 0) return '';
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

export interface ExploreUnifiedSheetProps {
  isActiveView: boolean;
  presentation: ExploreSheetPresentation;
  mode: ExploreSheetMode;
  sheetSize: ExploreSheetSize;
  onChangeSheetSize: (next: ExploreSheetSize) => void;
  isSuppressed?: boolean;
  isSidebarOpen?: boolean;
  isHeaderVisible: boolean;
  headerHeight: number;
  sidebarStyle?: React.CSSProperties;
  layoutProfileName?: string;
  listingSplitPct?: number;
  mapSplitPct?: number;
  isMobileLandscape?: boolean;

  // List mode props
  filteredListingsCount: number;
  searchScope: 'map_area' | 'global';
  onSwitchSearchScope?: (next: 'map_area' | 'global') => void;
  isFeedRefreshing: boolean;
  onReloadFeed: () => void;
  listBody: React.ReactNode;

  // Pick N Drop mode props
  pndPanelProps: Omit<
    PickNDropPanelProps,
    'onDraftMetaChange' | 'showPanelHeader' | 'onStepChange'
  >;
  pndActiveFareInr: number | null;
  onClosePnd: () => void;
  onResetAndClosePnd: () => void;
  onPndServiceModeChange?: (mode: DeliveryServiceMode) => void;
  onPndVehicleSlugChange?: (slug: string | null) => void;

  // Action mode props
  actionTarget: UniversalActionTarget | null;
  actionSubtitle: string;
  onCloseAction: () => void;
  bookingLiveSummary?: UnifiedBookingLiveSummary | null;
  onBookingLiveSummaryChange?: (summary: UnifiedBookingLiveSummary) => void;
  onBooked?: () => void;

  // Scroll & handle interactions
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onScrollBody?: (el: HTMLDivElement) => void;
  onHandlePointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onHandlePointerUp?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export function ExploreUnifiedSheet({
  isActiveView,
  presentation,
  mode,
  sheetSize,
  onChangeSheetSize,
  isSuppressed = false,
  isSidebarOpen = true,
  isHeaderVisible,
  headerHeight,
  sidebarStyle,
  layoutProfileName,
  listingSplitPct,
  mapSplitPct,
  isMobileLandscape = false,
  filteredListingsCount,
  searchScope,
  onSwitchSearchScope,
  isFeedRefreshing,
  onReloadFeed,
  listBody,
  pndPanelProps,
  pndActiveFareInr,
  onClosePnd,
  onResetAndClosePnd,
  onPndServiceModeChange,
  onPndVehicleSlugChange,
  actionTarget,
  actionSubtitle,
  onCloseAction,
  bookingLiveSummary = null,
  onBookingLiveSummaryChange,
  onBooked,
  scrollContainerRef,
  onScrollBody,
  onHandlePointerDown,
  onHandlePointerUp,
}: ExploreUnifiedSheetProps) {
  const { hubVehicleRates } = useAppConfig();
  const [pndMeta, setPndMeta] = useState<PndDraftMeta | null>(null);
  const [pndStep, setPndStep] = useState<'configure' | 'upi_checkout'>(
    'configure'
  );

  // Sync latest PnD service/vehicle upward without looping back into initial seeds
  const handoffRef = useRef({
    onPndServiceModeChange,
    onPndVehicleSlugChange,
  });
  useEffect(() => {
    handoffRef.current = {
      onPndServiceModeChange,
      onPndVehicleSlugChange,
    };
  }, [onPndServiceModeChange, onPndVehicleSlugChange]);

  const handlePndDraftMetaChange = useCallback((next: PndDraftMeta) => {
    setPndMeta(next);
    handoffRef.current.onPndServiceModeChange?.(next.serviceType);
    handoffRef.current.onPndVehicleSlugChange?.(next.vehicleTypeSlug);
  }, []);

  const isSidebar = presentation === 'sidebar';
  const isFullscreenFloating = presentation === 'fullscreen-floating';
  const isCollapsed = !isSidebar && sheetSize === 'collapsed';
  const isHiddenVisually =
    !isActiveView || isSuppressed || (isSidebar && !isSidebarOpen);

  const isFullscreenSheetExpanded =
    isFullscreenFloating && !isHiddenVisually && !isCollapsed;

  const collapseToBar = useCallback(() => {
    onChangeSheetSize('collapsed');
  }, [onChangeSheetSize]);

  // Body-portaled modals (payment, seat picker, date picker, CustomSelectModal)
  // cannot paint over a native-fullscreen element; drop native fullscreen layer
  // while keeping CSS viewport-fill fullscreen active whenever expanded.
  useEffect(() => {
    if (!isFullscreenSheetExpanded) return;
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, [isFullscreenSheetExpanded]);

  useModalLock(isFullscreenSheetExpanded, collapseToBar);

  useEffect(() => {
    if (!isFullscreenSheetExpanded || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (getActiveModalLockCount() > 1) return;
      collapseToBar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreenSheetExpanded, collapseToBar]);

  // Reset scroll to top (Step 1) whenever an action opens/switches or sheet expands into action
  const activeActionKey = actionTarget
    ? `${actionTarget.kind}:${actionTarget.listingId}`
    : null;
  useEffect(() => {
    if (isHiddenVisually || mode !== 'action' || isCollapsed || !activeActionKey) {
      return;
    }
    const reset = () => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    };
    reset();
    const rafId = requestAnimationFrame(() => {
      reset();
      requestAnimationFrame(reset);
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    isHiddenVisually,
    mode,
    isCollapsed,
    activeActionKey,
    presentation,
    sheetSize,
    scrollContainerRef,
  ]);

  const stopProp = (e: React.SyntheticEvent) => e.stopPropagation();

  // PnD summary details
  const { pickup, dropoff, routeMetrics, isRouting } = pndPanelProps;
  const pointA = shortPointLabel(pickup, 'Set Point A');
  const pointB = shortPointLabel(dropoff, 'Set Point B');
  const distanceText = routeMetrics ? formatDistance(routeMetrics.distanceKm) : '';
  const serviceLabel = pndMeta
    ? SERVICE_MODE_META[pndMeta.serviceType].shortLabel
    : null;
  const vehicleName = useMemo(() => {
    const slug = pndMeta?.vehicleTypeSlug;
    if (!slug) return null;
    const live = (hubVehicleRates || []).find(
      (r) => String(r.slug) === slug || String(r.vehicle_type_id) === slug
    );
    if (live?.name) return String(live.name);
    const fallback = FALLBACK_VEHICLE_TYPES.find(
      (v) => v.slug === slug || v.id === slug
    );
    return fallback?.name || slug.replace(/_/g, ' ');
  }, [pndMeta?.vehicleTypeSlug, hubVehicleRates]);
  const fareText =
    pickup && dropoff && pndActiveFareInr !== null
      ? `₹${pndActiveFareInr}`
      : null;

  // Action summary details
  const resolvedBookingFlowType:
    | 'booking_venue'
    | 'hotel_stay'
    | 'seat_matrix' =
    bookingLiveSummary?.flowType ??
    (actionTarget?.initialMode === 'per_seat_matrix' ||
    actionTarget?.initialMode === 'per_person'
      ? 'seat_matrix'
      : actionTarget?.initialMode === 'nightly_stay' ||
          actionTarget?.listingVertical === 'hotel_stay'
        ? 'hotel_stay'
        : 'booking_venue');

  const actionDisplayTitle =
    (actionTarget?.kind === 'booking' && bookingLiveSummary?.listingTitle) ||
    actionTarget?.listingTitle ||
    'Listing';

  const resolvedActionSubtitle = actionTarget
    ? actionTarget.kind === 'booking'
      ? bookingLiveSummary?.selectionSummary || actionSubtitle
      : getUniversalActionSubtitle(actionTarget)
    : actionSubtitle;

  const bookingTotalPriceText =
    actionTarget?.kind === 'booking' &&
    bookingLiveSummary?.totalInr !== null &&
    bookingLiveSummary?.totalInr !== undefined
      ? formatBookingInr(bookingLiveSummary.totalInr)
      : null;

  const bookingPayNowText =
    actionTarget?.kind === 'booking' &&
    bookingLiveSummary?.payNowInr !== null &&
    bookingLiveSummary?.payNowInr !== undefined
      ? bookingLiveSummary.payNowInr > 0
        ? formatBookingInr(bookingLiveSummary.payNowInr)
        : '₹0 (Pay at Venue)'
      : null;

  const bookingCtaClass =
    resolvedBookingFlowType === 'hotel_stay'
      ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
      : resolvedBookingFlowType === 'seat_matrix'
        ? 'bg-sky-600 hover:bg-sky-700 text-white'
        : 'bg-emerald-600 hover:bg-emerald-700 text-white';

  const bookingPriceTextClass =
    resolvedBookingFlowType === 'hotel_stay'
      ? 'text-indigo-700 dark:text-indigo-300'
      : resolvedBookingFlowType === 'seat_matrix'
        ? 'text-sky-700 dark:text-sky-300'
        : 'text-emerald-700 dark:text-emerald-300';

  const handlePinnedPndContinueClick = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (!pickup || !dropoff) {
      container.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const submitBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="pnd-create-order-btn"]'
    );
    const detailsAnchor = container.querySelector<HTMLElement>(
      '[data-testid="pnd-booking-details-anchor"]'
    );

    if (submitBtn) {
      const containerRect = container.getBoundingClientRect();
      const btnRect = submitBtn.getBoundingClientRect();
      const isSubmitAlreadyVisible =
        btnRect.top >= containerRect.top &&
        btnRect.bottom <= containerRect.bottom + 24;
      if (isSubmitAlreadyVisible) {
        submitBtn.click();
        return;
      }
    }

    if (detailsAnchor) {
      detailsAnchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (submitBtn) {
      submitBtn.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [pickup, dropoff, scrollContainerRef]);

  const handlePinnedBookingCheckoutClick = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (!bookingLiveSummary?.canSubmit) {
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
  }, [bookingLiveSummary?.canSubmit, scrollContainerRef]);

  const handlePinnedGenericActionClick = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const primaryBtn = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]:not(:disabled), [data-testid="enquiry-submit-btn"]:not(:disabled)'
    );
    if (primaryBtn) {
      const containerRect = container.getBoundingClientRect();
      const btnRect = primaryBtn.getBoundingClientRect();
      const isVisible =
        btnRect.top >= containerRect.top &&
        btnRect.bottom <= containerRect.bottom + 24;
      if (isVisible) {
        primaryBtn.click();
      } else {
        primaryBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    container.scrollTo({
      top: container.scrollHeight,
      behavior: 'smooth',
    });
  }, [scrollContainerRef]);

  const showStickyPndFooter =
    !isHiddenVisually &&
    mode === 'pnd' &&
    !isCollapsed &&
    pndStep === 'configure';

  const showStickyBookingFooter =
    !isHiddenVisually &&
    mode === 'action' &&
    actionTarget?.kind === 'booking' &&
    !isCollapsed &&
    resolvedBookingFlowType !== 'seat_matrix' &&
    !bookingLiveSummary?.isConfirmed &&
    !bookingLiveSummary?.isBlocked;

  const showStickyGenericActionFooter =
    !isHiddenVisually &&
    mode === 'action' &&
    Boolean(actionTarget) &&
    actionTarget?.kind !== 'booking' &&
    !isCollapsed &&
    (actionTarget?.kind === 'print' ||
      actionTarget?.kind === 'visit' ||
      actionTarget?.kind === 'enquiry');

  const genericStickyLabel =
    actionTarget?.kind === 'print'
      ? 'Review & Continue'
      : actionTarget?.kind === 'visit'
        ? 'Confirm Visit'
        : 'Send Enquiry';

  // Container positioning & height across all 3 presentations
  const containerClassName = (() => {
    if (isHiddenVisually) {
      return 'hidden';
    }
    if (isSidebar) {
      return 'relative z-30 w-full lg:w-[450px] shrink-0 h-full overflow-hidden bg-[var(--ps-surface)] flex lg:border-l border-[var(--ps-border)] flex-col';
    }
    if (isFullscreenFloating) {
      const sizeClasses =
        sheetSize === 'collapsed'
          ? 'h-auto min-h-[52px] lg:min-h-0 lg:left-auto lg:right-3 lg:bottom-3 lg:w-[390px] lg:max-w-[calc(100%-1.5rem)] lg:mx-0 [@media(max-height:500px)_and_(min-width:600px)]:min-h-0 [@media(max-height:500px)_and_(min-width:600px)]:left-auto [@media(max-height:500px)_and_(min-width:600px)]:right-3 [@media(max-height:500px)_and_(min-width:600px)]:bottom-3 [@media(max-height:500px)_and_(min-width:600px)]:w-[350px] [@media(max-height:500px)_and_(min-width:600px)]:mx-0'
          : sheetSize === 'half'
            ? 'h-[52dvh] max-h-[min(54dvh,calc(100dvh-4.5rem))] min-h-[240px] lg:left-auto lg:right-3 lg:bottom-3 lg:top-auto lg:w-[400px] lg:h-[54dvh] lg:max-h-[calc(100dvh-5.5rem)] lg:mx-0 [@media(max-height:500px)_and_(min-width:600px)]:left-auto [@media(max-height:500px)_and_(min-width:600px)]:right-3 [@media(max-height:500px)_and_(min-width:600px)]:top-14 [@media(max-height:500px)_and_(min-width:600px)]:bottom-3 [@media(max-height:500px)_and_(min-width:600px)]:w-[370px] [@media(max-height:500px)_and_(min-width:600px)]:max-w-[48vw] [@media(max-height:500px)_and_(min-width:600px)]:h-auto [@media(max-height:500px)_and_(min-width:600px)]:max-h-none [@media(max-height:500px)_and_(min-width:600px)]:mx-0'
            : 'h-[86dvh] max-h-[calc(100dvh-2.25rem)] lg:left-auto lg:right-3 lg:bottom-3 lg:top-16 lg:w-[430px] lg:h-auto lg:max-h-[calc(100dvh-5rem)] lg:mx-0 [@media(max-height:500px)_and_(min-width:600px)]:left-auto [@media(max-height:500px)_and_(min-width:600px)]:right-3 [@media(max-height:500px)_and_(min-width:600px)]:top-14 [@media(max-height:500px)_and_(min-width:600px)]:bottom-3 [@media(max-height:500px)_and_(min-width:600px)]:w-[380px] [@media(max-height:500px)_and_(min-width:600px)]:max-w-[48vw] [@media(max-height:500px)_and_(min-width:600px)]:h-auto [@media(max-height:500px)_and_(min-width:600px)]:max-h-none [@media(max-height:500px)_and_(min-width:600px)]:mx-0';
      return `pointer-events-auto absolute bottom-0 inset-x-0 z-40 max-w-none flex flex-col overflow-hidden rounded-t-2xl rounded-b-none border-t border-x-0 border-b-0 border-[var(--ps-border)] bg-[var(--ps-surface)] pb-[env(safe-area-inset-bottom,0px)] shadow-2xl transition-[height,max-height,width] duration-300 ease-out lg:bottom-3 lg:inset-x-auto lg:max-w-xl lg:rounded-2xl lg:border lg:pb-0 [@media(max-height:500px)_and_(min-width:600px)]:bottom-3 [@media(max-height:500px)_and_(min-width:600px)]:inset-x-auto [@media(max-height:500px)_and_(min-width:600px)]:rounded-2xl [@media(max-height:500px)_and_(min-width:600px)]:border [@media(max-height:500px)_and_(min-width:600px)]:pb-0 ${sizeClasses}`;
    }
    // Portrait drawer (!isFullscreen && !isSplitScreen)
    const drawerHeights =
      sheetSize === 'collapsed'
        ? 'h-[60px] max-h-[60px]'
        : sheetSize === 'half'
          ? 'h-[52%] max-h-[min(56dvh,calc(100%-var(--header-visible-height,0px)-12px))] min-h-[240px]'
          : 'h-[86%] max-h-[calc(100%-var(--header-visible-height,0px)-8px)]';
    return `absolute left-0 right-0 bottom-0 z-[35] bg-[var(--ps-surface)]/98 backdrop-blur-md rounded-t-3xl border-t border-[var(--ps-border)] shadow-xl flex flex-col overflow-hidden transition-[height,max-height] duration-300 ease-out pointer-events-auto ${drawerHeights}`;
  })();

  const headerContent = (
    <div
      data-testid={!isSidebar ? 'mobile-sheet-handle' : undefined}
      onPointerDown={!isSidebar ? onHandlePointerDown : undefined}
      onPointerUp={!isSidebar ? onHandlePointerUp : undefined}
      className={`sticky top-0 z-20 shrink-0 bg-[var(--ps-surface)]/95 backdrop-blur-md select-none ${
        !isSidebar && !isCollapsed
          ? 'border-b border-[var(--ps-border)]/70'
          : isSidebar
            ? 'border-b border-[var(--ps-border)]/70'
            : ''
      } ${
        presentation === 'drawer'
          ? 'px-3 pt-1.5 pb-1.5 cursor-grab active:cursor-grabbing'
          : isFullscreenFloating
            ? 'px-2.5 py-1.5'
            : isMobileLandscape
              ? 'px-2.5 py-1.5'
              : 'px-3 py-1.5'
      }`}
    >
      {presentation === 'drawer' && (
        <div className="h-1 w-9 bg-gray-300 dark:bg-gray-600 rounded-full mx-auto mb-1" />
      )}

      {/* Single-row unified header across list / pnd / action */}
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        {/* LEFT SIDE: Back (pnd/action) + Icon/Title/Subtitle */}
        {mode === 'pnd' ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClosePnd();
              }}
              onPointerDown={stopProp}
              aria-label="Back to listings"
              data-testid={
                isSidebar
                  ? 'desktop-sidebar-back-to-listings-btn'
                  : 'mobile-sheet-back-to-listings-btn'
              }
              className="relative inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors shrink-0 cursor-pointer after:content-[''] after:absolute after:-inset-y-2 after:inset-x-0"
            >
              <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (isCollapsed) onChangeSheetSize('half');
              }}
              onPointerDown={stopProp}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-extrabold leading-tight text-[var(--ps-text)]">
                  Pick N Drop
                  {fareText ? (
                    <span className="ml-1.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {fareText}
                    </span>
                  ) : null}
                </p>
                <p className="truncate text-[10px] font-medium leading-tight text-[var(--ps-text-muted)]">
                  {pickup || dropoff
                    ? `${pointA} → ${pointB}${distanceText ? ` · ${distanceText}` : ''}${serviceLabel ? ` · ${serviceLabel}` : ''}`
                    : [serviceLabel, vehicleName].filter(Boolean).join(' · ') ||
                      'Route & Parcel / Taxi'}
                </p>
              </div>
            </button>
          </div>
        ) : mode === 'action' && actionTarget ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCloseAction();
              }}
              onPointerDown={stopProp}
              aria-label="Back to listings"
              data-testid={
                isSidebar
                  ? 'desktop-sidebar-booking-back-btn'
                  : 'mobile-sheet-booking-back-btn'
              }
              className="relative inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-bold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors shrink-0 cursor-pointer after:content-[''] after:absolute after:-inset-y-2 after:inset-x-0"
            >
              <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (isCollapsed) onChangeSheetSize('expanded');
              }}
              onPointerDown={stopProp}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]">
                <UniversalActionGlyph
                  target={actionTarget}
                  className="h-3.5 w-3.5"
                />
              </span>
              <div className="min-w-0 flex-1">
                <p
                  data-testid={
                    isSidebar
                      ? 'desktop-sidebar-action-title'
                      : 'mobile-sheet-action-title'
                  }
                  className="truncate text-xs font-extrabold leading-tight text-[var(--ps-text)]"
                >
                  {actionDisplayTitle}
                </p>
                <p
                  data-testid={
                    isSidebar
                      ? 'desktop-sidebar-action-subtitle'
                      : 'mobile-sheet-action-subtitle'
                  }
                  className="truncate text-[10px] font-medium leading-tight text-[var(--ps-text-muted)]"
                >
                  {resolvedActionSubtitle}
                  {bookingTotalPriceText ? ` · ${bookingTotalPriceText}` : ''}
                </p>
              </div>
            </button>
          </div>
        ) : (
          /* LIST MODE LEFT SIDE */
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!isSidebar && isCollapsed) {
                  onChangeSheetSize('half');
                }
              }}
              onPointerDown={stopProp}
              className="min-w-0 flex-1 flex items-center gap-1.5 text-left"
            >
              <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-[var(--ps-accent)]" />
              <span className="truncate text-xs font-extrabold text-[var(--ps-text)]">
                {filteredListingsCount} Listings ·{' '}
                {searchScope === 'global'
                  ? 'Entire Directory'
                  : 'Visible Map Area'}
              </span>
            </button>
            {isSidebar && onSwitchSearchScope && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSwitchSearchScope(
                    searchScope === 'map_area' ? 'global' : 'map_area'
                  );
                }}
                onPointerDown={stopProp}
                data-testid="active-search-scope-badge"
                data-scope={searchScope}
                title="Switch search scope"
                className="hidden xl:inline-flex h-7 items-center gap-1 px-2 text-[10px] rounded-md font-semibold border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] transition-colors shrink-0 cursor-pointer"
              >
                {searchScope === 'global' ? (
                  <Globe className="w-2.5 h-2.5 text-[var(--ps-accent)]" />
                ) : (
                  <MapPin className="w-2.5 h-2.5 text-[var(--ps-accent)]" />
                )}
                <span>
                  {searchScope === 'global' ? 'Directory' : 'Map Area'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReloadFeed();
              }}
              onPointerDown={stopProp}
              disabled={isFeedRefreshing}
              aria-label="Reload listings"
              title="Reload listings"
              data-testid={
                isSidebar
                  ? 'desktop-header-reload-btn'
                  : 'mobile-sheet-reload-btn'
              }
              className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] disabled:opacity-60 transition-colors shrink-0 cursor-pointer after:content-[''] after:absolute after:-inset-y-2 after:-inset-x-1"
            >
              <RotateCcw
                className={`w-3.5 h-3.5 ${isFeedRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        )}

        {/* RIGHT SIDE: Portrait-only 3-state sheet toggle, OR compact non-portrait Collapse/Expand button + compact × (only on pnd/action) */}
        <div className="flex items-center gap-1 shrink-0">
          {!isSidebar && !isMobileLandscape && (
            <div className="md:hidden landscape:hidden">
              <ExploreSheetSizeToggle
                value={sheetSize}
                onChange={onChangeSheetSize}
                ariaLabel={
                  mode === 'pnd'
                    ? 'Pick N Drop panel size'
                    : mode === 'action'
                      ? `${actionSubtitle} panel size`
                      : 'Results panel size'
                }
                dataTestIdPrefix="sheet"
              />
            </div>
          )}

          {isSidebar ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChangeSheetSize('collapsed');
              }}
              onPointerDown={stopProp}
              aria-label="Collapse list sidebar"
              title="Collapse list sidebar"
              data-testid="desktop-sidebar-collapse-btn"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors shrink-0 cursor-pointer"
            >
              <PanelRightClose className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChangeSheetSize(isCollapsed ? 'half' : 'collapsed');
              }}
              onPointerDown={stopProp}
              aria-label={isCollapsed ? 'Expand list panel' : 'Collapse list panel'}
              title={isCollapsed ? 'Expand list panel' : 'Collapse list panel'}
              data-testid="non-portrait-sheet-toggle-btn"
              className={`${
                isMobileLandscape
                  ? 'inline-flex'
                  : 'hidden md:inline-flex landscape:inline-flex'
              } h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] transition-colors shrink-0 cursor-pointer`}
            >
              {isCollapsed ? (
                <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelRightClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}

          {mode === 'pnd' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onResetAndClosePnd();
              }}
              onPointerDown={stopProp}
              aria-label="Clear Pick N Drop route and exit"
              title="Clear & Exit Pick N Drop"
              data-testid={
                isSidebar
                  ? 'pnd-drawer-close-btn'
                  : isFullscreenFloating
                    ? 'pnd-fullscreen-hud-clear-btn'
                    : 'mobile-sheet-pnd-clear-btn'
              }
              className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 transition-colors shrink-0 cursor-pointer after:content-[''] after:absolute after:-inset-y-2 after:inset-x-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          {mode === 'action' && actionTarget && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCloseAction();
              }}
              onPointerDown={stopProp}
              aria-label={`Close ${actionSubtitle}`}
              title={`Close ${actionSubtitle}`}
              data-testid={
                isSidebar
                  ? 'desktop-sidebar-booking-close-btn'
                  : isFullscreenFloating
                    ? 'explore-action-fullscreen-hud-close-btn'
                    : 'mobile-sheet-booking-close-btn'
              }
              className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 transition-colors shrink-0 cursor-pointer after:content-[''] after:absolute after:-inset-y-2 after:inset-x-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const bodyClassName = (() => {
    if (isCollapsed) {
      return 'hidden';
    }
    if (mode === 'pnd') {
      return isSidebar && isMobileLandscape
        ? 'flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain p-2.5 pb-6'
        : 'flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 pb-6';
    }
    if (mode === 'action') {
      return 'w-full flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain pt-3 pb-6 px-3 sm:px-4';
    }
    // list mode
    if (isSidebar) {
      return `flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain ${
        isMobileLandscape ? 'p-2 space-y-2' : 'p-2.5 sm:p-3 space-y-2.5'
      }`;
    }
    return 'flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain p-2.5 grid grid-cols-1 md:grid-cols-2 gap-2.5 content-start items-start';
  })();

  const innerSheetContent = (
    <>
      {headerContent}

      {/* Scrollable content body: stays mounted across collapsed/half/expanded and normal/fullscreen */}
      <div
        data-explore-sheet-scroll="true"
        ref={scrollContainerRef}
        onScroll={(e) => {
          onScrollBody?.(e.currentTarget);
        }}
        data-testid={
          isSidebar
            ? 'desktop-sidebar-results-list'
            : 'mobile-sheet-results-list'
        }
        className={bodyClassName}
      >
        {mode === 'pnd' ? (
          <PickNDropPanel
            {...pndPanelProps}
            showPanelHeader={false}
            onDraftMetaChange={handlePndDraftMetaChange}
            onStepChange={setPndStep}
          />
        ) : mode === 'action' && actionTarget ? (
          actionTarget.kind === 'booking' ? (
            <UnifiedBookingFlow
              key={actionTarget.listingId}
              listingId={actionTarget.listingId}
              listingTitle={actionTarget.listingTitle}
              listingVertical={actionTarget.listingVertical}
              initialMode={actionTarget.initialMode}
              initialResourceId={actionTarget.initialResourceId}
              initialScheduleId={actionTarget.initialScheduleId}
              initialCheckIn={actionTarget.initialCheckIn}
              initialCheckOut={actionTarget.initialCheckOut}
              embeddedInModal
              compactSingleColumn
              onClose={onCloseAction}
              onBooked={onBooked}
              onLiveSummaryChange={onBookingLiveSummaryChange}
            />
          ) : (
            <UniversalActionBody
              key={`${actionTarget.kind}:${actionTarget.listingId}`}
              target={actionTarget}
              onClose={onCloseAction}
            />
          )
        ) : (
          listBody
        )}
      </div>

      {/* Pinned sticky Pick N Drop footer */}
      {showStickyPndFooter && (
        <div
          data-testid="pnd-fullscreen-hud-sticky-footer"
          className="shrink-0 border-t border-[var(--ps-border)] bg-[var(--ps-surface)]/98 backdrop-blur-md px-3 py-2 flex items-center justify-between gap-2.5 shadow-[0_-6px_18px_rgba(15,23,42,0.08)]"
        >
          <div className="min-w-0 shrink-0">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              Live Fare
            </span>
            {fareText ? (
              <span
                data-testid="pnd-fullscreen-hud-footer-fare"
                className="font-mono text-base font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums leading-tight"
              >
                {fareText}
              </span>
            ) : pickup && dropoff && isRouting ? (
              <span
                aria-label="Calculating fare"
                className="dd-shimmer mt-0.5 inline-block h-5 w-14 rounded-md"
              />
            ) : (
              <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                Set A &amp; B
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handlePinnedPndContinueClick}
            data-testid="pnd-fullscreen-hud-continue-btn"
            className="inline-flex h-9 sm:h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#047857] hover:bg-[#065f46] px-3.5 text-xs font-extrabold text-white shadow-sm transition-colors cursor-pointer"
          >
            <span className="truncate">Continue to Pick N Drop Booking</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Pinned sticky Booking Checkout footer */}
      {showStickyBookingFooter && (
        <div
          data-testid="booking-fullscreen-hud-sticky-footer"
          className="shrink-0 border-t border-[var(--ps-border)] bg-[var(--ps-surface)]/98 backdrop-blur-md px-3 py-2 flex items-center justify-between gap-2.5 shadow-[0_-6px_18px_rgba(15,23,42,0.08)]"
        >
          <div className="min-w-0 shrink-0">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
              {bookingTotalPriceText ? 'Total' : 'Live Quote'}
            </span>
            {bookingTotalPriceText ? (
              <div className="flex items-baseline gap-1.5">
                <span
                  data-testid="booking-fullscreen-hud-footer-total"
                  className={`font-mono text-base font-extrabold tabular-nums leading-tight ${bookingPriceTextClass}`}
                >
                  {bookingTotalPriceText}
                </span>
                {bookingPayNowText &&
                  bookingLiveSummary?.payNowInr !==
                    bookingLiveSummary?.totalInr && (
                    <span className="text-[10px] font-semibold text-[var(--ps-text-muted)] tabular-nums">
                      ({bookingPayNowText} now)
                    </span>
                  )}
              </div>
            ) : bookingLiveSummary?.isLoading ? (
              <span
                aria-label="Calculating quote"
                className="dd-shimmer mt-0.5 inline-block h-5 w-14 rounded-md"
              />
            ) : (
              <span className="text-xs font-bold text-[var(--ps-text-muted)]">
                {resolvedBookingFlowType === 'hotel_stay'
                  ? 'Select room'
                  : 'Select slot'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handlePinnedBookingCheckoutClick}
            disabled={Boolean(bookingLiveSummary?.isSubmitting)}
            data-testid="booking-fullscreen-hud-confirm-btn"
            className={`inline-flex h-9 sm:h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-extrabold shadow-sm transition-colors disabled:opacity-60 cursor-pointer ${bookingCtaClass}`}
          >
            <span className="truncate">
              {bookingLiveSummary?.isSubmitting
                ? 'Locking Slot...'
                : !bookingLiveSummary?.canSubmit
                  ? resolvedBookingFlowType === 'hotel_stay'
                    ? 'Choose Room & Dates'
                    : 'Select Slot to Book'
                  : bookingLiveSummary.payNowInr &&
                      bookingLiveSummary.payNowInr > 0
                    ? `Confirm & Pay ${formatBookingInr(bookingLiveSummary.payNowInr)}`
                    : 'Confirm Booking'}
            </span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Pinned sticky Generic Action footer (Print / Visit / Enquiry) */}
      {showStickyGenericActionFooter && actionTarget && (
        <div
          data-testid="explore-action-fullscreen-hud-footer"
          className="shrink-0 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 flex items-center justify-between gap-2.5"
        >
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold text-[var(--ps-text)]">
              {getUniversalActionSubtitle(actionTarget)}
            </p>
            <p className="truncate text-[10px] text-[var(--ps-text-muted)]">
              {actionTarget.listingTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={handlePinnedGenericActionClick}
            data-testid="explore-action-fullscreen-hud-cta"
            className="inline-flex h-9 sm:h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg,var(--ps-accent))] px-3.5 text-xs font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))] shadow-2xs transition-opacity hover:opacity-95 whitespace-nowrap cursor-pointer"
          >
            <span>{genericStickyLabel}</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );

  return (
    <div
      role={isSidebar ? 'complementary' : 'region'}
      aria-label={
        isSidebar
          ? 'Contextual discovery results and selected listing panel'
          : mode === 'pnd'
            ? 'Pick N Drop booking'
            : mode === 'action'
              ? `${actionSubtitle} — ${actionDisplayTitle}`
              : 'Explore listings panel'
      }
      data-testid={
        isSidebar
          ? 'desktop-discovery-sidebar'
          : isFullscreenFloating
            ? 'explore-unified-fullscreen-hud'
            : 'mobile-listing-bottom-sheet'
      }
      data-explore-mobile-sheet={!isSidebar ? 'true' : undefined}
      data-sheet-mode={mode}
      data-sheet-state={sheetSize}
      data-layout-profile={isSidebar ? layoutProfileName : undefined}
      data-listing-split-pct={isSidebar ? listingSplitPct : undefined}
      data-map-split-pct={isSidebar ? mapSplitPct : undefined}
      style={isSidebar && !isHiddenVisually ? sidebarStyle : undefined}
      onPointerDown={!isSidebar ? stopProp : undefined}
      onMouseDown={!isSidebar ? stopProp : undefined}
      className={containerClassName}
    >
      {isSidebar ? (
        <motion.div
          initial={false}
          animate={{
            paddingTop: isHeaderVisible ? headerHeight : 0,
          }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="flex flex-col h-full min-h-0"
        >
          {innerSheetContent}
        </motion.div>
      ) : (
        innerSheetContent
      )}
    </div>
  );
}

export default ExploreUnifiedSheet;
