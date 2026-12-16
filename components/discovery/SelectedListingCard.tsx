'use client';

import FoundingPartnerBadge from '@/components/shared/FoundingPartnerBadge';
import React, { useState } from 'react';
import Image from 'next/image';
import {
  ArrowLeft,
  BadgeCheck,
  Compass,
  Loader2,
  MapPin,
  Navigation,
  PanelRightOpen,
  Star,
  X,
} from 'lucide-react';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { resolveListingPrimaryAction } from '@/lib/discovery/listing-actions';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { formatLocalityBreadcrumb } from '@/lib/geography/localityTree';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import { useAppStore } from '@/lib/store';
import { supabaseMediaImageLoader } from '@/lib/supabase/storage';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import {
  formatListingPrice,
  getListingNumericPriceInr,
  getListingVerticalConfig,
  isListingPriceOnRequest,
  type ListingVerticalIconKey,
} from '@/lib/verticals/listing-vertical-config';
import { formatPropertyAreaForUnit } from '@/lib/real-estate/helpers';
import { formatPricePerSqft, formatRoadPill } from '@/lib/real-estate/specs';
import { Listing, ListingCategory } from '@/lib/types';

function computeSelectedDistancePill(
  anchor: { lat: number; lng: number } | null | undefined,
  target: { lat: number; lng: number } | null | undefined
): string | null {
  if (!anchor || !target) return null;
  if (
    !Number.isFinite(anchor.lat) ||
    !Number.isFinite(anchor.lng) ||
    !Number.isFinite(target.lat) ||
    !Number.isFinite(target.lng) ||
    (target.lat === 0 && target.lng === 0)
  ) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(target.lat - anchor.lat);
  const dLng = toRad(target.lng - anchor.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(anchor.lat)) *
      Math.cos(toRad(target.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const km = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  if (!Number.isFinite(km) || km > 200) return null;
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))}m`;
  return `${km.toFixed(1)} km`;
}

export interface ListingThumbnailProps {
  src?: string;
  alt: string;
  category: ListingCategory;
  /** Optional vertical icon (from `getListingVerticalConfig().iconKey`) for the no-image fallback. */
  iconKey?: ListingVerticalIconKey | null;
  /** Forces the Official DD oodle brand emblem in the logo/thumbnail slot (never falls back to cover/stock photos). */
  forceOfficialLogo?: boolean;
  show360Badge?: boolean;
  priority?: boolean;
  className?: string;
  imgClassName?: string;
  testId?: string;
}

export function ListingThumbnail({
  src,
  alt,
  forceOfficialLogo = false,
  show360Badge = false,
  priority = false,
  className = 'w-24 h-24 sm:w-[100px] sm:h-[100px]',
  imgClassName = '',
  testId,
}: ListingThumbnailProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmedSrc = src?.trim() || null;
  const showFallback = forceOfficialLogo || !trimmedSrc || failedSrc === trimmedSrc;

  return (
    <div
      data-testid={testId}
      data-image-fallback={showFallback ? 'true' : 'false'}
      data-official-logo={forceOfficialLogo ? 'true' : undefined}
      className={`relative rounded-xl overflow-hidden bg-[var(--ps-surface-alt)] border border-[var(--ps-border)] shrink-0 select-none ${className}`}
    >
      {!showFallback && trimmedSrc ? (
        <Image
          loader={supabaseMediaImageLoader}
          unoptimized={false}
          src={trimmedSrc}
          alt={alt}
          fill
          priority={priority}
          sizes="(max-width: 640px) 96px, 160px"
          loading={priority ? undefined : 'lazy'}
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(trimmedSrc)}
          className={`w-full h-full object-cover object-center ${imgClassName}`}
        />
      ) : (
        <div
          role="img"
          aria-label={forceOfficialLogo ? `${alt} — Official DD oodle` : alt}
          data-testid={forceOfficialLogo ? 'ddoodle-official-logo' : 'ddoodle-logo-fallback'}
          className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[var(--ps-surface)] via-[var(--ps-surface-alt)] to-[var(--ps-bg)] text-[var(--ps-text-muted)]"
        >
          <DDoodleLogo variant="icon" size={forceOfficialLogo ? 32 : 28} />
        </div>
      )}

      {show360Badge && (
        <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-md bg-slate-950/85 backdrop-blur-2xs text-emerald-300 text-[9px] font-bold leading-none inline-flex items-center gap-0.5 shadow-2xs pointer-events-none">
          <Compass className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
          <span>360°</span>
        </span>
      )}
    </div>
  );
}

interface SelectedListingCardProps {
  listing: Listing;
  printProfile?: PrintProfileBadgeSummary | null;
  onClearSelection: () => void;
  /** Opens the Summary quick-preview sheet (tapping the card header/body). */
  onExpandDetails: () => void;
  onOpenFullPage?: (listingId: string) => void;
  /** Opens Explore inline booking drawer / fullscreen booking HUD instead of navigating away. */
  onOpenBooking?: (listing: Listing) => void;
  onZoomToItem?: () => void;
  onGetDirections?: (listing: Listing) => void;
  routeEstimate?: { distanceText: string; durationText: string } | null;
  onReopenDesktopSidebar?: () => void;
  showReopenSidebarAction?: boolean;
  variant?: 'desktop-sidebar' | 'mobile-overlay';
  isLoadingDetails?: boolean;
}

const ICON_BTN_NEUTRAL =
  'min-h-[44px] min-w-[44px] w-11 h-11 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]';

export function SelectedListingCard({
  listing,
  printProfile,
  onClearSelection,
  onExpandDetails,
  onOpenBooking,
  onGetDirections,
  routeEstimate,
  onReopenDesktopSidebar,
  showReopenSidebarAction = false,
  variant = 'desktop-sidebar',
  isLoadingDetails = false,
}: SelectedListingCardProps) {
  const { customDefaultCenter, areaUnit } = useAppStore();
  const { hubLocalities } = useAppConfig();

  const config = getListingVerticalConfig(listing, { printProfile });
  const primaryAction = resolveListingPrimaryAction(listing, { printProfile });

  const isRealEstate = config.vertical === 'real_estate';
  const reSummary = (listing.vertical_summary || {}) as Record<string, unknown>;
  const reAreaSqft = isRealEstate
    ? reSummary.area_sqft !== null && reSummary.area_sqft !== undefined
      ? Number(reSummary.area_sqft)
      : listing.realEstateDetails?.plotAreaSqm
        ? Math.round(listing.realEstateDetails.plotAreaSqm * 10.7639)
        : listing.realEstateDetails?.builtUpAreaSqm
          ? Math.round(listing.realEstateDetails.builtUpAreaSqm * 10.7639)
          : null
    : null;
  const reAreaText =
    isRealEstate && reAreaSqft && reAreaSqft > 0
      ? formatPropertyAreaForUnit(reAreaSqft, areaUnit)
      : null;
  const rePricePerSqft = isRealEstate
    ? formatPricePerSqft(
        getListingNumericPriceInr(listing, 'real_estate'),
        reAreaSqft,
        typeof reSummary.deal_type === 'string' ? reSummary.deal_type : null
      )
    : null;
  const rePattaVerified = Boolean(
    isRealEstate &&
      (reSummary.patta_verified ||
        reSummary.patta_status === 'verified_patta' ||
        reSummary.patta_status === 'patta_available' ||
        reSummary.patta_status === 'dag_chitha_verified')
  );
  const reRoadPill = isRealEstate
    ? formatRoadPill({
        main_road_name:
          typeof reSummary.main_road_name === 'string'
            ? reSummary.main_road_name
            : null,
        main_road_distance_m:
          reSummary.main_road_distance_m !== null &&
          reSummary.main_road_distance_m !== undefined
            ? Number(reSummary.main_road_distance_m)
            : null,
        approach_road_width_ft:
          reSummary.approach_road_width_ft !== null &&
          reSummary.approach_road_width_ft !== undefined
            ? Number(reSummary.approach_road_width_ft)
            : null,
        approach_road_surface:
          typeof reSummary.approach_road_surface === 'string'
            ? reSummary.approach_road_surface
            : null,
      })
    : null;
  const showPrice =
    isRealEstate ||
    isListingPriceOnRequest(listing) ||
    getListingNumericPriceInr(listing, config.vertical) !== null;
  const priceLabel = showPrice
    ? formatListingPrice(listing, { compact: isRealEstate })
    : null;

  const { title: cleanTitle, isSample } = splitSamplePrefix(listing.title);
  const isVerified = Boolean(
    listing.is_verified || listing.verificationStatus === 'verified_demo'
  );
  const optionalMedia = (
    listing as Listing & {
      listingMedia?: Array<{
        media_type?: string | null;
        is_equirectangular?: boolean | null;
        url?: string | null;
      }> | null;
    }
  ).listingMedia;
  const has360 =
    (Array.isArray(listing.panoramas_360) &&
      listing.panoramas_360.some((p) => Boolean(p?.url?.trim()))) ||
    (Array.isArray(optionalMedia) &&
      optionalMedia.some(
        (m) =>
          (m.media_type === 'panorama_360' || m.is_equirectangular === true) &&
          Boolean(m?.url?.trim())
      )) ||
    Boolean(listing.realEstateDetails?.panoramaUrl?.trim()) ||
    (Array.isArray(listing.realEstateDetails?.panoramas) &&
      listing.realEstateDetails.panoramas.some((p) => Boolean(p?.imageUrl?.trim())));

  const distanceText =
    routeEstimate?.distanceText ||
    computeSelectedDistancePill(customDefaultCenter, listing.coordinates);

  const localityText =
    formatLocalityBreadcrumb(listing.locality_id || listing.locality, hubLocalities) ||
    listing.locality;

  const handleBodyKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      onExpandDetails();
    }
  };

  const primaryClassName =
    'flex-1 min-w-0 min-h-[44px] h-11 px-3 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] text-[var(--btn-primary-fg,var(--ps-accent-fg))] font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]';

  return (
    <div
      data-testid="selected-listing-preview-card"
      data-variant={variant}
      data-listing-vertical={config.vertical}
      className="w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/98 backdrop-blur-md shadow-xl p-2.5 sm:p-3 space-y-2 text-xs"
    >
      {/* Compact Tappable Body (Max 3 Lines): opens Summary Sheet in normal & fullscreen modes */}
      <div
        role="button"
        tabIndex={0}
        onClick={onExpandDetails}
        onKeyDown={handleBodyKeyDown}
        aria-label={`Open quick summary for ${cleanTitle}`}
        aria-busy={isLoadingDetails || undefined}
        data-testid="selected-listing-open-summary"
        className="flex items-center gap-2.5 rounded-xl -m-1 p-1 cursor-pointer hover:bg-[var(--ps-surface-alt)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
      >
        {!isRealEstate && (
          <div className="relative shrink-0">
            {(() => {
              const logoDisplay = resolveListingLogoDisplay(listing, printProfile);
              return (
                <ListingThumbnail
                  src={logoDisplay.thumbnailUrl ?? undefined}
                  forceOfficialLogo={logoDisplay.useOfficialDDoodleLogo}
                  alt={cleanTitle}
                  category={listing.category}
                  iconKey={config.iconKey}
                  show360Badge={has360}
                  className="w-14 h-14 sm:w-16 sm:h-16 shrink-0"
                />
              );
            })()}
            {isVerified && (
              <span
                title="Verified on DD oodle"
                className="pointer-events-none absolute top-1 left-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs ring-2 ring-[var(--ps-surface)]"
              >
                <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
              </span>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-0.5">
          {/* Line 1: Title */}
          <div className="flex items-center gap-1.5 min-w-0">
            <h3 className="truncate text-sm font-bold text-[var(--ps-text)] leading-tight">
              {cleanTitle}
            </h3>
            {isRealEstate && (isVerified || rePattaVerified) && (
              <span
                title={rePattaVerified ? 'Patta Verified' : 'Verified on DD oodle'}
                className="shrink-0 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white shadow-2xs"
              >
                <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
              </span>
            )}
            {listing.is_founding_partner && (
              <FoundingPartnerBadge variant="dot" number={listing.founding_partner_number} className="mt-0.5" />
            )}
            {isSample && (
              <span className="shrink-0 rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                Sample
              </span>
            )}
            {isLoadingDetails && (
              <Loader2
                className="h-3 w-3 animate-spin text-[var(--ps-text-muted)] shrink-0"
                aria-label="Loading details"
              />
            )}
          </div>

          {/* Line 2: Single Locality + Single Distance */}
          <div className="flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            <MapPin
              className="h-3 w-3 shrink-0 text-[var(--ps-accent)]"
              aria-hidden="true"
            />
            <span className="truncate">{localityText || 'Local hub'}</span>
            {distanceText && (
              <span className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                · {distanceText}
                {routeEstimate?.durationText
                  ? ` (${routeEstimate.durationText})`
                  : ''}
              </span>
            )}
          </div>

          {/* Line 3: Compact Price / Real Estate Specs / Status / Rating */}
          <div className="flex flex-wrap items-center gap-1 min-w-0 overflow-hidden text-[10px]">
            {priceLabel && (
              <span
                data-testid="selected-listing-price"
                className="shrink-0 rounded-md bg-[var(--ps-accent)]/12 px-1.5 py-0.5 font-bold text-[var(--ps-accent)] tabular-nums"
              >
                {priceLabel}
              </span>
            )}
            {rePricePerSqft && (
              <span className="shrink-0 rounded-md px-1 py-0.5 font-mono font-semibold text-[var(--ps-text-muted)] tabular-nums">
                {rePricePerSqft}
              </span>
            )}
            {reAreaText && (
              <span className="shrink-0 rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-semibold text-[var(--ps-text)] tabular-nums">
                {reAreaText}
              </span>
            )}
            {rePattaVerified && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-bold text-emerald-700 dark:text-emerald-300">
                <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
                Patta
              </span>
            )}
            {reRoadPill && (
              <span className="truncate max-w-[140px] rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 font-semibold text-[var(--ps-text-muted)]">
                {reRoadPill}
              </span>
            )}
            {!isRealEstate && (
              <span
                title={config.iconLabel}
                data-testid="selected-listing-eyebrow"
                className="truncate rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-bold uppercase tracking-wider text-[var(--ps-text-muted)]"
              >
                {config.eyebrowLabel}
              </span>
            )}
            {!isRealEstate && listing.rating > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                <Star className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>{listing.rating.toFixed(1)}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Controls: ONE primary CTA + compact Directions icon + dismiss × */}
      <div
        className="flex items-center gap-1.5"
        data-testid="selected-listing-controls"
      >
        <ListingPrimaryActionButton
          listing={listing}
          action={primaryAction}
          testId="selected-listing-primary-cta"
          className={primaryClassName}
          onBook={onOpenBooking ? () => onOpenBooking(listing) : undefined}
          onCivicFallback={onExpandDetails}
        />

        {onGetDirections && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onGetDirections(listing);
            }}
            title="Directions"
            aria-label={`Directions to ${cleanTitle}`}
            data-testid="selected-listing-route-btn"
            className={ICON_BTN_NEUTRAL}
          >
            <Navigation className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        {showReopenSidebarAction && onReopenDesktopSidebar && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onReopenDesktopSidebar();
            }}
            title="Show listings sidebar"
            aria-label="Show listings sidebar"
            className={ICON_BTN_NEUTRAL}
          >
            <PanelRightOpen className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClearSelection();
          }}
          title="Close preview"
          aria-label="Close selected listing preview"
          data-testid="selected-listing-close-btn"
          className={ICON_BTN_NEUTRAL}
        >
          {variant === 'desktop-sidebar' ? (
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          ) : (
            <X className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

export default SelectedListingCard;
