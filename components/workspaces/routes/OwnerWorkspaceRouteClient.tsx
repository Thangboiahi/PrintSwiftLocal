'use client';

import React, { useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { triggerUnmountOverlaysToMap } from '@/components/navigation/Breadcrumbs';
import { WorkspaceRouteHeaderBar } from '@/components/workspaces/shared/WorkspaceRouteHeaderBar';
import { GlobalErrorBoundary } from '@/components/shared/GlobalErrorBoundary';
import type { OwnerTab } from '@/components/workspaces/OwnerStaffWorkspace';
import type { CanonicalWorkspaceHat } from '@/lib/auth/workspace-guard';

const OwnerStaffWorkspace = dynamic(
  () => import('@/components/workspaces/OwnerStaffWorkspace'),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto max-w-7xl px-4 py-6 space-y-4">
        <div className="dd-shimmer h-12 w-full rounded-2xl border border-[var(--ps-border)]" />
        <div className="dd-shimmer h-72 w-full rounded-2xl border border-[var(--ps-border)]" />
      </div>
    ),
  }
);

export interface OwnerWorkspaceRouteClientProps {
  authorizedHats: CanonicalWorkspaceHat[];
  hatCounts?: Partial<Record<CanonicalWorkspaceHat, number>>;
  initialListingId?: string | null;
  initialTab?: string | null;
  initialPlanSlug?: string | null;
  initialBillingCycle?: string | null;
}

const VALID_OWNER_TABS = new Set<OwnerTab>([
  'overview',
  'listings',
  'pos_counter',
  'shop_kitchen',
  'real_estate',
  'bookings_stays',
  'print_digital',
  'marketplace',
  'bulletins',
  'plans_trials',
  'vehicles',
  'catalogues',
  'enquiries',
  'reviews',
  'analytics',
  'staff',
  'pick_n_drop',
]);

function normalizeInitialOwnerTab(rawTab: string | null | undefined): OwnerTab | undefined {
  const t = String(rawTab || '').trim().toLowerCase();
  if (!t) return undefined;
  if (t === 'subscription' || t === 'plans' || t === 'plans_trials') return 'plans_trials';
  if (t === 'print_orders' || t === 'print' || t === 'print_digital') return 'print_digital';
  if (t === 'orders' || t === 'commerce' || t === 'shop_kitchen') return 'shop_kitchen';
  if (t === 'bookings' || t === 'bookings_stays') return 'bookings_stays';
  if (t === 'pos' || t === 'pos_counter') return 'pos_counter';
  if (t === 'businesses' || t === 'my_businesses' || t === 'storefronts' || t === 'listings') return 'listings';
  if (t === 'fleet' || t === 'vehicle_fleet' || t === 'vehicles_fleet' || t === 'vehicles') return 'vehicles';
  if (t === 'properties' || t === 'property' || t === 'real_estate' || t === 'real-estate' || t === 'site_visits') return 'real_estate';
  if (VALID_OWNER_TABS.has(t as OwnerTab)) return t as OwnerTab;
  return undefined;
}

export function OwnerWorkspaceRouteClient({
  authorizedHats,
  hatCounts,
  initialListingId = null,
  initialTab = null,
  initialPlanSlug = null,
  initialBillingCycle = null,
}: OwnerWorkspaceRouteClientProps) {
  const router = useRouter();
  const resolvedInitialTab = normalizeInitialOwnerTab(initialTab);

  const handleOpenListingOnMap = useCallback(
    (listingId: string) => {
      triggerUnmountOverlaysToMap();
      if (listingId && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('printswift:focus-map-listing', {
            detail: { listingId },
          })
        );
      }
      router.push('/explore');
    },
    [router]
  );

  return (
    <div className="w-full min-w-0 max-w-full overflow-x-clip bg-[var(--ps-bg)] text-[var(--ps-text)] min-h-[calc(100dvh-var(--app-header-height,56px))]">
      <WorkspaceRouteHeaderBar
        activeHat="owner"
        authorizedHats={authorizedHats}
        hatCounts={hatCounts}
        focusListingId={initialListingId}
      />
      <div className="w-full min-w-0 max-w-full overflow-x-clip">
        <GlobalErrorBoundary contextLabel="Owner Workspace">
          <OwnerStaffWorkspace
            forcedRole="owner"
            initialListingId={initialListingId}
            initialTab={resolvedInitialTab}
            initialPlanSlug={initialPlanSlug}
            initialBillingCycle={initialBillingCycle}
            onOpenListingOnMap={handleOpenListingOnMap}
          />
        </GlobalErrorBoundary>
      </div>
    </div>
  );
}

export default OwnerWorkspaceRouteClient;
