import { isUuid } from '@/lib/payments/types';
import type { Listing } from '@/lib/types';
import type { ListingVertical } from '@/lib/verticals/types';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import {
  isOfficialPrintSwiftListing,
  isRealEstateBoostActive,
} from '@/lib/verticals/filter-catalog';
import {
  resolveListingCapabilitiesFromListing,
  type ResolvedListingCapabilities,
} from '@/lib/listings/resolve-capabilities';

export interface ListingLiveCapabilities {
  vertical: ListingVertical;
  isOfficialPrintSwift: boolean;
  canOrderPrint: boolean;
  canBookVenueOrStay: boolean;
  canOrderShop: boolean;
  canOrderFood: boolean;
  canReserveTable: boolean;
  supportsPickNDrop: boolean;
  isBoostedRealEstate: boolean;
  hasAnyActiveSubscribedFeature: boolean;
  logoUrl: string | null;
  fiveGate: ResolvedListingCapabilities;
}

export interface HubModuleSwitchFlags {
  print_orders?: { enabled?: boolean } | boolean;
  booking_venues?: { enabled?: boolean } | boolean;
  hotel_stays?: { enabled?: boolean } | boolean;
  shop_orders?: { enabled?: boolean } | boolean;
  food_orders?: { enabled?: boolean } | boolean;
  pick_n_drop?: { enabled?: boolean } | boolean;
}

/**
 * Extracts an explicit lightweight logo/brand avatar URL if set on the listing.
 * Intentionally avoids falling back to bulky uncropped gallery photos.
 */
export function extractListingLogoUrl(listing: Listing): string | null {
  const rec = listing as unknown as Record<string, unknown>;
  const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
  const candidates = [
    rec.logo_url,
    rec.logoUrl,
    rec.brand_logo_url,
    summary.logo_url,
    summary.brand_logo_url,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim().startsWith('http')) {
      return val.trim();
    }
  }
  return null;
}

/**
 * Appends lightweight resize query params for Supabase Storage / CDN URLs
 * so 70+ circular map marker logos stay tiny (~32-40px) and never lag panning.
 */
export function toLightweightLogoSrc(rawUrl: string, sizePx = 64): string {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.pathname.includes('/storage/v1/object/public/') &&
      !parsed.searchParams.has('width')
    ) {
      parsed.searchParams.set('width', String(sizePx));
      parsed.searchParams.set('height', String(sizePx));
      parsed.searchParams.set('resize', 'cover');
      parsed.searchParams.set('quality', '75');
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Single source of truth for resolving a listing's vertical (client + server safe).
 * Re-used by MapCardRegistry / SummaryModalRegistry (via their re-export),
 * `resolveListingLiveCapabilities` and `getListingVerticalConfig`.
 */
export function resolveListingVertical(
  listing: Listing,
  hasPrintProfile: boolean
): ListingVertical {
  if (listing.is_civic_record || listing.listing_vertical === 'public_civic') {
    return 'public_civic';
  }
  if (listing.listing_vertical && listing.listing_vertical !== 'general') {
    return listing.listing_vertical;
  }
  if (hasPrintProfile) return 'print_digital';
  if (listing.category === 'real_estate') return 'real_estate';
  return 'general';
}

export function resolveListingLiveCapabilities(
  listing: Listing,
  printProfile?: PrintProfileBadgeSummary | null,
  hubSwitches?: HubModuleSwitchFlags | null
): ListingLiveCapabilities {
  const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
  const vertical: ListingVertical = resolveListingVertical(
    listing,
    Boolean(printProfile)
  );

  const isOfficialPrintSwift =
    vertical !== 'public_civic' &&
    isOfficialPrintSwiftListing(listing, printProfile?.isFirstParty);

  const fiveGate = resolveListingCapabilitiesFromListing(listing, {
    printProfile: printProfile ?? null,
    hubSwitches: (hubSwitches ?? null) as Record<string, unknown> | null,
  });

  const canOrderPrint =
    isUuid(listing.id) && fiveGate.modules.print_order.status === 'live';

  const canBookVenueOrStay =
    fiveGate.modules.bookings.status === 'live' &&
    (vertical === 'booking_venue' ||
      vertical === 'hotel_stay' ||
      listing.booking_enabled === true ||
      Boolean(listing.booking_mode && listing.booking_mode !== 'disabled') ||
      listing.feature_config?.bookings === true);

  const canOrderShop = fiveGate.modules.shop_catalogue.status === 'live';
  const canOrderFood = fiveGate.modules.restaurant_food.status === 'live';

  const canReserveTable =
    fiveGate.modules.bookings.status === 'live' &&
    Boolean(
      summary.allow_table_booking === true ||
        summary.accepts_table_reservations === true ||
        summary.restaurant_table_booking === true ||
        (vertical === 'restaurant_food' &&
          listing.feature_config?.bookings === true)
    );

  const supportsPickNDrop = fiveGate.modules.pick_n_drop.status === 'live';

  const isBoostedRealEstate =
    vertical === 'real_estate' && isRealEstateBoostActive(summary);

  const hasAnyActiveSubscribedFeature =
    canOrderPrint ||
    canBookVenueOrStay ||
    canOrderShop ||
    canOrderFood ||
    canReserveTable ||
    isBoostedRealEstate ||
    isOfficialPrintSwift;

  return {
    vertical,
    isOfficialPrintSwift,
    canOrderPrint,
    canBookVenueOrStay,
    canOrderShop,
    canOrderFood,
    canReserveTable,
    supportsPickNDrop,
    isBoostedRealEstate,
    hasAnyActiveSubscribedFeature,
    logoUrl: extractListingLogoUrl(listing),
    fiveGate,
  };
}

