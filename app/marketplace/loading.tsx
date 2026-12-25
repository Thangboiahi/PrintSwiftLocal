import React from 'react';
import { MarketplaceGridSkeleton } from '@/components/shared/Skeletons';

export default function MarketplaceLoading() {
  return (
    <div
      data-testid="marketplace-loading-skeleton"
      className="mx-auto w-full max-w-7xl px-4 sm:px-6 py-5 sm:py-6 space-y-5 bg-[var(--ps-bg)]"
    >
      <div className="space-y-3 border-b border-[var(--ps-border)] pb-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-2">
            <div className="h-6 w-48 rounded-lg dd-shimmer" />
            <div className="h-3.5 w-72 max-w-full rounded dd-shimmer" />
          </div>
          <div className="h-10 w-full sm:w-72 rounded-xl dd-shimmer" />
        </div>
        <div className="flex items-center gap-2 overflow-hidden">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-8 w-24 shrink-0 rounded-full dd-shimmer"
            />
          ))}
        </div>
      </div>

      <MarketplaceGridSkeleton count={6} />
    </div>
  );
}
