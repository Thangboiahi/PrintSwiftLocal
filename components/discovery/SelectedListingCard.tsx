'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { Compass } from 'lucide-react';
import { DDoodleLogo } from '@/components/ui/DDoodleLogo';
import { CardDistanceContext } from '@/components/verticals/CardDistanceContext';
import { RealEstateMapCard } from '@/components/verticals/real-estate/RealEstateMapCard';
import { ListingCard } from '@/components/discovery/ListingCard';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import { useAppStore } from '@/lib/store';
import { supabaseMediaImageLoader } from '@/lib/supabase/storage';
import {
  getListingVerticalConfig,
  type ListingVerticalIconKey,
} from '@/lib/verticals/listing-vertical-config';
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
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))} m`;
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
  const showFallback =
    forceOfficialLogo || !trimmedSrc || failedSrc === trimmedSrc;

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
          data-testid={
            forceOfficialLogo
              ? 'ddoodle-official-logo'
              : 'ddoodle-logo-fallback'
          }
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
  isSaved?: boolean;
  onToggleSave?: () => void;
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

const NOOP = () => {};

/**
 * Floating Map Selected Card — delegates directly to the exact same unified card
 * component used in the Explore list feed (`RealEstateMapCard` / `ListingCard`)
 * with `variant="floating"`, guaranteeing 100% visual & behavioral sync.
 */
export function SelectedListingCard({
  listing,
  printProfile,
  isSaved = false,
  onToggleSave,
  onClearSelection,
  onExpandDetails,
  onOpenBooking,
  onZoomToItem,
  onGetDirections,
  routeEstimate,
}: SelectedListingCardProps) {
  const { customDefaultCenter, areaUnit, savedListingIds, toggleSavedListing } =
    useAppStore();

  const resolvedIsSaved =
    onToggleSave !== undefined
      ? isSaved
      : savedListingIds.includes(listing.id);
  const handleToggleSave =
    onToggleSave ?? (() => toggleSavedListing(listing.id));

  const config = getListingVerticalConfig(listing, { printProfile });
  const isRealEstate = config.vertical === 'real_estate';

  const distanceText =
    routeEstimate?.distanceText ||
    computeSelectedDistancePill(customDefaultCenter, listing.coordinates);

  const handleDirections = onGetDirections
    ? () => onGetDirections(listing)
    : undefined;

  return (
    <CardDistanceContext.Provider value={distanceText}>
      {isRealEstate ? (
        <RealEstateMapCard
          item={listing}
          variant="floating"
          isSaved={resolvedIsSaved}
          isHovered={false}
          isSelected={true}
          isMobileLandscape={false}
          routeEstimate={routeEstimate}
          onMouseEnter={NOOP}
          onMouseLeave={NOOP}
          onOpenSummary={onExpandDetails}
          onCenterOnMap={onZoomToItem ?? NOOP}
          onToggleSave={handleToggleSave}
          onGetDirections={handleDirections}
          onDismiss={onClearSelection}
        />
      ) : (
        <ListingCard
          item={listing}
          variant="floating"
          isSaved={resolvedIsSaved}
          isHovered={false}
          isSelected={true}
          isInlineHighlighted={false}
          isMobileLandscape={false}
          areaUnit={areaUnit}
          activeRouteEstimate={routeEstimate}
          printProfile={printProfile}
          onMouseEnter={NOOP}
          onMouseLeave={NOOP}
          onSelect={NOOP}
          onCenterOnMap={onZoomToItem ?? NOOP}
          onToggleSave={handleToggleSave}
          onExpandDetails={onExpandDetails}
          onZoomToItem={onZoomToItem ?? NOOP}
          onGetDirections={handleDirections ?? NOOP}
          onBook={onOpenBooking ? () => onOpenBooking(listing) : undefined}
          onClearSelection={onClearSelection}
          onDismiss={onClearSelection}
        />
      )}
    </CardDistanceContext.Provider>
  );
}

export default SelectedListingCard;
