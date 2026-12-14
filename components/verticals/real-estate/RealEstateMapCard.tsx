'use client';

import React from 'react';
import Image from 'next/image';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import { useHydrated } from '@/hooks/useHydrated';
import {
  BadgeCheck,
  Home,
  MapPin,
  Pentagon,
  Route,
  Sparkles,
  View,
} from 'lucide-react';
import { formatPricePerSqft, formatRoadPill } from '@/lib/real-estate/specs';
import { formatNearbyMicroStrip } from '@/lib/real-estate/nearby';
import { useNearbyEssentials } from './useNearbyEssentials';
import {
  formatPropertyAreaForUnit,
  getFreshnessState,
} from '@/lib/real-estate/helpers';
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
import { supabaseMediaImageLoader } from '@/lib/supabase/storage';
import type { Listing } from '@/lib/types';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { CardLocalityWithDistance } from '@/components/verticals/CardDistanceContext';

export interface RealEstateMapCardProps {
  item: Listing;
  isSaved: boolean;
  isHovered: boolean;
  isSelected: boolean;
  isMobileLandscape: boolean;
  showOutsideViewportBadge?: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenSummary: () => void;
  onCenterOnMap: () => void;
  onToggleSave: () => void;
}

const DEAL_LABEL_TO_TYPE: Record<RealEstateDealLabel, RealEstateDealType> = {
  'For Sale': 'sale',
  'For Rent': 'rent',
  'For Lease': 'lease',
  'PG / Hostel': 'pg_hostel',
};

const DEAL_RIBBON_META: Record<
  RealEstateDealType,
  { label: string; cls: string }
> = {
  rent: {
    label: 'RENT',
    cls: 'bg-[#6d28d9] text-white',
  },
  sale: {
    label: 'SALE',
    cls: 'bg-[#047857] text-white',
  },
  lease: {
    label: 'LEASE',
    cls: 'bg-[#0369a1] text-white',
  },
  pg_hostel: {
    label: 'PG',
    cls: 'bg-[#b45309] text-white',
  },
};

const PROPERTY_TYPE_SHORT: Record<RealEstatePropertyType, string> = {
  plot_land: 'Plot / Land',
  house: 'House',
  apartment: 'Apartment',
  commercial_shop: 'Commercial Shop',
  room_pg: 'Room / PG',
};

export function RealEstateMapCard({
  item,
  isHovered,
  isSelected,
  isMobileLandscape,
  showOutsideViewportBadge = false,
  onMouseEnter,
  onMouseLeave,
  onOpenSummary,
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
  const hasPolygon =
    Boolean(summary.has_polygon) ||
    Boolean(Array.isArray(re?.boundaryPolygon) && re.boundaryPolygon.length >= 3);
  const availabilityStatus = (
    typeof summary.availability_status === 'string'
      ? summary.availability_status
      : 'available'
  ) as RealEstateAvailabilityStatus;

  const isHydrated = useHydrated();
  const { areaUnit } = useAppStore();
  const boostExp =
    typeof summary.verified_boost_expires_at === 'string'
      ? summary.verified_boost_expires_at
      : null;
  const isBoosted = Boolean(
    isHydrated &&
      boostExp &&
      !Number.isNaN(Date.parse(boostExp)) &&
      Date.parse(boostExp) > Date.now()
  );

  const freshnessExp =
    typeof summary.freshness_expires_at === 'string'
      ? summary.freshness_expires_at
      : null;
  const freshnessState = isHydrated ? getFreshnessState(freshnessExp) : 'fresh';

  const sangamFormatted =
    areaSqft && areaSqft > 0
      ? formatPropertyAreaForUnit(areaSqft, isHydrated ? areaUnit : 'sqft')
      : landAreaText || null;

  const primarySpec =
    bedrooms && bedrooms > 0
      ? `${bedrooms} BHK`
      : sangamFormatted || PROPERTY_TYPE_SHORT[propertyType];

  const dealRibbon = dealType ? DEAL_RIBBON_META[dealType] : null;
  const priceLabel = formatPriceOrRequest(
    getListingNumericPriceInr(item, 'real_estate'),
    {
      priceOnRequest: isListingPriceOnRequest(item),
      period: pricePeriod,
      compact: true,
    }
  );
  // v40r: road / tour / layout / nearby reflection from the extended summary
  const roadPill = formatRoadPill({
    main_road_name: typeof summary.main_road_name === 'string' ? summary.main_road_name : null,
    main_road_distance_m:
      summary.main_road_distance_m !== null && summary.main_road_distance_m !== undefined
        ? Number(summary.main_road_distance_m)
        : null,
    approach_road_width_ft:
      summary.approach_road_width_ft !== null && summary.approach_road_width_ft !== undefined
        ? Number(summary.approach_road_width_ft)
        : null,
    approach_road_surface:
      typeof summary.approach_road_surface === 'string' ? summary.approach_road_surface : null,
  });
  const pricePerSqft = formatPricePerSqft(
    getListingNumericPriceInr(item, 'real_estate'),
    areaSqft,
    dealType
  );
  const hasTour = Boolean(summary.has_360_tour) || Number(summary.panorama_count ?? 0) > 0;
  const plotNumber =
    typeof summary.plot_number === 'string' && summary.plot_number.trim()
      ? summary.plot_number.trim()
      : null;
  const layoutName =
    typeof summary.layout_name === 'string' && summary.layout_name.trim()
      ? summary.layout_name.trim()
      : null;
  const nearby = useNearbyEssentials(item.id, isHydrated);
  const nearbyStrip = nearby ? formatNearbyMicroStrip(nearby, 2) : null;

  const logoDisplay = resolveListingLogoDisplay(item);
  const coverUrl = logoDisplay.thumbnailUrl || '';
  const cleanTitle = item.title.replace(/^\[SAMPLE\]\s*/i, '');

  return (
    <div
      data-testid={`real-estate-map-card-${item.id}`}
      data-listing-id={item.id}
      data-listing-vertical="real_estate"
      data-selected={isSelected ? 'true' : 'false'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onOpenSummary}
      className={`group relative w-full min-w-0 max-w-[440px] mx-auto rounded-2xl border transition-all duration-150 ease-out cursor-pointer ${
        isMobileLandscape ? 'p-2.5 gap-2' : 'p-2.5 sm:p-3 gap-2'
      } flex flex-col justify-between bg-[var(--ps-surface)] ${
        isSelected
          ? 'border-violet-600 dark:border-violet-400 ring-1 ring-violet-500/30 shadow-sm'
          : isBoosted
            ? 'border-amber-500/50 dark:border-amber-400/40 hover:border-violet-500/60 shadow-xs'
            : isHovered
              ? 'border-violet-500/60 dark:border-violet-500/50 shadow-sm'
              : 'border-[var(--ps-border)] hover:border-violet-500/50 shadow-2xs'
      }`}
    >
      {/* Top Row: Thumbnail + Verified Dot, Title, Locality & Distance, Compact Price/Status/Trust Pills */}
      <div className="flex items-start gap-2.5">
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-violet-500/25 bg-violet-500/10">
          {logoDisplay.useOfficialDDoodleLogo ? (
            <div
              role="img"
              aria-label={`${cleanTitle} — Official DD oodle`}
              data-testid="ddoodle-official-logo"
              className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[var(--ps-surface)] to-[var(--ps-surface-alt)]"
            >
              <DDoodleLogo variant="icon" size={30} />
            </div>
          ) : coverUrl ? (
            <Image
              loader={supabaseMediaImageLoader}
              src={coverUrl}
              alt={cleanTitle}
              fill
              sizes="64px"
              referrerPolicy="no-referrer"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-violet-600 dark:text-violet-400">
              <Home className="h-6 w-6" aria-hidden="true" />
            </div>
          )}
          {dealRibbon && (
            <span
              className={`absolute left-0 top-0 rounded-br-lg px-1.5 py-0.5 text-[8.5px] font-extrabold tracking-wider ${dealRibbon.cls}`}
            >
              {dealRibbon.label}
            </span>
          )}
          {isVerified && (
            <span
              title={pattaVerified ? 'Patta Verified' : 'Verified Property'}
              className="pointer-events-none absolute bottom-1 right-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs ring-2 ring-[var(--ps-surface)]"
            >
              <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="truncate text-xs sm:text-sm font-bold leading-snug text-[var(--ps-text)] group-hover:text-violet-700 dark:group-hover:text-violet-300">
            {cleanTitle}
          </h3>

          <div className="flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            <MapPin className="h-3 w-3 shrink-0 text-violet-500" aria-hidden="true" />
            <CardLocalityWithDistance locality={item.locality} />
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            <span className="inline-flex items-center rounded-md bg-violet-600/12 px-1.5 py-0.5 font-mono font-extrabold text-violet-700 dark:text-violet-300 tabular-nums">
              {priceLabel}
            </span>
            {pricePerSqft && (
              <span
                data-testid="re-card-price-per-sqft"
                className="inline-flex items-center rounded-md px-1 py-0.5 font-mono font-semibold text-[var(--ps-text-muted)] tabular-nums"
              >
                {pricePerSqft}
              </span>
            )}
            {hasTour && (
              <span
                data-testid="re-card-360-badge"
                className="inline-flex items-center gap-0.5 rounded-md border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-bold text-sky-700 dark:text-sky-300"
              >
                <View className="h-2.5 w-2.5" aria-hidden="true" />
                360° Tour
              </span>
            )}
            {plotNumber && (
              <span
                data-testid="re-card-plot-badge"
                className="inline-flex max-w-[11rem] items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-semibold text-[var(--ps-text)]"
              >
                <span className="truncate">
                  Plot #{plotNumber}
                  {layoutName ? ` · ${layoutName}` : ''}
                </span>
              </span>
            )}
            {primarySpec && (
              <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-semibold text-[var(--ps-text)]">
                {primarySpec}
              </span>
            )}
            {pattaVerified && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-bold text-emerald-700 dark:text-emerald-300">
                <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
                Patta
              </span>
            )}
            {hasPolygon && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 font-bold text-violet-700 dark:text-violet-300">
                <Pentagon className="h-2.5 w-2.5" aria-hidden="true" />
                Plot
              </span>
            )}
            {isBoosted && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-gradient-to-r from-amber-500 to-violet-600 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-white">
                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                Featured
              </span>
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
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                Outside View
              </span>
            )}
          </div>
          {(roadPill || nearbyStrip) && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-[var(--ps-text-muted)]">
              {roadPill && (
                <span data-testid="re-card-road-pill" className="inline-flex min-w-0 items-center gap-0.5 font-semibold text-[var(--ps-text)]">
                  <Route className="h-2.5 w-2.5 shrink-0 text-violet-500" aria-hidden="true" />
                  <span className="truncate">{roadPill}</span>
                </span>
              )}
              {nearbyStrip && (
                <span data-testid="re-card-nearby-strip" className="min-w-0 truncate">
                  {nearbyStrip}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Single 44px+ Primary Action CTA (Secondary actions live in RealEstateSummaryModal) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="pt-2 border-t border-[var(--ps-border)]/70"
      >
        <ListingPrimaryActionButton
          listing={item}
          testId={`real-estate-quick-cta-${item.id}`}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#6d28d9] px-3 text-xs font-semibold text-white hover:bg-[#5b21b6] shadow-2xs transition whitespace-nowrap"
        />
      </div>
    </div>
  );
}
export default RealEstateMapCard;
