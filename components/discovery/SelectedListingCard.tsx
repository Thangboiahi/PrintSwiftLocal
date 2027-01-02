'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  Bus,
  ChevronRight,
  Clock,
  Compass,
  MapPin,
  Navigation,
  Route as RouteIcon,
  ShieldCheck,
  X,
} from 'lucide-react';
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

export interface SelectedVehiclePreviewCardProps {
  title: string;
  categoryLabel: string;
  standLabel: string;
  rateLabel: string;
  modePillLabel?: string | null;
  routeLine?: string | null;
  routeDistanceKm?: number | null;
  nextDepartureLabel?: string | null;
  openSeatsCount?: number | null;
  homePickupEnabled?: boolean;
  thumbnailUrl?: string;
  isVerified?: boolean;
  isCharterOnly?: boolean;
  detailHref: string;
  isStandCluster?: boolean;
  onBookSeats?: () => void;
  onShowRoute?: () => void;
  onOpenStandDrawer?: () => void;
  onDirections: () => void;
  onClearSelection: () => void;
}

/**
 * Floating Map Selected Vehicle Card — keeps locality ellipsis isolated so mode & fare pills
 * never slice mid-word (`Per-Se...`), and uses theme-safe `--ps-*` semantic tokens for
 * Light, Dark, Grayscale & Custom 3-Tier Theme parity.
 */
export function SelectedVehiclePreviewCard({
  title,
  categoryLabel,
  standLabel,
  rateLabel,
  modePillLabel,
  routeLine,
  routeDistanceKm,
  nextDepartureLabel,
  openSeatsCount,
  homePickupEnabled = false,
  thumbnailUrl,
  isVerified = false,
  isCharterOnly = false,
  detailHref,
  isStandCluster = false,
  onBookSeats,
  onShowRoute,
  onOpenStandDrawer,
  onDirections,
  onClearSelection,
}: SelectedVehiclePreviewCardProps) {
  const showModePill = Boolean(
    modePillLabel &&
      modePillLabel.trim().toLowerCase() !== rateLabel.trim().toLowerCase() &&
      modePillLabel.trim().toLowerCase() !== categoryLabel.trim().toLowerCase()
  );
  const showStandLine = Boolean(
    standLabel &&
      standLabel.trim().toLowerCase() !== (routeLine || '').trim().toLowerCase()
  );

  return (
    <div
      data-testid="floating-vehicle-preview-card"
      className="w-[min(23rem,calc(100vw-24px))] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 backdrop-blur-md shadow-2xl p-3 space-y-2.5"
    >
      <div className="flex items-start gap-2.5">
        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] flex items-center justify-center">
          {thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumbnailUrl}
              alt={title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <Bus
              className="h-6 w-6 text-[var(--ps-accent)]"
              aria-hidden="true"
            />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1">
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-text)] whitespace-nowrap">
              <Bus className="h-2.5 w-2.5 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
              <span>{categoryLabel}</span>
            </span>
            {showModePill && !isStandCluster && (
              <span className="inline-flex items-center rounded-md border border-[var(--ps-border)] bg-[var(--ps-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
                {modePillLabel}
              </span>
            )}
            {isVerified && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ps-accent)] whitespace-nowrap">
                <ShieldCheck className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                <span>Verified</span>
              </span>
            )}
          </div>
          <div className="text-sm font-extrabold text-[var(--ps-text)] leading-snug line-clamp-1">
            {title}
          </div>
          {showStandLine && (
            <div className="flex items-center gap-1 text-[10.5px] text-[var(--ps-text-muted)] min-w-0">
              <MapPin className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
              <span className="truncate">{standLabel}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            {routeLine && (
              <>
                <span className="inline-flex items-center gap-1 min-w-0 max-w-full font-semibold text-[var(--ps-text)]">
                  <span className="truncate">
                    {routeLine}
                    {routeDistanceKm && routeDistanceKm > 0
                      ? ` · ${Math.round(routeDistanceKm)} km`
                      : ''}
                  </span>
                </span>
                <span aria-hidden="true" className="opacity-50 shrink-0">
                  ·
                </span>
              </>
            )}
            <span className="shrink-0 whitespace-nowrap font-extrabold text-[var(--ps-text)] tabular-nums">
              {rateLabel}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {nextDepartureLabel && (
              <div className="inline-flex items-center gap-1 rounded-full border border-[var(--ps-accent)]/30 bg-[var(--ps-accent)]/10 px-2 py-0.5 text-[10.5px] font-bold text-[var(--ps-accent)] max-w-full">
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Next: {nextDepartureLabel}</span>
              </div>
            )}
            {openSeatsCount != null && openSeatsCount > 0 && (
              <span className="inline-flex items-center rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {openSeatsCount} seats open
              </span>
            )}
            {homePickupEnabled && (
              <span className="inline-flex items-center rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text)]">
                Home Pickup
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClearSelection}
          aria-label="Close vehicle preview"
          className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 inline-flex items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="flex items-center gap-1.5">
        {isStandCluster && onOpenStandDrawer ? (
          <button
            type="button"
            onClick={onOpenStandDrawer}
            data-testid="floating-vehicle-view-link"
            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-bold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity cursor-pointer"
          >
            <span>View Vehicles</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        ) : !isCharterOnly && onBookSeats ? (
          <>
            <button
              type="button"
              onClick={onBookSeats}
              data-testid="floating-vehicle-book-seats-btn"
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-extrabold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
            >
              <span>Book Seats</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
            <Link
              href={detailHref}
              data-testid="floating-vehicle-view-link"
              className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] shrink-0"
            >
              Details
            </Link>
          </>
        ) : (
          <Link
            href={detailHref}
            data-testid="floating-vehicle-view-link"
            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[var(--ps-accent)] px-3 text-xs font-extrabold text-[var(--ps-accent-fg)] hover:opacity-95 transition-opacity whitespace-nowrap"
          >
            <span>{isCharterOnly ? 'Book Charter' : 'Book Seats'}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </Link>
        )}
        {!isStandCluster && onShowRoute && (
          <button
            type="button"
            onClick={onShowRoute}
            data-testid="floating-vehicle-show-route-btn"
            aria-label="Show route on map"
            className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer shrink-0 whitespace-nowrap"
          >
            <RouteIcon className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
            <span>Show Route</span>
          </button>
        )}
        <button
          type="button"
          onClick={onDirections}
          aria-label="Get directions to vehicle stand"
          className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer shrink-0"
        >
          <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className={onShowRoute && !isStandCluster ? 'sr-only sm:not-sr-only' : ''}>
            Directions
          </span>
        </button>
      </div>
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
