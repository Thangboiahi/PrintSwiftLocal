'use client';

import React from 'react';
import { ModulePausedGuard } from '@/components/shared/ModulePausedGuard';
import { CommerceHubClient } from '@/components/marketplace/CommerceHubClient';

export default function MarketplacePage() {
  return (
    <ModulePausedGuard module="marketplace">
      <CommerceHubClient />
    </ModulePausedGuard>
  );
}
