/**
 * Unified 5-Gate Listing Capability Resolver
 * ------------------------------------------
 * Pure, isomorphic TypeScript module (zero React, zero Supabase, zero browser
 * APIs, zero `/workspace` or `/admin` imports — strict v23b bundle isolation).
 *
 * Evaluates all 5 canonical gates in strict order for every customer-facing
 * module and internal desk tool on a listing:
 *   1. Hub Switch ON           (`service_hubs.module_switches`)
 *   2. Owner Plan + Add-Ons    (Base Plan + Stackable Add-Ons, or Official bypass)
 *   3. Owner Toggle ON         (`listings.feature_config` with legacy fallbacks)
 *   4. Listing Active/Approved (`lifecycle_status === 'active'` & published/approved)
 *   5. Minimum Setup Ready     (products / dishes / rate card / resources / coords)
 */

export type CapabilityStatus = 'live' | 'needs_setup' | 'off' | 'locked';

export type CustomerCapabilityKey =
  | 'shop_catalogue'
  | 'restaurant_food'
  | 'print_order'
  | 'bookings'
  | 'pick_n_drop'
  | 'enquiries';

export type DeskCapabilityKey = 'pos_counter' | 'staffing';

export type CapabilityModuleKey = CustomerCapabilityKey | DeskCapabilityKey;

export type CapabilityBlockingGate =
  | 'hub_switch'
  | 'plan_entitlement'
  | 'owner_toggle'
  | 'listing_lifecycle'
  | 'minimum_setup'
  | null;

export type BookingSubModuleKey =
  | 'turfs_courts'
  | 'halls_venues'
  | 'study_desks'
  | 'hotel_rooms'
  | 'fleet_routes'
  | 'ticketed_events';

export interface ResolvedBookingSubModule {
  enabled: boolean;
  limit: number | null;
  isUnlimited: boolean;
}

export type ResolvedBookingSubModulesMap = Record<
  BookingSubModuleKey,
  ResolvedBookingSubModule
>;

export const BOOKING_SUB_MODULE_KEYS_CAP: readonly BookingSubModuleKey[] = [
  'turfs_courts',
  'halls_venues',
  'study_desks',
  'hotel_rooms',
  'fleet_routes',
  'ticketed_events',
] as const;

export interface ListingFeatureConfig {
  shop_catalogue?: boolean;
  restaurant_food?: boolean;
  print_order?: boolean;
  bookings?: boolean;
  booking_modules?: Partial<Record<BookingSubModuleKey, boolean>>;
  pick_n_drop?: boolean;
  enquiries?: boolean;
  pos_counter?: boolean;
  staffing?: boolean;
}

export interface HubModuleSwitches {
  [key: string]: boolean | undefined;
  shop_catalogue?: boolean;
  shop?: boolean;
  marketplace?: boolean;
  restaurant_food?: boolean;
  restaurant?: boolean;
  food?: boolean;
  print_order?: boolean;
  print?: boolean;
  printswift?: boolean;
  bookings?: boolean;
  booking?: boolean;
  table_bookings?: boolean;
  hotel_bookings?: boolean;
  pick_n_drop?: boolean;
  pnd?: boolean;
  pnd_dispatch?: boolean;
  enquiries?: boolean;
  pos_counter?: boolean;
  pos?: boolean;
  staffing?: boolean;
  staff?: boolean;
}

/**
 * Flexible structural entitlement input compatible with both
 * `public.get_effective_entitlements(...)` raw JSONB,
 * `EffectiveEntitlementsSnapshot`, and `OwnerPlanEntitlementSnapshot`.
 */
export interface CapabilityEntitlementsInput {
  is_super_admin_bypass?: boolean | null;
  isSuperAdminBypass?: boolean | null;
  isOfficialBypass?: boolean | null;
  planName?: string | null;
  max_listings?: number | null;
  max_real_estate_listings?: number | null;
  max_marketplace_items?: number | null;
  max_bookable_resources?: number | null;
  max_staff?: number | null;
  can_use_pos?: boolean | null;
  can_accept_bookings?: boolean | null;
  can_use_seat_builder?: boolean | null;
  canShopCheckout?: boolean | null;
  canKitchenOrdering?: boolean | null;
  canPrintOrders?: boolean | null;
  canAcceptBookings?: boolean | null;
  canUsePos?: boolean | null;
  canPostBulletins?: boolean | null;
  canDelegateStaff?: boolean | null;
  canDispatchPickNDrop?: boolean | null;
  pnd_dispatch?: { enabled?: boolean } | boolean | null;
  online_payment?: { enabled?: boolean } | boolean | null;
  print_order?: { enabled?: boolean } | boolean | null;
  real_estate_poly?: { enabled?: boolean } | boolean | null;
  bookings?:
    | {
        enabled?: boolean;
        limit?: number | null;
        modules?: Partial<
          Record<
            BookingSubModuleKey,
            { enabled?: boolean | null; limit?: number | null } | null
          >
        > | null;
      }
    | boolean
    | null;
  pos_counter?: { enabled?: boolean } | boolean | null;
  staffing?: { enabled?: boolean; max_staff?: number | null } | boolean | null;
  features?: {
    pick_n_drop_dispatch?: boolean | null;
    online_payments?: boolean | null;
    print_online_orders?: boolean | null;
    real_estate_polygon?: boolean | null;
    staff_delegation?: boolean | null;
    table_bookings?: boolean | null;
    booking_slots?: boolean | null;
    hotel_multi_room?: boolean | null;
    seat_builder?: boolean | null;
    booking_turfs_courts?: boolean | null;
    booking_halls_venues?: boolean | null;
    booking_study_desks?: boolean | null;
    booking_fleet_routes?: boolean | null;
    booking_ticketed_events?: boolean | null;
    pos_counter?: boolean | null;
    can_use_pos?: boolean | null;
    shop_catalogue?: boolean | null;
    restaurant_food?: boolean | null;
    [key: string]: boolean | null | undefined;
  } | null;
  limits?: {
    max_listings?: number | null;
    max_real_estate_listings?: number | null;
    max_marketplace_items?: number | null;
    max_bookable_resources?: number | null;
    max_booking_resources?: number | null;
    max_turfs_courts?: number | null;
    max_halls_venues?: number | null;
    max_study_desks?: number | null;
    max_hotel_rooms?: number | null;
    max_fleet_routes?: number | null;
    max_ticketed_events?: number | null;
    max_staff_members?: number | null;
    [key: string]: number | null | undefined;
  } | null;
}

export type OwnerPlanEntitlementSnapshot = CapabilityEntitlementsInput;

export interface LegacyVerticalToggleFlags {
  /** Legacy shop / restaurant ordering switch (e.g. `is_accepting_orders`) */
  isAcceptingOrders?: boolean | null;
  /** Legacy print profile accepting-orders switch */
  printAcceptingOrders?: boolean | null;
  /** Legacy Pick N Drop opt-in switch (e.g. `allow_pick_n_drop`) */
  allowPickNDrop?: boolean | null;
  /** Legacy booking opt-in switch (e.g. `booking_enabled`) */
  bookingEnabled?: boolean | null;
  /** Legacy restaurant table booking switch (e.g. `allow_table_booking`) */
  allowTableBooking?: boolean | null;
  /** Legacy hotel room booking switch */
  allowRoomBooking?: boolean | null;
  /** Legacy official PrintSwift profile flag */
  isOfficialPrintSwift?: boolean | null;
  /** Legacy POS desk toggle */
  posEnabled?: boolean | null;
  /** Legacy staffing toggle */
  staffingEnabled?: boolean | null;
}

export interface ListingSetupReadiness {
  /** Number of active retail/shop products for this listing */
  activeProductCount?: number;
  activeShopProductCount?: number;
  hasShopProfileOrItems?: boolean;
  /** Number of active restaurant menu dishes for this listing */
  activeDishCount?: number;
  activeMenuItemCount?: number;
  hasRestaurantProfileOrMenu?: boolean;
  /** Whether a print rate card is saved and ready */
  hasPrintRateCard?: boolean;
  hasConfiguredPrintRates?: boolean;
  hasPrintProfileOrRates?: boolean;
  /** Number of active bookable rooms, tables, slots, or service resources */
  activeBookingResourceCount?: number;
  hasBookingProfileOrRooms?: boolean;
  /** Whether a booking schedule / availability rule is configured */
  hasBookingSchedule?: boolean;
  /** Whether table booking is configured on restaurant profile */
  allowTableBooking?: boolean;
  /** Explicit override for valid coordinates (auto-derived from lat/lng if omitted) */
  hasValidCoordinates?: boolean;
  hasValidPinCoordinates?: boolean;
  hasContactPhoneOrEnquiryChannel?: boolean;
  hasActiveStaff?: boolean;
}

export type MinimumSetupReadinessInput = ListingSetupReadiness;

export interface ListingCapabilitySubject {
  status?: string | null;
  lifecycle_status?: string | null;
  listing_vertical?: string | null;
  root_key?: string | null;
  category?: string | null;
  feature_config?: ListingFeatureConfig | Record<string, unknown> | null;
  official_asset_type?: string | null;
  paid_until?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  lat?: number | null;
  lng?: number | null;
}

export interface ResolveListingCapabilitiesInput {
  listing?: ListingCapabilitySubject;
  listingId?: string | null;
  listingVertical?: string | null;
  status?: string | null;
  lifecycleStatus?: string | null;
  isOfficial?: boolean | null;
  bookingEnabled?: boolean | null;
  featureConfig?: ListingFeatureConfig | Record<string, unknown> | null;
  hubSwitches?: HubModuleSwitches | null;
  entitlements?: CapabilityEntitlementsInput | null;
  planSnapshot?: CapabilityEntitlementsInput | null;
  legacyFlags?: LegacyVerticalToggleFlags | null;
  setup?: ListingSetupReadiness | null;
  setupReadiness?: ListingSetupReadiness | null;
  /** Optional clock override for deterministic unit testing */
  now?: Date;
}

export interface CapabilityGateCheck {
  hubSwitchOn: boolean;
  planPermits: boolean;
  planEntitled: boolean;
  ownerToggleOn: boolean;
  listingActiveAndApproved: boolean;
  setupReady: boolean;
}

export interface CapabilityResolution {
  key: CapabilityModuleKey;
  label: string;
  description: string;
  scope: 'customer' | 'desk';
  status: CapabilityStatus;
  isLive: boolean;
  gates: CapabilityGateCheck;
  blockingGate: CapabilityBlockingGate;
  reason: string;
  blockingReason: string;
  recommendedAddonSlug: string | null;
  recommendedAddonLabel: string | null;
}

export type CapabilityResolutionItem = CapabilityResolution;

export interface ResolvedListingCapabilities {
  isOfficialBypass: boolean;
  isListingActiveAndApproved: boolean;
  isPlanPaused: boolean;
  isPayPerActive: boolean;
  isPayPerExpired: boolean;
  modules: Record<CapabilityModuleKey, CapabilityResolution>;
  customerModules: Record<CustomerCapabilityKey, CapabilityResolution>;
  deskModules: Record<DeskCapabilityKey, CapabilityResolution>;
  bookingModules: ResolvedBookingSubModulesMap;
  liveCustomerKeys: CustomerCapabilityKey[];
  liveDeskKeys: DeskCapabilityKey[];
}

export const CUSTOMER_CAPABILITY_KEYS: readonly CustomerCapabilityKey[] = [
  'shop_catalogue',
  'restaurant_food',
  'print_order',
  'bookings',
  'pick_n_drop',
  'enquiries',
] as const;

export const DESK_CAPABILITY_KEYS: readonly DeskCapabilityKey[] = [
  'pos_counter',
  'staffing',
] as const;

const ALL_KEYS: readonly CapabilityModuleKey[] = [
  ...CUSTOMER_CAPABILITY_KEYS,
  ...DESK_CAPABILITY_KEYS,
] as const;

const MODULE_META: Record<
  CapabilityModuleKey,
  {
    label: string;
    description: string;
    recommendedAddonSlug: string | null;
    recommendedAddonLabel: string | null;
  }
> = {
  shop_catalogue: {
    label: 'Retail Shop Catalogue',
    description:
      'Let customers browse products, build baskets, scan SKU barcodes for stock, and place pickup or delivery orders.',
    recommendedAddonSlug: null,
    recommendedAddonLabel: 'Upgrade Base Plan',
  },
  restaurant_food: {
    label: 'Digital Food Menu & Kitchen Orders',
    description:
      'Let customers order dishes online with veg/non-veg filters, variants, and live kitchen prep times.',
    recommendedAddonSlug: null,
    recommendedAddonLabel: 'Upgrade Base Plan',
  },
  print_order: {
    label: 'Online Print Ordering',
    description:
      'Accept PDF/image print jobs with automatic per-page rate-card pricing and counter or rider pickup.',
    recommendedAddonSlug: 'addon_online_print',
    recommendedAddonLabel: 'Online Print Add-On (₹199/mo)',
  },
  bookings: {
    label: 'Bookings, Tables & Stays',
    description:
      'Accept online appointments, turf slots, clinic visits, restaurant table bookings, or hotel rooms.',
    recommendedAddonSlug: null,
    recommendedAddonLabel: 'Upgrade to Growth Plan',
  },
  pick_n_drop: {
    label: 'Pick N Drop Rider Delivery',
    description:
      'Attach verified local Pick N Drop riders to fulfill your Shop, Food Menu, or Print orders.',
    recommendedAddonSlug: null,
    recommendedAddonLabel: 'Upgrade to Growth Plan',
  },
  enquiries: {
    label: 'Direct Customer Enquiries',
    description:
      'Receive direct customer enquiries, phone/WhatsApp leads, and reply inside your workspace.',
    recommendedAddonSlug: null,
    recommendedAddonLabel: null,
  },
  pos_counter: {
    label: 'Counter POS Desk & Barcode Billing',
    description:
      'Run walk-in counter billing, camera/USB barcode scanning, and instant thermal/PDF receipts.',
    recommendedAddonSlug: 'addon_pos_counter',
    recommendedAddonLabel: 'Counter POS Desk Add-On (₹249/mo)',
  },
  staffing: {
    label: 'Delegated Staff Team Access',
    description:
      'Invite staff members to manage orders, bookings, print queues, or POS without full owner access.',
    recommendedAddonSlug: 'addon_extra_staff_3',
    recommendedAddonLabel: '+3 Extra Staff Seats Add-On (₹149/mo)',
  },
};

function readBoolFlag(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (val && typeof val === 'object' && 'enabled' in val) {
    const enabled = (val as { enabled?: unknown }).enabled;
    if (typeof enabled === 'boolean') return enabled;
  }
  return undefined;
}

function readNumericLimit(val: unknown): number | null | undefined {
  if (val === null) return null; // explicit unlimited
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val < 0 || val >= 9999) return null; // unlimited convention
    return Math.floor(val);
  }
  return undefined;
}

export interface NormalizeFeatureConfigOptions {
  listingVertical?: string | null;
  rawFeatureConfig?: ListingFeatureConfig | Record<string, unknown> | null;
  legacyFlags?: LegacyVerticalToggleFlags | null;
}

export function normalizeFeatureConfig(
  rawOrOptions:
    | ListingFeatureConfig
    | Record<string, unknown>
    | NormalizeFeatureConfigOptions
    | null
    | undefined,
  primaryVertical?: string | null,
  legacyBookingEnabled?: boolean | null
): ListingFeatureConfig {
  let raw: Record<string, unknown> | null = null;
  let vertical = String(primaryVertical || '').toLowerCase();
  let legacy: LegacyVerticalToggleFlags = {};

  if (
    rawOrOptions &&
    typeof rawOrOptions === 'object' &&
    ('rawFeatureConfig' in rawOrOptions ||
      'listingVertical' in rawOrOptions ||
      'legacyFlags' in rawOrOptions)
  ) {
    const opts = rawOrOptions as NormalizeFeatureConfigOptions;
    raw =
      opts.rawFeatureConfig && typeof opts.rawFeatureConfig === 'object'
        ? (opts.rawFeatureConfig as Record<string, unknown>)
        : null;
    if (opts.listingVertical) {
      vertical = String(opts.listingVertical).toLowerCase();
    }
    if (opts.legacyFlags) {
      legacy = opts.legacyFlags;
    }
  } else if (rawOrOptions && typeof rawOrOptions === 'object') {
    raw = rawOrOptions as Record<string, unknown>;
  }

  if (typeof legacyBookingEnabled === 'boolean' && legacy.bookingEnabled === undefined) {
    legacy = { ...legacy, bookingEnabled: legacyBookingEnabled };
  }

  const out: ListingFeatureConfig = {
    shop_catalogue:
      vertical === 'shop_catalogue' ||
      vertical === 'shop' ||
      vertical === 'retail',
    restaurant_food:
      vertical === 'restaurant_food' ||
      vertical === 'restaurant' ||
      vertical === 'food',
    print_order:
      vertical === 'print_digital' ||
      vertical === 'print' ||
      legacy.isOfficialPrintSwift === true,
    bookings:
      vertical === 'booking_venue' ||
      vertical === 'hotel_stay' ||
      vertical === 'booking' ||
      vertical === 'hotel' ||
      legacy.bookingEnabled === true ||
      legacy.allowTableBooking === true ||
      legacy.allowRoomBooking === true,
    pick_n_drop: legacy.allowPickNDrop === true,
    enquiries: true,
    pos_counter:
      vertical === 'shop_catalogue' ||
      vertical === 'restaurant_food' ||
      vertical === 'print_digital' ||
      legacy.posEnabled === true,
    staffing: legacy.staffingEnabled === true,
  };

  if (raw) {
    for (const key of ALL_KEYS) {
      if (typeof raw[key] === 'boolean') {
        out[key] = raw[key] as boolean;
      }
    }
  }

  return out;
}

function hasValidListingCoords(
  listing: ListingCapabilitySubject,
  setup?: ListingSetupReadiness | null
): boolean {
  if (typeof setup?.hasValidCoordinates === 'boolean') {
    return setup.hasValidCoordinates;
  }
  if (typeof setup?.hasValidPinCoordinates === 'boolean') {
    return setup.hasValidPinCoordinates;
  }
  const lat =
    typeof listing.latitude === 'number' ? listing.latitude : listing.lat;
  const lng =
    typeof listing.longitude === 'number' ? listing.longitude : listing.lng;
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return true;
  }
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Gate 1: Evaluate whether the listing's hub allows the requested module.
 */
function checkHubSwitch(
  key: CapabilityModuleKey,
  switches?: HubModuleSwitches | Record<string, unknown> | null
): boolean {
  if (!switches || typeof switches !== 'object') return true;

  const lookupOrder: Record<CapabilityModuleKey, string[]> = {
    shop_catalogue: ['shop_catalogue', 'shop_orders', 'shop', 'marketplace'],
    restaurant_food: ['restaurant_food', 'food_orders', 'restaurant', 'food'],
    print_order: ['print_order', 'print_orders', 'print', 'printswift'],
    bookings: [
      'bookings',
      'booking_venues',
      'hotel_stays',
      'booking',
      'table_bookings',
      'hotel_bookings',
    ],
    pick_n_drop: ['pick_n_drop', 'pnd', 'pnd_dispatch'],
    enquiries: ['enquiries'],
    pos_counter: ['pos_counter', 'pos'],
    staffing: ['staffing', 'staff'],
  };

  const map = switches as Record<string, unknown>;
  for (const candidate of lookupOrder[key]) {
    const raw = map[candidate];
    if (typeof raw === 'boolean') {
      return raw;
    }
    if (
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      typeof (raw as { enabled?: unknown }).enabled === 'boolean'
    ) {
      return Boolean((raw as { enabled?: boolean }).enabled);
    }
  }
  return true;
}

/**
 * Gate 2: Evaluate whether the owner's Base Plan + Stackable Add-Ons
 * (or Official first-party / Superadmin bypass) permits the module.
 */
function checkPlanEntitlement(
  key: CapabilityModuleKey,
  entitlements: CapabilityEntitlementsInput | null | undefined,
  isOfficialBypass: boolean
): boolean {
  if (isOfficialBypass) return true;
  if (
    entitlements?.is_super_admin_bypass === true ||
    entitlements?.isSuperAdminBypass === true ||
    entitlements?.isOfficialBypass === true
  ) {
    return true;
  }
  if (key === 'enquiries') return true;

  const ent = entitlements ?? {};
  const feat = ent.features ?? {};
  const lim = ent.limits ?? {};

  switch (key) {
    case 'shop_catalogue': {
      if (typeof ent.canShopCheckout === 'boolean') return ent.canShopCheckout;
      if (feat.shop_basket_checkout === true || feat.shop_catalogue === true) {
        return true;
      }
      if (feat.shop_basket_checkout === false) {
        return false;
      }
      if (typeof feat.shop_catalogue === 'boolean') return feat.shop_catalogue;
      const cap =
        readNumericLimit(ent.max_marketplace_items) ??
        readNumericLimit(lim.max_marketplace_items) ??
        readNumericLimit(lim.max_catalogue_items);
      if (cap === null) return true;
      if (typeof cap === 'number') return cap > 0;
      return true;
    }
    case 'restaurant_food': {
      if (typeof ent.canKitchenOrdering === 'boolean')
        return ent.canKitchenOrdering;
      if (feat.restaurant_menu_ordering === true || feat.restaurant_food === true) {
        return true;
      }
      if (feat.restaurant_menu_ordering === false) {
        return false;
      }
      if (typeof feat.restaurant_food === 'boolean')
        return feat.restaurant_food;
      const cap =
        readNumericLimit((ent as Record<string, unknown>).max_menu_items) ??
        readNumericLimit(lim.max_menu_items);
      if (cap === null) return true;
      if (typeof cap === 'number') return cap > 0;
      return true;
    }
    case 'print_order': {
      if (typeof ent.canPrintOrders === 'boolean') return ent.canPrintOrders;
      return (
        readBoolFlag(ent.print_order) === true ||
        feat.print_online_orders === true
      );
    }
    case 'bookings': {
      if (typeof ent.canAcceptBookings === 'boolean')
        return ent.canAcceptBookings;
      const bookingsObj =
        ent.bookings && typeof ent.bookings === 'object' ? ent.bookings : null;
      const rawModules =
        bookingsObj &&
        bookingsObj.modules &&
        typeof bookingsObj.modules === 'object'
          ? bookingsObj.modules
          : null;
      const anyModuleEnabled = rawModules
        ? BOOKING_SUB_MODULE_KEYS_CAP.some((k) => Boolean(rawModules[k]?.enabled))
        : false;
      // v40-Q2 (C7-02): booking-capable plans expose booking_slots /
      // hotel_multi_room / restaurant_table_booking or granular booking_* keys.
      return Boolean(
        anyModuleEnabled ||
          readBoolFlag(ent.bookings) === true ||
          readBoolFlag((ent as Record<string, unknown>).can_accept_bookings) === true ||
          readBoolFlag((ent as Record<string, unknown>).booking_slots) === true ||
          feat.table_bookings === true ||
          feat.booking_slots === true ||
          feat.hotel_multi_room === true ||
          feat.booking_turfs_courts === true ||
          feat.booking_halls_venues === true ||
          feat.booking_study_desks === true ||
          feat.booking_fleet_routes === true ||
          feat.booking_ticketed_events === true ||
          feat.restaurant_table_booking === true
      );
    }
    case 'pick_n_drop': {
      if (typeof ent.canDispatchPickNDrop === 'boolean')
        return ent.canDispatchPickNDrop;
      return (
        readBoolFlag(ent.pnd_dispatch) === true ||
        feat.pick_n_drop_merchant_dispatch === true ||
        feat.pick_n_drop_dispatch === true
      );
    }
    case 'pos_counter': {
      if (typeof ent.canUsePos === 'boolean') return ent.canUsePos;
      return (
        ent.can_use_pos === true ||
        readBoolFlag(ent.pos_counter) === true ||
        feat.pos_counter === true ||
        feat.pos_barcode_billing === true ||
        feat.can_use_pos === true
      );
    }
    case 'staffing': {
      if (typeof ent.canDelegateStaff === 'boolean')
        return ent.canDelegateStaff;
      const enabled =
        readBoolFlag(ent.staffing) === true || feat.staff_delegation === true;
      if (!enabled) return false;
      const maxStaff =
        (ent.staffing && typeof ent.staffing === 'object'
          ? readNumericLimit(ent.staffing.max_staff)
          : undefined) ??
        readNumericLimit(ent.max_staff) ??
        readNumericLimit(lim.max_staff_members);
      if (maxStaff === null || maxStaff === undefined) return true;
      return maxStaff > 0;
    }
  }
}

const BOOKING_MODULE_FEATURE_AND_LIMIT: Record<
  BookingSubModuleKey,
  { featureKey: string; limitKey: string }
> = {
  turfs_courts: {
    featureKey: 'booking_turfs_courts',
    limitKey: 'max_turfs_courts',
  },
  halls_venues: {
    featureKey: 'booking_halls_venues',
    limitKey: 'max_halls_venues',
  },
  study_desks: {
    featureKey: 'booking_study_desks',
    limitKey: 'max_study_desks',
  },
  hotel_rooms: {
    featureKey: 'hotel_multi_room',
    limitKey: 'max_hotel_rooms',
  },
  fleet_routes: {
    featureKey: 'booking_fleet_routes',
    limitKey: 'max_fleet_routes',
  },
  ticketed_events: {
    featureKey: 'booking_ticketed_events',
    limitKey: 'max_ticketed_events',
  },
};

function makeEmptyResolvedBookingModules(): ResolvedBookingSubModulesMap {
  return {
    turfs_courts: { enabled: false, limit: 0, isUnlimited: false },
    halls_venues: { enabled: false, limit: 0, isUnlimited: false },
    study_desks: { enabled: false, limit: 0, isUnlimited: false },
    hotel_rooms: { enabled: false, limit: 0, isUnlimited: false },
    fleet_routes: { enabled: false, limit: 0, isUnlimited: false },
    ticketed_events: { enabled: false, limit: 0, isUnlimited: false },
  };
}

function makeUnlimitedResolvedBookingModules(): ResolvedBookingSubModulesMap {
  return {
    turfs_courts: { enabled: true, limit: null, isUnlimited: true },
    halls_venues: { enabled: true, limit: null, isUnlimited: true },
    study_desks: { enabled: true, limit: null, isUnlimited: true },
    hotel_rooms: { enabled: true, limit: null, isUnlimited: true },
    fleet_routes: { enabled: true, limit: null, isUnlimited: true },
    ticketed_events: { enabled: true, limit: null, isUnlimited: true },
  };
}

function normalizeBookingLimitValue(raw: unknown): {
  limit: number | null;
  isUnlimited: boolean;
} {
  if (raw === null) return { limit: null, isUnlimited: true };
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw < 0) return { limit: null, isUnlimited: true };
    return { limit: Math.max(0, Math.floor(raw)), isUnlimited: false };
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      if (parsed < 0) return { limit: null, isUnlimited: true };
      return { limit: Math.max(0, Math.floor(parsed)), isUnlimited: false };
    }
  }
  return { limit: null, isUnlimited: true };
}

/**
 * Resolves the 6 granular Booking Sub-Modules (`turfs_courts`, `halls_venues`,
 * `study_desks`, `hotel_rooms`, `fleet_routes`, `ticketed_events`) from plan
 * entitlements with smart legacy fallback when `entitlements.bookings.modules`
 * is absent on older plans.
 */
export function resolveBookingSubModules(
  entitlements: CapabilityEntitlementsInput | null | undefined,
  options?: { isOfficialBypass?: boolean; listingVertical?: string | null }
): ResolvedBookingSubModulesMap {
  const ent = entitlements ?? {};
  const bypass = Boolean(
    options?.isOfficialBypass ||
      ent.is_super_admin_bypass ||
      ent.isSuperAdminBypass ||
      ent.isOfficialBypass
  );
  if (bypass) {
    return makeUnlimitedResolvedBookingModules();
  }

  const feat = ent.features ?? {};
  const lim = ent.limits ?? {};
  const bookingsObj =
    ent.bookings && typeof ent.bookings === 'object' ? ent.bookings : null;
  const rawModules =
    bookingsObj &&
    bookingsObj.modules &&
    typeof bookingsObj.modules === 'object'
      ? bookingsObj.modules
      : null;

  const hasExplicitModules = Boolean(
    rawModules &&
      BOOKING_SUB_MODULE_KEYS_CAP.some((k) => {
        const entry = rawModules[k];
        return Boolean(entry && typeof entry === 'object');
      })
  );

  const hasGranularKeys = BOOKING_SUB_MODULE_KEYS_CAP.some((k) => {
    const { featureKey, limitKey } = BOOKING_MODULE_FEATURE_AND_LIMIT[k];
    if (k === 'hotel_rooms') {
      return lim[limitKey] !== undefined;
    }
    return typeof feat[featureKey] === 'boolean' || lim[limitKey] !== undefined;
  });

  const out = makeEmptyResolvedBookingModules();

  if (hasExplicitModules || hasGranularKeys) {
    for (const k of BOOKING_SUB_MODULE_KEYS_CAP) {
      const { featureKey, limitKey } = BOOKING_MODULE_FEATURE_AND_LIMIT[k];
      const modEntry = rawModules ? rawModules[k] : undefined;
      const rawLim =
        modEntry && modEntry.limit !== undefined
          ? modEntry.limit
          : lim[limitKey];
      const enabled =
        modEntry && typeof modEntry.enabled === 'boolean'
          ? Boolean(modEntry.enabled)
          : typeof feat[featureKey] === 'boolean'
            ? Boolean(feat[featureKey])
            : rawLim !== undefined
              ? rawLim === null || Number(rawLim) !== 0
              : false;

      if (!enabled) {
        out[k] = { enabled: false, limit: 0, isUnlimited: false };
      } else {
        const norm =
          rawLim === undefined
            ? { limit: null, isUnlimited: true }
            : normalizeBookingLimitValue(rawLim);
        out[k] = {
          enabled: true,
          limit: norm.limit,
          isUnlimited: norm.isUnlimited,
        };
      }
    }
    return out;
  }

  // Legacy fallback when entitlements.bookings.modules is absent
  const legacyBookingEnabled = Boolean(
    ent.canAcceptBookings === true ||
      readBoolFlag(ent.bookings) === true ||
      ent.can_accept_bookings === true ||
      feat.booking_slots === true ||
      feat.table_bookings === true ||
      feat.hotel_multi_room === true
  );
  if (!legacyBookingEnabled) {
    return out;
  }

  const legacyRawCap =
    bookingsObj && bookingsObj.limit !== undefined
      ? bookingsObj.limit
      : lim.max_bookable_resources !== undefined
        ? lim.max_bookable_resources
        : lim.max_booking_resources !== undefined
          ? lim.max_booking_resources
          : ent.max_bookable_resources;
  const legacyNorm =
    legacyRawCap === undefined
      ? { limit: null, isUnlimited: true }
      : normalizeBookingLimitValue(legacyRawCap);
  const legacyEntry: ResolvedBookingSubModule = {
    enabled: true,
    limit: legacyNorm.limit,
    isUnlimited: legacyNorm.isUnlimited,
  };

  const verticalLower = String(options?.listingVertical || '').toLowerCase();
  const hasHotelFlag = Boolean(feat.hotel_multi_room);
  const hasSeatFlag = Boolean(feat.seat_builder || ent.can_use_seat_builder);

  if (verticalLower === 'hotel_stay') {
    out.hotel_rooms = { ...legacyEntry };
    return out;
  }

  out.turfs_courts = { ...legacyEntry };
  out.halls_venues = { ...legacyEntry };
  if (hasHotelFlag) {
    out.hotel_rooms = { ...legacyEntry };
  }
  if (hasSeatFlag) {
    out.fleet_routes = { ...legacyEntry };
    out.study_desks = { ...legacyEntry };
  }
  return out;
}

/**
 * Gate 3: Evaluate whether the owner has toggled the module ON.
 */
function checkOwnerToggle(
  key: CapabilityModuleKey,
  config: ListingFeatureConfig,
  listing: ListingCapabilitySubject,
  legacyFlags: LegacyVerticalToggleFlags | null | undefined,
  setup: ListingSetupReadiness | null | undefined,
  isOfficialBypass: boolean
): boolean {
  if (typeof config[key] === 'boolean') {
    return config[key] as boolean;
  }

  const vertical = String(
    listing.listing_vertical ?? listing.root_key ?? ''
  ).toLowerCase();
  const legacy = legacyFlags ?? {};

  switch (key) {
    case 'enquiries':
      return true;
    case 'shop_catalogue':
      if (typeof legacy.isAcceptingOrders === 'boolean')
        return legacy.isAcceptingOrders;
      return (
        vertical === 'shop' ||
        vertical === 'shop_catalogue' ||
        vertical === 'retail' ||
        (setup?.activeProductCount ?? setup?.activeShopProductCount ?? 0) > 0
      );
    case 'restaurant_food':
      if (typeof legacy.isAcceptingOrders === 'boolean')
        return legacy.isAcceptingOrders;
      return (
        vertical === 'restaurant' ||
        vertical === 'restaurant_food' ||
        vertical === 'food' ||
        (setup?.activeDishCount ?? setup?.activeMenuItemCount ?? 0) > 0
      );
    case 'print_order':
      if (typeof legacy.printAcceptingOrders === 'boolean')
        return legacy.printAcceptingOrders;
      if (legacy.isOfficialPrintSwift === true || isOfficialBypass) return true;
      return (
        vertical === 'print' ||
        vertical === 'print_digital' ||
        setup?.hasPrintRateCard === true ||
        setup?.hasConfiguredPrintRates === true
      );
    case 'bookings':
      if (typeof legacy.bookingEnabled === 'boolean')
        return legacy.bookingEnabled;
      if (typeof legacy.allowTableBooking === 'boolean')
        return legacy.allowTableBooking;
      if (typeof legacy.allowRoomBooking === 'boolean')
        return legacy.allowRoomBooking;
      return (
        vertical === 'booking' ||
        vertical === 'booking_venue' ||
        vertical === 'hotel' ||
        vertical === 'hotel_stay' ||
        vertical === 'hospital' ||
        vertical === 'service'
      );
    case 'pick_n_drop':
      if (typeof legacy.allowPickNDrop === 'boolean')
        return legacy.allowPickNDrop;
      return false;
    case 'pos_counter':
      if (typeof legacy.posEnabled === 'boolean') return legacy.posEnabled;
      return true;
    case 'staffing':
      if (typeof legacy.staffingEnabled === 'boolean')
        return legacy.staffingEnabled;
      return true;
  }
}

/**
 * Gate 5: Evaluate whether minimum operational setup is complete for the module.
 */
function checkMinimumSetup(
  key: CapabilityModuleKey,
  listing: ListingCapabilitySubject,
  legacyFlags: LegacyVerticalToggleFlags | null | undefined,
  setup: ListingSetupReadiness | null | undefined
): boolean {
  const s = setup ?? {};

  switch (key) {
    case 'enquiries':
      return true;
    case 'shop_catalogue':
      return (
        s.hasShopProfileOrItems === true ||
        (s.activeProductCount ?? s.activeShopProductCount ?? 0) >= 1
      );
    case 'restaurant_food':
      return (
        s.hasRestaurantProfileOrMenu === true ||
        (s.activeDishCount ?? s.activeMenuItemCount ?? 0) >= 1
      );
    case 'print_order':
      return (
        s.hasPrintProfileOrRates === true ||
        s.hasPrintRateCard === true ||
        s.hasConfiguredPrintRates === true
      );
    case 'bookings':
      return (
        s.hasBookingProfileOrRooms === true ||
        (s.activeBookingResourceCount ?? 0) >= 1 ||
        s.hasBookingSchedule === true ||
        s.allowTableBooking === true ||
        legacyFlags?.allowTableBooking === true
      );
    case 'pick_n_drop':
      return hasValidListingCoords(listing, s);
    case 'pos_counter':
      return true;
    case 'staffing':
      return true;
  }
}

function buildBlockedReason(
  key: CapabilityModuleKey,
  blockingGate: CapabilityBlockingGate,
  lifecycleStatus: string,
  listingStatus: string,
  isPayPerExpired: boolean
): string {
  switch (blockingGate) {
    case 'hub_switch':
      return 'Disabled at the Hub level by platform operations.';
    case 'plan_entitlement':
      if (key === 'pos_counter')
        return 'Requires a plan with Counter POS Desk or the Counter POS Desk Add-On.';
      if (key === 'staffing')
        return 'Requires Staff Delegation in your plan or the +3 Extra Staff Seats Add-On.';
      if (key === 'print_order')
        return 'Requires Online Print Ordering in your plan or the Online Print Ordering Add-On.';
      if (key === 'pick_n_drop')
        return 'Requires Pick N Drop dispatch in your active plan.';
      if (key === 'bookings')
        return 'Requires Bookings in your active plan.';
      return 'Not included in the current Base Plan or active Add-Ons.';
    case 'owner_toggle':
      return 'Turned off by the business owner in listing settings.';
    case 'listing_lifecycle':
      if (isPayPerExpired)
        return 'Pay-Per pass has expired. Renew to restore visibility.';
      if (lifecycleStatus === 'plan_paused')
        return 'Paused due to plan quota limits. Renew, add slots, or swap your active Free storefront.';
      if (lifecycleStatus === 'stale_paused')
        return 'Paused due to inactivity. Confirm details to reactivate.';
      if (lifecycleStatus === 'custody_admin')
        return 'Listing is currently under administrative custody.';
      if (lifecycleStatus !== 'active')
        return `Listing is currently ${lifecycleStatus.replace(/_/g, ' ')}.`;
      return `Listing approval status is ${listingStatus.replace(/_/g, ' ')}.`;
    case 'minimum_setup':
      if (key === 'shop_catalogue')
        return 'Add at least 1 active product to go live.';
      if (key === 'restaurant_food')
        return 'Add at least 1 active menu dish to go live.';
      if (key === 'print_order')
        return 'Save a print rate card to accept online print orders.';
      if (key === 'bookings')
        return 'Configure at least 1 bookable resource, room, schedule, or table booking.';
      if (key === 'pick_n_drop')
        return 'Pin valid map coordinates to enable Pick N Drop dispatch.';
      return 'Finish minimum module setup to go live.';
    default:
      return 'Live and active.';
  }
}

/**
 * Evaluates all 5 gates across all 8 listing capability modules (6 customer-facing
 * + 2 internal desk tools) and returns a deterministic resolution map.
 */
export function resolveListingCapabilities(
  input: ResolveListingCapabilitiesInput
): ResolvedListingCapabilities {
  const listing: ListingCapabilitySubject = input.listing ?? {
    listing_vertical: input.listingVertical,
    root_key: input.listingVertical,
    status: input.status,
    lifecycle_status: input.lifecycleStatus,
    official_asset_type: input.isOfficial ? 'official_platform' : null,
    feature_config: input.featureConfig,
  };
  const hubSwitches = input.hubSwitches;
  const entitlements = input.entitlements ?? input.planSnapshot;
  const legacyFlags: LegacyVerticalToggleFlags = {
    ...(input.legacyFlags ?? {}),
    ...(typeof input.bookingEnabled === 'boolean'
      ? { bookingEnabled: input.bookingEnabled }
      : {}),
  };
  const setup = input.setup ?? input.setupReadiness;
  const now = input.now ?? new Date();

  const lifecycleStatus = String(
    listing.lifecycle_status ?? 'active'
  ).toLowerCase();
  const listingStatus = String(listing.status ?? 'draft').toLowerCase();

  const isOfficialBypass =
    Boolean(
      listing.official_asset_type &&
        listing.official_asset_type.trim().length > 0
    ) ||
    input.isOfficial === true ||
    legacyFlags?.isOfficialPrintSwift === true;

  const paidUntilMs = listing.paid_until
    ? Date.parse(listing.paid_until)
    : Number.NaN;
  const hasPaidUntil = Number.isFinite(paidUntilMs);
  const isPayPerActive = hasPaidUntil && paidUntilMs > now.getTime();
  const isPayPerExpired = hasPaidUntil && paidUntilMs <= now.getTime();

  const isPlanPaused = lifecycleStatus === 'plan_paused';
  const isStatusApproved =
    listingStatus === 'published' ||
    listingStatus === 'approved' ||
    listingStatus === 'active';

  const isListingActiveAndApproved =
    lifecycleStatus === 'active' && isStatusApproved && !isPayPerExpired;

  const rawFc = listing.feature_config;
  const normalizedConfig: ListingFeatureConfig =
    rawFc && typeof rawFc === 'object' ? (rawFc as ListingFeatureConfig) : {};

  const modules = {} as Record<CapabilityModuleKey, CapabilityResolution>;

  for (const key of ALL_KEYS) {
    const scope: 'customer' | 'desk' = (
      CUSTOMER_CAPABILITY_KEYS as readonly string[]
    ).includes(key)
      ? 'customer'
      : 'desk';

    const hubSwitchOn = checkHubSwitch(key, hubSwitches);
    const planPermits = checkPlanEntitlement(
      key,
      entitlements,
      isOfficialBypass
    );
    const ownerToggleOn = checkOwnerToggle(
      key,
      normalizedConfig,
      listing,
      legacyFlags,
      setup,
      isOfficialBypass
    );
    const listingActiveAndApproved = isListingActiveAndApproved;
    const setupReady = checkMinimumSetup(key, listing, legacyFlags, setup);

    const gates: CapabilityGateCheck = {
      hubSwitchOn,
      planPermits,
      planEntitled: planPermits,
      ownerToggleOn,
      listingActiveAndApproved,
      setupReady,
    };

    let status: CapabilityStatus = 'live';
    let blockingGate: CapabilityBlockingGate = null;

    if (!hubSwitchOn) {
      status = 'locked';
      blockingGate = 'hub_switch';
    } else if (!planPermits) {
      status = 'locked';
      blockingGate = 'plan_entitlement';
    } else if (!ownerToggleOn) {
      status = 'off';
      blockingGate = 'owner_toggle';
    } else if (!listingActiveAndApproved) {
      blockingGate = 'listing_lifecycle';
      if (
        isPlanPaused ||
        isPayPerExpired ||
        lifecycleStatus === 'custody_admin'
      ) {
        status = 'locked';
      } else if (
        lifecycleStatus === 'paused' ||
        lifecycleStatus === 'archived_by_owner' ||
        lifecycleStatus === 'stale_paused'
      ) {
        status = 'off';
      } else {
        status = 'needs_setup';
      }
    } else if (!setupReady) {
      status = 'needs_setup';
      blockingGate = 'minimum_setup';
    }

    const meta = MODULE_META[key];
    const reasonText = buildBlockedReason(
      key,
      blockingGate,
      lifecycleStatus,
      listingStatus,
      isPayPerExpired
    );

    modules[key] = {
      key,
      label: meta.label,
      description: meta.description,
      scope,
      status,
      isLive: status === 'live',
      gates,
      blockingGate,
      reason: reasonText,
      blockingReason: reasonText,
      recommendedAddonSlug: meta.recommendedAddonSlug,
      recommendedAddonLabel: meta.recommendedAddonLabel,
    };
  }

  const customerModules: Record<CustomerCapabilityKey, CapabilityResolution> = {
    shop_catalogue: modules.shop_catalogue,
    restaurant_food: modules.restaurant_food,
    print_order: modules.print_order,
    bookings: modules.bookings,
    pick_n_drop: modules.pick_n_drop,
    enquiries: modules.enquiries,
  };

  const deskModules: Record<DeskCapabilityKey, CapabilityResolution> = {
    pos_counter: modules.pos_counter,
    staffing: modules.staffing,
  };

  const liveCustomerKeys = CUSTOMER_CAPABILITY_KEYS.filter(
    (k) => modules[k].isLive
  );
  const liveDeskKeys = DESK_CAPABILITY_KEYS.filter((k) => modules[k].isLive);
  const bookingModules = resolveBookingSubModules(entitlements, {
    isOfficialBypass,
    listingVertical: listing.listing_vertical ?? listing.root_key ?? null,
  });

  return {
    isOfficialBypass,
    isListingActiveAndApproved,
    isPlanPaused,
    isPayPerActive,
    isPayPerExpired,
    modules,
    customerModules,
    deskModules,
    bookingModules,
    liveCustomerKeys,
    liveDeskKeys,
  };
}

/**
 * Returns the primary visitor-facing CTA label based on active customer modules.
 */
export function resolvePrimaryCtaLabel(
  capabilities: ResolvedListingCapabilities
): string {
  if (capabilities.modules.restaurant_food.isLive) return 'Order Food';
  if (capabilities.modules.shop_catalogue.isLive) return 'Shop Products';
  if (capabilities.modules.print_order.isLive) return 'Order Print';
  if (capabilities.modules.bookings.isLive) return 'Book Now';
  return 'Send Enquiry';
}

/**
 * Returns the list of active customer-facing modules for visitor preview pills & tabs.
 */
export function resolveActiveCustomerModules(
  capabilities: ResolvedListingCapabilities
): CapabilityResolution[] {
  return CUSTOMER_CAPABILITY_KEYS.filter(
    (k) => k !== 'enquiries' && capabilities.modules[k].isLive
  ).map((k) => capabilities.modules[k]);
}

export interface ResolveFromListingOptions {
  printProfile?: {
    is_official_printswift?: boolean | null;
    is_first_party_printswift?: boolean | null;
    isFirstParty?: boolean | null;
    hasActiveEntitlement?: boolean | null;
    is_accepting_orders?: boolean | null;
    isAcceptingOrders?: boolean | null;
    isBusyPaused?: boolean | null;
    supports_pick_n_drop?: boolean | null;
    supportsPickNDrop?: boolean | null;
    rate_card?: Record<string, unknown> | null;
    pricing_matrix?: Record<string, unknown> | null;
  } | null;
  hubSwitches?: Record<string, unknown> | null;
  publicCapabilities?: {
    can_order_shop?: boolean | null;
    can_order_food?: boolean | null;
    can_order_print?: boolean | null;
    can_book_venue?: boolean | null;
    can_book_stay?: boolean | null;
    supports_pick_n_drop?: boolean | null;
    is_official_printswift?: boolean | null;
  } | null;
  entitlements?: CapabilityEntitlementsInput | null;
  activeProductCount?: number;
  activeDishCount?: number;
  activeBookingResourceCount?: number;
  allowTableBooking?: boolean;
}

export interface ListingObjectForCapabilityResolution {
  id?: string | null;
  status?: string | null;
  lifecycle_status?: string | null;
  listing_vertical?: string | null;
  root_key?: string | null;
  category?: string | null;
  is_civic_record?: boolean | null;
  paid_until?: string | null;
  official_asset_type?: string | null;
  is_first_party_printswift?: boolean | null;
  is_primary_free_listing?: boolean | null;
  feature_config?: Record<string, boolean | undefined> | null;
  vertical_summary?: Record<string, unknown> | null;
  booking_enabled?: boolean | null;
  booking_mode?: string | null;
  coordinates?: { lat?: number | null; lng?: number | null } | null;
  businessDetails?: {
    catalogue?: unknown[] | null;
  } | null;
}

/**
 * Evaluates a `Listing` record (from `/explore`, Summary sheets, or `/listing/[id]`)
 * + optional vertical profiles / public capability flags through the 5-gate
 * `resolveListingCapabilities` engine.
 */
export function resolveListingCapabilitiesFromListing(
  listing: ListingObjectForCapabilityResolution,
  options?: ResolveFromListingOptions
): ResolvedListingCapabilities {
  const printProf = options?.printProfile ?? null;
  const rawVertical = String(
    listing.is_civic_record
      ? 'public_civic'
      : listing.listing_vertical && listing.listing_vertical !== 'general'
        ? listing.listing_vertical
        : printProf
          ? 'print_digital'
          : listing.root_key || listing.category || 'general'
  ).toLowerCase();
  const vertical = rawVertical;

  const summary =
    listing.vertical_summary &&
    typeof listing.vertical_summary === 'object' &&
    !Array.isArray(listing.vertical_summary)
      ? (listing.vertical_summary as Record<string, unknown>)
      : {};
  const fc =
    listing.feature_config &&
    typeof listing.feature_config === 'object' &&
    !Array.isArray(listing.feature_config)
      ? (listing.feature_config as Record<string, boolean | undefined>)
      : {};
  const pub = options?.publicCapabilities ?? null;

  const isOfficial =
    vertical !== 'public_civic' &&
    Boolean(
      listing.is_first_party_printswift ||
        (listing.official_asset_type &&
          listing.official_asset_type.trim().length > 0) ||
        printProf?.is_official_printswift ||
        printProf?.is_first_party_printswift ||
        printProf?.isFirstParty ||
        summary.is_first_party_printswift === true ||
        summary.is_official_printswift === true ||
        pub?.is_official_printswift === true
    );

  const isExplicitlyUnentitled =
    summary.entitled === false || summary.has_active_entitlement === false;

  const canShopCheckout =
    typeof pub?.can_order_shop === 'boolean'
      ? pub.can_order_shop
      : summary.shop_basket_checkout === false
        ? false
        : vertical === 'shop_catalogue' && isExplicitlyUnentitled
          ? false
          : Boolean(
              vertical === 'shop_catalogue' ||
                fc.shop_catalogue === true ||
                summary.shop_basket_checkout === true ||
                summary.has_active_entitlement === true
            );

  const canKitchenOrdering =
    typeof pub?.can_order_food === 'boolean'
      ? pub.can_order_food
      : summary.restaurant_menu_ordering === false
        ? false
        : vertical === 'restaurant_food' && isExplicitlyUnentitled
          ? false
          : Boolean(
              vertical === 'restaurant_food' ||
                fc.restaurant_food === true ||
                summary.restaurant_menu_ordering === true ||
                summary.has_active_entitlement === true
            );

  const canPrintOrders = isOfficial
    ? true
    : typeof pub?.can_order_print === 'boolean'
      ? pub.can_order_print
      : printProf && typeof printProf.hasActiveEntitlement === 'boolean'
        ? printProf.hasActiveEntitlement
        : summary.print_online_orders === false
          ? false
          : vertical === 'print_digital' && isExplicitlyUnentitled
            ? false
            : Boolean(
                vertical === 'print_digital' ||
                  printProf ||
                  fc.print_order === true ||
                  summary.print_online_orders === true
              );

  const allowTableBooking =
    options?.allowTableBooking ??
    (summary.allow_table_booking === true ||
      summary.accepts_table_reservations === true ||
      summary.restaurant_table_booking === true);

  const canAcceptBookings =
    typeof pub?.can_book_venue === 'boolean' ||
    typeof pub?.can_book_stay === 'boolean'
      ? Boolean(pub?.can_book_venue || pub?.can_book_stay)
      : (vertical === 'booking_venue' || vertical === 'hotel_stay') &&
          isExplicitlyUnentitled
        ? false
        : Boolean(
            vertical === 'booking_venue' ||
              vertical === 'hotel_stay' ||
              listing.booking_enabled === true ||
              (listing.booking_mode &&
                listing.booking_mode !== 'disabled') ||
              allowTableBooking ||
              summary.booking_slots === true ||
              summary.hotel_multi_room === true ||
              summary.is_booking_enabled === true ||
              fc.bookings === true
          );

  const pndSummaryOff =
    summary.allow_pick_n_drop === false ||
    summary.supports_pick_n_drop === false ||
    printProf?.supports_pick_n_drop === false ||
    printProf?.supportsPickNDrop === false;

  const pndSummaryOn =
    summary.allow_pick_n_drop === true ||
    summary.supports_pick_n_drop === true ||
    summary.delivery_ready === true ||
    summary.pick_n_drop_dispatch === true ||
    printProf?.supports_pick_n_drop === true ||
    printProf?.supportsPickNDrop === true;

  const canDispatchPickNDrop =
    typeof pub?.supports_pick_n_drop === 'boolean'
      ? pub.supports_pick_n_drop
      : pndSummaryOff
        ? false
        : isOfficial
          ? true
          : !isExplicitlyUnentitled &&
            Boolean(
              pndSummaryOn ||
                fc.pick_n_drop === true ||
                vertical === 'shop_catalogue' ||
                vertical === 'restaurant_food' ||
                vertical === 'print_digital'
            );

  const synthesizedEntitlements: CapabilityEntitlementsInput =
    options?.entitlements ?? {
      isOfficialBypass: isOfficial,
      canShopCheckout,
      canKitchenOrdering,
      canPrintOrders,
      canAcceptBookings,
      canDispatchPickNDrop,
      canUsePos: fc.pos_counter !== false,
      canDelegateStaff: fc.staffing !== false,
    };

  const shopCount =
    typeof options?.activeProductCount === 'number'
      ? options.activeProductCount
      : typeof summary.in_stock_count === 'number'
        ? Number(summary.in_stock_count)
        : typeof summary.item_count === 'number'
          ? Number(summary.item_count)
          : Array.isArray(listing.businessDetails?.catalogue) &&
              listing.businessDetails.catalogue.length > 0
            ? listing.businessDetails.catalogue.length
            : undefined;
  const shopAccepting =
    vertical === 'shop_catalogue'
      ? summary.is_accepting_orders !== false && summary.is_busy_paused !== true
      : true;
  const hasShopProfileOrItems =
    shopAccepting &&
    (typeof shopCount === 'number'
      ? shopCount >= 1
      : vertical === 'shop_catalogue' || fc.shop_catalogue === true);

  const dishCount =
    typeof options?.activeDishCount === 'number'
      ? options.activeDishCount
      : typeof summary.menu_item_count === 'number'
        ? Number(summary.menu_item_count)
        : undefined;
  const kitchenOpen =
    vertical === 'restaurant_food'
      ? summary.is_kitchen_open !== false &&
        summary.is_kitchen_paused !== true &&
        summary.is_accepting_orders !== false
      : true;
  const hasRestaurantProfileOrMenu =
    kitchenOpen &&
    (typeof dishCount === 'number'
      ? dishCount >= 1
      : vertical === 'restaurant_food' || fc.restaurant_food === true);

  const printAccepting = printProf
    ? (printProf.isAcceptingOrders ?? printProf.is_accepting_orders) !==
        false && printProf.isBusyPaused !== true
    : vertical === 'print_digital'
      ? summary.is_accepting_orders !== false && summary.is_busy_paused !== true
      : true;
  const hasPrintProfileOrRates =
    printAccepting &&
    (Boolean(printProf) ||
      vertical === 'print_digital' ||
      fc.print_order === true ||
      isOfficial);

  const resourceCount =
    typeof options?.activeBookingResourceCount === 'number'
      ? options.activeBookingResourceCount
      : typeof summary.active_resources_count === 'number'
        ? Number(summary.active_resources_count)
        : typeof summary.resource_count === 'number'
          ? Number(summary.resource_count)
          : typeof summary.room_count === 'number'
            ? Number(summary.room_count)
            : typeof summary.departures_count === 'number'
              ? Number(summary.departures_count)
              : undefined;
  const hotelOrVenueAccepting =
    vertical === 'hotel_stay' || vertical === 'booking_venue'
      ? summary.is_accepting_bookings !== false
      : true;
  const hasBookingProfileOrRooms =
    hotelOrVenueAccepting &&
    (allowTableBooking ||
      (typeof resourceCount === 'number'
        ? resourceCount >= 1
        : vertical === 'booking_venue' ||
          vertical === 'hotel_stay' ||
          fc.bookings === true ||
          listing.booking_enabled === true ||
          Boolean(
            listing.booking_mode && listing.booking_mode !== 'disabled'
          )));

  const allowPickNDropToggle =
    typeof fc.pick_n_drop === 'boolean'
      ? fc.pick_n_drop
      : pndSummaryOff
        ? false
        : Boolean(
            pndSummaryOn ||
              vertical === 'shop_catalogue' ||
              vertical === 'restaurant_food' ||
              vertical === 'print_digital' ||
              isOfficial
          );

  const bookingEnabledToggle =
    typeof fc.bookings === 'boolean'
      ? fc.bookings
      : typeof listing.booking_enabled === 'boolean'
        ? listing.booking_enabled
        : Boolean(
            (listing.booking_mode &&
              listing.booking_mode !== 'disabled') ||
              allowTableBooking ||
              vertical === 'booking_venue' ||
              vertical === 'hotel_stay'
          );

  return resolveListingCapabilities({
    listing: {
      status: listing.status ?? 'published',
      lifecycle_status: listing.lifecycle_status ?? 'active',
      listing_vertical: vertical,
      root_key: listing.root_key ?? vertical,
      paid_until: listing.paid_until ?? null,
      official_asset_type:
        listing.official_asset_type ??
        (isOfficial ? 'official_platform' : null),
      feature_config: fc as ListingFeatureConfig,
      lat: listing.coordinates?.lat ?? null,
      lng: listing.coordinates?.lng ?? null,
    },
    hubSwitches: (options?.hubSwitches ?? null) as HubModuleSwitches | null,
    entitlements: synthesizedEntitlements,
    legacyFlags: {
      bookingEnabled: bookingEnabledToggle,
      allowTableBooking,
      allowPickNDrop: allowPickNDropToggle,
      isOfficialPrintSwift: isOfficial,
      printAcceptingOrders: printAccepting,
    },
    setup: {
      hasShopProfileOrItems,
      hasRestaurantProfileOrMenu,
      hasPrintProfileOrRates,
      hasBookingProfileOrRooms,
      allowTableBooking,
      hasValidCoordinates:
        typeof listing.coordinates?.lat === 'number' &&
        typeof listing.coordinates?.lng === 'number' &&
        Number.isFinite(listing.coordinates.lat) &&
        Number.isFinite(listing.coordinates.lng),
    },
  });
}

