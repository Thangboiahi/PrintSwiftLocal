'use client';

/**
 * ExploreActionFullscreenHud — presentation #2 of the UniversalActionHost
 * (fullscreen map on `/explore`). Generalises `BookingFullscreenHud` to every
 * action kind with the SAME collapsed bottom pill + expanded scrollable card:
 *
 * - `booking` → delegates to `BookingFullscreenHud` (live quote + sticky checkout).
 * - `print` / `restaurant` / `shop` / `visit` / `enquiry` → `UniversalActionBody`,
 *   kept mounted while collapsed so cart / form state survives collapse/expand
 *   and fullscreen on/off toggles.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, X } from 'lucide-react';
import type { UnifiedBookingLiveSummary } from '@/components/bookings/UnifiedBookingFlow';
import { BookingFullscreenHud } from '@/components/discovery/BookingFullscreenHud';
import { UniversalActionBody } from '@/components/actions/UniversalActionBody';
import {
  UniversalActionGlyph,
  getUniversalActionSubtitle,
} from '@/components/actions/action-icons';
import { getActiveModalLockCount, useModalLock } from '@/hooks/useModalLock';
import type { UniversalActionTarget } from '@/lib/discovery/listing-actions';

export interface ExploreActionFullscreenHudProps {
  target: UniversalActionTarget;
  defaultExpanded?: boolean;
  /** Monotonic signal from parent to expand the HUD card. */
  expandSignal?: number;
  isSuppressed?: boolean;
  onClose: () => void;
  onExpandedChange?: (expanded: boolean) => void;
  onBookingLiveSummaryChange?: (summary: UnifiedBookingLiveSummary) => void;
}

function GenericActionHud({
  target,
  defaultExpanded = true,
  expandSignal = 0,
  isSuppressed = false,
  onClose,
  onExpandedChange,
}: ExploreActionFullscreenHudProps) {
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const isSheetOpen = isExpanded && !isSuppressed;
  const collapse = useCallback(() => setIsExpanded(false), []);

  useEffect(() => {
    onExpandedChange?.(isSheetOpen);
  }, [isSheetOpen, onExpandedChange]);

  useEffect(() => () => onExpandedChange?.(false), [onExpandedChange]);

  // Reset scroll to top (Step 1) whenever a new action opens or expands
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
  }, [isSheetOpen, target.kind, target.listingId]);

  // Body-portaled sub-modals (payment, dish customiser, visit form) cannot paint over a
  // native-fullscreen element: drop native fullscreen, keep CSS viewport-fill fullscreen.
  useEffect(() => {
    if (!isSheetOpen) return;
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, [isSheetOpen]);

  useModalLock(isSheetOpen, collapse);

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

  const handleExpand = useCallback(() => setIsExpanded(true), []);

  useEffect(() => {
    if (expandSignal > 0) {
      queueMicrotask(handleExpand);
    }
  }, [expandSignal, handleExpand]);

  const subtitle = getUniversalActionSubtitle(target);

  const showStickyActionFooter =
    isSheetOpen &&
    (target.kind === 'print' || target.kind === 'visit' || target.kind === 'enquiry');

  const stickyFooterLabel =
    target.kind === 'print'
      ? 'Review & Continue'
      : target.kind === 'visit'
        ? 'Confirm Visit'
        : 'Send Enquiry';

  const handlePinnedActionClick = useCallback(() => {
    const container = bodyScrollRef.current;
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
  }, []);

  return (
    <div
      data-testid="explore-action-fullscreen-hud"
      data-action-kind={target.kind}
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
      aria-label={`${subtitle} — ${target.listingTitle}`}
    >
      <div className="flex shrink-0 items-center gap-1.5 px-2.5 py-1">
        <button
          type="button"
          onClick={isSheetOpen ? collapse : handleExpand}
          aria-expanded={isSheetOpen}
          aria-controls="explore-action-fullscreen-hud-body"
          data-testid="explore-action-fullscreen-hud-toggle"
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl px-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer"
        >
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs">
            <UniversalActionGlyph target={target} className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="truncate text-[13px] font-bold leading-tight text-[var(--ps-text)]">
              {target.listingTitle}
            </p>
            <p
              data-testid="explore-action-fullscreen-hud-subtitle"
              className="truncate text-[11px] font-medium leading-tight text-[var(--ps-text-muted)]"
            >
              {isSheetOpen ? subtitle : `${subtitle} · tap to expand`}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={isSheetOpen ? collapse : handleExpand}
          aria-label={isSheetOpen ? 'Collapse panel' : 'Expand panel'}
          data-testid="explore-action-fullscreen-hud-chevron"
          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] cursor-pointer"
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
          aria-label="Close"
          data-testid="explore-action-fullscreen-hud-close-btn"
          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {/* Always mounted: keeps cart / form input alive while collapsed */}
      <div
        ref={bodyScrollRef}
        id="explore-action-fullscreen-hud-body"
        data-testid="explore-action-fullscreen-hud-body"
        className={
          isSheetOpen
            ? 'w-full flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain border-t border-[var(--ps-border)] pt-4 pb-6 px-4'
            : 'hidden'
        }
      >
        <UniversalActionBody target={target} onClose={onClose} />
      </div>

      {showStickyActionFooter && (
        <div
          data-testid="explore-action-fullscreen-hud-footer"
          className="shrink-0 border-t border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-2 flex items-center justify-between gap-2.5"
        >
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold text-[var(--ps-text)]">
              {subtitle}
            </p>
            <p className="truncate text-[10px] text-[var(--ps-text-muted)]">
              {target.listingTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={handlePinnedActionClick}
            data-testid="explore-action-fullscreen-hud-cta"
            className="inline-flex min-h-[44px] h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-3.5 text-xs font-bold text-[var(--btn-primary-fg,var(--ps-accent-fg))] shadow-2xs transition-opacity hover:opacity-95 whitespace-nowrap cursor-pointer"
          >
            <span>{stickyFooterLabel}</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

export function ExploreActionFullscreenHud(props: ExploreActionFullscreenHudProps) {
  const { target } = props;
  if (target.kind === 'booking') {
    return (
      <BookingFullscreenHud
        key={target.listingId}
        listingId={target.listingId}
        listingTitle={target.listingTitle}
        listingVertical={target.listingVertical}
        initialMode={target.initialMode}
        initialResourceId={target.initialResourceId}
        initialScheduleId={target.initialScheduleId}
        initialCheckIn={target.initialCheckIn}
        initialCheckOut={target.initialCheckOut}
        defaultExpanded={props.defaultExpanded}
        expandSignal={props.expandSignal}
        isSuppressed={props.isSuppressed}
        onClose={props.onClose}
        onExpandedChange={props.onExpandedChange}
        onLiveSummaryChange={props.onBookingLiveSummaryChange}
      />
    );
  }
  if (target.kind === 'pnd') return null;
  return <GenericActionHud key={`${target.kind}:${target.listingId}`} {...props} />;
}

export default ExploreActionFullscreenHud;
