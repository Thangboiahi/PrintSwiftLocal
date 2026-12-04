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

import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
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
  const isSheetOpen = isExpanded && !isSuppressed;
  const collapse = useCallback(() => setIsExpanded(false), []);

  useEffect(() => {
    onExpandedChange?.(isSheetOpen);
  }, [isSheetOpen, onExpandedChange]);

  useEffect(() => () => onExpandedChange?.(false), [onExpandedChange]);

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

  return (
    <div
      data-testid="explore-action-fullscreen-hud"
      data-action-kind={target.kind}
      data-state={isSheetOpen ? 'expanded' : 'collapsed'}
      className={`pointer-events-auto absolute bottom-4 inset-x-3 z-40 mx-auto max-w-xl flex flex-col overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl transition-all duration-200 ${
        isSuppressed ? 'hidden' : ''
      } ${isSheetOpen ? 'max-h-[min(84dvh,calc(100%-2rem))]' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      role="region"
      aria-label={`${subtitle} — ${target.listingTitle}`}
    >
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={isSheetOpen ? collapse : handleExpand}
          aria-expanded={isSheetOpen}
          aria-controls="explore-action-fullscreen-hud-body"
          data-testid="explore-action-fullscreen-hud-toggle"
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] cursor-pointer"
        >
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs">
            <UniversalActionGlyph target={target} className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-bold text-[var(--ps-text)] leading-tight">
              {target.listingTitle}
            </p>
            <p className="mt-0.5 truncate text-[11px] font-medium text-[var(--ps-text-muted)]">
              {isSheetOpen ? subtitle : `${subtitle} · tap to continue`}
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
        id="explore-action-fullscreen-hud-body"
        data-testid="explore-action-fullscreen-hud-body"
        className={
          isSheetOpen
            ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-[var(--ps-border)] p-3 pb-4'
            : 'hidden'
        }
      >
        <UniversalActionBody target={target} onClose={onClose} />
      </div>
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
