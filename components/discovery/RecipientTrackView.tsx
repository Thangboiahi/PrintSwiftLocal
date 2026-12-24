'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { APIProvider, Map as GoogleMap } from '@vis.gl/react-google-maps';
import { ArrowLeft, MapPin, ShieldCheck } from 'lucide-react';
import {
  LiveTrackingMapLayer,
  LiveTrackingOverlay,
  type LiveTrackingPayload,
} from '@/components/discovery/LiveTrackingOverlay';

const DEFAULT_CENTER = { lat: 24.3335, lng: 93.6978 };

export function RecipientTrackView({ shareToken }: { shareToken: string }) {
  const [tracking, setTracking] = useState<LiveTrackingPayload | null>(null);
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '';
  const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || undefined;

  const initialCenter = useMemo(() => {
    if (tracking?.telemetry) {
      return { lat: tracking.telemetry.lat, lng: tracking.telemetry.lng };
    }
    if (
      typeof tracking?.route_meta?.origin?.lat === 'number' &&
      typeof tracking?.route_meta?.origin?.lng === 'number'
    ) {
      return { lat: tracking.route_meta.origin.lat, lng: tracking.route_meta.origin.lng };
    }
    return DEFAULT_CENTER;
  }, [tracking]);

  if (!shareToken) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-[var(--ps-bg)] text-[var(--ps-text)] p-6">
        <div className="max-w-md w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-6 text-center space-y-3 shadow-lg">
          <MapPin className="w-8 h-8 mx-auto text-[var(--ps-text-muted)]" />
          <h1 className="text-lg font-extrabold">Missing Tracking Link</h1>
          <p className="text-sm text-[var(--ps-text-muted)]">
            Ask the sender to tap &ldquo;Share Live ETA&rdquo; on their active delivery to send you a fresh tracking link.
          </p>
          <Link
            href="/explore"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] px-4 text-sm font-bold"
          >
            Open Explore Map
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="relative h-[100dvh] w-full overflow-hidden bg-[var(--ps-bg)] text-[var(--ps-text)]">
      {/* Top minimal header */}
      <header className="pointer-events-none fixed top-0 inset-x-0 z-[74] flex items-center justify-between p-3 gap-2">
        <Link
          href="/explore"
          className="pointer-events-auto inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-3.5 text-xs font-extrabold shadow-lg backdrop-blur-md"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>DD oodle</span>
        </Link>
        <div className="pointer-events-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-3 text-[11px] font-bold text-[var(--ps-text-muted)] shadow-lg backdrop-blur-md">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Read-only ETA · Private</span>
        </div>
      </header>

      {/* Live Map */}
      {apiKey ? (
        <APIProvider apiKey={apiKey}>
          <GoogleMap
            defaultCenter={initialCenter}
            defaultZoom={14}
            mapId={mapId}
            disableDefaultUI
            gestureHandling="greedy"
            className="h-full w-full"
          >
            <LiveTrackingMapLayer tracking={tracking} />
          </GoogleMap>
        </APIProvider>
      ) : (
        <div className="h-full w-full flex items-center justify-center bg-[var(--ps-surface-alt)]">
          <div className="text-center space-y-1 px-6">
            <MapPin className="w-7 h-7 mx-auto text-emerald-600" />
            <p className="text-xs font-bold text-[var(--ps-text-muted)]">Live ETA Tracking View</p>
          </div>
        </div>
      )}

      {/* Floating Uber-style Status Overlay */}
      <LiveTrackingOverlay
        entityType="pnd_delivery"
        shareToken={shareToken}
        onDataChange={setTracking}
      />
    </main>
  );
}
