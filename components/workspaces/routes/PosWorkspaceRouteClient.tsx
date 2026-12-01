'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { WorkspaceRouteHeaderBar } from '@/components/workspaces/shared/WorkspaceRouteHeaderBar';
import { GlobalErrorBoundary } from '@/components/shared/GlobalErrorBoundary';
import type { CanonicalWorkspaceHat } from '@/lib/auth/workspace-guard';
import type {
  PosListingSummary,
  PosMenuItem,
  PosProductItem,
  PosRegisterShift,
  PosVerticalMode,
} from '@/lib/pos/types';

const PosTerminalClient = dynamic(
  () => import('@/components/workspaces/pos/PosTerminalClient'),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto max-w-[1440px] px-3 sm:px-5 py-4 space-y-4">
        <div className="dd-shimmer h-14 w-full rounded-2xl border border-[var(--ps-border)]" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 space-y-3">
            <div className="dd-shimmer h-12 w-full rounded-2xl border border-[var(--ps-border)]" />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="dd-shimmer h-36 rounded-2xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-36 rounded-2xl border border-[var(--ps-border)]" />
              <div className="dd-shimmer h-36 rounded-2xl border border-[var(--ps-border)]" />
            </div>
          </div>
          <div className="lg:col-span-4">
            <div className="dd-shimmer h-96 rounded-2xl border border-[var(--ps-border)]" />
          </div>
        </div>
      </div>
    ),
  }
);

export interface PosWorkspaceRouteClientProps {
  authorizedHats: CanonicalWorkspaceHat[];
  hatCounts?: Partial<Record<CanonicalWorkspaceHat, number>>;
  operatorName: string;
  initialListings: PosListingSummary[];
  initialListingId?: string | null;
  initialMode?: PosVerticalMode | null;
  initialShift: PosRegisterShift | null;
  initialProducts: PosProductItem[];
  initialMenuItems: PosMenuItem[];
  initialCanUsePos?: boolean;
  initialPlanName?: string;
  isSuperAdminBypass?: boolean;
}

export function PosWorkspaceRouteClient({
  authorizedHats,
  hatCounts,
  operatorName,
  initialListings,
  initialListingId = null,
  initialMode = null,
  initialShift,
  initialProducts,
  initialMenuItems,
  initialCanUsePos = true,
  initialPlanName = 'Current Plan',
  isSuperAdminBypass = false,
}: PosWorkspaceRouteClientProps) {
  const activeHat: CanonicalWorkspaceHat = authorizedHats.includes('owner')
    ? 'owner'
    : authorizedHats.includes('staff')
      ? 'staff'
      : 'master_control';

  return (
    <div className="w-full min-w-0 max-w-full overflow-x-clip bg-[var(--ps-bg)] text-[var(--ps-text)] min-h-[calc(100dvh-var(--app-header-height,56px))]">
      <WorkspaceRouteHeaderBar
        activeHat={activeHat}
        authorizedHats={authorizedHats}
        hatCounts={hatCounts}
        focusListingId={initialListingId}
      />
      <div className="w-full min-w-0 max-w-full overflow-x-clip">
        <GlobalErrorBoundary contextLabel="POS Billing Terminal">
          <PosTerminalClient
            authorizedHats={authorizedHats}
            operatorName={operatorName}
            initialListings={initialListings}
            initialListingId={initialListingId}
            initialMode={initialMode}
            initialShift={initialShift}
            initialProducts={initialProducts}
            initialMenuItems={initialMenuItems}
            initialCanUsePos={initialCanUsePos}
            initialPlanName={initialPlanName}
            isSuperAdminBypass={isSuperAdminBypass}
          />
        </GlobalErrorBoundary>
      </div>
    </div>
  );
}

export default PosWorkspaceRouteClient;
