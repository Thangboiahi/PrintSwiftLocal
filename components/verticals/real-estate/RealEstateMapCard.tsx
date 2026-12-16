'use client';

import React, { useCallback, useState } from 'react';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import { useHydrated } from '@/hooks/useHydrated';
import {
  BadgeCheck,
  Bookmark,
  Building2,
  Loader2,
  MapPin,
  Navigation,
  Route,
  View,
  X,
} from 'lucide-react';
import { formatPricePerSqft, formatRoadPill } from '@/lib/real-estate/specs';
import { formatNearbyMicroStrip } from '@/lib/real-estate/nearby';
import { useNearbyEssentials } from './useNearbyEssentials';
import {
  formatPropertyAreaForUnit,
  getFreshnessState,
} from '@/lib/real-estate/helpers';
import {
  normalizePanoramaScenes,
  type PanoramaScene,
} from '@/lib/real-estate/virtual-tour';
import { VirtualTourImmersiveModal } from '@/components/real-estate/VirtualTourImmersiveModal';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { isUuid } from '@/lib/payments/types';
import { useAppStore } from '@/lib/store';
import {
  formatPriceOrRequest,
  getListingNumericPriceInr,
  getRealEstateDealLabel,
  isListingPriceOnRequest,
  type RealEstateDealLabel,
} from '@/lib/verticals/listing-vertical-config';
import type {
  RealEstateAvailabilityStatus,
  RealEstateDealType,
  RealEstatePricePeriod,
  RealEstatePropertyType,
} from '@/lib/real-estate/types';
import type { Listing } from '@/lib/types';
import { CardLocalityWithDistance } from '@/components/verticals/CardDistanceContext';

export interface RealEstateMapCardProps {
  item: Listing;
  variant?: 'list' | 'floating';
  isSaved: boolean;
  isHovered: boolean;
  isSelected: boolean;
  isMobileLandscape: boolean;
  showOutsideViewportBadge?: boolean;
  routeEstimate?: { distanceText: string; durationText: string } | null;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenSummary: () => void;
  onCenterOnMap: () => void;
  onToggleSave: () => void;
  onGetDirections?: () => void;
  onDismiss?: () => void;
}

const DEAL_LABEL_TO_TYPE: Record<RealEstateDealLabel, RealEstateDealType> = {
  'For Sale': 'sale',
  'For Rent': 'rent',
  'For Lease': 'lease',
  'PG / Hostel': 'pg_hostel',
};

const DEAL_PILL_META: Record<
  RealEstateDealType,
  { label: string; cls: string }
> = {
  sale: {
    label: 'SALE',
    cls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25',
  },
  rent: {
    label: 'RENT',
    cls: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border border-violet-500/25',
  },
  lease: {
    label: 'LEASE',
    cls: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/25',
  },
  pg_hostel: {
    label: 'PG',
    cls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25',
  },
};

const PROPERTY_TYPE_SHORT: Record<RealEstatePropertyType, string> = {
  plot_land: 'Plot / Land',
  house: 'House',
  apartment: 'Apartment',
  commercial_shop: 'Commercial',
  room_pg: 'Room / PG',
};

function formatCleanAreaLine(
  areaSqft: number | null,
  areaUnit: string,
  landAreaText: string | null,
  bedrooms: number | null,
  propertyType: RealEstatePropertyType
): string {
  const formattedArea =
    areaSqft && areaSqft > 0
      ? formatPropertyAreaForUnit(areaSqft, areaUnit).replace(
          /\s*\(([^)]+)\)/,
          ' · $1'
        )
      : landAreaText;
  if (bedrooms && bedrooms > 0 && formattedArea) {
    return `${bedrooms} BHK · ${formattedArea}`;
  }
  if (bedrooms && bedrooms > 0) return `${bedrooms} BHK`;
  return formattedArea || PROPERTY_TYPE_SHORT[propertyType];
}

export function RealEstateMapCard({
  item,
  variant = 'list',
  isSaved,
  isHovered,
  isSelected,
  isMobileLandscape,
  showOutsideViewportBadge = false,
  routeEstimate = null,
  onMouseEnter,
  onMouseLeave,
  onOpenSummary,
  onToggleSave,
  onGetDirections,
  onDismiss,
}: RealEstateMapCardProps) {
  const summary = (item.vertical_summary || {}) as Record<string, unknown>;
  const re = item.realEstateDetails;

  const dealLabel = getRealEstateDealLabel(item);
  const dealType: RealEstateDealType | null = dealLabel
    ? DEAL_LABEL_TO_TYPE[dealLabel]
    : null;
  const propertyType = (
    typeof summary.property_type === 'string' &&
    summary.property_type in PROPERTY_TYPE_SHORT
      ? summary.property_type
      : 'house'
  ) as RealEstatePropertyType;
  const pricePeriod = (
    typeof summary.price_period === 'string'
      ? summary.price_period
      : dealType === 'rent' || dealType === 'pg_hostel'
        ? 'monthly'
        : 'total'
  ) as RealEstatePricePeriod;

  const bedrooms =
    summary.bedrooms !== null && summary.bedrooms !== undefined
      ? Number(summary.bedrooms)
      : re?.bedrooms ?? null;
  const areaSqft =
    summary.area_sqft !== null && summary.area_sqft !== undefined
      ? Number(summary.area_sqft)
      : re?.plotAreaSqm
        ? Math.round(re.plotAreaSqm * 10.7639)
        : re?.builtUpAreaSqm
          ? Math.round(re.builtUpAreaSqm * 10.7639)
          : null;
  const landAreaText =
    typeof summary.land_area_text === 'string' && summary.land_area_text.trim()
      ? summary.land_area_text.trim()
      : null;

  const pattaVerified =
    Boolean(summary.patta_verified) ||
    summary.patta_status === 'verified_patta' ||
    summary.patta_status === 'patta_available' ||
    summary.patta_status === 'dag_chitha_verified';
  const siteVerified = Boolean(summary.site_verified);
  const isVerified = Boolean(
    pattaVerified ||
      siteVerified ||
      item.is_verified ||
      item.verificationStatus === 'verified_demo'
  );
  const availabilityStatus = (
    typeof summary.availability_status === 'string'
      ? summary.availability_status
      : 'available'
  ) as RealEstateAvailabilityStatus;

  const isHydrated = useHydrated();
  const { areaUnit } = useAppStore();

  const freshnessExp =
    typeof summary.freshness_expires_at === 'string'
      ? summary.freshness_expires_at
      : null;
  const freshnessState = isHydrated ? getFreshnessState(freshnessExp) : 'fresh';

  const areaReadout = formatCleanAreaLine(
    areaSqft,
    isHydrated ? areaUnit : 'sqft',
    landAreaText,
    bedrooms,
    propertyType
  );

  const dealPill = dealType ? DEAL_PILL_META[dealType] : null;
  const priceLabel = formatPriceOrRequest(
    getListingNumericPriceInr(item, 'real_estate'),
    {
      priceOnRequest: isListingPriceOnRequest(item),
      period: pricePeriod,
      compact: true,
    }
  );
  const pricePerSqft = formatPricePerSqft(
    getListingNumericPriceInr(item, 'real_estate'),
    areaSqft,
    dealType
  );

  const roadPill = formatRoadPill({
    main_road_name:
      typeof summary.main_road_name === 'string' ? summary.main_road_name : null,
    main_road_distance_m:
      summary.main_road_distance_m !== null &&
      summary.main_road_distance_m !== undefined
        ? Number(summary.main_road_distance_m)
        : null,
    approach_road_width_ft:
      summary.approach_road_width_ft !== null &&
      summary.approach_road_width_ft !== undefined
        ? Number(summary.approach_road_width_ft)
        : null,
    approach_road_surface:
      typeof summary.approach_road_surface === 'string'
        ? summary.approach_road_surface
        : null,
  });

  const localTourScenes = normalizePanoramaScenes(item);
  const hasTour =
    localTourScenes.length > 0 ||
    Boolean(summary.has_360_tour) ||
    Number(summary.panorama_count ?? 0) > 0;

  const [tourOpen, setTourOpen] = useState(false);
  const [tourLoading, setTourLoading] = useState(false);
  const [loadedTourScenes, setLoadedTourScenes] = useState<PanoramaScene[] | null>(
    null
  );

  const handleOpen360Tour = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      const existing = loadedTourScenes ?? localTourScenes;
      if (existing.length > 0) {
        setTourOpen(true);
        return;
      }
      if (!isSupabaseConfigured() || !isUuid(item.id)) {
        onOpenSummary();
        return;
      }
      setTourLoading(true);
      try {
        const { data } = await supabase
          .from('listing_real_estate_profiles')
          .select('panorama_scenes')
          .eq('listing_id', item.id)
          .maybeSingle();
        const scenes = normalizePanoramaScenes(
          item,
          data as { panorama_scenes?: unknown } | null
        );
        if (scenes.length > 0) {
          setLoadedTourScenes(scenes);
          setTourOpen(true);
        } else {
          onOpenSummary();
        }
      } catch {
        onOpenSummary();
      } finally {
        setTourLoading(false);
      }
    },
    [item, loadedTourScenes, localTourScenes, onOpenSummary]
  );

  const nearby = useNearbyEssentials(item.id, isHydrated);
  const nearbyStrip = nearby ? formatNearbyMicroStrip(nearby, 2) : null;

  const cleanTitle = item.title.replace(/^\[SAMPLE\]\s*/i, '');
  const isFloating = variant === 'floating';
  const showListSelectedStyle = !isFloating && isSelected;
  const activeTourScenes = loadedTourScenes ?? localTourScenes;

  return (
    <>
      <div
        data-testid={
          isFloating
            ? 'selected-listing-preview-card'
            : `real-estate-map-card-${item.id}`
        }
        data-listing-id={item.id}
        data-listing-vertical="real_estate"
        data-variant={variant}
        data-selected={isSelected ? 'true' : 'false'}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onClick={onOpenSummary}
        className={`group relative w-full min-w-0 max-w-[440px] mx-auto rounded-2xl border transition-all duration-150 ease-out cursor-pointer flex flex-col justify-between ${
          isMobileLandscape ? 'p-3 gap-2' : 'p-3 sm:p-3.5 gap-2.5'
        } ${
          isFloating
            ? 'border-[var(--ps-border)] bg-[var(--ps-surface)]/98 backdrop-blur-md shadow-xl'
            : showListSelectedStyle
              ? 'border-emerald-500/80 dark:border-emerald-400/80 bg-[var(--ps-surface)] ring-2 ring-emerald-500/80 dark:ring-emerald-400/80 shadow-sm'
              : isHovered
                ? 'border-emerald-500/50 bg-[var(--ps-surface)] shadow-sm'
                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] hover:border-emerald-500/45 shadow-2xs'
        }`}
      >
        <div className="min-w-0 space-y-2">
          {/* Row 1 (Header): Deal pill + 1-2 line bold title + verified check (+ inline Selected dot in list OR × in floating) */}
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="flex items-start gap-1.5 min-w-0 flex-1">
              {dealPill && (
                <span
                  className={`mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider ${dealPill.cls}`}
                >
                  {dealPill.label}
                </span>
              )}
              <h3 className="min-w-0 flex-1 text-sm font-bold leading-snug text-[var(--ps-text)] line-clamp-2 group-hover:text-[var(--ps-accent)] transition-colors">
                {cleanTitle}
              </h3>
              {isVerified && (
                <span
                  title={pattaVerified ? 'Patta Verified' : 'Verified Property'}
                  className="mt-0.5 shrink-0 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white shadow-2xs"
                >
                  <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
                </span>
              )}
            </div>

            {showListSelectedStyle && (
              <span className="mt-0.5 shrink-0 inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>Selected</span>
              </span>
            )}

            {isFloating && onDismiss && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss();
                }}
                aria-label="Close selected listing preview"
                title="Close preview"
                data-testid="selected-listing-close-btn"
                className="-mr-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Row 2 (Hero Metrics): Clean typographic split — Left: Price + /sq.ft | Right: Clean area */}
          <div className="flex items-baseline justify-between gap-2 min-w-0">
            <div className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
              <span
                data-testid={isFloating ? 'selected-listing-price' : undefined}
                className="text-base font-extrabold tracking-tight text-[var(--ps-text)] tabular-nums leading-none"
              >
                {priceLabel}
              </span>
              {pricePerSqft && (
                <span
                  data-testid="re-card-price-per-sqft"
                  className="text-[11px] font-medium text-[var(--ps-text-muted)] tabular-nums"
                >
                  {pricePerSqft}
                </span>
              )}
            </div>
            {areaReadout && (
              <span className="shrink-0 text-[11px] sm:text-xs font-semibold text-[var(--ps-text)] tabular-nums text-right">
                {areaReadout}
              </span>
            )}
          </div>

          {/* Row 3 (Meta Chips — Single Clean Row): Locality + distance · Patta · tappable 360° Tour */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
              <MapPin
                className="h-3 w-3 shrink-0 text-[var(--ps-accent)]"
                aria-hidden="true"
              />
              <CardLocalityWithDistance locality={item.locality} />
              {routeEstimate?.durationText && (
                <span className="shrink-0 font-medium text-emerald-700 dark:text-emerald-300 tabular-nums">
                  ({routeEstimate.durationText})
                </span>
              )}
            </span>

            {pattaVerified && (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                <span>·</span>
                <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                <span>Patta</span>
              </span>
            )}

            {hasTour && (
              <button
                type="button"
                onClick={handleOpen360Tour}
                data-testid="re-card-360-badge"
                aria-label={`Open 360° virtual tour for ${cleanTitle}`}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition-colors cursor-pointer"
              >
                {tourLoading ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                ) : (
                  <View className="h-2.5 w-2.5" aria-hidden="true" />
                )}
                <span>360° Tour</span>
              </button>
            )}

            {availabilityStatus === 'sold_rented' && (
              <span className="rounded-md bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-600 dark:text-slate-400">
                Sold / Rented
              </span>
            )}

            {availabilityStatus !== 'sold_rented' && freshnessState === 'stale' && (
              <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 dark:text-amber-300">
                Check Avail.
              </span>
            )}

            {showOutsideViewportBadge && (
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                Outside View
              </span>
            )}
          </div>

          {/* Row 4 (Access & Essentials — Full Width, Zero Mid-Word Truncation) */}
          {(roadPill || nearbyStrip) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] leading-snug text-[var(--ps-text-muted)]">
              {roadPill && (
                <span
                  data-testid="re-card-road-pill"
                  className="inline-flex items-center gap-1 font-medium text-[var(--ps-text)]"
                >
                  <Route
                    className="h-3 w-3 shrink-0 text-[var(--ps-accent)]"
                    aria-hidden="true"
                  />
                  <span>{roadPill}</span>
                </span>
              )}
              {nearbyStrip && (
                <span
                  data-testid="re-card-nearby-strip"
                  className="inline-flex items-center gap-1"
                >
                  <Building2
                    className="h-3 w-3 shrink-0 text-[var(--ps-text-muted)]"
                    aria-hidden="true"
                  />
                  <span>{nearbyStrip}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Row 5 (Unified Action Bar): Consistent Primary CTA + Square Directions + Save/Bookmark */}
        <div
          onClick={(e) => e.stopPropagation()}
          data-testid={isFloating ? 'selected-listing-controls' : undefined}
          className="flex items-center gap-2 pt-2 border-t border-[var(--ps-border)]/70"
        >
          <ListingPrimaryActionButton
            listing={item}
            testId={
              isFloating
                ? 'selected-listing-primary-cta'
                : `real-estate-quick-cta-${item.id}`
            }
            className="inline-flex h-10 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-3.5 text-xs font-semibold text-[var(--btn-primary-fg,var(--ps-accent-fg))] shadow-xs transition hover:opacity-95 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
          />

          {onGetDirections && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onGetDirections();
              }}
              title="Directions"
              aria-label={`Directions to ${cleanTitle}`}
              data-testid={
                isFloating
                  ? 'selected-listing-route-btn'
                  : `real-estate-route-btn-${item.id}`
              }
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
            >
              <Navigation className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave();
            }}
            aria-pressed={isSaved}
            aria-label={isSaved ? `Remove ${cleanTitle} from saved` : `Save ${cleanTitle}`}
            title={isSaved ? 'Saved' : 'Save property'}
            data-testid={
              isFloating
                ? 'selected-listing-save-btn'
                : `real-estate-save-btn-${item.id}`
            }
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] ${
              isSaved
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]'
            }`}
          >
            <Bookmark
              className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {tourOpen && activeTourScenes.length > 0 && (
        <VirtualTourImmersiveModal
          open={tourOpen}
          scenes={activeTourScenes}
          title={cleanTitle}
          onClose={() => setTourOpen(false)}
        />
      )}
    </>
  );
}
export default RealEstateMapCard;
