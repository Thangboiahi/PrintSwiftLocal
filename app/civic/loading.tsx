import React from 'react';

export default function CivicLoading() {
  return (
    <div
      data-testid="civic-loading-skeleton"
      className="mx-auto w-full max-w-7xl px-4 sm:px-6 py-5 sm:py-6 space-y-5 bg-[var(--ps-bg)]"
    >
      <div className="space-y-3 border-b border-[var(--ps-border)] pb-4">
        <div className="h-6 w-64 max-w-full rounded-lg dd-shimmer" />
        <div className="h-10 w-full sm:w-80 rounded-xl dd-shimmer" />
        <div className="flex items-center gap-2 overflow-hidden">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-9 w-24 shrink-0 rounded-full dd-shimmer" />
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="h-4 w-24 rounded dd-shimmer" />
              <div className="h-5 w-16 rounded-full dd-shimmer" />
            </div>
            <div className="h-5 w-4/5 rounded dd-shimmer" />
            <div className="h-3.5 w-3/5 rounded dd-shimmer" />
          </div>
        ))}
      </div>
    </div>
  );
}
