'use client';

import FoundingPartnerBadge from '@/components/shared/FoundingPartnerBadge';
import React, { useMemo } from 'react';
import {
  BadgeCheck,
  Bookmark,
  FileCheck2,
  MapPin,
  Navigation,
  Package,
  Pentagon,
  Star,
  X,
  Zap,
} from 'lucide-react';
import { ListingPrimaryActionButton } from '@/components/actions/ListingPrimaryActionButton';
import {
  CardLocalityWithDistance,
  useCardDistanceLabel,
} from '@/components/verticals/CardDistanceContext';
import {
  formatIndianPropertyPrice,
  formatPropertyAreaForUnit,
} from '@/lib/real-estate/helpers';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import {
  formatArea,
  getListingPriceLabel,
  shouldShowPlotAndBoundary,
} from '@/lib/rules';
import { useAppStore } from '@/lib/store';
import { AreaUnit, Listing } from '@/lib/types';
import { splitSamplePrefix } from '@/lib/utils/display-title';
import { resolveListingLogoDisplay } from '@/lib/listings/official-branding';
import { getListingVerticalConfig } from '@/lib/verticals/listing-vertical-config';
import { ListingThumbnail } from './SelectedListingCard';

export interface ListingCardProps {
  item: Listing;
  variant?: 'list' | 'floating';
  isSaved: boolean;
  isHovered: boolean;
  isSelected: boolean;
  isInlineHighlighted: boolean;
  isMobileLandscape: boolean;
  isCompactGrid?: boolean;
  context?: 'desktop-sidebar' | 'mobile-sheet' | 'list-grid';
  areaUnit: AreaUnit;
  showOutsideViewportBadge?: boolean;
  activeRouteEstimate?: { distanceText: string; durationText: string } | null;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onSelect: () => void;
  onCenterOnMap: () => void;
  onToggleSave: () => void;
  onExpandDetails: () => void;
  onZoomToItem: () => void;
  onGetDirections: () => void;
  onStartPickNDrop?: () => void;
  onBook?: () => void;
  onClearSelection: () => void;
  onDismiss?: () => void;
  printProfile?: PrintProfileBadgeSummary | null;
}

function computeDistancePill(
  anchor: { lat: number; lng: number } | null | undefined,
  coords: { lat: number; lng: number } | undefined
): string | null {
  if (!anchor || !coords) return null;
  if (!Number.isFinite(anchor.lat) || !Number.isFinite(anchor.lng)) return null;
  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(coords.lat - anchor.lat);
  const dLng = toRad(coords.lng - anchor.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(anchor.lat)) *
      Math.cos(toRad(coords.lat)) *
      Math.sin(dLng / 2) ** 2;
  const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  if (!Number.isFinite(km) || km > 500) return null;
  return km < 1 ? `${Math.max(50, Math.round(km * 1000))}m` : `${km.toFixed(1)}km`;
}

export function ListingCard({
  item,
  variant = 'list',
  isSaved,
  isHovered,
  isSelected,
  isInlineHighlighted,
  isMobileLandscape,
  areaUnit,
  showOutsideViewportBadge = false,
  activeRouteEstimate = null,
  onMouseEnter,
  onMouseLeave,
  onSelect,
  onToggleSave,
  onExpandDetails,
  onGetDirections,
  onBook,
  onDismiss,
  printProfile = null,
}: ListingCardProps) {
  const { customDefaultCenter } = useAppStore();
  const contextDistanceLabel = useCardDistanceLabel();
  const fallbackDistance = useMemo(
    () =>
      contextDistanceLabel
        ? null
        : computeDistancePill(customDefaultCenter, item.coordinates),
    [contextDistanceLabel, customDefaultCenter, item.coordinates]
  );

  const isAcceptingPrintOnline = Boolean(
    printProfile &&
      printProfile.hasActiveEntitlement &&
      printProfile.isAcceptingOrders &&
      !printProfile.isBusyPaused
  );
  const re = item.realEstateDetails;
  const showPlot = re
    ? shouldShowPlotAndBoundary(re.propertyType, re.hasAssociatedPlot)
    : false;
  const optionalMedia = (
    item as Listing & {
      listingMedia?: Array<{
        media_type?: string | null;
        is_equirectangular?: boolean | null;
        url?: string | null;
      }> | null;
    }
  ).listingMedia;
  const hasValid360Panorama =
    (Array.isArray(item.panoramas_360) &&
      item.panoramas_360.some((p) => Boolean(p?.url?.trim()))) ||
    (Array.isArray(optionalMedia) &&
      optionalMedia.some(
        (m) =>
          (m.media_type === 'panorama_360' || m.is_equirectangular === true) &&
          Boolean(m?.url?.trim())
      )) ||
    Boolean(re?.panoramaUrl?.trim()) ||
    (Array.isArray(re?.panoramas) &&
      re.panoramas.some((p) => Boolean(p?.imageUrl?.trim())));

  const verticalConfig = useMemo(
    () => getListingVerticalConfig(item, { printProfile }),
    [item, printProfile]
  );
  const eyebrowLabel = verticalConfig.eyebrowLabel;
  const vertical = verticalConfig.vertical;

  const summary = useMemo(
    () => (item.vertical_summary || {}) as Record<string, unknown>,
    [item.vertical_summary]
  );

  const priceLabel = useMemo(() => {
    if (vertical === 'real_estate') {
      const p = Number(summary.price_inr ?? re?.askingPrice ?? 0);
      const period =
        summary.price_period === 'monthly' || summary.price_period === 'yearly'
          ? (summary.price_period as 'monthly' | 'yearly')
          : summary.deal_type === 'rent'
            ? 'monthly'
            : 'total';
      if (Number.isFinite(p) && p > 0) {
        return formatIndianPropertyPrice(p, period);
      }
    }
    if (vertical === 'hotel_stay') {
      const rate = Number(summary.min_rate_inr ?? summary.starting_price_inr ?? 0);
      if (Number.isFinite(rate) && rate > 0) {
        return `From ₹${rate.toLocaleString('en-IN')}/night`;
      }
    }
    if (vertical === 'booking_venue') {
      const rate = Number(summary.starting_price_inr ?? 0);
      if (Number.isFinite(rate) && rate > 0) {
        return `From ₹${rate.toLocaleString('en-IN')}/hr`;
      }
    }
    if (vertical === 'shop_catalogue') {
      const startPrice = Number(summary.starting_price_inr ?? 0);
      if (Number.isFinite(startPrice) && startPrice > 0) {
        return `From ₹${startPrice.toLocaleString('en-IN')}`;
      }
    }
    if (vertical === 'restaurant_food') {
      const avg = Number(summary.avg_cost_for_two_inr ?? 0);
      if (Number.isFinite(avg) && avg > 0) {
        return `₹${avg.toLocaleString('en-IN')} for two`;
      }
    }
    return getListingPriceLabel(item);
  }, [vertical, summary, re, item]);

  const realEstateChips = useMemo(() => {
    if (vertical !== 'real_estate') return null;
    const areaSqft =
      Number(summary.area_sqft ?? 0) ||
      (re?.plotAreaSqm ? Math.round(re.plotAreaSqm * 10.7639) : 0) ||
      (re?.builtUpAreaSqm ? Math.round(re.builtUpAreaSqm * 10.7639) : 0);
    const sangamText =
      areaSqft > 0
        ? formatPropertyAreaForUnit(areaSqft, areaUnit)
        : showPlot && re?.plotAreaSqm
          ? formatArea(re.plotAreaSqm, areaUnit)
          : null;
    const hasPolygon =
      Boolean(summary.has_polygon) ||
      Boolean(
        Array.isArray(re?.boundaryPolygon) && re.boundaryPolygon.length >= 3
      );
    const pattaVerified =
      Boolean(summary.patta_verified) ||
      summary.patta_status === 'verified_patta' ||
      summary.patta_status === 'patta_available' ||
      summary.patta_status === 'dag_chitha_verified';
    return { sangamText, hasPolygon, pattaVerified };
  }, [vertical, summary, re, showPlot, areaUnit]);

  const { title: cleanTitle, isSample } = splitSamplePrefix(item.title);
  const isVerified = Boolean(
    item.is_verified || item.verificationStatus === 'verified_demo'
  );
  const isFloating = variant === 'floating';
  const showListSelectedStyle = !isFloating && isSelected;

  return (
    <div
      data-testid={
        isFloating ? 'selected-listing-preview-card' : `listing-card-${item.id}`
      }
      data-listing-id={item.id}
      data-variant={variant}
      data-selected={isSelected ? 'true' : 'false'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={() => {
        if (!isFloating) onSelect();
        onExpandDetails();
      }}
      className={`group relative w-full min-w-0 max-w-[440px] mx-auto rounded-2xl border transition-all duration-150 ease-out cursor-pointer flex flex-col justify-between ${
        isMobileLandscape ? 'p-2.5 gap-2' : 'p-3 sm:p-3.5 gap-2.5'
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
      {/* Top Body: Thumbnail (hidden for Real Estate in feeds) + Verified Dot + Clean 3-Part Hierarchy */}
      <div className="flex items-start gap-3">
        {!(
          item.listing_vertical === 'real_estate' ||
          item.category === 'real_estate'
        ) && (
          <div className="relative shrink-0">
            {(() => {
              const logoDisplay = resolveListingLogoDisplay(item, printProfile);
              return (
                <ListingThumbnail
                  src={logoDisplay.thumbnailUrl ?? undefined}
                  forceOfficialLogo={logoDisplay.useOfficialDDoodleLogo}
                  alt={cleanTitle}
                  category={item.category}
                  iconKey={verticalConfig.iconKey}
                  show360Badge={hasValid360Panorama}
                  priority={false}
                  imgClassName="group-hover:scale-105 transition-transform duration-300"
                  className="h-16 w-16"
                />
              );
            })()}
            {isVerified && (
              <span
                title="Verified on DD oodle"
                className="pointer-events-none absolute top-1 left-1 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-emerald-600 text-white shadow-xs ring-2 ring-[var(--ps-surface)]"
              >
                <BadgeCheck className="h-3 w-3" aria-hidden="true" />
              </span>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-1">
          {/* Title + inline Selected tag (list) or Dismiss × (floating) */}
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="flex items-start gap-1.5 min-w-0 flex-1">
              <h3
                data-testid={
                  isInlineHighlighted ? 'selected-listing-title' : undefined
                }
                className="text-sm font-bold tracking-tight text-[var(--ps-text)] group-hover:text-[var(--ps-accent)] transition-colors leading-snug line-clamp-2 min-w-0"
              >
                {cleanTitle}
              </h3>
              {(item.listing_vertical === 'real_estate' ||
                item.category === 'real_estate') &&
                isVerified && (
                  <span
                    title="Verified on DD oodle"
                    className="shrink-0 mt-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white shadow-2xs"
                  >
                    <BadgeCheck className="h-2.5 w-2.5" aria-hidden="true" />
                  </span>
                )}
              {item.is_founding_partner && (
                <FoundingPartnerBadge
                  variant="dot"
                  number={item.founding_partner_number}
                  className="mt-0.5"
                />
              )}
              {isSample && (
                <span className="shrink-0 mt-0.5 rounded border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[var(--ps-text-muted)]">
                  Sample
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

          {/* Single Locality + Single Distance Readout */}
          <div className="flex items-center gap-1 text-[11px] text-[var(--ps-text-muted)] min-w-0">
            <MapPin
              className="h-3 w-3 shrink-0 text-[var(--ps-accent)]"
              aria-hidden="true"
            />
            <CardLocalityWithDistance locality={item.locality} />
            {fallbackDistance && (
              <span className="shrink-0 font-semibold text-[var(--ps-text)] tabular-nums">
                · {fallbackDistance}
              </span>
            )}
          </div>

          {/* 1 Compact Row of Key Status / Price / Rating Pills */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
            <span className="rounded-md bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-bold uppercase tracking-wider text-[var(--ps-text-muted)] truncate max-w-[120px]">
              {eyebrowLabel}
            </span>

            {priceLabel && (
              <span
                data-testid={isFloating ? 'selected-listing-price' : undefined}
                className="inline-flex items-center rounded-md bg-[var(--ps-accent-soft)] px-2 py-0.5 font-bold text-[var(--ps-accent)] tabular-nums whitespace-nowrap"
              >
                {priceLabel}
              </span>
            )}

            {item.rating > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/10 px-1.5 py-0.5 font-bold text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                <Star className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                <span>{Number(item.rating).toFixed(1)}</span>
              </span>
            )}

            {vertical === 'shop_catalogue' && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-semibold text-[var(--ps-text-muted)] whitespace-nowrap">
                <Package className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                <span>
                  {Number(
                    summary.item_count ??
                      (Array.isArray(item.businessDetails?.catalogue)
                        ? item.businessDetails?.catalogue.length
                        : 0)
                  ) || 'In-store'}{' '}
                  items
                </span>
              </span>
            )}

            {vertical === 'restaurant_food' && (
              <span
                className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-bold whitespace-nowrap ${
                  summary.is_pure_veg
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                    : 'bg-orange-500/10 text-orange-700 dark:text-orange-300 border border-orange-500/20'
                }`}
              >
                {summary.is_pure_veg
                  ? 'Pure Veg'
                  : summary.is_kitchen_open !== false
                    ? 'Open Now'
                    : 'Fresh Menu'}
              </span>
            )}

            {(vertical === 'print_digital' || isAcceptingPrintOnline) && (
              <span className="inline-flex items-center gap-0.5 rounded-md border border-teal-500/25 bg-teal-500/10 px-1.5 py-0.5 font-bold text-teal-700 dark:text-teal-300 whitespace-nowrap">
                <Zap className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                <span>Express 30m</span>
              </span>
            )}

            {realEstateChips && (
              <>
                {realEstateChips.sangamText && (
                  <span className="rounded-md border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-1.5 py-0.5 font-semibold text-[var(--ps-text)] whitespace-nowrap">
                    {realEstateChips.sangamText}
                  </span>
                )}
                {realEstateChips.pattaVerified && (
                  <span className="inline-flex items-center gap-0.5 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                    <FileCheck2 className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>Patta</span>
                  </span>
                )}
                {realEstateChips.hasPolygon && (
                  <span className="inline-flex items-center gap-0.5 rounded-md border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 font-bold text-violet-700 dark:text-violet-300 whitespace-nowrap">
                    <Pentagon className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>Plot Map</span>
                  </span>
                )}
              </>
            )}

            {vertical === 'public_civic' && (
              <span className="rounded-md border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 font-bold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                {summary.is_24x7 ? '24×7 Helpline' : 'Public Helpline'}
              </span>
            )}

            {showOutsideViewportBadge && (
              <span
                data-testid={`outside-viewport-badge-${item.id}`}
                className="rounded-md border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap"
              >
                Outside Map
              </span>
            )}
          </div>
        </div>
      </div>

      {isInlineHighlighted && activeRouteEstimate && (
        <div
          data-testid="inline-card-route-estimate"
          className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-1.5 text-[11px] font-semibold text-sky-800 dark:text-sky-200 flex items-center justify-between"
        >
          <span>Shortest Route</span>
          <span className="tabular-nums">
            {activeRouteEstimate.distanceText} · {activeRouteEstimate.durationText}
          </span>
        </div>
      )}

      {/* Unified Row 5 Action Bar: Primary CTA + Compact Directions + Save/Bookmark */}
      <div
        onClick={(e) => e.stopPropagation()}
        data-testid={isFloating ? 'selected-listing-controls' : undefined}
        className="flex items-center gap-2 border-t border-[var(--ps-border)]/70 pt-2"
      >
        <ListingPrimaryActionButton
          listing={item}
          printProfile={printProfile}
          testId={isFloating ? 'selected-listing-primary-cta' : undefined}
          onBook={onBook}
          onCivicFallback={onExpandDetails}
          className="inline-flex h-10 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-3.5 text-xs font-semibold text-[var(--btn-primary-fg,var(--ps-accent-fg))] shadow-xs transition-opacity hover:opacity-95 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
        />

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onGetDirections();
          }}
          title="Directions"
          aria-label={`Directions to ${cleanTitle}`}
          data-testid={
            isFloating ? 'selected-listing-route-btn' : `listing-route-btn-${item.id}`
          }
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text-muted)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-accent)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)]"
        >
          <Navigation className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSave();
          }}
          aria-pressed={isSaved}
          aria-label={isSaved ? `Remove ${cleanTitle} from saved` : `Save ${cleanTitle}`}
          title={isSaved ? 'Saved' : 'Save listing'}
          data-testid={
            isFloating ? 'selected-listing-save-btn' : `listing-save-btn-${item.id}`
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
  );
}

export default ListingCard;
