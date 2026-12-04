'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowLeft,
  BadgeCheck,
  BedDouble,
  Bookmark,
  Briefcase,
  Building2,
  Calendar,
  Compass,
  Home,
  Landmark,
  Loader2,
  MapPin,
  MessageSquare,
  Navigation,
  PanelRightOpen,
  Printer,
  ShoppingBag,
  Star,
  Store,
  Trophy,
  Truck,
  UtensilsCrossed,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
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
  LISTING_ENQUIRY_ANCHOR_ID,
  type ListingPrimaryCtaKind,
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
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))}m`;
  return `${km.toFixed(1)} km`;
}

/** Text-free vertical icon map for `ListingVerticalConfig.iconKey`. */
const VERTICAL_ICON_COMPONENTS: Record<ListingVerticalIconKey, LucideIcon> = {
  printer: Printer,
  calendar: Calendar,
  bed: BedDouble,
  store: Store,
  utensils: UtensilsCrossed,
  home: Home,
  landmark: Landmark,
  briefcase: Briefcase,
};

function CategoryFallbackIcon({
  category,
  iconKey,
  className = 'w-5 h-5',
}: {
  category: ListingCategory;
  iconKey?: ListingVerticalIconKey | null;
  className?: string;
}) {
  if (iconKey) {
    const Icon = VERTICAL_ICON_COMPONENTS[iconKey];
    return <Icon className={className} aria-hidden="true" />;
  }
  switch (category) {
    case 'real_estate':
      return <Building2 className={className} aria-hidden="true" />;
    case 'business':
      return <Store className={className} aria-hidden="true" />;
    case 'service':
      return <Briefcase className={className} aria-hidden="true" />;
    case 'sports':
      return <Trophy className={className} aria-hidden="true" />;
    case 'public_place':
    default:
      return <Landmark className={className} aria-hidden="true" />;
  }
}

export interface ListingThumbnailProps {
  src?: string;
  alt: string;
  category: ListingCategory;
  /** Optional vertical icon (from `getListingVerticalConfig().iconKey`) for the no-image fallback. */
  iconKey?: ListingVerticalIconKey | null;
  show360Badge?: boolean;
  priority?: boolean;
  className?: string;
  imgClassName?: string;
  testId?: string;
}

export function ListingThumbnail({
  src,
  alt,
  category,
  iconKey,
  show360Badge = false,
  priority = false,
  className = 'w-24 h-24 sm:w-[100px] sm:h-[100px]',
  imgClassName = '',
  testId,
}: ListingThumbnailProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmedSrc = src?.trim() || null;
  const showFallback = !trimmedSrc || failedSrc === trimmedSrc;

  return (
    <div
      data-testid={testId}
      data-image-fallback={showFallback ? 'true' : 'false'}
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
        // Icon-only fallback: never render (truncated) category text like "REAL..." inside small thumbs.
        <div
          role="img"
          aria-label={alt}
          className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[var(--ps-surface-alt)] to-[var(--ps-bg)] text-[var(--ps-text-muted)]"
        >
          <CategoryFallbackIcon
            category={category}
            iconKey={iconKey}
            className="w-6 h-6 text-[var(--ps-accent)]/80 shrink-0"
          />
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

const PRIMARY_CTA_ICONS: Record<ListingPrimaryCtaKind, LucideIcon> = {
  order_print: Printer,
  book_slot: Calendar,
  site_visit: Calendar,
  catalogue: ShoppingBag,
  menu: UtensilsCrossed,
  enquire: MessageSquare,
};

const ICON_BTN =
  'min-h-[44px] min-w-[44px] w-11 h-11 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]';
const ICON_BTN_NEUTRAL = `${ICON_BTN} border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)]`;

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
  const { savedListingIds, toggleSavedListing, customDefaultCenter } =
    useAppStore();
  const { hubLocalities } = useAppConfig();
  const isSaved = savedListingIds.includes(listing.id);
  const isCivic = Boolean(
    listing.is_civic_record || listing.listing_vertical === 'public_civic'
  );
  const config = getListingVerticalConfig(listing, { printProfile });
  const primaryCta = config.primaryCta;
  const PrimaryIcon = PRIMARY_CTA_ICONS[primaryCta.kind];
  const encodedId = encodeURIComponent(listing.id);
  const isBookingPrimaryCta =
    primaryCta.kind === 'book_slot' ||
    config.vertical === 'booking_venue' ||
    config.vertical === 'hotel_stay';
  const primaryDisplayLabel = isBookingPrimaryCta
    ? listing.booking_mode === 'per_seat_matrix' ||
      listing.booking_mode === 'per_person'
      ? 'Book Seat'
      : config.vertical === 'hotel_stay'
        ? 'Book Room'
        : 'Book Slot'
    : primaryCta.label;
  // `href: null` CTAs open an in-page card on /listing/[id]; civic enquiries
  // stay in the Summary sheet (helplines / call shortcuts live there).
  const primaryHref: string | null =
    isBookingPrimaryCta && onOpenBooking
      ? null
      : (primaryCta.href ??
        (primaryCta.kind === 'site_visit'
          ? `/listing/${encodedId}#request-visit`
          : isCivic
            ? null
            : `/listing/${encodedId}#${LISTING_ENQUIRY_ANCHOR_ID}`));

  const isRealEstate = config.vertical === 'real_estate';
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

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const handleBodyKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      onExpandDetails();
    }
  };

  const primaryClassName =
    'flex-1 min-w-0 min-h-[44px] h-11 px-3 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] text-[var(--btn-primary-fg,var(--ps-accent-fg))] font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]';
  const primaryContent = (
    <>
      <PrimaryIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{primaryDisplayLabel}</span>
    </>
  );

  return (
    <div
      data-testid="selected-listing-preview-card"
      data-variant={variant}
      data-listing-vertical={config.vertical}
      className="w-full rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/98 backdrop-blur-md shadow-xl p-3 sm:p-3.5 space-y-2.5 text-xs"
    >
      {/* Header: tappable body (opens Summary sheet) + dismiss controls */}
      <div className="flex items-start gap-1.5">
        <div
          role="button"
          tabIndex={0}
          onClick={onExpandDetails}
          onKeyDown={handleBodyKeyDown}
          aria-label={`Open quick summary for ${cleanTitle}`}
          aria-busy={isLoadingDetails || undefined}
          data-testid="selected-listing-open-summary"
          className="min-w-0 flex-1 flex items-start gap-2.5 sm:gap-3 rounded-xl -m-1 p-1 cursor-pointer hover:bg-[var(--ps-surface-alt)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
        >
          <div className="relative shrink-0">
            <ListingThumbnail
              src={listing.coverImage}
              alt={cleanTitle}
              category={listing.category}
              iconKey={config.iconKey}
              show360Badge={has360}
              className="w-16 h-16 sm:w-[74px] sm:h-[74px] shrink-0"
            />
            {isVerified && (
              <span
                title="Verified on DD oodle"
                className="pointer-events-none absolute top-1 left-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs ring-2 ring-[var(--ps-surface)]"
              >
                <BadgeCheck className="h-3 w-3" aria-hidden="true" />
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1">
              <span
                title={config.iconLabel}
                data-testid="selected-listing-eyebrow"
                className="inline-block rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)] truncate max-w-[160px]"
              >
                {config.eyebrowLabel}
              </span>
              {distanceText && (
                <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums shrink-0">
                  {distanceText}
                  {routeEstimate?.durationText
                    ? ` · ${routeEstimate.durationText}`
                    : ''}
                </span>
              )}
              {isLoadingDetails && (
                <Loader2
                  className="w-3 h-3 animate-spin text-[var(--ps-text-muted)] shrink-0"
                  aria-label="Loading details"
                />
              )}
            </div>
            <div className="flex items-start gap-1">
              <h3 className="text-sm font-bold text-[var(--ps-text)] leading-snug line-clamp-2 min-w-0">
                {cleanTitle}
              </h3>
              {isSample && (
                <span className="shrink-0 mt-0.5 rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide bg-[var(--ps-surface-alt)] text-[var(--ps-text-muted)] border border-[var(--ps-border)]">
                  Sample
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
              {localityText && (
                <span className="inline-flex items-center gap-0.5 min-w-0 max-w-[185px]">
                  <MapPin className="w-3 h-3 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
                  <span className="truncate">{localityText}</span>
                </span>
              )}
              {priceLabel && (
                <span
                  data-testid="selected-listing-price"
                  className="px-2 py-0.5 rounded-md bg-[var(--ps-accent)]/12 text-[var(--ps-accent)] font-bold tabular-nums"
                >
                  {priceLabel}
                </span>
              )}
              {listing.rating > 0 && (
                <span className="inline-flex items-center gap-0.5 font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                  <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                  <span>{listing.rating.toFixed(1)}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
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

      {/* Controls: exactly one vertical-aware primary CTA + ≤3 compact icon buttons */}
      <div className="flex items-center gap-1.5" data-testid="selected-listing-controls">
        {primaryHref ? (
          <Link
            href={primaryHref}
            onClick={stop}
            data-testid="selected-listing-primary-cta"
            data-cta-kind={primaryCta.kind}
            className={primaryClassName}
          >
            {primaryContent}
          </Link>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (isBookingPrimaryCta && onOpenBooking) {
                onOpenBooking(listing);
              } else {
                onExpandDetails();
              }
            }}
            data-testid="selected-listing-primary-cta"
            data-cta-kind={primaryCta.kind}
            className={primaryClassName}
          >
            {primaryContent}
          </button>
        )}

        {onGetDirections && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onGetDirections(listing);
            }}
            title="Route"
            aria-label={`Route to ${cleanTitle}`}
            data-testid="selected-listing-route-btn"
            className={ICON_BTN_NEUTRAL}
          >
            <Navigation className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        {config.supportsPickNDrop && (
          <Link
            href={`/explore?mode=pick_n_drop&pickupListingId=${encodedId}`}
            onClick={stop}
            title="Pick N Drop from here"
            aria-label={`Book Pick N Drop from ${cleanTitle}`}
            data-testid="selected-listing-pnd-btn"
            className={ICON_BTN_NEUTRAL}
          >
            <Truck className="w-4 h-4" aria-hidden="true" />
          </Link>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleSavedListing(listing.id);
          }}
          title={isSaved ? 'Remove bookmark' : 'Save listing'}
          aria-label={isSaved ? `Remove bookmark for ${cleanTitle}` : `Save ${cleanTitle}`}
          aria-pressed={isSaved}
          data-testid="selected-listing-save-btn"
          className={`${ICON_BTN} ${
            isSaved
              ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-accent)]'
              : 'bg-[var(--ps-bg)] text-[var(--ps-text-muted)] border-[var(--ps-border)] hover:text-[var(--ps-text)]'
          }`}
        >
          <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export default SelectedListingCard;
