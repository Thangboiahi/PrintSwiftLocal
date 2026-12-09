/**
 * DD oodle — Single source of truth for a listing's PRIMARY action.
 *
 * Every surface (Explore `ListingCard`, vertical `*MapCard`s, `SelectedListingCard`,
 * the `*SummaryModal` shortcuts, homepage cards) calls `resolveListingPrimaryAction`
 * so a listing always shows the SAME label, icon and action flow everywhere.
 *
 * Built on top of `getListingVerticalConfig` (vertical + capability gating) and
 * mapped onto the 7 `UniversalActionHost` kinds (+ terminal `civic`).
 *
 * Pure: no React, no Supabase, no browser APIs — safe from Server Components.
 */

import type { Listing } from '@/lib/types';
import type { ListingVertical } from '@/lib/verticals/types';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import type {
  HubModuleSwitchFlags,
  ListingLiveCapabilities,
} from '@/lib/verticals/capabilities';
import { getListingVerticalConfig } from '@/lib/verticals/listing-vertical-config';

/** Kinds a listing's primary CTA can resolve to. */
export type ListingActionKind =
  | 'booking'
  | 'print'
  | 'restaurant'
  | 'shop'
  | 'visit'
  | 'enquiry'
  | 'civic';

/** Kinds the UniversalActionHost can render (listing actions + Pick N Drop). */
export type UniversalActionKind = Exclude<ListingActionKind, 'civic'> | 'pnd';

export const UNIVERSAL_ACTION_KINDS: readonly UniversalActionKind[] = [
  'pnd',
  'booking',
  'print',
  'restaurant',
  'shop',
  'visit',
  'enquiry',
] as const;

export function isUniversalActionKind(value: unknown): value is UniversalActionKind {
  return (
    typeof value === 'string' &&
    (UNIVERSAL_ACTION_KINDS as readonly string[]).includes(value)
  );
}

/** Legacy / alias `?action=` values accepted on `/listing/[id]`. */
export function normalizeActionKindParam(
  raw: string | null | undefined
): UniversalActionKind | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/-/g, '_');
  switch (key) {
    case 'book':
    case 'booking':
    case 'book_slot':
    case 'book_room':
    case 'book_seat':
      return 'booking';
    case 'print':
    case 'order_print':
      return 'print';
    case 'food':
    case 'menu':
    case 'restaurant':
    case 'reserve':
    case 'reserve_table':
      return 'restaurant';
    case 'shop':
    case 'catalogue':
    case 'storefront':
      return 'shop';
    case 'visit':
    case 'site_visit':
    case 'request_visit':
      return 'visit';
    case 'enquiry':
    case 'enquire':
    case 'contact':
      return 'enquiry';
    case 'pnd':
    case 'pick_n_drop':
      return 'pnd';
    default:
      return null;
  }
}

/** Text-free icon key — map to a lucide icon at the call site (`LISTING_ACTION_ICONS`). */
export type ListingActionIconKey =
  | 'calendar'
  | 'bed'
  | 'bus'
  | 'printer'
  | 'utensils'
  | 'shopping-bag'
  | 'home'
  | 'message'
  | 'phone'
  | 'landmark'
  | 'truck';

export interface ListingPrimaryAction {
  kind: ListingActionKind;
  label: string;
  iconKey: ListingActionIconKey;
  /** True when the action opens in-place via `UniversalActionHost` (no navigation). */
  hostable: boolean;
  /**
   * Off-host fallback URL (shared links / no-JS). Points at `/listing/[id]?action=…`,
   * which auto-opens the same flow inside `UniversalActionModal`.
   */
  href: string | null;
  /** `tel:` link for civic helplines (civic kind only). */
  telHref: string | null;
  /** Restaurant entry view: menu (default) or table reservation. */
  initialView: 'menu' | 'reserve' | null;
  /** Stable test id for the primary CTA element. */
  testId: string;
  vertical: ListingVertical;
}

export interface ResolveListingPrimaryActionContext {
  printProfile?: PrintProfileBadgeSummary | null;
  hubSwitches?: HubModuleSwitchFlags | null;
  capabilities?: ListingLiveCapabilities;
}

function actionHref(listingId: string, kind: UniversalActionKind, extra = ''): string {
  return `/listing/${encodeURIComponent(listingId)}?action=${kind}${extra}`;
}

function sanitizeTel(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[^\d+]/g, '');
  return cleaned.length >= 5 ? `tel:${cleaned}` : null;
}

/** Booking label for a bookable listing: Book Room / Book Seat / Book Slot. */
export function resolveBookingActionLabel(
  vertical: ListingVertical | string | null | undefined,
  bookingMode: string | null | undefined
): { label: string; iconKey: ListingActionIconKey } {
  if (vertical === 'hotel_stay' || bookingMode === 'nightly_stay') {
    return { label: 'Book Room', iconKey: 'bed' };
  }
  if (bookingMode === 'per_seat_matrix' || bookingMode === 'per_person') {
    return { label: 'Book Seat', iconKey: 'bus' };
  }
  return { label: 'Book Slot', iconKey: 'calendar' };
}

/**
 * Canonical primary CTA for a listing on ANY surface.
 * Card tap → Summary sheet; primary CTA tap → `startAction(toUniversalActionTarget(...))`.
 */
export interface ListingSecondaryAction {
  key: 'shop_catalogue' | 'restaurant_food' | 'print_order' | 'bookings';
  kind: UniversalActionKind;
  label: string;
  iconKey: ListingActionIconKey;
  initialView?: 'menu' | 'reserve' | null;
  href: string;
  testId: string;
}

export function resolveListingPrimaryAction(
  listing: Listing,
  context: ResolveListingPrimaryActionContext = {}
): ListingPrimaryAction {
  const config = getListingVerticalConfig(listing, {
    printProfile: context.printProfile ?? null,
    hubSwitches: context.hubSwitches ?? null,
    capabilities: context.capabilities,
  });
  const { vertical, capabilities } = config;
  const fiveGate = capabilities.fiveGate;
  const id = listing.id;

  const base = {
    telHref: null as string | null,
    initialView: null as 'menu' | 'reserve' | null,
    vertical,
  };

  if (vertical === 'public_civic') {
    const tel = sanitizeTel(listing.contactPhone);
    return {
      ...base,
      kind: 'civic',
      label: tel ? 'Call' : 'View Info & Map',
      iconKey: tel ? 'phone' : 'landmark',
      hostable: false,
      href: null,
      telHref: tel,
      testId: `primary-cta-listing-${id}`,
    };
  }

  switch (config.primaryCta.kind) {
    case 'order_print':
      if (fiveGate.modules.print_order.status === 'live') {
        return {
          ...base,
          kind: 'print',
          label: 'Order Print',
          iconKey: 'printer',
          hostable: true,
          href: actionHref(id, 'print'),
          testId: `order-print-listing-${id}`,
        };
      }
      break;
    case 'book_slot': {
      if (fiveGate.modules.bookings.status === 'live') {
        const { label, iconKey } = resolveBookingActionLabel(
          vertical,
          listing.booking_mode
        );
        return {
          ...base,
          kind: 'booking',
          label,
          iconKey,
          hostable: true,
          href: actionHref(id, 'booking'),
          testId: `primary-cta-listing-${id}`,
        };
      }
      break;
    }
    case 'site_visit':
      if (fiveGate.isListingActiveAndApproved) {
        return {
          ...base,
          kind: 'visit',
          label: 'Request Site Visit',
          iconKey: 'home',
          hostable: true,
          href: actionHref(id, 'visit'),
          testId: `primary-cta-listing-${id}`,
        };
      }
      break;
    case 'catalogue':
      if (fiveGate.modules.shop_catalogue.status === 'live') {
        return {
          ...base,
          kind: 'shop',
          label: 'Shop & Order',
          iconKey: 'shopping-bag',
          hostable: true,
          href: actionHref(id, 'shop'),
          testId: `primary-cta-listing-${id}`,
        };
      }
      break;
    case 'menu':
      if (fiveGate.modules.restaurant_food.status === 'live') {
        return {
          ...base,
          kind: 'restaurant',
          label: 'Menu & Order',
          iconKey: 'utensils',
          hostable: true,
          href: actionHref(id, 'restaurant'),
          initialView: 'menu',
          testId: `primary-cta-listing-${id}`,
        };
      }
      break;
    default:
      break;
  }

  // Restaurants with an empty menu/off food ordering but live table reservations get Book Table
  if (
    vertical === 'restaurant_food' &&
    fiveGate.modules.bookings.status === 'live' &&
    capabilities.canReserveTable
  ) {
    return {
      ...base,
      kind: 'restaurant',
      label: 'Book Table',
      iconKey: 'utensils',
      hostable: true,
      href: actionHref(id, 'restaurant', '&view=reserve'),
      initialView: 'reserve',
      testId: `primary-cta-listing-${id}`,
    };
  }

  return {
    ...base,
    kind: 'enquiry',
    label: 'Enquire',
    iconKey: 'message',
    hostable: true,
    href: actionHref(id, 'enquiry'),
    testId: `primary-cta-listing-${id}`,
  };
}

/**
 * Resolves additional `'live'` customer-facing modules on a hybrid business
 * (excluding whichever module is already served by the primary CTA and `'enquiries'`).
 * Used on `ListingSummarySheet` and `/listing/[id]` to render Secondary Action Chips
 * that launch smoothly into `UniversalActionHost`.
 */
export function resolveListingSecondaryActions(
  listing: Listing,
  context: ResolveListingPrimaryActionContext = {}
): ListingSecondaryAction[] {
  const config = getListingVerticalConfig(listing, {
    printProfile: context.printProfile ?? null,
    hubSwitches: context.hubSwitches ?? null,
    capabilities: context.capabilities,
  });
  const { vertical, capabilities } = config;
  const fiveGate = capabilities.fiveGate;
  if (vertical === 'public_civic' || vertical === 'real_estate') {
    return [];
  }

  const primary = resolveListingPrimaryAction(listing, context);
  const id = listing.id;
  const secondary: ListingSecondaryAction[] = [];

  if (
    fiveGate.modules.shop_catalogue.status === 'live' &&
    primary.kind !== 'shop'
  ) {
    secondary.push({
      key: 'shop_catalogue',
      kind: 'shop',
      label: 'Shop & Order',
      iconKey: 'shopping-bag',
      href: actionHref(id, 'shop'),
      testId: `secondary-cta-shop-${id}`,
    });
  }

  if (
    fiveGate.modules.restaurant_food.status === 'live' &&
    !(primary.kind === 'restaurant' && primary.initialView !== 'reserve')
  ) {
    secondary.push({
      key: 'restaurant_food',
      kind: 'restaurant',
      label: 'Order Food',
      iconKey: 'utensils',
      initialView: 'menu',
      href: actionHref(id, 'restaurant'),
      testId: `secondary-cta-food-${id}`,
    });
  }

  if (
    fiveGate.modules.print_order.status === 'live' &&
    primary.kind !== 'print'
  ) {
    secondary.push({
      key: 'print_order',
      kind: 'print',
      label: 'Order Print',
      iconKey: 'printer',
      href: actionHref(id, 'print'),
      testId: `secondary-cta-print-${id}`,
    });
  }

  if (
    fiveGate.modules.bookings.status === 'live' &&
    primary.kind !== 'booking' &&
    !(primary.kind === 'restaurant' && primary.initialView === 'reserve')
  ) {
    if (vertical === 'restaurant_food' || capabilities.canReserveTable) {
      secondary.push({
        key: 'bookings',
        kind: 'restaurant',
        label: 'Reserve Table',
        iconKey: 'calendar',
        initialView: 'reserve',
        href: actionHref(id, 'restaurant', '&view=reserve'),
        testId: `secondary-cta-reserve-${id}`,
      });
    } else {
      const { label, iconKey } = resolveBookingActionLabel(
        vertical,
        listing.booking_mode
      );
      secondary.push({
        key: 'bookings',
        kind: 'booking',
        label,
        iconKey,
        href: actionHref(id, 'booking'),
        testId: `secondary-cta-booking-${id}`,
      });
    }
  }

  return secondary;
}

/** Plain-data description of an action the UniversalActionHost should open. */
export interface UniversalActionTarget {
  kind: UniversalActionKind;
  listingId: string;
  listingTitle: string;
  listingVertical?: string | null;
  listingLocality?: string | null;
  coordinates?: { lat: number; lng: number } | null;
  /** Booking prefill. */
  initialMode?: string | null;
  initialResourceId?: string | null;
  initialScheduleId?: string | null;
  initialCheckIn?: string | null;
  initialCheckOut?: string | null;
  /** Restaurant entry view. */
  initialView?: 'menu' | 'reserve' | null;
}

function cleanListingTitle(title: string | null | undefined): string {
  return String(title || '')
    .replace(/^\[SAMPLE\]\s*/i, '')
    .trim();
}

/** Builds a host target for a listing + kind (defaults to its resolved primary action). */
export function toUniversalActionTarget(
  listing: Listing,
  kindOrAction?: UniversalActionKind | ListingPrimaryAction | null,
  extra: Partial<UniversalActionTarget> = {}
): UniversalActionTarget | null {
  const action =
    kindOrAction && typeof kindOrAction === 'object'
      ? kindOrAction
      : null;
  const fallbackAction =
    action ?? (typeof kindOrAction === 'string' ? null : resolveListingPrimaryAction(listing));
  const resolvedKind: ListingActionKind | UniversalActionKind =
    (typeof kindOrAction === 'string' ? kindOrAction : null) ??
    fallbackAction?.kind ??
    'enquiry';
  if (resolvedKind === 'civic') return null;
  const hasCoords =
    Boolean(listing.coordinates) &&
    Number.isFinite(listing.coordinates?.lat) &&
    Number.isFinite(listing.coordinates?.lng);
  return {
    kind: resolvedKind,
    listingId: listing.id,
    listingTitle: cleanListingTitle(listing.title) || listing.title,
    listingVertical:
      fallbackAction?.vertical ?? listing.listing_vertical ?? null,
    listingLocality: listing.locality ?? null,
    coordinates: hasCoords
      ? { lat: listing.coordinates.lat, lng: listing.coordinates.lng }
      : null,
    initialMode: listing.booking_mode ?? null,
    initialView: fallbackAction?.initialView ?? null,
    ...extra,
  };
}

/** Header copy for an open action host. */
export const UNIVERSAL_ACTION_TITLES: Record<UniversalActionKind, string> = {
  pnd: 'Pick N Drop',
  booking: 'Booking',
  print: 'Order Print',
  restaurant: 'Menu & Order',
  shop: 'Shop',
  visit: 'Site Visit',
  enquiry: 'Enquiry',
};
