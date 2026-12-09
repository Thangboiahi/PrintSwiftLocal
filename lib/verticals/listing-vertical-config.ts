/**
 * DD oodle — Shared per-listing vertical presentation config (client + server safe).
 *
 * One pure helper that every surface (map cards, Summary sheet, homepage cards,
 * `/listing/[id]`) uses to decide:
 *   - which vertical a listing belongs to (shared `resolveListingVertical`),
 *   - the human eyebrow label (real subcategory / category name, never "General"),
 *   - a text-free icon key (never render truncated labels like "REAL..." in thumbs),
 *   - the single primary CTA (capability-gated) and primary detail tab,
 *   - Pick N Drop support,
 * plus price formatting ("Price on Req", never "₹0") and real-estate deal labels.
 *
 * No React, no Supabase, no browser APIs — safe to import from Server Components.
 */

import type { Listing, ListingCategory } from '@/lib/types';
import type { ListingVertical } from '@/lib/verticals/types';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import type { RealEstatePricePeriod } from '@/lib/real-estate/types';
import { formatIndianPropertyPrice } from '@/lib/real-estate/helpers';
import {
  resolveListingLiveCapabilities,
  resolveListingVertical,
  type HubModuleSwitchFlags,
  type ListingLiveCapabilities,
} from '@/lib/verticals/capabilities';

// -----------------------------------------------------------------------------
// Public types
// -----------------------------------------------------------------------------

export type ListingPrimaryCtaKind =
  | 'order_print'
  | 'book_slot'
  | 'site_visit'
  | 'catalogue'
  | 'menu'
  | 'enquire';

export type ListingPrimaryCtaLabel =
  | 'Order Print'
  | 'Book Slot'
  | 'Request Site Visit'
  | 'Browse Catalogue'
  | 'View Menu'
  | 'Enquire';

export interface ListingPrimaryCta {
  kind: ListingPrimaryCtaKind;
  label: ListingPrimaryCtaLabel;
  /**
   * Route to navigate to, or `null` when the CTA opens an in-page form
   * (enquiry form / real-estate site-visit card on `/listing/[id]`).
   */
  href: string | null;
}

export type ListingPrimaryTabKey = 'catalogue' | 'menu' | 'slots' | 'plot';

export type ListingPrimaryTabLabel =
  | 'Catalogue'
  | 'Menu'
  | 'Slots & Pricing'
  | 'Plot Details';

export interface ListingPrimaryTab {
  key: ListingPrimaryTabKey;
  label: ListingPrimaryTabLabel;
}

/**
 * Text-free icon indicator. Map to a lucide icon at the call site, e.g.
 * printer→Printer, calendar→CalendarDays, bed→BedDouble, store→Store,
 * utensils→UtensilsCrossed, home→Home, landmark→Landmark, briefcase→Briefcase.
 */
export type ListingVerticalIconKey =
  | 'printer'
  | 'calendar'
  | 'bed'
  | 'store'
  | 'utensils'
  | 'home'
  | 'landmark'
  | 'briefcase';

export type RealEstateDealLabel =
  | 'For Sale'
  | 'For Rent'
  | 'For Lease'
  | 'PG / Hostel';

export interface ListingVerticalConfig {
  vertical: ListingVertical;
  /** Broad vertical name, e.g. 'Real Estate', 'Shop', 'Restaurant'. */
  verticalLabel: string;
  /** Most specific human label available, e.g. 'Land Plot', 'Stationery Shop'. Never 'General'. */
  eyebrowLabel: string;
  /** Text-free icon indicator for thumbnail boxes / pins. */
  iconKey: ListingVerticalIconKey;
  /**
   * Accessible name for the icon (aria-label / title ONLY). Do NOT render it as
   * visible text inside small thumbnail boxes — that is what produced 'REAL...'.
   */
  iconLabel: string;
  primaryCta: ListingPrimaryCta;
  primaryTab: ListingPrimaryTab | null;
  supportsPickNDrop: boolean;
  /** Real-estate deal label ('For Sale' …) or null for other verticals. */
  dealLabel: RealEstateDealLabel | null;
  /** The underlying live capability flags used to gate the CTA. */
  capabilities: ListingLiveCapabilities;
}

/** Optional extra (detail-page) fields — `ListingDetailRecord` satisfies this. */
export type ListingVerticalConfigInput = Listing & {
  price?: number | null;
  categoryDetails?: {
    name?: string | null;
    display_name?: string | null;
  } | null;
  realEstateRow?: {
    price?: number | null;
    asking_price?: number | null;
    property_type?: string | null;
    is_rental?: boolean | null;
  } | null;
};

export interface ListingVerticalConfigOptions {
  printProfile?: PrintProfileBadgeSummary | null;
  hubSwitches?: HubModuleSwitchFlags | null;
  /**
   * Resolved L2/L3 taxonomy name (e.g. 'Groceries & Pharmacy'). Pass only a
   * non-root category; root names like 'Real Estate & Land Plots' are too broad.
   * When omitted, `listing.categoryDetails.display_name || name` is used if present.
   */
  categoryName?: string | null;
  /** Live real-estate profile `deal_type`, when the caller already fetched it. */
  realEstateDealType?: string | null;
  /** Pre-computed capabilities (avoids recomputing when the caller already has them). */
  capabilities?: ListingLiveCapabilities;
}

export interface FormatPriceOptions {
  /** Explicit "price on request" flag — always wins over a numeric price. */
  priceOnRequest?: boolean | null;
  /** Real-estate style period suffix (`/mo`, `/yr`). Defaults to 'total'. */
  period?: RealEstatePricePeriod | null;
  /** Use compact Indian units (₹28.5L, ₹1.2Cr) instead of full en-IN grouping. */
  compact?: boolean;
  /** Text returned for missing / zero prices. Defaults to 'Price on Req'. */
  onRequestLabel?: string;
}

export const PRICE_ON_REQUEST_LABEL = 'Price on Req';

/**
 * DOM id of the always-visible owner enquiry form on `/listing/[id]` (outside the tab
 * panels). Link to it as `/listing/<id>#listing-enquiry`; a zero-size `#enquire` alias
 * sits next to it for legacy links.
 */
export const LISTING_ENQUIRY_ANCHOR_ID = 'listing-enquiry';
export const LISTING_ENQUIRY_LEGACY_ANCHOR_ID = 'enquire';

// -----------------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------------

const VERTICAL_LABELS: Record<ListingVertical, string> = {
  general: 'Local Business',
  print_digital: 'Print & Digital',
  booking_venue: 'Venue',
  shop_catalogue: 'Shop',
  real_estate: 'Real Estate',
  restaurant_food: 'Restaurant',
  hotel_stay: 'Stay',
  public_civic: 'Public Service',
};

const GENERAL_CATEGORY_LABELS: Record<ListingCategory, string> = {
  business: 'Local Business',
  service: 'Service',
  real_estate: 'Real Estate',
  sports: 'Sports Venue',
  public_place: 'Public Place',
};

const VERTICAL_ICON_KEYS: Record<ListingVertical, ListingVerticalIconKey> = {
  general: 'briefcase',
  print_digital: 'printer',
  booking_venue: 'calendar',
  shop_catalogue: 'store',
  real_estate: 'home',
  restaurant_food: 'utensils',
  hotel_stay: 'bed',
  public_civic: 'landmark',
};

const PROPERTY_TYPE_EYEBROWS: Record<string, string> = {
  plot_land: 'Land Plot',
  house: 'House',
  house_with_plot: 'House with Plot',
  house_without_plot: 'House',
  villa_with_land: 'Villa with Land',
  apartment: 'Apartment',
  commercial: 'Commercial Space',
  commercial_shop: 'Commercial Space',
  room_pg: 'Room / PG',
};

const CIVIC_DEPARTMENT_EYEBROWS: Record<string, string> = {
  emergency_medical: 'Emergency & Medical',
  police_fire: 'Police & Fire',
  government_office: 'Government Office',
  utility_power_water: 'Power & Water Utility',
  public_transport_hub: 'Transport Hub',
  religious_worship: 'Church & Place of Worship',
  community_hall: 'Community Hall & Ground',
  education_public: 'Public Education',
};

const GENERIC_LABELS = new Set([
  '',
  'general',
  'generic',
  'other',
  'others',
  'misc',
  'miscellaneous',
  'uncategorized',
  'uncategorised',
  'none',
  'n/a',
  'directory',
  'listing',
]);

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function cleanLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/^\[SAMPLE\]\s*/i, '').trim();
  if (!trimmed) return null;
  if (GENERIC_LABELS.has(trimmed.toLowerCase())) return null;
  // Raw machine keys (`plot_land`) are not human labels.
  if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(trimmed)) return null;
  return trimmed;
}

function titleizeKey(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  return value
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value.replace(/[,₹\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isHubSwitchOn(
  switches: HubModuleSwitchFlags | null | undefined,
  key: keyof HubModuleSwitchFlags
): boolean {
  if (!switches) return true;
  const entry = switches[key];
  if (entry === false) return false;
  if (entry && typeof entry === 'object' && entry.enabled === false) return false;
  return true;
}

function listingPath(listingId: string, suffix = ''): string {
  return `/listing/${encodeURIComponent(listingId)}${suffix}`;
}

const ENQUIRE_CTA: ListingPrimaryCta = {
  kind: 'enquire',
  label: 'Enquire',
  href: null,
};

function resolveVerticalDetailLabel(
  listing: ListingVerticalConfigInput,
  vertical: ListingVertical,
  summary: UnknownRecord
): string | null {
  if (vertical === 'real_estate') {
    const propertyType =
      (typeof summary.property_type === 'string' && summary.property_type) ||
      listing.realEstateRow?.property_type ||
      listing.realEstateDetails?.propertyType ||
      null;
    const base = propertyType
      ? PROPERTY_TYPE_EYEBROWS[propertyType] || titleizeKey(propertyType)
      : null;
    const landType = listing.realEstateDetails?.landType;
    if (base && landType && (propertyType === 'plot_land' || !propertyType)) {
      return `${landType} Plot`;
    }
    return base;
  }
  if (vertical === 'hotel_stay') {
    return titleizeKey(summary.stay_type);
  }
  if (vertical === 'public_civic') {
    const dept = summary.department_type;
    return typeof dept === 'string'
      ? CIVIC_DEPARTMENT_EYEBROWS[dept] || titleizeKey(dept)
      : null;
  }
  if (vertical === 'general') {
    return (
      cleanLabel(listing.businessDetails?.subcategory) ||
      cleanLabel(listing.serviceDetails?.serviceType) ||
      cleanLabel(listing.sportsDetails?.sportActivity) ||
      cleanLabel(listing.publicPlaceDetails?.placeType) ||
      null
    );
  }
  return null;
}

// -----------------------------------------------------------------------------
// Price helpers
// -----------------------------------------------------------------------------

/**
 * Formats an INR price. Returns 'Price on Req' (never '₹0') when the price is
 * missing, non-numeric, <= 0 or `priceOnRequest` is set; otherwise an en-IN ₹ string.
 */
export function formatPriceOrRequest(
  price: number | string | null | undefined,
  opts: FormatPriceOptions = {}
): string {
  const onRequest = opts.onRequestLabel ?? PRICE_ON_REQUEST_LABEL;
  if (opts.priceOnRequest) return onRequest;
  const amount = toFiniteNumber(price);
  if (amount === null || amount <= 0) return onRequest;
  const period: RealEstatePricePeriod = opts.period ?? 'total';
  if (opts.compact) return formatIndianPropertyPrice(amount, period);
  const suffix = period === 'monthly' ? '/mo' : period === 'yearly' ? '/yr' : '';
  return `₹${Math.round(amount).toLocaleString('en-IN')}${suffix}`;
}

/** True when the listing explicitly asks for "price on request". */
export function isListingPriceOnRequest(listing: ListingVerticalConfigInput): boolean {
  const rec = listing as unknown as UnknownRecord;
  const summary = asRecord(listing.vertical_summary);
  const custom = asRecord(listing.customFields);
  return (
    rec.price_on_request === true ||
    summary.price_on_request === true ||
    custom.price_on_request === true
  );
}

/**
 * Best numeric INR price for a listing, or null when none / <= 0.
 * Real estate: `vertical_summary.price_inr` → `price_inr` → detail row → `price` → `realEstateDetails.askingPrice`.
 * Others: `price` → `vertical_summary.min_rate_inr` (venues/stays) → `serviceDetails.startingPrice`.
 */
export function getListingNumericPriceInr(
  listing: ListingVerticalConfigInput,
  vertical: ListingVertical = resolveListingVertical(listing, false)
): number | null {
  const rec = listing as unknown as UnknownRecord;
  const summary = asRecord(listing.vertical_summary);
  const candidates: unknown[] =
    vertical === 'real_estate'
      ? [
          summary.price_inr,
          rec.price_inr,
          listing.realEstateRow?.price,
          listing.realEstateRow?.asking_price,
          listing.price,
          listing.realEstateDetails?.askingPrice,
        ]
      : [
          listing.price,
          summary.min_rate_inr,
          listing.serviceDetails?.startingPrice,
        ];
  for (const candidate of candidates) {
    const n = toFiniteNumber(candidate);
    if (n !== null && n > 0) return n;
  }
  return null;
}

/**
 * Listing-level price label: 'Price on Req' when on-request / missing / <= 0,
 * else an en-IN ₹ string (real estate adds `/mo` or `/yr` from `price_period`).
 */
export function formatListingPrice(
  listing: ListingVerticalConfigInput,
  opts: Pick<FormatPriceOptions, 'compact' | 'onRequestLabel'> = {}
): string {
  const vertical = resolveListingVertical(listing, false);
  const summary = asRecord(listing.vertical_summary);
  const period: RealEstatePricePeriod =
    vertical === 'real_estate' &&
    (summary.price_period === 'monthly' || summary.price_period === 'yearly')
      ? summary.price_period
      : 'total';
  return formatPriceOrRequest(getListingNumericPriceInr(listing, vertical), {
    priceOnRequest: isListingPriceOnRequest(listing),
    period,
    compact: opts.compact,
    onRequestLabel: opts.onRequestLabel,
  });
}

// -----------------------------------------------------------------------------
// Real estate deal label
// -----------------------------------------------------------------------------

/** Maps a raw `deal_type` value to its display label. */
export function formatRealEstateDealType(
  dealType: unknown
): RealEstateDealLabel | null {
  if (typeof dealType !== 'string') return null;
  switch (dealType.trim().toLowerCase()) {
    case 'sale':
    case 'sell':
    case 'for_sale':
      return 'For Sale';
    case 'rent':
    case 'rental':
    case 'for_rent':
      return 'For Rent';
    case 'lease':
    case 'for_lease':
      return 'For Lease';
    case 'pg_hostel':
    case 'pg':
      return 'PG / Hostel';
    default:
      return null;
  }
}

/**
 * Real-estate deal label. Reads (in order): explicit `dealTypeOverride`
 * (e.g. `listing_real_estate_profiles.deal_type`), `listing.vertical_summary.deal_type`
 * (mirrored from the profile), a top-level `deal_type`, then legacy
 * `realEstateRow.is_rental`. Returns null for non-real-estate listings or unknown deal.
 */
export function getRealEstateDealLabel(
  listing: ListingVerticalConfigInput,
  dealTypeOverride?: string | null
): RealEstateDealLabel | null {
  const vertical = resolveListingVertical(listing, false);
  if (vertical !== 'real_estate') return null;
  const rec = listing as unknown as UnknownRecord;
  const summary = asRecord(listing.vertical_summary);
  const fromFields =
    formatRealEstateDealType(dealTypeOverride) ||
    formatRealEstateDealType(summary.deal_type) ||
    formatRealEstateDealType(rec.deal_type);
  if (fromFields) return fromFields;
  const isRental = listing.realEstateRow?.is_rental;
  if (isRental === true) return 'For Rent';
  if (isRental === false) return 'For Sale';
  return null;
}

// -----------------------------------------------------------------------------
// Main config
// -----------------------------------------------------------------------------

export function getListingVerticalConfig(
  listing: ListingVerticalConfigInput,
  options: ListingVerticalConfigOptions = {}
): ListingVerticalConfig {
  const { printProfile = null, hubSwitches = null } = options;
  const capabilities =
    options.capabilities ??
    resolveListingLiveCapabilities(listing, printProfile, hubSwitches);
  const vertical = resolveListingVertical(listing, Boolean(printProfile));
  const summary = asRecord(listing.vertical_summary);

  // ---- Labels ---------------------------------------------------------------
  const verticalLabel =
    vertical === 'general'
      ? GENERAL_CATEGORY_LABELS[listing.category] || VERTICAL_LABELS.general
      : VERTICAL_LABELS[vertical];

  const categoryRow = asRecord(listing.categoryDetails);
  const categoryRowIsRoot =
    categoryRow.is_system_root === true ||
    categoryRow.depth === 1 ||
    categoryRow.parent_id === null;
  const explicitCategoryName =
    cleanLabel(options.categoryName) ||
    (options.categoryName === undefined && !categoryRowIsRoot
      ? cleanLabel(listing.categoryDetails?.display_name) ||
        cleanLabel(listing.categoryDetails?.name)
      : null);

  // Most specific first: owner subcategory → vertical detail (property type,
  // stay type, civic department) → L2/L3 taxonomy name → broad vertical name.
  const eyebrowLabel =
    cleanLabel(listing.subcategory) ||
    resolveVerticalDetailLabel(listing, vertical, summary) ||
    explicitCategoryName ||
    verticalLabel;

  // ---- Primary CTA + tab ----------------------------------------------------
  let primaryCta: ListingPrimaryCta = ENQUIRE_CTA;
  let primaryTab: ListingPrimaryTab | null = null;

  switch (vertical) {
    case 'print_digital': {
      if (capabilities.canOrderPrint) {
        primaryCta = {
          kind: 'order_print',
          label: 'Order Print',
          href: listingPath(listing.id, '?action=print'),
        };
      }
      break;
    }
    case 'booking_venue':
    case 'hotel_stay': {
      primaryTab = { key: 'slots', label: 'Slots & Pricing' };
      const switchKey = vertical === 'hotel_stay' ? 'hotel_stays' : 'booking_venues';
      const explicitlyDisabled =
        listing.booking_enabled === false || listing.booking_mode === 'none';
      const ownerEnabled =
        listing.booking_enabled === true &&
        summary.is_accepting_bookings !== false &&
        isHubSwitchOn(hubSwitches, switchKey);
      if (!explicitlyDisabled && (capabilities.canBookVenueOrStay || ownerEnabled)) {
        primaryCta = {
          kind: 'book_slot',
          label: 'Book Slot',
          href: listingPath(listing.id, '/book'),
        };
      }
      break;
    }
    case 'real_estate': {
      primaryTab = { key: 'plot', label: 'Plot Details' };
      const availability = summary.availability_status;
      const isOffMarket =
        availability === 'sold_rented' || availability === 'paused';
      if (!isOffMarket) {
        // Opens the in-page Site Visit request card on /listing/[id].
        primaryCta = {
          kind: 'site_visit',
          label: 'Request Site Visit',
          href: null,
        };
      }
      break;
    }
    case 'shop_catalogue': {
      primaryTab = { key: 'catalogue', label: 'Catalogue' };
      const itemCount = toFiniteNumber(summary.item_count);
      if (itemCount === null || itemCount > 0) {
        primaryCta = {
          kind: 'catalogue',
          label: 'Browse Catalogue',
          href: listingPath(listing.id, '?tab=catalogue'),
        };
      }
      break;
    }
    case 'restaurant_food': {
      primaryTab = { key: 'menu', label: 'Menu' };
      const menuCount = toFiniteNumber(summary.menu_item_count);
      if (menuCount === null || menuCount > 0) {
        primaryCta = {
          kind: 'menu',
          label: 'View Menu',
          href: listingPath(listing.id, '?tab=menu'),
        };
      }
      break;
    }
    default:
      break;
  }

  // ---- Pick N Drop ----------------------------------------------------------
  const supportsPickNDrop =
    vertical !== 'real_estate' &&
    vertical !== 'public_civic' &&
    (capabilities.supportsPickNDrop ||
      (summary.allow_pick_n_drop === true &&
        isHubSwitchOn(hubSwitches, 'pick_n_drop')));

  return {
    vertical,
    verticalLabel,
    eyebrowLabel,
    iconKey: VERTICAL_ICON_KEYS[vertical],
    iconLabel: verticalLabel,
    primaryCta,
    primaryTab,
    supportsPickNDrop,
    dealLabel:
      vertical === 'real_estate'
        ? getRealEstateDealLabel(listing, options.realEstateDealType)
        : null,
    capabilities,
  };
}
