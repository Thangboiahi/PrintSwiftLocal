'use client';

import React, { useMemo } from 'react';
import { SharedBulletinManager } from '@/components/workspaces/shared/SharedBulletinManager';
import type { Listing } from '@/lib/types';

export interface OwnerBulletinsPanelProps {
  mode: 'owner' | 'staff';
  listings: Listing[];
}

export function OwnerBulletinsPanel({
  mode,
  listings,
}: OwnerBulletinsPanelProps) {
  const stableListings = useMemo(() => listings, [listings]);

  return (
    <div
      data-testid="owner-bulletins-panel"
      className="w-full max-w-full min-w-0 space-y-4 overflow-x-hidden"
    >
      <SharedBulletinManager mode={mode} listings={stableListings} />
    </div>
  );
}

export default OwnerBulletinsPanel;
