'use client';

import React from 'react';
import { Printer, Sparkles, Timer } from 'lucide-react';
import {
  ListingCard,
  type ListingCardProps,
} from '@/components/discovery/ListingCard';
import { BookingMapCard } from '@/components/verticals/bookings/BookingMapCard';
import { CivicMapCard } from '@/components/verticals/civic/CivicMapCard';
import {
  CardDistanceContext,
  formatCompactDistance,
} from '@/components/verticals/CardDistanceContext';
import { HotelMapCard } from '@/components/verticals/hotels/HotelMapCard';
import { RealEstateMapCard } from '@/components/verticals/real-estate/RealEstateMapCard';
import { RestaurantMapCard } from '@/components/verticals/restaurants/RestaurantMapCard';
import { ShopMapCard } from '@/components/verticals/shops/ShopMapCard';
import type { Listing } from '@/lib/types';
import type { ListingVertical } from '@/lib/verticals/types';
import {
  resolveListingLiveCapabilities,
  resolveListingVertical as resolveSharedListingVertical,
} from '@/lib/verticals/capabilities';

export interface MapCardRegistryProps extends ListingCardProps {
  onOpenSummary: (listing: Listing) => void;
  distanceFromAnchorKm?: number | null;
  distanceAnchorLabel?: string | null;
  isPinnedSelected?: boolean;
  variant?: 'list' | 'floating';
  onDismiss?: () => void;
}

const TURNAROUND_LABELS: Record<string, string> = {
  express_30m: 'Express 30m',
  same_day: 'Same-Day',
  next_day: 'Next-Day',
};

/** Delegates to the shared client+server-safe resolver in `lib/verticals/capabilities`. */
export function resolveListingVertical(
  listing: Listing,
  hasPrintProfile: boolean
): ListingVertical {
  return resolveSharedListingVertical(listing, hasPrintProfile);
}

export function MapCardRegistry({
  onOpenSummary,
  distanceFromAnchorKm,
  distanceAnchorLabel,
  isPinnedSelected = false,
  variant = 'list',
  onDismiss,
  ...cardProps
}: MapCardRegistryProps) {
  const { item, printProfile } = cardProps;
  const vertical = resolveListingVertical(item, Boolean(printProfile));

  const renderCardContent = () => {
    // 1. Real Estate & Properties (`real_estate`) -> Single Unified Elevated Real Estate Card
    if (vertical === 'real_estate') {
      return (
        <RealEstateMapCard
          item={item}
          variant={variant}
          isSaved={cardProps.isSaved}
          isHovered={cardProps.isHovered}
          isSelected={cardProps.isSelected}
          isMobileLandscape={cardProps.isMobileLandscape}
          showOutsideViewportBadge={cardProps.showOutsideViewportBadge}
          routeEstimate={cardProps.activeRouteEstimate}
          onMouseEnter={cardProps.onMouseEnter}
          onMouseLeave={cardProps.onMouseLeave}
          onOpenSummary={() => onOpenSummary(item)}
          onCenterOnMap={cardProps.onCenterOnMap}
          onToggleSave={cardProps.onToggleSave}
          onGetDirections={cardProps.onGetDirections}
          onDismiss={onDismiss}
        />
      );
    }

    // 2. Floating map card for non-RE verticals uses unified ListingCard (with × dismiss + Directions + Bookmark parity)
    if (variant === 'floating') {
      return (
        <ListingCard
          {...cardProps}
          variant="floating"
          onDismiss={onDismiss}
          onExpandDetails={() => onOpenSummary(item)}
        />
      );
    }

    // 3. Public & Government Services (`public_civic`) -> Terminal Civic Card
    if (vertical === 'public_civic') {
      return (
        <CivicMapCard
          item={item}
          isSaved={cardProps.isSaved}
          isHovered={cardProps.isHovered}
          isSelected={cardProps.isSelected}
          isMobileLandscape={cardProps.isMobileLandscape}
          showOutsideViewportBadge={cardProps.showOutsideViewportBadge}
          onMouseEnter={cardProps.onMouseEnter}
          onMouseLeave={cardProps.onMouseLeave}
          onOpenCivicSummary={() => onOpenSummary(item)}
          onCenterOnMap={cardProps.onCenterOnMap}
          onToggleSave={cardProps.onToggleSave}
        />
      );
    }

    // 4. Print & Digital Services (`print_digital`) -> Enhanced Print-aware card (strictly entitlement-gated)
    if (vertical === 'print_digital') {
      const summary = item.vertical_summary || {};
      const caps = resolveListingLiveCapabilities(item, printProfile);
      const isFirstParty = caps.isOfficialPrintSwift;
      const isAccepting = caps.canOrderPrint;
      const turnaroundKey =
        printProfile?.turnaroundBadge ||
        (typeof summary.turnaround_badge === 'string'
          ? summary.turnaround_badge
          : '');
      const turnaroundLabel = TURNAROUND_LABELS[turnaroundKey] || null;
      const verifiedCaps =
        printProfile?.verifiedCapabilities ||
        (summary.verified_capabilities as Record<string, boolean> | undefined) ||
        {};
      const verifiedCount = Object.values(verifiedCaps).filter(Boolean).length;

      return (
        <div className="w-full max-w-[440px] mx-auto space-y-1">
          {(isFirstParty || isAccepting || turnaroundLabel || verifiedCount > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-teal-500/20 bg-teal-500/6 px-2.5 py-1 text-[10px]">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {isFirstParty ? (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 font-extrabold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    <Sparkles className="h-2.5 w-2.5" />
                    Official DD oodle Print
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-bold text-teal-800 dark:text-teal-300">
                    <Printer className="h-3 w-3" />
                    Print &amp; Digital
                  </span>
                )}
                {turnaroundLabel && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-white/80 px-1.5 py-0.5 font-semibold text-slate-700 dark:bg-slate-900/80 dark:text-slate-300">
                    <Timer className="h-2.5 w-2.5" />
                    {turnaroundLabel}
                  </span>
                )}
                {verifiedCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    {verifiedCount} verified
                  </span>
                )}
              </div>
            </div>
          )}
          <ListingCard
            {...cardProps}
            variant="list"
            onExpandDetails={() => onOpenSummary(item)}
          />
        </div>
      );
    }

    // 5. Bookable Venues & Turfs (`booking_venue`) -> Distinct Emerald Calendar Card
    if (vertical === 'booking_venue') {
      return (
        <BookingMapCard
          item={item}
          isSaved={cardProps.isSaved}
          isHovered={cardProps.isHovered}
          isSelected={cardProps.isSelected}
          isMobileLandscape={cardProps.isMobileLandscape}
          showOutsideViewportBadge={cardProps.showOutsideViewportBadge}
          onMouseEnter={cardProps.onMouseEnter}
          onMouseLeave={cardProps.onMouseLeave}
          onOpenSummary={() => onOpenSummary(item)}
          onBook={cardProps.onBook}
          onCenterOnMap={cardProps.onCenterOnMap}
          onToggleSave={cardProps.onToggleSave}
        />
      );
    }

    // 6. Hotels, Homestays & Lodges (`hotel_stay`) -> Distinct Indigo Nightly Stay Card
    if (vertical === 'hotel_stay') {
      return (
        <HotelMapCard
          item={item}
          isSaved={cardProps.isSaved}
          isHovered={cardProps.isHovered}
          isSelected={cardProps.isSelected}
          isMobileLandscape={cardProps.isMobileLandscape}
          showOutsideViewportBadge={cardProps.showOutsideViewportBadge}
          onMouseEnter={cardProps.onMouseEnter}
          onMouseLeave={cardProps.onMouseLeave}
          onOpenSummary={() => onOpenSummary(item)}
          onBook={cardProps.onBook}
          onCenterOnMap={cardProps.onCenterOnMap}
          onToggleSave={cardProps.onToggleSave}
        />
      );
    }

    // 7. Local Storefronts (`shop_catalogue`) -> Distinct Blue Storefront Card
    if (vertical === 'shop_catalogue') {
      return (
        <ShopMapCard
          item={item}
          isSaved={cardProps.isSaved}
          isHovered={cardProps.isHovered}
          isSelected={cardProps.isSelected}
          isMobileLandscape={cardProps.isMobileLandscape}
          showOutsideViewportBadge={cardProps.showOutsideViewportBadge}
          onMouseEnter={cardProps.onMouseEnter}
          onMouseLeave={cardProps.onMouseLeave}
          onOpenSummary={() => onOpenSummary(item)}
          onCenterOnMap={cardProps.onCenterOnMap}
          onToggleSave={cardProps.onToggleSave}
          onStartPickNDrop={cardProps.onStartPickNDrop}
        />
      );
    }

    // 8. Restaurants & Cafés (`restaurant_food`) -> Distinct Orange Dining Card
    if (vertical === 'restaurant_food') {
      return (
        <RestaurantMapCard
          item={item}
          isSaved={cardProps.isSaved}
          isHovered={cardProps.isHovered}
          isSelected={cardProps.isSelected}
          isMobileLandscape={cardProps.isMobileLandscape}
          showOutsideViewportBadge={cardProps.showOutsideViewportBadge}
          onMouseEnter={cardProps.onMouseEnter}
          onMouseLeave={cardProps.onMouseLeave}
          onOpenSummary={() => onOpenSummary(item)}
          onCenterOnMap={cardProps.onCenterOnMap}
          onToggleSave={cardProps.onToggleSave}
        />
      );
    }

    // 9. All other verticals (general)
    return (
      <ListingCard
        {...cardProps}
        variant="list"
        onExpandDetails={() => onOpenSummary(item)}
      />
    );
  };

  // Distance renders INSIDE each card beside the locality (`Rengkai · 1.1 km`)
  const compactDist =
    formatCompactDistance(distanceFromAnchorKm) ||
    (distanceAnchorLabel
      ? distanceAnchorLabel.replace(/\s+(away|from selected)$/i, '')
      : null);

  // Clean single-ring selection state directly on the card (no clunky yellow outer wrapper box)
  const usesOwnEmeraldSelection =
    vertical === 'real_estate' ||
    vertical === 'general' ||
    vertical === 'print_digital';

  return (
    <CardDistanceContext.Provider value={compactDist}>
      <div
        data-testid={`explore-listing-card-${item.id}`}
        data-listing-id={item.id}
        data-listing-vertical={vertical}
        data-pinned-selected={
          variant === 'list' && isPinnedSelected ? 'true' : undefined
        }
        className={`w-full ${
          variant === 'list' && isPinnedSelected && !usesOwnEmeraldSelection
            ? 'max-w-[440px] mx-auto rounded-2xl ring-2 ring-emerald-500/80 dark:ring-emerald-400/80'
            : ''
        }`}
      >
        {renderCardContent()}
      </div>
    </CardDistanceContext.Provider>
  );
}

export default MapCardRegistry;
