import React from 'react';

export default function ExploreLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading map workspace"
      data-testid="explore-loading-skeleton"
      className="relative min-h-dvh h-dvh w-full overflow-hidden bg-[var(--ps-bg)] flex flex-col"
    >
      {/* Top Navbar Placeholder */}
      <div
        data-testid="explore-skeleton-navbar"
        className="h-14 w-full px-4 flex items-center justify-between bg-[var(--ps-surface)] border-b border-[var(--ps-border)] shrink-0"
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full dd-shimmer" />
          <div className="h-5 w-28 rounded-lg dd-shimmer" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-9 w-9 rounded-xl dd-shimmer" />
          <div className="h-9 w-24 rounded-xl dd-shimmer" />
        </div>
      </div>

      {/* Filter Bar Placeholder */}
      <div className="p-3 flex items-center gap-2 overflow-hidden shrink-0">
        <div className="h-10 w-32 rounded-full dd-shimmer shrink-0" />
        <div className="h-10 w-44 rounded-full dd-shimmer shrink-0" />
        <div className="h-10 w-28 rounded-full dd-shimmer shrink-0" />
      </div>

      {/* Main Map Canvas Placeholder (zero center pill) */}
      <div className="relative flex-1 w-full bg-[var(--ps-surface-alt)]/50">
        <div className="absolute right-4 top-4 flex flex-col gap-2">
          <div className="w-11 h-11 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] dd-shimmer" />
        </div>
        <div className="absolute left-3 top-4 flex flex-col gap-2">
          <div className="w-11 h-28 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] dd-shimmer" />
        </div>
      </div>

      <span className="sr-only">Loading map...</span>
    </div>
  );
}
