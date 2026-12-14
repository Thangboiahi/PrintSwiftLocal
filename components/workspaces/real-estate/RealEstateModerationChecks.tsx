'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { BadgeCheck, ChevronDown, ChevronUp, FileCheck2, Route, View } from 'lucide-react';
import { VirtualTourImmersiveModal } from '@/components/real-estate/VirtualTourImmersiveModal';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { ListingRealEstateProfile } from '@/lib/real-estate/types';
import { normalizePanoramaScenes } from '@/lib/real-estate/virtual-tour';
import { VA_NOC_LABELS, formatRoadPill } from '@/lib/real-estate/specs';
import { parsePlotRing } from '@/lib/maps/plot-snap';

const RealEstatePlotSatelliteMap = dynamic(
  () =>
    import('@/components/real-estate/RealEstatePlotSatelliteMap').then(
      (m) => m.RealEstatePlotSatelliteMap
    ),
  {
    ssr: false,
    loading: () => (
      <div className="dd-shimmer h-56 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]" />
    ),
  }
);

const PATTA_LABELS: Record<string, string> = {
  verified_patta: 'Clear Patta',
  village_authority: 'Village Authority',
  leasehold: 'Leasehold',
  not_applicable: 'N/A',
};

export interface RealEstateModerationChecksProps {
  listingId: string;
  listingTitle: string;
  coordinates?: { lat: number; lng: number } | null;
}

/**
 * v40r: Moderator "Property Checks" — Patta / Village Authority NOC, road specs,
 * 360° tour preview and a satellite polygon check. Loads lazily on expand so the
 * moderation list stays light.
 */
export function RealEstateModerationChecks({
  listingId,
  listingTitle,
  coordinates = null,
}: RealEstateModerationChecksProps) {
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<ListingRealEstateProfile | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);

  useEffect(() => {
    if (!open || loaded || !isSupabaseConfigured()) return;
    let active = true;
    (async () => {
      const { data } = await supabase
        .from('listing_real_estate_profiles')
        .select('*')
        .eq('listing_id', listingId)
        .maybeSingle();
      if (!active) return;
      setProfile((data as ListingRealEstateProfile | null) ?? null);
      setLoaded(true);
    })().catch(() => {
      if (active) setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [open, loaded, listingId]);

  const scenes = profile ? normalizePanoramaScenes(null, profile) : [];
  const ring = profile ? parsePlotRing(profile.boundary_geojson) : [];
  const road = formatRoadPill(profile);

  return (
    <div data-testid={`re-moderation-checks-${listingId}`} className="w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/8 px-3 text-xs font-bold text-violet-700 dark:text-violet-300 hover:bg-violet-500/14 cursor-pointer"
      >
        <FileCheck2 className="h-3.5 w-3.5" />
        Property Checks
        {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>

      {open && (
        <div className="mt-2 space-y-2.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-3">
          {!loaded ? (
            <div className="dd-shimmer h-24 w-full rounded-lg bg-[var(--ps-surface-alt)]" />
          ) : !profile ? (
            <p className="text-xs text-[var(--ps-text-muted)]">No property profile saved yet.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-bold ${
                    profile.patta_verified
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <BadgeCheck className="h-3.5 w-3.5" />
                  Patta: {PATTA_LABELS[profile.patta_status] || profile.patta_status}
                  {profile.patta_verified ? ' ✓ verified' : ' · unverified'}
                </span>
                <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 font-semibold text-[var(--ps-text)]">
                  VA NOC: {VA_NOC_LABELS[profile.village_authority_noc || ''] || 'Not stated'}
                </span>
                {road && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 font-semibold text-[var(--ps-text)]">
                    <Route className="h-3.5 w-3.5 text-violet-500" />
                    {road}
                  </span>
                )}
                <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-1 font-semibold text-[var(--ps-text)]">
                  Polygon: {ring.length >= 3 ? `${ring.length} corners` : 'none'}
                  {profile.show_exact_pin === false ? ' · exact pin hidden' : ''}
                </span>
                {scenes.length > 0 && (
                  <button
                    type="button"
                    data-testid={`re-moderation-tour-${listingId}`}
                    onClick={() => setTourOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 font-bold text-sky-700 dark:text-sky-300 cursor-pointer"
                  >
                    <View className="h-3.5 w-3.5" />
                    Preview 360° ({scenes.length})
                  </button>
                )}
              </div>
              <RealEstatePlotSatelliteMap
                listingId={listingId}
                coordinates={coordinates}
                boundaryGeoJson={profile.boundary_geojson}
                showExactPin
                layoutId={profile.layout_id ?? null}
                plotNumber={profile.plot_number ?? null}
                className="!h-56 sm:!h-64"
              />
              <VirtualTourImmersiveModal
                open={tourOpen}
                scenes={scenes}
                title={listingTitle}
                onClose={() => setTourOpen(false)}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default RealEstateModerationChecks;
