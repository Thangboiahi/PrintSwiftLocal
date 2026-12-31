import React, { Suspense } from 'react';
import { requireOwnedListing } from '@/lib/auth/owner-entity-guard';
import { PropertyMiniWorkspaceClient } from '@/components/workspaces/owner/PropertyMiniWorkspaceClient';

export const dynamic = 'force-dynamic';

export default async function OwnerPropertyMiniWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { listing, siblingListings } = await requireOwnedListing(id, 'property');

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
      <PropertyMiniWorkspaceClient
        listing={listing}
        siblingListings={siblingListings}
      />
    </Suspense>
  );
}
