import React from 'react';
import { BookingsGridSkeleton } from '@/components/shared/Skeletons';

export default function BookingsLoading() {
  return (
    <div
      data-testid="bookings-loading-skeleton"
      className="mx-auto w-full max-w-7xl px-4 sm:px-6 py-5 sm:py-6 space-y-5 bg-[var(--ps-bg)]"
    >
      <div className="space-y-3 border-b border-[var(--ps-border)] pb-4">
        <div className="h-6 w-56 max-w-full rounded-lg dd-shimmer" />
        <div className="flex items-center gap-2 overflow-hidden">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="h-9 w-24 shrink-0 rounded-xl dd-shimmer" />
          ))}
        </div>
      </div>
      <BookingsGridSkeleton count={6} />
    </div>
  );
}
