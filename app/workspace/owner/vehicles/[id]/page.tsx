import React, { Suspense } from 'react';
import { requireOwnedVehicle } from '@/lib/auth/owner-entity-guard';
import { VehicleMiniWorkspaceClient } from '@/components/workspaces/owner/VehicleMiniWorkspaceClient';

export const dynamic = 'force-dynamic';

export default async function OwnerVehicleMiniWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { vehicle, siblingVehicles } = await requireOwnedVehicle(id);

  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-6xl p-4 space-y-4">
          <div className="dd-shimmer h-28 w-full rounded-2xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-12 w-full rounded-xl border border-[var(--ps-border)]" />
          <div className="dd-shimmer h-64 w-full rounded-2xl border border-[var(--ps-border)]" />
        </div>
      }
    >
      <VehicleMiniWorkspaceClient
        vehicle={vehicle}
        siblingVehicles={siblingVehicles}
      />
    </Suspense>
  );
}
