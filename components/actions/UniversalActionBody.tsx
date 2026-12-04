'use client';

/**
 * UniversalActionBody — the ONE renderer for every in-place listing action.
 *
 * Mounted by all three UniversalActionHost presentations:
 *   - `/explore` drawer / sidebar (`panelMode === 'action'`)
 *   - `/explore` fullscreen map (`ExploreActionFullscreenHud`)
 *   - everywhere else (`UniversalActionModal`)
 *
 * Booking and Enquiry are self-fetching. Print / Restaurant / Shop / Site-visit load
 * their profile + menu/catalogue client-side from `/api/listings/:id/action-context`
 * (same data the `/listing/[id]` page renders) behind a `.dd-shimmer` skeleton.
 * Heavy bodies are `next/dynamic` chunks so `/explore` stays light until used.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { UnifiedBookingLiveSummary } from '@/components/bookings/UnifiedBookingFlow';
import type {
  ListingActionContext,
  ListingActionContextKind,
} from '@/lib/actions/load-listing-action-context';
import type { UniversalActionTarget } from '@/lib/discovery/listing-actions';

function ActionBodySkeleton() {
  return (
    <div
      data-testid="universal-action-skeleton"
      aria-busy="true"
      aria-label="Loading"
      className="space-y-3"
    >
      <div className="dd-shimmer h-5 w-2/3 rounded-lg" />
      <div className="dd-shimmer h-24 w-full rounded-2xl" />
      <div className="grid grid-cols-2 gap-2.5">
        <div className="dd-shimmer h-20 rounded-xl" />
        <div className="dd-shimmer h-20 rounded-xl" />
      </div>
      <div className="dd-shimmer h-11 w-full rounded-xl" />
    </div>
  );
}

const UnifiedBookingFlow = dynamic(
  () =>
    import('@/components/bookings/UnifiedBookingFlow').then(
      (m) => m.UnifiedBookingFlow
    ),
  { ssr: false, loading: () => <ActionBodySkeleton /> }
);
const PrintOrderClient = dynamic(
  () =>
    import('@/components/print-orders/PrintOrderClient').then(
      (m) => m.PrintOrderClient
    ),
  { ssr: false, loading: () => <ActionBodySkeleton /> }
);
const RestaurantMenuClient = dynamic(
  () =>
    import('@/components/verticals/restaurants/RestaurantMenuClient').then(
      (m) => m.RestaurantMenuClient
    ),
  { ssr: false, loading: () => <ActionBodySkeleton /> }
);
const ShopStorefrontClient = dynamic(
  () =>
    import('@/components/verticals/shops/ShopStorefrontClient').then(
      (m) => m.ShopStorefrontClient
    ),
  { ssr: false, loading: () => <ActionBodySkeleton /> }
);
const RealEstateDetailClient = dynamic(
  () =>
    import('@/components/verticals/real-estate/RealEstateDetailClient').then(
      (m) => m.RealEstateDetailClient
    ),
  { ssr: false, loading: () => <ActionBodySkeleton /> }
);
const EnquiryForm = dynamic(
  () => import('@/components/discovery/EnquiryForm').then((m) => m.EnquiryForm),
  { ssr: false, loading: () => <ActionBodySkeleton /> }
);

type ContextState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: ListingActionContext };

/** Client loader for the embedded vertical bodies (aborts on unmount / target change). */
export function useListingActionContext(
  listingId: string,
  kind: ListingActionContextKind | null
): { state: ContextState; reload: () => void } {
  const [state, setState] = useState<ContextState>({ status: 'loading' });
  const [seq, setSeq] = useState(0);

  useEffect(() => {
    if (!kind) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) setState({ status: 'loading' });
    });
    fetch(
      `/api/listings/${encodeURIComponent(listingId)}/action-context?kind=${kind}`,
      { signal: controller.signal, credentials: 'same-origin' }
    )
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as
          | (ListingActionContext & { error?: string })
          | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !body || body.error) {
          setState({
            status: 'error',
            message:
              body?.error ||
              'This listing is not available for this action right now.',
          });
          return;
        }
        setState({ status: 'ready', data: body });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState({
          status: 'error',
          message: 'Network error — check your connection and retry.',
        });
      });
    return () => controller.abort();
  }, [listingId, kind, seq]);

  const reload = useCallback(() => setSeq((n) => n + 1), []);
  return { state, reload };
}

export interface UniversalActionBodyProps {
  target: UniversalActionTarget;
  onClose: () => void;
  onBooked?: () => void;
  onBookingLiveSummaryChange?: (summary: UnifiedBookingLiveSummary) => void;
}

function ActionErrorState({
  message,
  listingId,
  onRetry,
}: {
  message: string;
  listingId: string;
  onRetry: () => void;
}) {
  return (
    <div
      data-testid="universal-action-error"
      className="rounded-2xl border border-amber-500/30 bg-amber-500/8 p-4 space-y-3 text-xs"
    >
      <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="font-semibold">{message}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Retry</span>
        </button>
        <Link
          href={`/listing/${encodeURIComponent(listingId)}`}
          className="inline-flex min-h-[44px] items-center rounded-xl px-3.5 font-bold text-[var(--ps-accent)] hover:underline"
        >
          View full listing
        </Link>
      </div>
    </div>
  );
}

const CONTEXT_KINDS: ReadonlySet<string> = new Set([
  'print',
  'restaurant',
  'shop',
  'visit',
]);

export function UniversalActionBody({
  target,
  onClose,
  onBooked,
  onBookingLiveSummaryChange,
}: UniversalActionBodyProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const contextKind = CONTEXT_KINDS.has(target.kind)
    ? (target.kind as ListingActionContextKind)
    : null;
  const { state, reload } = useListingActionContext(target.listingId, contextKind);

  // Ensure the hosting scroll container (inline drawer, sidebar, HUD, or modal)
  // starts cleanly at top (Step 1) when a new action opens or finishes loading.
  useEffect(() => {
    const resetParentScroll = () => {
      let node: HTMLElement | null = rootRef.current?.parentElement ?? null;
      while (node && node !== document.body) {
        const style = window.getComputedStyle(node);
        const overflowY = style.overflowY;
        if (
          (overflowY === 'auto' || overflowY === 'scroll') &&
          node.scrollTop > 0
        ) {
          node.scrollTop = 0;
          break;
        }
        node = node.parentElement;
      }
    };
    resetParentScroll();
    const rafId = requestAnimationFrame(resetParentScroll);
    return () => cancelAnimationFrame(rafId);
  }, [target.kind, target.listingId, state.status]);

  let content: React.ReactNode = null;

  if (target.kind === 'booking') {
    content = (
      <UnifiedBookingFlow
        key={target.listingId}
        listingId={target.listingId}
        listingTitle={target.listingTitle}
        listingVertical={target.listingVertical}
        initialMode={target.initialMode}
        initialResourceId={target.initialResourceId}
        initialScheduleId={target.initialScheduleId}
        initialCheckIn={target.initialCheckIn}
        initialCheckOut={target.initialCheckOut}
        embeddedInModal
        compactSingleColumn
        onClose={onClose}
        onBooked={onBooked}
        onLiveSummaryChange={onBookingLiveSummaryChange}
      />
    );
  } else if (target.kind === 'enquiry') {
    content = (
      <div data-testid="universal-action-enquiry" className="w-full min-w-0 max-w-none">
        <EnquiryForm
          listingId={target.listingId}
          listingTitle={target.listingTitle}
          embedded
        />
      </div>
    );
  } else if (contextKind) {
    if (state.status === 'loading') {
      content = <ActionBodySkeleton />;
    } else if (state.status === 'error') {
      content = (
        <ActionErrorState
          message={state.message}
          listingId={target.listingId}
          onRetry={reload}
        />
      );
    } else {
      const ctx = state.data;
      switch (ctx.kind) {
        case 'print':
          content = ctx.listing ? (
            <div data-testid="universal-action-print" className="w-full min-w-0 max-w-none">
              <PrintOrderClient
                listing={ctx.listing}
                profile={ctx.profile}
                hasActiveEntitlement={ctx.hasActiveEntitlement}
                isPrintModuleEnabled={ctx.isPrintModuleEnabled}
                hubPauseMessage={ctx.hubPauseMessage}
                embedded
              />
            </div>
          ) : null;
          break;
        case 'restaurant':
          content = (
            <div data-testid="universal-action-restaurant" className="w-full min-w-0 max-w-none">
              <RestaurantMenuClient
                listingId={ctx.listing.id}
                listingTitle={ctx.listing.title}
                listingLocality={ctx.listing.locality}
                listingLat={ctx.listing.lat}
                listingLng={ctx.listing.lng}
                contactPhone={ctx.listing.contactPhone}
                profile={ctx.profile}
                menuItems={ctx.menuItems}
                hasActiveEntitlement={ctx.hasActiveEntitlement}
                isModuleEnabled={ctx.isModuleEnabled}
                canPayUpi={ctx.canPayUpi}
                canPayManual={ctx.canPayManual}
                canDispatchPnd={ctx.canDispatchPnd}
                canBookTable={ctx.canBookTable}
                escrowRequired={ctx.escrowRequired}
                initialView={target.initialView ?? 'menu'}
                embedded
              />
            </div>
          );
          break;
        case 'shop':
          content = (
            <div data-testid="universal-action-shop" className="w-full min-w-0 max-w-none">
              <ShopStorefrontClient
                listingId={ctx.listing.id}
                listingTitle={ctx.listing.title}
                listingLocality={ctx.listing.locality}
                listingLat={ctx.listing.lat}
                listingLng={ctx.listing.lng}
                contactPhone={ctx.listing.contactPhone}
                profile={ctx.profile}
                products={ctx.products}
                hasActiveEntitlement={ctx.hasActiveEntitlement}
                isModuleEnabled={ctx.isModuleEnabled}
                canPayUpi={ctx.canPayUpi}
                canPayManual={ctx.canPayManual}
                canDispatchPnd={ctx.canDispatchPnd}
                escrowRequired={ctx.escrowRequired}
                embedded
              />
            </div>
          );
          break;
        case 'visit':
          content = (
            <div data-testid="universal-action-visit" className="w-full min-w-0 max-w-none">
              <RealEstateDetailClient
                listingId={ctx.listing.id}
                listingTitle={ctx.listing.title}
                listingLocality={ctx.listing.locality}
                contactPhone={ctx.listing.contactPhone}
                profile={ctx.profile}
                existingVisitRequest={ctx.existingVisitRequest}
                isModuleEnabled={ctx.isModuleEnabled}
                variant="visit"
              />
            </div>
          );
          break;
        default:
          content = null;
      }
    }
  }

  if (!content) return null;
  return (
    <div
      ref={rootRef}
      data-testid="universal-action-body-root"
      className="w-full min-w-0 max-w-none overflow-x-hidden"
    >
      {content}
    </div>
  );
}

export default UniversalActionBody;
