'use client';

/**
 * Lazy (next/dynamic, ssr:false) entry point for the 360° Virtual Tour viewer.
 * Public pages MUST import from here so Photo Sphere Viewer + three.js stay out of the
 * initial bundle and only download when a tour is actually rendered.
 */

import dynamic from 'next/dynamic';
import type { VirtualTour360ViewerProps } from '@/components/real-estate/VirtualTour360Viewer';

export type { VirtualTour360ViewerProps, VirtualTourPick } from '@/components/real-estate/VirtualTour360Viewer';

export const VirtualTour360Lazy = dynamic<VirtualTour360ViewerProps>(
  () => import('@/components/real-estate/VirtualTour360Viewer').then((m) => m.VirtualTour360Viewer),
  {
    ssr: false,
    loading: () => (
      <div
        className="dd-shimmer h-full min-h-[260px] w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]"
        aria-label="Loading 360° tour"
      />
    ),
  }
);

export default VirtualTour360Lazy;
