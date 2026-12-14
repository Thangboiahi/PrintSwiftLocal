'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Expand, Map as MapIcon, Navigation, Route, View } from 'lucide-react';
import { VirtualTour360Lazy } from '@/components/real-estate/VirtualTour360Lazy';
import { VirtualTourImmersiveModal } from '@/components/real-estate/VirtualTourImmersiveModal';
import {
  normalizePanoramaScenes,
  type PanoramaScene,
} from '@/lib/real-estate/virtual-tour';
import {
  DEMARCATION_LABELS,
  FACING_LABELS,
  LAND_USE_LABELS,
  POSSESSION_LABELS,
  PREFERRED_TENANT_LABELS,
  ROAD_SURFACE_LABELS,
  TERRAIN_LABELS,
  VA_NOC_LABELS,
  WATER_SOURCE_LABELS,
  extendedSpecsFromProfile,
  floorLabel,
  formatMeters,
  formatPricePerSqft,
} from '@/lib/real-estate/specs';
import {
  directionsUrl,
  formatNearbyDistance,
  groupNearby,
} from '@/lib/real-estate/nearby';
import type { ListingRealEstateProfile } from '@/lib/real-estate/types';
import type { LatLngPoint } from '@/lib/types';
import { useNearbyEssentials } from './useNearbyEssentials';
import { LayoutPlotSwitcherChip } from './LayoutPlotSwitcherChip';

const RealEstatePlotSatelliteMap = dynamic(
  () =>
    import('@/components/real-estate/RealEstatePlotSatelliteMap').then(
      (m) => m.RealEstatePlotSatelliteMap
    ),
  {
    ssr: false,
    loading: () => (
      <div className="dd-shimmer h-72 sm:h-96 w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)]" />
    ),
  }
);

export interface RealEstateDetailExtrasProps {
  listingId: string;
  listingTitle: string;
  profile: ListingRealEstateProfile;
  coordinates?: LatLngPoint | null;
  /** Fallback named panoramas from `listings.panoramas_360` */
  listingPanoramas?: unknown;
  layoutName?: string | null;
  siblingPlots?: Array<{ listingId: string; title: string; plotNumber: string | null; availability: string | null }>;
}

type HeroTab = 'tour' | 'map';

function SpecCell({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2">
      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">{label}</div>
      <div className="truncate text-xs font-semibold text-[var(--ps-text)]">{value}</div>
    </div>
  );
}

export function RealEstateDetailExtras({
  listingId,
  listingTitle,
  profile,
  coordinates,
  listingPanoramas,
  layoutName: layoutNameProp = null,
  siblingPlots: siblingPlotsProp,
}: RealEstateDetailExtrasProps) {
  const [layoutData, setLayoutData] = useState<{
    name: string | null;
    siblings: NonNullable<RealEstateDetailExtrasProps['siblingPlots']>;
  } | null>(null);
  const layoutId = profile.layout_id ?? null;
  useEffect(() => {
    if (!layoutId || siblingPlotsProp || !isSupabaseConfigured()) return;
    let active = true;
    (async () => {
      const [{ data: layout }, { data: rows }] = await Promise.all([
        supabase.from('property_layouts').select('name').eq('id', layoutId).maybeSingle(),
        supabase
          .from('listing_real_estate_profiles')
          .select('listing_id, plot_number, availability_status')
          .eq('layout_id', layoutId)
          .neq('listing_id', listingId)
          .order('plot_number', { ascending: true })
          .limit(60),
      ]);
      if (!active) return;
      setLayoutData({
        name: (layout as { name?: string } | null)?.name ?? null,
        siblings: ((rows as Array<Record<string, unknown>> | null) || []).map((r) => ({
          listingId: String(r.listing_id),
          title: '',
          plotNumber: typeof r.plot_number === 'string' ? r.plot_number : null,
          availability: typeof r.availability_status === 'string' ? r.availability_status : null,
        })),
      });
    })().catch(() => {
      // optional enhancement
    });
    return () => {
      active = false;
    };
  }, [layoutId, listingId, siblingPlotsProp]);
  const layoutName = layoutNameProp ?? layoutData?.name ?? null;
  const siblingPlots = siblingPlotsProp ?? layoutData?.siblings ?? [];
  const scenes: PanoramaScene[] = useMemo(
    () => normalizePanoramaScenes({ panoramas_360: listingPanoramas } as never, profile),
    [listingPanoramas, profile]
  );
  const hasTour = scenes.length > 0;
  const [tab, setTab] = useState<HeroTab>(hasTour ? 'tour' : 'map');
  const [focusLayout, setFocusLayout] = useState(false);
  const [immersiveOpen, setImmersiveOpen] = useState(false);
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const specs = extendedSpecsFromProfile(profile);
  const showExactPin = profile.show_exact_pin !== false;
  const nearby = useNearbyEssentials(listingId);
  const nearbyGroups = nearby ? groupNearby(nearby) : [];

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('t')?.toLowerCase();
    if (t === 'tour' && hasTour) {
      queueMicrotask(() => {
        setTab('tour');
        setFocusLayout(false);
      });
    } else if (t === 'layout' || t === 'map') {
      queueMicrotask(() => {
        setTab('map');
        setFocusLayout(t === 'layout');
      });
    }
  }, [hasTour]);

  const pricePerSqft = formatPricePerSqft(profile.price_inr, profile.area_sqft, profile.deal_type);
  const specCells: Array<{ label: string; value: string }> = [];
  const push = (label: string, value: string | null | undefined) => {
    if (value) specCells.push({ label, value });
  };
  push('Price / sq.ft', pricePerSqft);
  push('Plot', profile.plot_number ? `#${profile.plot_number}${layoutName ? ` · ${layoutName}` : ''}` : null);
  push(
    'Main Road',
    specs.mainRoadDistanceM !== null
      ? `${specs.mainRoadName || 'Main road'} · ${formatMeters(specs.mainRoadDistanceM, !showExactPin)}`
      : specs.mainRoadName || null
  );
  push(
    'Approach Road',
    specs.approachRoadWidthFt || specs.approachRoadSurface
      ? [specs.approachRoadWidthFt ? `${specs.approachRoadWidthFt} ft` : '', ROAD_SURFACE_LABELS[specs.approachRoadSurface] || '']
          .filter(Boolean)
          .join(' · ')
      : null
  );
  push('Road Frontage', specs.roadFrontageFt !== null ? `${specs.roadFrontageFt} ft` : null);
  push('Corner Plot', specs.isCornerPlot ? 'Yes' : null);
  push('Terrain', TERRAIN_LABELS[specs.terrainType]);
  push('Retaining Wall', specs.hasRetainingWall ? 'Yes' : null);
  push('Demarcation', DEMARCATION_LABELS[specs.boundaryDemarcation]);
  push('Facing', FACING_LABELS[specs.facingDirection]);
  push('Village Authority NOC', VA_NOC_LABELS[specs.villageAuthorityNoc]);
  push('Possession', POSSESSION_LABELS[specs.possessionStatus]);
  push('Land Use', LAND_USE_LABELS[specs.landUseZone]);
  push('Water Source', WATER_SOURCE_LABELS[specs.waterSource]);
  push('Electricity', specs.terrainType || specs.waterSource ? (specs.electricityConnected ? 'Connected' : 'Not connected') : null);
  push('Floor', floorLabel(specs.floorNumber, specs.totalFloors));
  push('Preferred Tenants', PREFERRED_TENANT_LABELS[specs.preferredTenants]);
  push('Independent Meter', specs.hasIndependentMeter ? 'Yes' : null);
  push('Attached Bath', specs.hasAttachedBath ? 'Yes' : null);
  push('Balcony', specs.hasBalcony ? 'Yes' : null);
  push('Pets', specs.petsAllowed ? 'Allowed' : null);
  push(
    'Available From',
    specs.availableFromDate
      ? new Date(`${specs.availableFromDate}T00:00:00`).toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : null
  );

  return (
    <div className="space-y-4" data-testid="re-detail-extras" data-active-tab={tab}>
      {/* v40s: Plot #N of M in [Layout] switcher */}
      {layoutId && <LayoutPlotSwitcherChip listingId={listingId} layoutId={layoutId} />}

      {/* Hero: 360° Tour / Satellite Plot Map */}
      <div className="space-y-2">
        <div role="tablist" aria-label="Property views" className="flex gap-1.5">
          {hasTour && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'tour'}
              data-testid="re-hero-tab-tour"
              onClick={() => setTab('tour')}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                tab === 'tour'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <View className="h-3.5 w-3.5" /> 360° Tour
              <span className="opacity-75">· {scenes.length}</span>
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'map'}
            data-testid="re-hero-tab-map"
            onClick={() => setTab('map')}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              tab === 'map'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" /> Plot Map
          </button>
          {hasTour && tab === 'tour' && (
            <button
              type="button"
              data-testid="re-hero-tour-expand"
              onClick={() => setImmersiveOpen(true)}
              aria-label="Open tour full screen"
              className="ml-auto inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <Expand className="h-4 w-4" />
            </button>
          )}
        </div>

        {tab === 'tour' && hasTour ? (
          <div className="overflow-hidden rounded-xl border border-[var(--ps-border)]">
            <VirtualTour360Lazy
              scenes={scenes}
              title={listingTitle}
              variant="inline"
              height="360px"
              onSceneChange={(id: string) => setActiveSceneId(id)}
            />
          </div>
        ) : (
          <RealEstatePlotSatelliteMap
            listingId={listingId}
            coordinates={coordinates ?? null}
            boundaryGeoJson={profile.boundary_geojson}
            showExactPin={showExactPin}
            layoutId={profile.layout_id ?? null}
            plotNumber={profile.plot_number ?? null}
            focusLayout={focusLayout}
          />
        )}
      </div>

      {/* Full specs grid */}
      {specCells.length > 0 && (
        <div data-testid="re-detail-specs-grid" className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-[var(--ps-text)]">
            <Route className="h-4 w-4 text-violet-500" /> Road, Land &amp; Living Specs
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {specCells.map((c) => (
              <SpecCell key={c.label} label={c.label} value={c.value} />
            ))}
          </div>
        </div>
      )}

      {/* Sibling plots in the same layout */}
      {siblingPlots.length > 0 && (
        <div id="layout-plots" data-testid="re-detail-layout-plots" className="space-y-2 scroll-mt-24">
          <h3 className="text-sm font-bold text-[var(--ps-text)]">
            {siblingPlots.length} other plot{siblingPlots.length === 1 ? '' : 's'} in {layoutName || 'this layout'}
          </h3>
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            {siblingPlots.map((s) => (
              <Link
                key={s.listingId}
                href={`/listing/${s.listingId}`}
                className="min-h-[44px] shrink-0 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 text-xs hover:border-violet-500/60"
              >
                <div className="font-bold text-[var(--ps-text)]">Plot #{s.plotNumber || '—'}</div>
                <div className="text-[10px] font-semibold text-[var(--ps-text-muted)]">
                  {s.availability === 'sold_rented'
                    ? 'Sold'
                    : s.availability === 'under_offer'
                      ? 'Under Offer'
                      : 'Available'}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Neighborhood & Nearby Essentials */}
      {nearbyGroups.length > 0 && (
        <div data-testid="re-detail-nearby" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--ps-text)]">Neighborhood &amp; Nearby Essentials</h3>
            {nearby?.is_approximate && (
              <span className="text-[10px] font-semibold text-[var(--ps-text-muted)]">Approx. distances</span>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {nearbyGroups.map((g) => (
              <div key={g.group} className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-2.5">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  {g.label}
                </div>
                <ul className="space-y-1">
                  {g.items.map((it) => (
                    <li key={it.id} className="flex items-center gap-2">
                      <Link
                        href={`/explore?listing=${it.id}`}
                        className="inline-flex min-h-[44px] min-w-0 flex-1 items-center truncate py-1 text-xs font-semibold text-[var(--ps-text)] hover:text-[var(--ps-accent)]"
                      >
                        {it.title}
                      </Link>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--ps-text-muted)]">
                        {formatNearbyDistance(it)}
                      </span>
                      {typeof it.lat === 'number' && typeof it.lng === 'number' && (
                        <a
                          href={directionsUrl(it.lat, it.lng)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Directions to ${it.title}`}
                          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-accent)]"
                        >
                          <Navigation className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      <VirtualTourImmersiveModal
        open={immersiveOpen}
        scenes={scenes}
        title={listingTitle}
        startSceneId={activeSceneId}
        onClose={() => setImmersiveOpen(false)}
      />
    </div>
  );
}

export default RealEstateDetailExtras;
