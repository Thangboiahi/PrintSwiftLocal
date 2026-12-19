/**
 * DD oodle — Sprint v40-C1: Unified Bidirectional Subscription Plan Serializer,
 * Vertical Capability Map, Quota Scope Metadata, Quick Templates & Pure Stack/Co-Term Math
 *
 * Pure TypeScript module (zero client hooks, zero workspace/admin imports —
 * strictly compliant with v23b public bundle isolation).
 *
 * Keeps `public.subscription_plans` (top-level columns + `entitlements`,
 * `features`, `limits` JSONB + v40-C1 add-on/co-term rules) and
 * `public.subscription_plan_prices` atomically in lockstep across the
 * Superadmin Plan Builder, `/pricing`, `/workspace/pos`, and
 * `public.get_effective_entitlements()`.
 */

import {
  SUBSCRIBABLE_PLAN_ROLES,
  formatCanonicalRoleLabels,
  normalizeSubscribablePlanRoles,
} from '@/lib/auth/role-registry';

export type AddonTypeKey =
  | 'storefront_slot'
  | 'pos_desk'
  | 'staff_seats'
  | 'print_ordering'
  | 'property_pack'
  | 'vehicle_pack'
  | 'catalogue_items'
  | 'boost'
  | 'custom';

export type AddonDurationMode =
  | 'co_term_with_base'
  | 'independent_fixed'
  | 'user_choice';

export type AddonAppliesTo = 'account' | 'single_listing';

export type EligibleBaseScope =
  | 'any_including_free'
  | 'paid_base_only'
  | 'specific_plans';

export type QuotaScopeKind = 'account_wide' | 'per_listing';

export type PlanRootVerticalKey =
  | 'shop_catalogue'
  | 'restaurant_food'
  | 'print_digital'
  | 'booking_venue'
  | 'hotel_stay'
  | 'vehicle_fleet'
  | 'real_estate'
  | 'general';

export type BookingSubModuleKey =
  | 'turfs_courts'
  | 'halls_venues'
  | 'study_desks'
  | 'hotel_rooms'
  | 'ticketed_events';

export interface BookingSubModuleConfig {
  enabled: boolean;
  limit: number | null;
}

export interface BookingSubModuleQuotaState {
  enabled: boolean;
  quota: PlanQuotaField;
}

export type BookingSubModulesFormMap = Record<
  BookingSubModuleKey,
  BookingSubModuleQuotaState
>;

export interface BookingSubModuleMeta {
  key: BookingSubModuleKey;
  label: string;
  shortLabel: string;
  singularUnit: string;
  pluralUnit: string;
  description: string;
  featureKey: string;
  limitKey: string;
  defaultOnLimit: number;
  enablesSeatBuilder?: boolean;
  enablesHotelMultiRoom?: boolean;
}

export const BOOKING_SUB_MODULE_KEYS: readonly BookingSubModuleKey[] = [
  'turfs_courts',
  'halls_venues',
  'study_desks',
  'hotel_rooms',
  'ticketed_events',
] as const;

export const BOOKING_SUB_MODULE_META: Record<
  BookingSubModuleKey,
  BookingSubModuleMeta
> = {
  turfs_courts: {
    key: 'turfs_courts',
    label: 'Turfs & Sports Courts',
    shortLabel: 'Turfs / Courts',
    singularUnit: 'Turf / Court',
    pluralUnit: 'Turfs / Courts',
    description: 'Hourly & recurring sports turfs, pitches & courts',
    featureKey: 'booking_turfs_courts',
    limitKey: 'max_turfs_courts',
    defaultOnLimit: 2,
  },
  halls_venues: {
    key: 'halls_venues',
    label: 'Event Halls & Venues',
    shortLabel: 'Event Halls / Venues',
    singularUnit: 'Event Hall / Venue',
    pluralUnit: 'Event Halls / Venues',
    description: 'Half-day & full-day banquet halls, lawns & event spaces',
    featureKey: 'booking_halls_venues',
    limitKey: 'max_halls_venues',
    defaultOnLimit: 2,
  },
  study_desks: {
    key: 'study_desks',
    label: 'Study Halls & Desk Seats',
    shortLabel: 'Study Halls & Desk Maps',
    singularUnit: 'Study Hall',
    pluralUnit: 'Study Halls & Desk Maps',
    description: 'Shifts, monthly study passes & optional 2D desk seat map',
    featureKey: 'booking_study_desks',
    limitKey: 'max_study_desks',
    defaultOnLimit: 2,
    enablesSeatBuilder: true,
  },
  hotel_rooms: {
    key: 'hotel_rooms',
    label: 'Hotel & Stay Multi-Room Inventory',
    shortLabel: 'Hotel Room Types',
    singularUnit: 'Hotel Room Type',
    pluralUnit: 'Hotel Room Types',
    description: 'Nightly & monthly room types, amenities & check-in OTP',
    featureKey: 'hotel_multi_room',
    limitKey: 'max_hotel_rooms',
    defaultOnLimit: 4,
    enablesHotelMultiRoom: true,
  },
  ticketed_events: {
    key: 'ticketed_events',
    label: 'Ticketed Events',
    shortLabel: 'Ticketed Events',
    singularUnit: 'Ticketed Event',
    pluralUnit: 'Ticketed Events',
    description: 'Ticket tiers, guest passes & gate QR check-in scanning',
    featureKey: 'booking_ticketed_events',
    limitKey: 'max_ticketed_events',
    defaultOnLimit: 2,
  },
};

export function createEmptyBookingModules(): BookingSubModulesFormMap {
  return {
    turfs_courts: { enabled: false, quota: { value: 0, unlimited: false } },
    halls_venues: { enabled: false, quota: { value: 0, unlimited: false } },
    study_desks: { enabled: false, quota: { value: 0, unlimited: false } },
    hotel_rooms: { enabled: false, quota: { value: 0, unlimited: false } },
    ticketed_events: { enabled: false, quota: { value: 0, unlimited: false } },
  };
}

export function createDefaultBookingModules(): BookingSubModulesFormMap {
  return {
    turfs_courts: { enabled: true, quota: { value: 2, unlimited: false } },
    halls_venues: { enabled: true, quota: { value: 2, unlimited: false } },
    study_desks: { enabled: false, quota: { value: 0, unlimited: false } },
    hotel_rooms: { enabled: true, quota: { value: 2, unlimited: false } },
    ticketed_events: { enabled: false, quota: { value: 0, unlimited: false } },
  };
}

export function deriveBookingAggregatesFromModules(
  parentEnabled: boolean,
  modules: BookingSubModulesFormMap,
  isAddon = false
): {
  modules: BookingSubModulesFormMap;
  can_accept_bookings: boolean;
  can_use_seat_builder: boolean;
  hotel_multi_room: boolean;
  max_bookable_resources: PlanQuotaField;
} {
  if (!isAddon && !parentEnabled) {
    return {
      modules: createEmptyBookingModules(),
      can_accept_bookings: false,
      can_use_seat_builder: false,
      hotel_multi_room: false,
      max_bookable_resources: { value: 0, unlimited: false },
    };
  }

  const normalized = createEmptyBookingModules();
  let enabledCount = 0;
  let anyUnlimited = false;
  let totalFinite = 0;

  for (const key of BOOKING_SUB_MODULE_KEYS) {
    const raw = modules[key];
    const hasPositiveDelta =
      Boolean(raw?.quota?.unlimited) || (Number(raw?.quota?.value) || 0) > 0;
    const isEnabled = isAddon
      ? Boolean(raw?.enabled || hasPositiveDelta)
      : Boolean(raw?.enabled);
    if (!isEnabled) {
      normalized[key] = { enabled: false, quota: { value: 0, unlimited: false } };
      continue;
    }
    const unlimited = Boolean(raw?.quota?.unlimited);
    const val = Math.max(0, Math.floor(Number(raw?.quota?.value) || 0));
    normalized[key] = {
      enabled: true,
      quota: { value: unlimited ? Math.max(1, val) : val, unlimited },
    };
    enabledCount += 1;
    if (unlimited) {
      anyUnlimited = true;
    } else {
      totalFinite += val;
    }
  }

  const canAcceptBookings = enabledCount > 0;
  const canUseSeatBuilder = Boolean(normalized.study_desks.enabled);
  const hotelMultiRoom = Boolean(normalized.hotel_rooms.enabled);
  const maxBookableResources: PlanQuotaField = !canAcceptBookings
    ? { value: 0, unlimited: false }
    : anyUnlimited
      ? { value: Math.max(1, totalFinite), unlimited: true }
      : { value: totalFinite, unlimited: false };

  return {
    modules: normalized,
    can_accept_bookings: canAcceptBookings,
    can_use_seat_builder: canUseSeatBuilder,
    hotel_multi_room: hotelMultiRoom,
    max_bookable_resources: maxBookableResources,
  };
}

export type PlanQuotaKey =
  | 'max_listings'
  | 'max_real_estate_listings'
  | 'max_vehicle_listings'
  | 'monthly_bulletin_posts'
  | 'max_active_bulletins'
  | 'active_boost_slots'
  | 'max_staff_members'
  | 'max_gallery_photos'
  | 'max_360_views'
  | 'max_youtube_videos_per_listing'
  | 'max_marketplace_items'
  | 'max_menu_items'
  | 'max_bookable_resources';

export type PlanCapabilityFieldKey =
  | 'max_listings'
  | 'max_real_estate_listings'
  | 'real_estate_poly'
  | 'vehicle_fleet_listings'
  | 'max_vehicle_listings'
  | 'max_gallery_photos'
  | 'max_360_views'
  | 'allow_listing_youtube'
  | 'max_youtube_videos_per_listing'
  | 'online_payment'
  | 'shop_basket_checkout'
  | 'max_marketplace_items'
  | 'restaurant_menu_ordering'
  | 'restaurant_table_booking'
  | 'max_menu_items'
  | 'can_use_pos'
  | 'pnd_dispatch'
  | 'can_accept_bookings'
  | 'hotel_multi_room'
  | 'max_bookable_resources'
  | 'can_use_seat_builder'
  | 'booking_modules'
  | 'print_order'
  | 'print_custom_digital'
  | 'counter_qr_posters'
  | 'inventory_sku_scan'
  | 'pos_barcode_billing'
  | 'qr_checkin_gate'
  | 'staffing_enabled'
  | 'max_staff'
  | 'can_post_bulletin'
  | 'monthly_bulletin_posts'
  | 'max_active_bulletins'
  | 'featured_boost_enabled'
  | 'active_boost_slots'
  | 'auto_verify_listings'
  | 'auto_verify_bulletins';

export interface AddonTypeOptionMeta {
  value: AddonTypeKey;
  label: string;
  description: string;
}

export const ADDON_TYPE_OPTIONS: readonly AddonTypeOptionMeta[] = [
  {
    value: 'storefront_slot',
    label: 'Extra Storefront Slot',
    description: 'Adds permanent business storefront slots on top of any base plan.',
  },
  {
    value: 'pos_desk',
    label: 'Counter POS Desk & Barcode Billing',
    description: 'Unlocks /workspace/pos camera & USB barcode billing, cash shifts & 80mm thermal receipts.',
  },
  {
    value: 'staff_seats',
    label: 'Extra Staff Seats',
    description: 'Adds delegated staff operator seats with role permissions.',
  },
  {
    value: 'print_ordering',
    label: 'Print & Digital Ordering',
    description: 'Unlocks online PDF/photo print orders & custom design quotes.',
  },
  {
    value: 'property_pack',
    label: 'Real Estate Property Pack',
    description: 'Adds reusable active Real Estate slots & boundary polygons.',
  },
  {
    value: 'vehicle_pack',
    label: '+ Vehicle / Fleet Slots',
    description: 'Adds active vehicle / fixed route slots and 2D seat map builder onto any plan.',
  },
  {
    value: 'catalogue_items',
    label: 'Catalogue & Menu Items Pack',
    description: 'Adds extra active shop products or restaurant menu dishes per listing.',
  },
  {
    value: 'boost',
    label: 'Featured Spotlight Boost',
    description: 'Adds priority map placement & homepage featured boost slots.',
  },
  {
    value: 'custom',
    label: 'Custom Add-On Pack',
    description: 'Combine any custom mix of features and bonus slot increments.',
  },
] as const;

export const ADDON_DURATION_MODE_OPTIONS: ReadonlyArray<{
  value: AddonDurationMode;
  label: string;
  description: string;
}> = [
  {
    value: 'co_term_with_base',
    label: 'Co-Term with Base Plan',
    description: 'Aligns expiry with the active base plan cycle (prorated when enabled).',
  },
  {
    value: 'independent_fixed',
    label: 'Independent Fixed Duration',
    description: 'Runs on its own fixed duration timer (e.g., 30-day boost pass).',
  },
  {
    value: 'user_choice',
    label: 'Partner Choice at Checkout',
    description: 'Lets the subscriber choose co-termed proration or a standalone duration.',
  },
] as const;

export const ADDON_APPLIES_TO_OPTIONS: ReadonlyArray<{
  value: AddonAppliesTo;
  label: string;
  description: string;
}> = [
  {
    value: 'account',
    label: 'Entire Partner Account',
    description: 'Applies across all eligible storefronts owned by the subscriber.',
  },
  {
    value: 'single_listing',
    label: 'Single Targeted Listing',
    description: 'Bound to one chosen listing_id (e.g., per-property spotlight boost).',
  },
] as const;

export const ELIGIBLE_BASE_SCOPE_OPTIONS: ReadonlyArray<{
  value: EligibleBaseScope;
  label: string;
  description: string;
}> = [
  {
    value: 'any_including_free',
    label: 'Any Plan (Including Free Tier)',
    description: 'Can stack onto both the Default Free Tier and any paid Base Plan.',
  },
  {
    value: 'paid_base_only',
    label: 'Paid Base Plans Only',
    description: 'Requires an active paid or trialing Base Plan before stacking.',
  },
  {
    value: 'specific_plans',
    label: 'Specific Base Plans Only',
    description: 'Restricted to selected Base Plan IDs listed below.',
  },
] as const;

export const PLAN_ROLE_OPTIONS = SUBSCRIBABLE_PLAN_ROLES;

export const PLAN_VERTICAL_OPTIONS: ReadonlyArray<{
  key: PlanRootVerticalKey;
  label: string;
}> = [
  { key: 'shop_catalogue', label: 'Shop Catalogue' },
  { key: 'restaurant_food', label: 'Food & Dining' },
  { key: 'booking_venue', label: 'Booking & Venues' },
  { key: 'hotel_stay', label: 'Hotels & Stays' },
  { key: 'vehicle_fleet', label: 'Vehicles & Fleet' },
  { key: 'print_digital', label: 'Print & Digital' },
  { key: 'real_estate', label: 'Real Estate' },
  { key: 'general', label: 'General Business' },
] as const;

const ALL_VERTICAL_KEYS: PlanRootVerticalKey[] = PLAN_VERTICAL_OPTIONS.map(
  (v) => v.key
);

const VALID_VERTICAL_KEY_SET = new Set<string>(ALL_VERTICAL_KEYS);

// =============================================================================
// 1. QUOTA SCOPE METADATA & VERTICAL CAPABILITY MAP
// =============================================================================

export interface QuotaScopeMeta {
  key: PlanQuotaKey;
  formField:
    | 'max_listings'
    | 'max_real_estate_listings'
    | 'max_vehicle_listings'
    | 'monthly_bulletin_posts'
    | 'max_active_bulletins'
    | 'active_boost_slots'
    | 'max_staff'
    | 'max_gallery_photos'
    | 'max_360_views'
    | 'max_youtube_videos_per_listing'
    | 'max_marketplace_items'
    | 'max_menu_items'
    | 'max_bookable_resources';
  label: string;
  scope: QuotaScopeKind;
  scopeLabel: 'Account-wide' | 'Per Listing';
  unit: string;
  helperText: string;
}

export const QUOTA_SCOPE_META: Record<PlanQuotaKey, QuotaScopeMeta> = {
  max_listings: {
    key: 'max_listings',
    formField: 'max_listings',
    label: 'Active Business Storefronts',
    scope: 'account_wide',
    scopeLabel: 'Account-wide',
    unit: 'storefronts',
    helperText:
      'Total permanent non-Real-Estate storefronts active across the owner account.',
  },
  max_real_estate_listings: {
    key: 'max_real_estate_listings',
    formField: 'max_real_estate_listings',
    label: 'Active Real Estate Slots',
    scope: 'account_wide',
    scopeLabel: 'Account-wide',
    unit: 'properties',
    helperText:
      'Reusable active property slots shared across the agent/owner account (0 on Free Tier).',
  },
  max_vehicle_listings: {
    key: 'max_vehicle_listings',
    formField: 'max_vehicle_listings',
    label: 'Active Vehicle / Route Slots',
    scope: 'account_wide',
    scopeLabel: 'Account-wide',
    unit: 'vehicles / routes',
    helperText:
      'Total buses, Sumos, taxis, charters & rental listings active across the partner account.',
  },
  monthly_bulletin_posts: {
    key: 'monthly_bulletin_posts',
    formField: 'monthly_bulletin_posts',
    label: 'Monthly Bulletin Posts',
    scope: 'account_wide',
    scopeLabel: 'Account-wide',
    unit: 'posts / mo',
    helperText:
      'Rolling 30-day allowance for publishing District Bulletin announcements.',
  },
  max_active_bulletins: {
    key: 'max_active_bulletins',
    formField: 'max_active_bulletins',
    label: 'Concurrent Active Bulletins',
    scope: 'account_wide',
    scopeLabel: 'Account-wide',
    unit: 'live posts',
    helperText:
      'Maximum simultaneously live bulletins across the partner account.',
  },
  active_boost_slots: {
    key: 'active_boost_slots',
    formField: 'active_boost_slots',
    label: 'Featured Spotlight Boost Slots',
    scope: 'account_wide',
    scopeLabel: 'Account-wide',
    unit: 'boost slots',
    helperText:
      'Account-wide quota for priority map pin & homepage Spotlight requests.',
  },
  max_staff_members: {
    key: 'max_staff_members',
    formField: 'max_staff',
    label: 'Delegated Staff Seats',
    scope: 'account_wide',
    scopeLabel: 'Account-wide',
    unit: 'staff seats',
    helperText:
      'Total delegated operator accounts shared across the owner’s listings.',
  },
  max_gallery_photos: {
    key: 'max_gallery_photos',
    formField: 'max_gallery_photos',
    label: 'Gallery Photos per Listing',
    scope: 'per_listing',
    scopeLabel: 'Per Listing',
    unit: 'photos / listing',
    helperText:
      'Maximum cropped 4:3 gallery images allowed on each individual listing.',
  },
  max_360_views: {
    key: 'max_360_views',
    formField: 'max_360_views',
    label: '360° Virtual Tour Views',
    scope: 'per_listing',
    scopeLabel: 'Per Listing',
    unit: '360° views / listing',
    helperText:
      'Maximum interactive equirectangular 360° panoramas per listing.',
  },
  max_youtube_videos_per_listing: {
    key: 'max_youtube_videos_per_listing',
    formField: 'max_youtube_videos_per_listing',
    label: 'YouTube Videos per Listing',
    scope: 'per_listing',
    scopeLabel: 'Per Listing',
    unit: 'videos / listing',
    helperText: 'Maximum showcase videos per listing (0 = disabled).',
  },
  max_marketplace_items: {
    key: 'max_marketplace_items',
    formField: 'max_marketplace_items',
    label: 'Shop & Catalogue Products',
    scope: 'per_listing',
    scopeLabel: 'Per Listing',
    unit: 'items / listing',
    helperText:
      'Maximum active catalogue SKUs / products published inside each storefront.',
  },
  max_menu_items: {
    key: 'max_menu_items',
    formField: 'max_menu_items',
    label: 'Restaurant Menu Dishes',
    scope: 'per_listing',
    scopeLabel: 'Per Listing',
    unit: 'dishes / listing',
    helperText:
      'Maximum digital menu dishes managed inside each restaurant or café listing.',
  },
  max_bookable_resources: {
    key: 'max_bookable_resources',
    formField: 'max_bookable_resources',
    label: 'Bookable Units / Rooms / Courts',
    scope: 'per_listing',
    scopeLabel: 'Per Listing',
    unit: 'units / listing',
    helperText:
      'Distinct courts, halls, rooms, or fleet schedules managed per listing.',
  },
};

export const ACCOUNT_WIDE_QUOTA_KEYS: readonly PlanQuotaKey[] = [
  'max_listings',
  'max_real_estate_listings',
  'max_vehicle_listings',
  'monthly_bulletin_posts',
  'max_active_bulletins',
  'active_boost_slots',
  'max_staff_members',
] as const;

export const PER_LISTING_QUOTA_KEYS: readonly PlanQuotaKey[] = [
  'max_gallery_photos',
  'max_360_views',
  'max_youtube_videos_per_listing',
  'max_marketplace_items',
  'max_menu_items',
  'max_bookable_resources',
] as const;

export const UNIVERSAL_CORE_CAPABILITIES: readonly PlanCapabilityFieldKey[] = [
  'max_listings',
  'max_gallery_photos',
  'max_360_views',
  'allow_listing_youtube',
  'max_youtube_videos_per_listing',
  'online_payment',
  'counter_qr_posters',
  'staffing_enabled',
  'max_staff',
  'can_post_bulletin',
  'monthly_bulletin_posts',
  'max_active_bulletins',
  'featured_boost_enabled',
  'active_boost_slots',
  'auto_verify_listings',
  'auto_verify_bulletins',
] as const;

export interface VerticalCapabilityProfile {
  rootKey: PlanRootVerticalKey;
  label: string;
  description: string;
  universalCore: readonly PlanCapabilityFieldKey[];
  verticalPrimary: readonly PlanCapabilityFieldKey[];
  crossVerticalHybrid: readonly PlanCapabilityFieldKey[];
}

export const VERTICAL_CAPABILITY_MAP: Record<
  PlanRootVerticalKey,
  VerticalCapabilityProfile
> = {
  shop_catalogue: {
    rootKey: 'shop_catalogue',
    label: 'Shop Catalogue',
    description: 'Retail stores, pharmacies, hardware, apparel & local commerce.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: [
      'shop_basket_checkout',
      'max_marketplace_items',
      'can_use_pos',
      'pnd_dispatch',
    ],
    crossVerticalHybrid: [
      'print_order',
      'can_accept_bookings',
      'max_bookable_resources',
      'restaurant_menu_ordering',
    ],
  },
  restaurant_food: {
    rootKey: 'restaurant_food',
    label: 'Food & Dining',
    description: 'Cafés, restaurants, bakeries, cloud kitchens & food stalls.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: [
      'restaurant_menu_ordering',
      'restaurant_table_booking',
      'max_menu_items',
      'can_use_pos',
      'pnd_dispatch',
    ],
    crossVerticalHybrid: [
      'shop_basket_checkout',
      'max_marketplace_items',
      'can_accept_bookings',
      'max_bookable_resources',
    ],
  },
  print_digital: {
    rootKey: 'print_digital',
    label: 'Print & Digital',
    description: 'Photocopy hubs, flex/banner studios, stationery & digital services.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: [
      'print_order',
      'print_custom_digital',
      'can_use_pos',
      'pnd_dispatch',
    ],
    crossVerticalHybrid: [
      'shop_basket_checkout',
      'max_marketplace_items',
      'can_accept_bookings',
    ],
  },
  booking_venue: {
    rootKey: 'booking_venue',
    label: 'Booking & Venues',
    description: 'Sports turfs, banquet halls, study halls, clinics & ticketed events.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: [
      'can_accept_bookings',
      'max_bookable_resources',
      'can_use_seat_builder',
    ],
    crossVerticalHybrid: [
      'can_use_pos',
      'shop_basket_checkout',
      'restaurant_menu_ordering',
      'hotel_multi_room',
    ],
  },
  hotel_stay: {
    rootKey: 'hotel_stay',
    label: 'Hotels & Stays',
    description: 'Hotels, lodges, homestays & guest houses with multi-room inventory.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: [
      'can_accept_bookings',
      'hotel_multi_room',
      'max_bookable_resources',
    ],
    crossVerticalHybrid: [
      'restaurant_menu_ordering',
      'restaurant_table_booking',
      'max_menu_items',
      'can_use_pos',
      'pnd_dispatch',
    ],
  },
  vehicle_fleet: {
    rootKey: 'vehicle_fleet',
    label: 'Vehicles & Fleet',
    description: 'Buses, Sumo/Bolero taxis, charters, rentals & 2D passenger seat maps.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: [
      'vehicle_fleet_listings',
      'max_vehicle_listings',
      'can_use_seat_builder',
    ],
    crossVerticalHybrid: [
      'pnd_dispatch',
      'can_accept_bookings',
      'max_bookable_resources',
    ],
  },
  real_estate: {
    rootKey: 'real_estate',
    label: 'Real Estate',
    description: 'Land plots, houses, commercial leases & verified broker portfolios.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: ['max_real_estate_listings', 'real_estate_poly'],
    crossVerticalHybrid: ['can_accept_bookings', 'max_bookable_resources'],
  },
  general: {
    rootKey: 'general',
    label: 'General Business',
    description: 'Service providers, repair workshops, coaching & multi-purpose local businesses.',
    universalCore: UNIVERSAL_CORE_CAPABILITIES,
    verticalPrimary: ['can_accept_bookings', 'max_bookable_resources', 'can_use_pos'],
    crossVerticalHybrid: [
      'shop_basket_checkout',
      'max_marketplace_items',
      'pnd_dispatch',
      'print_order',
    ],
  },
};

// =============================================================================
// 2. PLAN FORM STATE & SERIALIZED SHAPES
// =============================================================================

export interface PlanQuotaField {
  value: number;
  unlimited: boolean;
}

export interface PlanPriceTierDraft {
  id?: string;
  localKey: string;
  duration_label: string;
  duration_days: number;
  price_inr: number;
  compare_at_inr: number | null;
  is_default: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface PlanFormState {
  // Identity & Visibility
  id: string | null;
  title: string;
  slug: string;
  tagline: string;
  info: string;
  highlights: string[];
  is_default_free: boolean;
  is_addon: boolean;
  addon_type: AddonTypeKey;
  is_custom_plan: boolean;
  plan_scope: string;
  is_active: boolean;
  is_archived: boolean;
  is_public_comparison: boolean;
  is_featured: boolean;
  is_popular: boolean;
  sort_order: number;

  // v40-C1 Add-On Inheritance & Co-Terming Rules
  addon_duration_mode: AddonDurationMode;
  addon_applies_to: AddonAppliesTo;
  max_stack_qty: number;
  eligible_base_scope: EligibleBaseScope;
  eligible_base_plan_ids: string[];
  prorate_coterm: boolean;
  inherit_base_audience: boolean;

  // Audience & Scope
  applicable_roles: string[];
  applicable_root_keys: string[];
  applicable_category_ids: string[];
  applicable_categories: string[];
  applicable_subcategories: string[];
  target_scope: 'public' | 'selected_users';
  target_user_ids: string[];

  // Pricing, Durations & Trials
  prices: PlanPriceTierDraft[];
  trial_days: number;
  auto_trial_on_approval: boolean;
  grace_period_days: number;

  // Group 1 — Storefronts & Media
  max_listings: PlanQuotaField;
  max_real_estate_listings: PlanQuotaField;
  real_estate_poly: boolean;
  vehicle_fleet_listings: boolean;
  max_vehicle_listings: PlanQuotaField;
  max_gallery_photos: PlanQuotaField;
  max_360_views: PlanQuotaField;
  allow_listing_youtube: boolean;
  allow_product_youtube: boolean;
  max_youtube_videos_per_listing: PlanQuotaField;

  // Group 2 — Commerce & POS
  online_payment: boolean;
  shop_basket_checkout: boolean;
  max_marketplace_items: PlanQuotaField;
  restaurant_menu_ordering: boolean;
  restaurant_table_booking: boolean;
  max_menu_items: PlanQuotaField;
  can_use_pos: boolean;
  pnd_dispatch: boolean;

  // Group 3 — Bookings & Print
  can_accept_bookings: boolean;
  hotel_multi_room: boolean;
  max_bookable_resources: PlanQuotaField;
  can_use_seat_builder: boolean;
  booking_modules: BookingSubModulesFormMap;
  print_order: boolean;
  print_custom_digital: boolean;
  counter_qr_posters: boolean;
  inventory_sku_scan: boolean;
  pos_barcode_billing: boolean;
  qr_checkin_gate: boolean;

  // Group 4 — Growth, Staff & Trust
  staffing_enabled: boolean;
  max_staff: PlanQuotaField;
  can_post_bulletin: boolean;
  monthly_bulletin_posts: PlanQuotaField;
  max_active_bulletins: PlanQuotaField;
  max_images_per_post: number;
  allow_youtube: boolean;
  featured_boost_enabled: boolean;
  active_boost_slots: PlanQuotaField;
  auto_verify_listings: boolean;
  auto_verify_bulletins: boolean;
}

export interface SerializedPlanPriceRow {
  id?: string;
  duration_label: string;
  duration_days: number;
  price_inr: number;
  compare_at_inr: number | null;
  is_default: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface SerializedPlanBundle {
  planPayload: Record<string, unknown>;
  priceRows: SerializedPlanPriceRow[];
}

export function slugifyPlanTitle(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/[-_]{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 60);
}

export function normalizeAddonType(raw: unknown): AddonTypeKey {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === 'storefront_slot' || s === 'extra_storefront') {
    return 'storefront_slot';
  }
  if (s === 'pos_desk' || s === 'counter_pos') {
    return 'pos_desk';
  }
  if (s === 'staff_seats' || s === 'extra_staff') {
    return 'staff_seats';
  }
  if (s === 'print_ordering' || s === 'print_suite') {
    return 'print_ordering';
  }
  if (s === 'property_pack' || s === 'real_estate_pack') {
    return 'property_pack';
  }
  if (s === 'vehicle_pack' || s === 'fleet_pack' || s === 'vehicle_slots') {
    return 'vehicle_pack';
  }
  if (s === 'catalogue_items' || s === 'marketplace_items' || s === 'menu_items') {
    return 'catalogue_items';
  }
  if (s === 'boost' || s === 'featured_boost') {
    return 'boost';
  }
  return 'custom';
}

export function normalizeAddonDurationMode(raw: unknown): AddonDurationMode {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'independent_fixed') return 'independent_fixed';
  if (s === 'user_choice') return 'user_choice';
  return 'co_term_with_base';
}

export function normalizeAddonAppliesTo(raw: unknown): AddonAppliesTo {
  return String(raw || '').trim().toLowerCase() === 'single_listing'
    ? 'single_listing'
    : 'account';
}

export function normalizeEligibleBaseScope(raw: unknown): EligibleBaseScope {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'paid_base_only') return 'paid_base_only';
  if (s === 'specific_plans') return 'specific_plans';
  return 'any_including_free';
}

function asRecord(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function asStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => String(v).trim()).filter(Boolean);
}

function readBoolFlag(
  sources: Array<unknown>,
  fallback: boolean
): boolean {
  for (const candidate of sources) {
    if (typeof candidate === 'boolean') return candidate;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      const obj = candidate as Record<string, unknown>;
      if (typeof obj.enabled === 'boolean') return obj.enabled;
    }
  }
  return fallback;
}

function parseQuotaFromSources(
  sources: Array<unknown>,
  fallbackValue: number,
  fallbackUnlimited = false
): PlanQuotaField {
  for (const raw of sources) {
    if (raw === undefined) continue;
    if (raw === null) {
      return { value: Math.max(1, fallbackValue), unlimited: true };
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      if (raw < 0) {
        return { value: Math.max(1, fallbackValue), unlimited: true };
      }
      return { value: Math.max(0, Math.floor(raw)), unlimited: false };
    }
    if (typeof raw === 'string' && raw.trim() !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        if (parsed < 0) {
          return { value: Math.max(1, fallbackValue), unlimited: true };
        }
        return { value: Math.max(0, Math.floor(parsed)), unlimited: false };
      }
    }
  }
  return {
    value: Math.max(0, Math.floor(fallbackValue)),
    unlimited: fallbackUnlimited,
  };
}

function inferBillingCycle(durationDays: number, label?: string): string {
  const lower = (label || '').toLowerCase();
  if (durationDays <= 7 || /\b7\s*d|week/i.test(lower)) return '7d';
  if (durationDays >= 300 || /annual|year/i.test(lower)) return 'yearly';
  if (
    (durationDays >= 80 && durationDays <= 110) ||
    /quarter|90\s*d/i.test(lower)
  ) {
    return 'quarterly';
  }
  if (durationDays >= 25 && durationDays <= 45) return 'monthly';
  return 'one_time';
}

function inferDurationLabel(durationDays: number): string {
  if (durationDays <= 7) return '7 Days';
  if (durationDays >= 350) return 'Annual';
  if (durationDays >= 80 && durationDays <= 100) return 'Quarterly';
  if (durationDays >= 25 && durationDays <= 35) return 'Monthly';
  return `${durationDays} Days`;
}

export function createDefaultPlanFormState(
  sortOrder = 10,
  seed = 1
): PlanFormState {
  return {
    id: null,
    title: '',
    slug: '',
    tagline: '',
    info: '',
    highlights: [],
    is_default_free: false,
    is_addon: false,
    addon_type: 'custom',
    is_custom_plan: false,
    plan_scope: 'merchant_all_in_one',
    is_active: true,
    is_archived: false,
    is_public_comparison: true,
    is_featured: false,
    is_popular: false,
    sort_order: sortOrder,

    addon_duration_mode: 'co_term_with_base',
    addon_applies_to: 'account',
    max_stack_qty: 1,
    eligible_base_scope: 'any_including_free',
    eligible_base_plan_ids: [],
    prorate_coterm: true,
    inherit_base_audience: false,

    applicable_roles: ['owner'],
    applicable_root_keys: ['*'],
    applicable_category_ids: [],
    applicable_categories: ['*'],
    applicable_subcategories: ['*'],
    target_scope: 'public',
    target_user_ids: [],

    prices: [
      {
        localKey: `new-${seed}-monthly`,
        duration_label: 'Monthly',
        duration_days: 30,
        price_inr: 299,
        compare_at_inr: 399,
        is_default: true,
        is_active: true,
        sort_order: 10,
      },
      {
        localKey: `new-${seed}-annual`,
        duration_label: 'Annual (360d)',
        duration_days: 360,
        price_inr: 2999,
        compare_at_inr: 3588,
        is_default: false,
        is_active: true,
        sort_order: 20,
      },
    ],
    trial_days: 0,
    auto_trial_on_approval: false,
    grace_period_days: 3,

    // Storefronts & Media
    max_listings: { value: 2, unlimited: false },
    max_real_estate_listings: { value: 3, unlimited: false },
    real_estate_poly: true,
    vehicle_fleet_listings: false,
    max_vehicle_listings: { value: 0, unlimited: false },
    max_gallery_photos: { value: 8, unlimited: false },
    max_360_views: { value: 2, unlimited: false },
    allow_listing_youtube: true,
    allow_product_youtube: true,
    max_youtube_videos_per_listing: { value: 2, unlimited: false },

    // Commerce & POS
    online_payment: true,
    shop_basket_checkout: true,
    max_marketplace_items: { value: 30, unlimited: false },
    restaurant_menu_ordering: true,
    restaurant_table_booking: true,
    max_menu_items: { value: 40, unlimited: false },
    can_use_pos: true,
    pnd_dispatch: true,

    // Bookings & Print
    can_accept_bookings: true,
    hotel_multi_room: true,
    max_bookable_resources: { value: 6, unlimited: false },
    can_use_seat_builder: false,
    booking_modules: createDefaultBookingModules(),
    print_order: true,
    print_custom_digital: true,
    counter_qr_posters: true,
    inventory_sku_scan: true,
    pos_barcode_billing: true,
    qr_checkin_gate: true,

    // Growth, Staff & Trust
    staffing_enabled: true,
    max_staff: { value: 3, unlimited: false },
    can_post_bulletin: true,
    monthly_bulletin_posts: { value: 5, unlimited: false },
    max_active_bulletins: { value: 5, unlimited: false },
    max_images_per_post: 4,
    allow_youtube: true,
    featured_boost_enabled: false,
    active_boost_slots: { value: 0, unlimited: false },
    auto_verify_listings: false,
    auto_verify_bulletins: false,
  };
}

export function createZeroedAddonDraft(sortOrder = 60, seed = 1): PlanFormState {
  return {
    ...createDefaultPlanFormState(sortOrder, seed),
    is_addon: true,
    plan_scope: 'addon_pack',
    addon_duration_mode: 'co_term_with_base',
    addon_applies_to: 'account',
    max_stack_qty: 1,
    eligible_base_scope: 'any_including_free',
    eligible_base_plan_ids: [],
    prorate_coterm: true,
    inherit_base_audience: true,
    trial_days: 0,
    auto_trial_on_approval: false,
    max_listings: { value: 0, unlimited: false },
    max_real_estate_listings: { value: 0, unlimited: false },
    real_estate_poly: false,
    vehicle_fleet_listings: false,
    max_vehicle_listings: { value: 0, unlimited: false },
    max_gallery_photos: { value: 0, unlimited: false },
    max_360_views: { value: 0, unlimited: false },
    allow_listing_youtube: false,
    allow_product_youtube: false,
    max_youtube_videos_per_listing: { value: 0, unlimited: false },
    online_payment: false,
    shop_basket_checkout: false,
    max_marketplace_items: { value: 0, unlimited: false },
    restaurant_menu_ordering: false,
    restaurant_table_booking: false,
    max_menu_items: { value: 0, unlimited: false },
    can_use_pos: false,
    pnd_dispatch: false,
    can_accept_bookings: false,
    hotel_multi_room: false,
    max_bookable_resources: { value: 0, unlimited: false },
    can_use_seat_builder: false,
    booking_modules: createEmptyBookingModules(),
    print_order: false,
    print_custom_digital: false,
    counter_qr_posters: false,
    inventory_sku_scan: false,
    pos_barcode_billing: false,
    qr_checkin_gate: false,
    staffing_enabled: false,
    max_staff: { value: 0, unlimited: false },
    can_post_bulletin: false,
    monthly_bulletin_posts: { value: 0, unlimited: false },
    max_active_bulletins: { value: 0, unlimited: false },
    max_images_per_post: 0,
    allow_youtube: false,
    featured_boost_enabled: false,
    active_boost_slots: { value: 0, unlimited: false },
    auto_verify_listings: false,
    auto_verify_bulletins: false,
  };
}

// =============================================================================
// 3. PLAN QUICK TEMPLATES (6 READY-TO-APPLY PRESETS)
// =============================================================================

export interface PlanQuickTemplate {
  id:
    | 'shop_pro'
    | 'cafe_restaurant_pro'
    | 'print_digital_pro'
    | 'agent_pro_real_estate'
    | 'addon_property_pack_5'
    | 'addon_counter_pos';
  name: string;
  badge: string;
  description: string;
  is_addon: boolean;
  primaryVertical: PlanRootVerticalKey | '*';
  patch: Partial<PlanFormState>;
  apply: (base?: PlanFormState) => PlanFormState;
}

function buildTemplate(
  config: Omit<PlanQuickTemplate, 'apply'>
): PlanQuickTemplate {
  return {
    ...config,
    apply: (base?: PlanFormState): PlanFormState => {
      const origin =
        base ??
        (config.is_addon
          ? createZeroedAddonDraft()
          : createDefaultPlanFormState());
      const cleanBase = config.is_addon
        ? {
            ...createZeroedAddonDraft(origin.sort_order),
            id: origin.id,
            sort_order: origin.sort_order,
          }
        : {
            ...createDefaultPlanFormState(origin.sort_order),
            id: origin.id,
            sort_order: origin.sort_order,
          };
      return {
        ...cleanBase,
        ...config.patch,
        id: origin.id,
        is_default_free: false,
      };
    },
  };
}

export const PLAN_QUICK_TEMPLATES: readonly PlanQuickTemplate[] = [
  buildTemplate({
    id: 'shop_pro',
    name: 'Shop Pro',
    badge: 'Base Plan',
    description:
      'Complete retail toolkit: 0% commission basket, live inventory, Counter POS & Pick N Drop dispatch.',
    is_addon: false,
    primaryVertical: 'shop_catalogue',
    patch: {
      title: 'Shop Pro',
      slug: 'shop-pro',
      tagline: 'Full retail storefront, live stock, Counter POS & local courier dispatch.',
      info: 'Built for retail shops, pharmacies, and general stores running counter billing plus local online orders.',
      is_addon: false,
      plan_scope: 'shop_pro',
      is_popular: true,
      applicable_roles: ['owner'],
      applicable_root_keys: ['shop_catalogue'],
      prices: [
        {
          localKey: 'tpl-shop-pro-30',
          duration_label: 'Monthly',
          duration_days: 30,
          price_inr: 399,
          compare_at_inr: 499,
          is_default: true,
          is_active: true,
          sort_order: 10,
        },
        {
          localKey: 'tpl-shop-pro-360',
          duration_label: 'Annual (360d)',
          duration_days: 360,
          price_inr: 3999,
          compare_at_inr: 4788,
          is_default: false,
          is_active: true,
          sort_order: 20,
        },
      ],
      trial_days: 7,
      auto_trial_on_approval: true,
      max_listings: { value: 2, unlimited: false },
      max_real_estate_listings: { value: 0, unlimited: false },
      real_estate_poly: false,
      max_gallery_photos: { value: 12, unlimited: false },
      max_360_views: { value: 2, unlimited: false },
      allow_listing_youtube: true,
      allow_product_youtube: true,
      max_youtube_videos_per_listing: { value: 2, unlimited: false },
      online_payment: true,
      shop_basket_checkout: true,
      max_marketplace_items: { value: 250, unlimited: false },
      restaurant_menu_ordering: false,
      restaurant_table_booking: false,
      max_menu_items: { value: 0, unlimited: false },
      can_use_pos: true,
      pnd_dispatch: true,
      can_accept_bookings: false,
      hotel_multi_room: false,
      max_bookable_resources: { value: 0, unlimited: false },
      can_use_seat_builder: false,
      booking_modules: createEmptyBookingModules(),
      print_order: false,
      print_custom_digital: false,
      counter_qr_posters: true,
      inventory_sku_scan: true,
      pos_barcode_billing: true,
      qr_checkin_gate: true,
      staffing_enabled: true,
      max_staff: { value: 3, unlimited: false },
      can_post_bulletin: true,
      monthly_bulletin_posts: { value: 6, unlimited: false },
      max_active_bulletins: { value: 6, unlimited: false },
      featured_boost_enabled: true,
      active_boost_slots: { value: 1, unlimited: false },
    },
  }),
  buildTemplate({
    id: 'cafe_restaurant_pro',
    name: 'Café & Restaurant Pro',
    badge: 'Base Plan',
    description:
      'Digital veg/non-veg menu, table reservations, Counter POS KOT billing & rider delivery.',
    is_addon: false,
    primaryVertical: 'restaurant_food',
    patch: {
      title: 'Café & Restaurant Pro',
      slug: 'cafe-restaurant-pro',
      tagline: 'Digital menu ordering, dine-in tables, Counter POS & local food dispatch.',
      info: 'Everything a café, bakery, or restaurant needs for table QR menus, takeaway billing, and rider delivery.',
      is_addon: false,
      plan_scope: 'restaurant_pro',
      is_popular: true,
      applicable_roles: ['owner'],
      applicable_root_keys: ['restaurant_food'],
      prices: [
        {
          localKey: 'tpl-cafe-pro-30',
          duration_label: 'Monthly',
          duration_days: 30,
          price_inr: 449,
          compare_at_inr: 599,
          is_default: true,
          is_active: true,
          sort_order: 10,
        },
        {
          localKey: 'tpl-cafe-pro-360',
          duration_label: 'Annual (360d)',
          duration_days: 360,
          price_inr: 4499,
          compare_at_inr: 5388,
          is_default: false,
          is_active: true,
          sort_order: 20,
        },
      ],
      trial_days: 7,
      auto_trial_on_approval: true,
      max_listings: { value: 2, unlimited: false },
      max_real_estate_listings: { value: 0, unlimited: false },
      real_estate_poly: false,
      max_gallery_photos: { value: 12, unlimited: false },
      max_360_views: { value: 2, unlimited: false },
      online_payment: true,
      shop_basket_checkout: false,
      max_marketplace_items: { value: 0, unlimited: false },
      restaurant_menu_ordering: true,
      restaurant_table_booking: true,
      max_menu_items: { value: 150, unlimited: false },
      can_use_pos: true,
      pnd_dispatch: true,
      can_accept_bookings: true,
      hotel_multi_room: false,
      max_bookable_resources: { value: 12, unlimited: false },
      can_use_seat_builder: false,
      booking_modules: {
        ...createEmptyBookingModules(),
        halls_venues: { enabled: true, quota: { value: 12, unlimited: false } },
      },
      print_order: false,
      print_custom_digital: false,
      counter_qr_posters: true,
      inventory_sku_scan: false,
      pos_barcode_billing: true,
      qr_checkin_gate: true,
      staffing_enabled: true,
      max_staff: { value: 4, unlimited: false },
      can_post_bulletin: true,
      monthly_bulletin_posts: { value: 8, unlimited: false },
      max_active_bulletins: { value: 8, unlimited: false },
      featured_boost_enabled: true,
      active_boost_slots: { value: 1, unlimited: false },
    },
  }),
  buildTemplate({
    id: 'print_digital_pro',
    name: 'Print & Digital Pro',
    badge: 'Base Plan',
    description:
      'Online PDF/photo print desk, custom flex/design quoting, Counter POS & envelope delivery.',
    is_addon: false,
    primaryVertical: 'print_digital',
    patch: {
      title: 'Print & Digital Pro',
      slug: 'print-digital-pro',
      tagline: 'Online print orders, custom flex quotes, Counter POS & rider pickup.',
      info: 'Purpose-built for copy centres, photo labs, and digital print shops managing remote file uploads and counter billing.',
      is_addon: false,
      plan_scope: 'print_pro',
      applicable_roles: ['owner'],
      applicable_root_keys: ['print_digital'],
      prices: [
        {
          localKey: 'tpl-print-pro-30',
          duration_label: 'Monthly',
          duration_days: 30,
          price_inr: 399,
          compare_at_inr: 499,
          is_default: true,
          is_active: true,
          sort_order: 10,
        },
        {
          localKey: 'tpl-print-pro-360',
          duration_label: 'Annual (360d)',
          duration_days: 360,
          price_inr: 3999,
          compare_at_inr: 4788,
          is_default: false,
          is_active: true,
          sort_order: 20,
        },
      ],
      trial_days: 7,
      auto_trial_on_approval: true,
      max_listings: { value: 2, unlimited: false },
      max_real_estate_listings: { value: 0, unlimited: false },
      real_estate_poly: false,
      max_gallery_photos: { value: 10, unlimited: false },
      max_360_views: { value: 1, unlimited: false },
      allow_listing_youtube: true,
      allow_product_youtube: true,
      max_youtube_videos_per_listing: { value: 2, unlimited: false },
      online_payment: true,
      shop_basket_checkout: true,
      max_marketplace_items: { value: 60, unlimited: false },
      restaurant_menu_ordering: false,
      restaurant_table_booking: false,
      max_menu_items: { value: 0, unlimited: false },
      can_use_pos: true,
      pnd_dispatch: true,
      can_accept_bookings: false,
      hotel_multi_room: false,
      max_bookable_resources: { value: 0, unlimited: false },
      can_use_seat_builder: false,
      booking_modules: createEmptyBookingModules(),
      print_order: true,
      print_custom_digital: true,
      counter_qr_posters: true,
      inventory_sku_scan: true,
      pos_barcode_billing: true,
      qr_checkin_gate: true,
      staffing_enabled: true,
      max_staff: { value: 3, unlimited: false },
      can_post_bulletin: true,
      monthly_bulletin_posts: { value: 5, unlimited: false },
      max_active_bulletins: { value: 5, unlimited: false },
      featured_boost_enabled: true,
      active_boost_slots: { value: 1, unlimited: false },
    },
  }),
  buildTemplate({
    id: 'agent_pro_real_estate',
    name: 'Agent Pro (Real Estate)',
    badge: 'Base Plan',
    description:
      '15 reusable active property slots, interactive land boundary polygons, 360° tours & team seats.',
    is_addon: false,
    primaryVertical: 'real_estate',
    patch: {
      title: 'Agent Pro (Real Estate)',
      slug: 'agent-pro-real-estate',
      tagline: '15 reusable active property slots with boundary polygons & 360° tours.',
      info: 'Designed for verified real estate brokers and developers publishing land plots, homes, and commercial leases.',
      is_addon: false,
      plan_scope: 'real_estate_agent',
      is_popular: true,
      applicable_roles: ['owner'],
      applicable_root_keys: ['real_estate'],
      prices: [
        {
          localKey: 'tpl-agent-pro-30',
          duration_label: 'Monthly',
          duration_days: 30,
          price_inr: 699,
          compare_at_inr: 899,
          is_default: true,
          is_active: true,
          sort_order: 10,
        },
        {
          localKey: 'tpl-agent-pro-90',
          duration_label: 'Quarterly',
          duration_days: 90,
          price_inr: 1899,
          compare_at_inr: 2097,
          is_default: false,
          is_active: true,
          sort_order: 20,
        },
        {
          localKey: 'tpl-agent-pro-360',
          duration_label: 'Annual (360d)',
          duration_days: 360,
          price_inr: 6999,
          compare_at_inr: 8388,
          is_default: false,
          is_active: true,
          sort_order: 30,
        },
      ],
      trial_days: 0,
      auto_trial_on_approval: false,
      max_listings: { value: 1, unlimited: false },
      max_real_estate_listings: { value: 15, unlimited: false },
      real_estate_poly: true,
      max_gallery_photos: { value: 15, unlimited: false },
      max_360_views: { value: 4, unlimited: false },
      allow_listing_youtube: true,
      allow_product_youtube: false,
      max_youtube_videos_per_listing: { value: 3, unlimited: false },
      online_payment: false,
      shop_basket_checkout: false,
      max_marketplace_items: { value: 0, unlimited: false },
      restaurant_menu_ordering: false,
      restaurant_table_booking: false,
      max_menu_items: { value: 0, unlimited: false },
      can_use_pos: false,
      pnd_dispatch: false,
      can_accept_bookings: true,
      hotel_multi_room: false,
      max_bookable_resources: { value: 2, unlimited: false },
      can_use_seat_builder: false,
      booking_modules: {
        ...createEmptyBookingModules(),
        halls_venues: { enabled: true, quota: { value: 2, unlimited: false } },
      },
      print_order: false,
      print_custom_digital: false,
      counter_qr_posters: true,
      inventory_sku_scan: false,
      pos_barcode_billing: false,
      qr_checkin_gate: true,
      staffing_enabled: true,
      max_staff: { value: 3, unlimited: false },
      can_post_bulletin: true,
      monthly_bulletin_posts: { value: 10, unlimited: false },
      max_active_bulletins: { value: 10, unlimited: false },
      featured_boost_enabled: true,
      active_boost_slots: { value: 2, unlimited: false },
    },
  }),
  buildTemplate({
    id: 'addon_property_pack_5',
    name: '+5 Property Slots (Add-On)',
    badge: 'Stackable Add-On',
    description:
      'Stack +5 reusable Real Estate property slots + boundary polygons (stackable up to 5×).',
    is_addon: true,
    primaryVertical: 'real_estate',
    patch: {
      title: '+5 Property Slots (Add-On)',
      slug: 'addon-property-pack-5',
      tagline: 'Add +5 active Real Estate slots & boundary polygons onto any plan.',
      info: 'Stacks additively onto your Base Plan or Free Tier (up to 5× for +25 extra active properties). Co-terms cleanly with your base cycle.',
      is_addon: true,
      addon_type: 'property_pack',
      plan_scope: 'addon_pack',
      addon_duration_mode: 'co_term_with_base',
      addon_applies_to: 'account',
      max_stack_qty: 5,
      eligible_base_scope: 'any_including_free',
      eligible_base_plan_ids: [],
      prorate_coterm: true,
      inherit_base_audience: true,
      applicable_roles: ['owner'],
      applicable_root_keys: ['real_estate'],
      prices: [
        {
          localKey: 'tpl-addon-re5-30',
          duration_label: 'Monthly',
          duration_days: 30,
          price_inr: 399,
          compare_at_inr: 499,
          is_default: true,
          is_active: true,
          sort_order: 10,
        },
      ],
      max_real_estate_listings: { value: 5, unlimited: false },
      real_estate_poly: true,
    },
  }),
  buildTemplate({
    id: 'addon_counter_pos',
    name: 'Counter POS Desk (Add-On)',
    badge: 'Stackable Add-On',
    description:
      'Unlock /workspace/pos rapid billing, cash shifts & 80mm thermal receipts on any Base Plan.',
    is_addon: true,
    primaryVertical: '*',
    patch: {
      title: 'Counter POS Desk (Add-On)',
      slug: 'addon-counter-pos',
      tagline: 'Unlock rapid Counter POS billing & cash shifts on top of any plan.',
      info: 'Enables the full /workspace/pos register, UPI/cash tender tracking, and thermal receipts across your storefronts.',
      is_addon: true,
      addon_type: 'pos_desk',
      plan_scope: 'addon_pack',
      addon_duration_mode: 'co_term_with_base',
      addon_applies_to: 'account',
      max_stack_qty: 1,
      eligible_base_scope: 'any_including_free',
      eligible_base_plan_ids: [],
      prorate_coterm: true,
      inherit_base_audience: true,
      applicable_roles: ['owner'],
      applicable_root_keys: ['*'],
      prices: [
        {
          localKey: 'tpl-addon-pos-30',
          duration_label: 'Monthly',
          duration_days: 30,
          price_inr: 249,
          compare_at_inr: 299,
          is_default: true,
          is_active: true,
          sort_order: 10,
        },
      ],
      can_use_pos: true,
      pos_barcode_billing: true,
    },
  }),
] as const;

// =============================================================================
// 4. BIDIRECTIONAL HYDRATE & SERIALIZE
// =============================================================================

/**
 * Hydrates a live `subscription_plans` row + its `subscription_plan_prices`
 * rows into a clean, normalized `PlanFormState`.
 */
export function hydratePlanFormState(
  plan: Record<string, unknown>,
  prices: Array<Record<string, unknown>> = []
): PlanFormState {
  const ent = asRecord(plan.entitlements);
  const feat = asRecord(plan.features);
  const lim = asRecord(plan.limits);
  const planMeta = asRecord(ent.plan_meta);
  const addonMeta = asRecord(ent._addon_meta);

  const entStaffing = asRecord(ent.staffing);
  const entBulletins = asRecord(ent.bulletins);
  const entBookings = asRecord(ent.bookings);
  const entPano = asRecord(ent.panorama_360);
  const entYoutube = asRecord(ent.youtube_embeds);
  const entBoost = asRecord(ent.featured_boost);

  const id = plan.id ? String(plan.id) : null;
  const isDefaultFree = Boolean(plan.is_default_free);
  const isAddon = !isDefaultFree && Boolean(plan.is_addon);
  const targetScope: 'public' | 'selected_users' =
    !isDefaultFree && plan.target_scope === 'selected_users'
      ? 'selected_users'
      : 'public';

  const title = String(plan.title || plan.name || '').trim();
  const slug = String(plan.slug || slugifyPlanTitle(title)).trim();
  const tagline = String(plan.tagline ?? planMeta.tagline ?? '').trim();
  const info = String(plan.info ?? '').trim() || tagline;

  const rawHighlights = Array.isArray(plan.highlights)
    ? asStringArray(plan.highlights)
    : Array.isArray(planMeta.highlights)
      ? asStringArray(planMeta.highlights)
      : [];

  // v40-C1 Add-on & co-term fields
  const addonDurationMode = normalizeAddonDurationMode(plan.addon_duration_mode);
  const addonAppliesTo = normalizeAddonAppliesTo(plan.addon_applies_to);
  const maxStackQty = Math.max(
    1,
    Math.floor(Number(plan.max_stack_qty ?? 1) || 1)
  );
  const eligibleBaseScope = normalizeEligibleBaseScope(plan.eligible_base_scope);
  const eligibleBasePlanIds =
    eligibleBaseScope === 'specific_plans'
      ? asStringArray(plan.eligible_base_plan_ids)
      : [];
  const prorateCoterm = plan.prorate_coterm !== false;

  // Prices hydration + fallback synthesis
  const normalizedPrices: PlanPriceTierDraft[] = prices.map((p, idx) => {
    const days = Math.max(1, Math.floor(Number(p.duration_days ?? 30) || 30));
    const compareAt =
      p.compare_at_inr !== null &&
      p.compare_at_inr !== undefined &&
      Number(p.compare_at_inr) > 0
        ? Math.max(0, Math.round(Number(p.compare_at_inr)))
        : null;
    return {
      id: p.id ? String(p.id) : undefined,
      localKey: p.id ? String(p.id) : `hydrated-${id || 'plan'}-${idx}`,
      duration_label:
        String(p.duration_label || '').trim() || inferDurationLabel(days),
      duration_days: days,
      price_inr: Math.max(0, Math.round(Number(p.price_inr ?? 0) || 0)),
      compare_at_inr: compareAt,
      is_default: Boolean(p.is_default),
      is_active: p.is_active !== false,
      sort_order: Number(p.sort_order ?? (idx + 1) * 10),
    };
  });

  if (normalizedPrices.length === 0) {
    const fallbackDays = isDefaultFree
      ? 30
      : Math.max(1, Math.floor(Number(plan.duration_days ?? 30) || 30));
    const fallbackCompare =
      plan.original_price_inr !== null &&
      plan.original_price_inr !== undefined &&
      Number(plan.original_price_inr) > 0
        ? Math.round(Number(plan.original_price_inr))
        : null;
    normalizedPrices.push({
      localKey: `synth-${id || 'plan'}-0`,
      duration_label: isDefaultFree
        ? 'Free Forever'
        : inferDurationLabel(fallbackDays),
      duration_days: fallbackDays,
      price_inr: isDefaultFree
        ? 0
        : Math.max(0, Math.round(Number(plan.price_inr ?? 0) || 0)),
      compare_at_inr: isDefaultFree ? null : fallbackCompare,
      is_default: true,
      is_active: true,
      sort_order: 10,
    });
  } else if (!normalizedPrices.some((p) => p.is_default)) {
    const firstActiveIdx = normalizedPrices.findIndex((p) => p.is_active);
    const targetIdx = firstActiveIdx >= 0 ? firstActiveIdx : 0;
    normalizedPrices[targetIdx] = {
      ...normalizedPrices[targetIdx],
      is_default: true,
    };
  }

  // Audience & Scope
  const rawRoles = asStringArray(plan.applicable_roles);
  const applicableRoles = normalizeSubscribablePlanRoles(rawRoles, true);

  const rawRootKeys = asStringArray(plan.applicable_root_keys);
  const rawTargetVerticals = asStringArray(
    plan.target_verticals ?? planMeta.target_verticals
  );
  const rawEntAllowed = asStringArray(ent.allowed_listing_types);
  const normalizeRootList = (arr: string[]): string[] =>
    Array.from(
      new Set(arr.map((k) => (k === 'vehicles' ? 'vehicle_fleet' : k)))
    );
  let applicableRootKeys: string[];
  if (rawRootKeys.includes('*')) {
    applicableRootKeys = ['*'];
  } else if (rawRootKeys.length > 0) {
    applicableRootKeys = normalizeRootList(rawRootKeys);
  } else if (rawTargetVerticals.length > 0) {
    applicableRootKeys = normalizeRootList(rawTargetVerticals);
  } else if (
    rawEntAllowed.length > 0 &&
    rawEntAllowed.length < ALL_VERTICAL_KEYS.length
  ) {
    applicableRootKeys = normalizeRootList(rawEntAllowed).filter((k) =>
      VALID_VERTICAL_KEY_SET.has(k)
    );
  } else {
    applicableRootKeys = ['*'];
  }
  if (applicableRootKeys.length === 0) applicableRootKeys = ['*'];

  const applicableCategoryIds = asStringArray(plan.applicable_category_ids);
  const applicableCategories = asStringArray(plan.applicable_categories);
  const applicableSubcategories = asStringArray(plan.applicable_subcategories);
  const targetUserIds =
    targetScope === 'selected_users' ? asStringArray(plan.target_user_ids) : [];
  const hasExplicitAudienceOverride =
    targetScope === 'selected_users' || applicableCategoryIds.length > 0;
  const inheritBaseAudience = isAddon
    ? typeof addonMeta.inherit_base_audience === 'boolean'
      ? addonMeta.inherit_base_audience
      : !hasExplicitAudienceOverride
    : false;

  // Default fallback baseline differs for Add-Ons (sparse deltas = 0/false) vs Base Plans
  const fallbackListings = isAddon ? 0 : isDefaultFree ? 1 : 2;
  const fallbackRealEstate = isAddon ? 0 : isDefaultFree ? 0 : 2;
  const fallbackGallery = isAddon ? 0 : isDefaultFree ? 4 : 8;
  const fallback360 = isAddon ? 0 : isDefaultFree ? 0 : 1;
  const fallbackMarketplace = isAddon ? 0 : isDefaultFree ? 5 : 20;
  const fallbackMenu = isAddon ? 0 : isDefaultFree ? 5 : 25;
  const fallbackBookable = isAddon ? 0 : isDefaultFree ? 0 : 3;
  const fallbackStaff = 0;
  const fallbackBulletin = 0;

  // Storefronts & Media
  const maxListings = parseQuotaFromSources(
    [ent.max_listings, lim.max_listings, lim.max_active_listings],
    fallbackListings
  );
  const maxRealEstateListings = parseQuotaFromSources(
    [ent.max_real_estate_listings, lim.max_real_estate_listings],
    fallbackRealEstate
  );
  const realEstatePoly = readBoolFlag(
    [
      ent.real_estate_poly,
      feat.real_estate_polygon,
      feat.real_estate_polygon_overlay,
    ],
    false
  );

  const maxGalleryPhotos = parseQuotaFromSources(
    [
      ent.max_gallery_photos,
      lim.max_gallery_photos,
      lim.max_media_per_listing,
      isAddon ? undefined : plan.max_gallery_photos,
    ],
    fallbackGallery
  );
  const max360Views = parseQuotaFromSources(
    [
      ent.max_360_views,
      entPano.max_per_listing,
      entPano.limit,
      lim.max_360_views,
      lim.max_360_panoramas,
      isAddon ? undefined : plan.max_360_views,
    ],
    fallback360
  );
  const maxYoutubeVideosPerListing = parseQuotaFromSources(
    [
      ent.max_youtube_videos_per_listing,
      entYoutube.max_per_listing,
      lim.max_youtube_videos_per_listing,
      isAddon ? undefined : plan.max_youtube_videos_per_listing,
    ],
    0
  );
  const allowListingYoutube = readBoolFlag(
    isAddon
      ? [
          ent.allow_listing_youtube,
          entYoutube.enabled,
          feat.listing_youtube_embeds,
        ]
      : [
          plan.allow_listing_youtube,
          ent.allow_listing_youtube,
          entYoutube.enabled,
          feat.listing_youtube_embeds,
        ],
    maxYoutubeVideosPerListing.unlimited || maxYoutubeVideosPerListing.value > 0
  );
  const allowProductYoutubeRaw = readBoolFlag(
    [
      ent.allow_product_youtube,
      entYoutube.allow_on_products,
      feat.product_youtube_embeds,
    ],
    allowListingYoutube
  );
  const allowProductYoutube = allowListingYoutube
    ? Boolean(allowProductYoutubeRaw)
    : false;

  // Commerce & POS
  const onlinePayment = readBoolFlag(
    [ent.online_payment, feat.online_payment, feat.online_payments],
    false
  );
  const shopBasketCheckout = readBoolFlag(
    [feat.shop_basket_checkout, ent.shop_catalogue],
    !isAddon && !isDefaultFree
  );
  const maxMarketplaceItems = parseQuotaFromSources(
    [
      ent.max_marketplace_items,
      lim.max_marketplace_items,
      lim.max_catalogue_items,
    ],
    fallbackMarketplace
  );
  const restaurantMenuOrdering = readBoolFlag(
    [feat.restaurant_menu_ordering, ent.restaurant_food],
    !isAddon && !isDefaultFree
  );
  const restaurantTableBooking = readBoolFlag(
    [feat.restaurant_table_booking],
    false
  );
  const maxMenuItems = parseQuotaFromSources(
    [
      lim.max_menu_items,
      ent.max_menu_items,
      isAddon ? undefined : ent.max_marketplace_items,
      isAddon ? undefined : lim.max_marketplace_items,
    ],
    fallbackMenu
  );
  const canUsePos = readBoolFlag(
    [
      plan.can_use_pos,
      ent.can_use_pos,
      ent.pos_counter,
      feat.can_use_pos,
      feat.pos_counter,
    ],
    false
  );
  const pndDispatch = readBoolFlag(
    [
      ent.pnd_dispatch,
      feat.pick_n_drop_dispatch,
      feat.pick_n_drop_merchant_dispatch,
    ],
    false
  );

  // Vehicles & Fleet (dedicated first-class vertical, cleanly separated from Bookings)
  const rawEntVehicles = asRecord(ent.vehicles);
  const rawEntBookingModules = asRecord(entBookings.modules);
  const legacyFleetMod = asRecord(rawEntBookingModules.fleet_routes);
  const rawMaxVehicleListings = parseQuotaFromSources(
    [
      ent.max_vehicle_listings,
      lim.max_vehicle_listings,
      lim.max_vehicles,
      rawEntVehicles.limit,
    ],
    0
  );
  const hasExplicitBookingModules = BOOKING_SUB_MODULE_KEYS.some((k) => {
    const entry = rawEntBookingModules[k];
    return Boolean(entry && typeof entry === 'object' && !Array.isArray(entry));
  });
  const hasAnyGranularBookingFlag = BOOKING_SUB_MODULE_KEYS.some((k) => {
    const meta = BOOKING_SUB_MODULE_META[k];
    const hasFeatureFlag =
      k === 'hotel_rooms'
        ? feat[meta.featureKey] === true
        : typeof feat[meta.featureKey] === 'boolean';
    return hasFeatureFlag || lim[meta.limitKey] !== undefined;
  });

  const rawCanAcceptBookings = readBoolFlag(
    isAddon
      ? [ent.bookings, feat.booking_slots, feat.table_bookings]
      : [plan.can_accept_bookings, ent.bookings, feat.booking_slots, feat.table_bookings],
    false
  );
  const rawHotelMultiRoom = readBoolFlag(
    [feat.hotel_multi_room, ent.hotel_stays],
    false
  );
  const rawMaxBookableResources = parseQuotaFromSources(
    [
      entBookings.limit,
      lim.max_bookable_resources,
      lim.max_booking_resources,
      isAddon ? undefined : plan.max_bookable_resources,
    ],
    fallbackBookable
  );
  const rawCanUseSeatBuilder = readBoolFlag(
    [plan.can_use_seat_builder, feat.seat_builder],
    Boolean(legacyFleetMod.enabled || feat.booking_fleet_routes === true)
  );

  const legacyFleetQuota = parseQuotaFromSources(
    [legacyFleetMod.limit, lim.max_fleet_routes],
    0
  );
  const slugLower = `${slug} ${title}`.toLowerCase();
  const hasLegacyFleetSignals = Boolean(
    legacyFleetMod.enabled ||
      feat.booking_fleet_routes === true ||
      lim.max_fleet_routes !== undefined ||
      rawEntVehicles.enabled === true ||
      feat.vehicle_fleet_listings === true ||
      ent.vehicle_fleet_listings === true ||
      rawRootKeys.includes('vehicles') ||
      rawTargetVerticals.includes('vehicles') ||
      applicableRootKeys.includes('vehicle_fleet') ||
      (!isDefaultFree && (slugLower.includes('vehicle') || slugLower.includes('fleet')))
  );
  const maxVehicleListings: PlanQuotaField = isPositiveQuota(rawMaxVehicleListings)
    ? rawMaxVehicleListings
    : hasLegacyFleetSignals && isPositiveQuota(legacyFleetQuota)
      ? legacyFleetQuota
      : !isAddon && hasLegacyFleetSignals && isPositiveQuota(rawMaxBookableResources)
        ? rawMaxBookableResources
        : rawMaxVehicleListings;
  const vehicleFleetListings = readBoolFlag(
    [
      feat.vehicle_fleet_listings,
      ent.vehicle_fleet_listings,
      rawEntVehicles.enabled,
    ],
    Boolean(hasLegacyFleetSignals || isPositiveQuota(maxVehicleListings))
  );

  // Hydrate the 5 granular booking sub-modules (explicit JSONB first, smart legacy fallback otherwise)
  const hydratedBookingModules = createEmptyBookingModules();
  let hydratedAnyExplicitBookingModule = false;
  if (hasExplicitBookingModules || hasAnyGranularBookingFlag) {
    for (const k of BOOKING_SUB_MODULE_KEYS) {
      const meta = BOOKING_SUB_MODULE_META[k];
      const modObj = asRecord(rawEntBookingModules[k]);
      const limRaw = modObj.limit !== undefined ? modObj.limit : lim[meta.limitKey];
      const hasExplicitLimit = limRaw !== undefined && limRaw !== '';
      const parsedQuota = hasExplicitLimit
        ? parseQuotaFromSources([limRaw], isAddon ? 0 : meta.defaultOnLimit)
        : !isAddon && isPositiveQuota(rawMaxBookableResources)
          ? { ...rawMaxBookableResources }
          : parseQuotaFromSources([], isAddon ? 0 : meta.defaultOnLimit);
      const explicitEnabled =
        typeof modObj.enabled === 'boolean'
          ? modObj.enabled
          : typeof feat[meta.featureKey] === 'boolean'
            ? (feat[meta.featureKey] as boolean)
            : hasExplicitLimit
              ? parsedQuota.unlimited || parsedQuota.value > 0
              : false;
      const moduleEnabled = isAddon
        ? Boolean(explicitEnabled || (hasExplicitLimit && (parsedQuota.unlimited || parsedQuota.value > 0)))
        : Boolean(explicitEnabled);
      if (moduleEnabled) {
        hydratedAnyExplicitBookingModule = true;
      }
      hydratedBookingModules[k] = moduleEnabled
        ? { enabled: true, quota: parsedQuota }
        : { enabled: false, quota: { value: 0, unlimited: false } };
    }
  }
  if (
    !hydratedAnyExplicitBookingModule &&
    !hasExplicitBookingModules &&
    (rawCanAcceptBookings || (isAddon && isPositiveQuota(rawMaxBookableResources)))
  ) {
    // Smart Legacy Hydration: infer sub-modules from plan vertical/slug/flags
    // without wiping existing quotas or turning on unrelated modules.
    const legacyQuota: PlanQuotaField = isPositiveQuota(rawMaxBookableResources)
      ? { ...rawMaxBookableResources }
      : { value: Math.max(1, fallbackBookable || 2), unlimited: false };
    const slugHints = `${slug} ${title} ${String(plan.plan_scope || '')}`.toLowerCase();
    const isFleetOnlyPlan =
      /\b(bus|fleet|vehicle|transport|taxi|sumo|travel|charter)\b/.test(slugHints) &&
      !applicableRootKeys.includes('booking_venue') &&
      !applicableRootKeys.includes('*');
    const isStudyPlan = /\b(study|library|desk|cowork|reading)\b/.test(slugHints);
    const isEventPlan = /\b(event|concert|festival|ticket)\b/.test(slugHints);
    const isHotelOnlyPlan =
      (applicableRootKeys.length === 1 && applicableRootKeys[0] === 'hotel_stay') ||
      (/\b(stay|hotel|homestay|lodge|resort|guesthouse)\b/.test(slugHints) &&
        !applicableRootKeys.includes('booking_venue'));
    const isTurfVenuePlan =
      (applicableRootKeys.includes('booking_venue') && !isFleetOnlyPlan && !isHotelOnlyPlan) ||
      /\b(turf|court|sport|venue|hall|booking)\b/.test(slugHints);

    if (isFleetOnlyPlan) {
      // Dedicated vehicle/fleet plans manage fleet via vehicle_fleet_listings, not venue bookings
    } else if (isStudyPlan) {
      hydratedBookingModules.study_desks = { enabled: true, quota: { ...legacyQuota } };
    } else if (isEventPlan) {
      hydratedBookingModules.ticketed_events = { enabled: true, quota: { ...legacyQuota } };
    } else if (isHotelOnlyPlan) {
      hydratedBookingModules.hotel_rooms = { enabled: true, quota: { ...legacyQuota } };
    } else if (isTurfVenuePlan) {
      hydratedBookingModules.turfs_courts = { enabled: true, quota: { ...legacyQuota } };
      hydratedBookingModules.halls_venues = { enabled: true, quota: { ...legacyQuota } };
      if (rawHotelMultiRoom) {
        hydratedBookingModules.hotel_rooms = { enabled: true, quota: { ...legacyQuota } };
      }
    } else {
      if (rawHotelMultiRoom) {
        hydratedBookingModules.hotel_rooms = { enabled: true, quota: { ...legacyQuota } };
      }
      if (
        !rawHotelMultiRoom ||
        applicableRootKeys.includes('*')
      ) {
        hydratedBookingModules.turfs_courts = { enabled: true, quota: { ...legacyQuota } };
        hydratedBookingModules.halls_venues = { enabled: true, quota: { ...legacyQuota } };
      }
    }
  }

  const bookingParentAllowed = isAddon
    ? true
    : hasExplicitBookingModules
      ? BOOKING_SUB_MODULE_KEYS.some((k) => hydratedBookingModules[k].enabled)
      : rawCanAcceptBookings &&
        BOOKING_SUB_MODULE_KEYS.some((k) => hydratedBookingModules[k].enabled);
  const derivedBookings = deriveBookingAggregatesFromModules(
    bookingParentAllowed,
    hydratedBookingModules,
    isAddon
  );
  const canAcceptBookings = isAddon
    ? Boolean(rawCanAcceptBookings || derivedBookings.can_accept_bookings)
    : derivedBookings.can_accept_bookings;
  const hotelMultiRoom = isAddon
    ? Boolean(rawHotelMultiRoom || derivedBookings.hotel_multi_room)
    : derivedBookings.hotel_multi_room;
  const canUseSeatBuilder = isAddon
    ? Boolean(rawCanUseSeatBuilder || derivedBookings.can_use_seat_builder)
    : Boolean(
        derivedBookings.can_use_seat_builder ||
          (vehicleFleetListings && rawCanUseSeatBuilder)
      );
  const maxBookableResources = isAddon
    ? isPositiveQuota(derivedBookings.max_bookable_resources)
      ? derivedBookings.max_bookable_resources
      : rawMaxBookableResources
    : derivedBookings.max_bookable_resources;
  const bookingModules = derivedBookings.modules;
  const printOrder = readBoolFlag(
    [ent.print_order, feat.print_online_orders, ent.print_ordering],
    false
  );
  const printCustomDigital = readBoolFlag(
    [feat.print_custom_digital, ent.custom_digital_quotes],
    printOrder
  );
  const counterQrPosters = readBoolFlag(
    [feat.counter_qr_posters],
    !isAddon && !isDefaultFree
  );
  // Unified automatic capability derivations (always in sync with parent modules)
  const hasRealEstateSlots = isPositiveQuota(maxRealEstateListings);
  const inventorySkuScan = isAddon
    ? Boolean(shopBasketCheckout || isPositiveQuota(maxMarketplaceItems))
    : Boolean(shopBasketCheckout);
  const posBarcodeBilling = Boolean(canUsePos);
  const qrCheckinGate = Boolean(
    canAcceptBookings ||
      (isAddon && isPositiveQuota(maxBookableResources)) ||
      shopBasketCheckout ||
      (isAddon && isPositiveQuota(maxMarketplaceItems)) ||
      restaurantMenuOrdering ||
      (isAddon && isPositiveQuota(maxMenuItems)) ||
      printOrder ||
      hasRealEstateSlots ||
      vehicleFleetListings ||
      isPositiveQuota(maxVehicleListings)
  );

  // Growth, Staff & Trust
  const maxStaff = parseQuotaFromSources(
    [entStaffing.max_staff, entStaffing.limit, lim.max_staff_members],
    fallbackStaff
  );
  const staffingEnabled = readBoolFlag(
    [ent.staffing, feat.staff_delegation],
    maxStaff.unlimited || maxStaff.value > 0
  );

  const monthlyBulletinPosts = parseQuotaFromSources(
    [
      entBulletins.monthly_limit,
      entBulletins.limit,
      lim.max_monthly_bulletins,
      isAddon
        ? undefined
        : (plan.monthly_bulletin_posts ?? plan.max_monthly_posts),
    ],
    fallbackBulletin
  );
  const maxActiveBulletins = parseQuotaFromSources(
    [
      isAddon ? undefined : plan.max_active_bulletins,
      lim.max_active_bulletins,
      entBulletins.limit,
      lim.max_monthly_bulletins,
    ],
    monthlyBulletinPosts.value,
    monthlyBulletinPosts.unlimited
  );
  const canPostBulletin = readBoolFlag(
    isAddon
      ? [ent.bulletins, feat.bulletin_posting]
      : [plan.can_post_bulletin, ent.bulletins, feat.bulletin_posting],
    !isAddon && (monthlyBulletinPosts.unlimited || monthlyBulletinPosts.value > 0)
  );
  const maxImagesPerPost = Math.max(
    0,
    Math.min(
      10,
      Math.floor(
        Number(
          entBulletins.max_images ??
            plan.max_images_per_post ??
            (isAddon ? 0 : 3)
        )
      )
    )
  );
  const allowYoutube = readBoolFlag(
    [entBulletins.allow_youtube, plan.allow_youtube],
    false
  );

  const activeBoostSlots = parseQuotaFromSources(
    [
      entBoost.monthly_limit,
      entBoost.limit,
      lim.active_boost_slots,
      lim.max_featured_requests_per_month,
    ],
    0
  );
  const featuredBoostEnabled = readBoolFlag(
    [
      ent.featured_boost,
      feat.featured_boost,
      feat.featured_map_pin,
      feat.featured_slot_requests,
    ],
    activeBoostSlots.unlimited || activeBoostSlots.value > 0
  );

  const autoVerifyListings = readBoolFlag(
    [ent.auto_verify_listings, feat.auto_verify_listings],
    false
  );
  const autoVerifyBulletins = readBoolFlag(
    [ent.auto_verify_bulletins, feat.auto_verify_bulletins],
    false
  );

  return {
    id,
    title,
    slug,
    tagline,
    info,
    highlights: rawHighlights,
    is_default_free: isDefaultFree,
    is_addon: isAddon,
    addon_type: normalizeAddonType(plan.addon_type),
    is_custom_plan:
      targetScope === 'selected_users' || Boolean(plan.is_custom_plan),
    plan_scope: String(
      plan.plan_scope || (isAddon ? 'addon_pack' : 'merchant_all_in_one')
    ),
    is_active: isDefaultFree ? true : plan.is_active !== false,
    is_archived: isDefaultFree ? false : Boolean(plan.is_archived),
    is_public_comparison:
      targetScope === 'selected_users'
        ? false
        : plan.is_public_comparison !== false,
    is_featured:
      targetScope === 'selected_users' ? false : Boolean(plan.is_featured),
    is_popular: Boolean(plan.is_popular ?? planMeta.is_popular ?? false),
    sort_order: isDefaultFree
      ? 0
      : Number(plan.sort_order ?? plan.display_order ?? 10),

    addon_duration_mode: addonDurationMode,
    addon_applies_to: addonAppliesTo,
    max_stack_qty: maxStackQty,
    eligible_base_scope: eligibleBaseScope,
    eligible_base_plan_ids: eligibleBasePlanIds,
    prorate_coterm: prorateCoterm,
    inherit_base_audience: inheritBaseAudience,

    applicable_roles: applicableRoles,
    applicable_root_keys: applicableRootKeys,
    applicable_category_ids: applicableCategoryIds,
    applicable_categories:
      applicableCategories.length > 0 ? applicableCategories : ['*'],
    applicable_subcategories:
      applicableSubcategories.length > 0 ? applicableSubcategories : ['*'],
    target_scope: targetScope,
    target_user_ids: targetUserIds,

    prices: normalizedPrices,
    trial_days:
      isDefaultFree || isAddon ? 0 : Math.max(0, Number(plan.trial_days ?? 0)),
    auto_trial_on_approval:
      !isDefaultFree && !isAddon && Boolean(plan.auto_trial_on_approval),
    grace_period_days: Math.max(
      0,
      Number(plan.grace_period_days ?? planMeta.grace_period_days ?? 3)
    ),

    max_listings: maxListings,
    max_real_estate_listings: maxRealEstateListings,
    real_estate_poly: isAddon
      ? realEstatePoly
      : Boolean(hasRealEstateSlots && realEstatePoly),
    vehicle_fleet_listings: vehicleFleetListings,
    max_vehicle_listings:
      !isAddon && !vehicleFleetListings
        ? { value: 0, unlimited: false }
        : maxVehicleListings,
    max_gallery_photos: maxGalleryPhotos,
    max_360_views: max360Views,
    allow_listing_youtube: allowListingYoutube,
    allow_product_youtube: allowProductYoutube,
    max_youtube_videos_per_listing:
      !isAddon && !allowListingYoutube
        ? { value: 0, unlimited: false }
        : maxYoutubeVideosPerListing,

    online_payment: onlinePayment,
    shop_basket_checkout: shopBasketCheckout,
    max_marketplace_items:
      !isAddon && !shopBasketCheckout
        ? { value: 0, unlimited: false }
        : maxMarketplaceItems,
    restaurant_menu_ordering: restaurantMenuOrdering,
    restaurant_table_booking: isAddon
      ? restaurantTableBooking
      : Boolean(restaurantMenuOrdering && restaurantTableBooking),
    max_menu_items:
      !isAddon && !restaurantMenuOrdering
        ? { value: 0, unlimited: false }
        : maxMenuItems,
    can_use_pos: canUsePos,
    pnd_dispatch: pndDispatch,

    can_accept_bookings: canAcceptBookings,
    hotel_multi_room: isAddon
      ? hotelMultiRoom
      : Boolean(canAcceptBookings && hotelMultiRoom),
    max_bookable_resources:
      !isAddon && !canAcceptBookings
        ? { value: 0, unlimited: false }
        : maxBookableResources,
    can_use_seat_builder: canUseSeatBuilder,
    booking_modules: bookingModules,
    print_order: printOrder,
    print_custom_digital: isAddon
      ? printCustomDigital
      : Boolean(printOrder && printCustomDigital),
    counter_qr_posters: counterQrPosters,
    inventory_sku_scan: inventorySkuScan,
    pos_barcode_billing: posBarcodeBilling,
    qr_checkin_gate: qrCheckinGate,

    staffing_enabled: staffingEnabled,
    max_staff: maxStaff,
    can_post_bulletin: canPostBulletin,
    monthly_bulletin_posts: monthlyBulletinPosts,
    max_active_bulletins: maxActiveBulletins,
    max_images_per_post: maxImagesPerPost,
    allow_youtube: allowYoutube,
    featured_boost_enabled: featuredBoostEnabled,
    active_boost_slots: activeBoostSlots,
    auto_verify_listings: autoVerifyListings,
    auto_verify_bulletins: autoVerifyBulletins,
  };
}

function quotaToEnt(q: PlanQuotaField): number | null {
  return q.unlimited ? null : Math.max(0, Math.floor(q.value || 0));
}

function quotaToLimit(q: PlanQuotaField): number {
  return q.unlimited ? -1 : Math.max(0, Math.floor(q.value || 0));
}

function quotaToNonNegativeColumn(
  q: PlanQuotaField,
  unlimitedProxy = 999
): number {
  return q.unlimited ? unlimitedProxy : Math.max(0, Math.floor(q.value || 0));
}

function isPositiveQuota(q: PlanQuotaField): boolean {
  return q.unlimited || q.value > 0;
}

/**
 * Serializes `PlanFormState` into atomic `{ planPayload, priceRows }`
 * keeping all top-level columns + v40-C1 add-on rules + `entitlements` +
 * `features` + `limits` synchronized in lockstep.
 */
export function serializePlanFormState(
  state: PlanFormState,
  eligibleBasePlans?: PlanFormState[]
): SerializedPlanBundle {
  const cleanTitle = state.title.trim() || 'Subscription Plan';
  const cleanSlug = slugifyPlanTitle(state.slug || cleanTitle);
  const cleanTagline = state.tagline.trim();
  const cleanInfo = state.info.trim() || cleanTagline;
  const cleanHighlights = state.highlights
    .map((h) => h.trim())
    .filter(Boolean);

  const isDefaultFree = Boolean(state.is_default_free);
  const isAddon = !isDefaultFree && Boolean(state.is_addon);
  const targetScope: 'public' | 'selected_users' =
    !isDefaultFree && state.target_scope === 'selected_users'
      ? 'selected_users'
      : 'public';

  const isPrivate = targetScope === 'selected_users';
  const isPublicComparison = isPrivate
    ? false
    : Boolean(state.is_public_comparison);
  const isFeatured =
    isPrivate || !isPublicComparison ? false : Boolean(state.is_featured);
  const isCustomPlan = isPrivate ? true : Boolean(state.is_custom_plan);
  const planScope = isAddon
    ? 'addon_pack'
    : isPrivate
      ? 'custom_plan'
      : state.plan_scope && state.plan_scope !== 'addon_pack'
        ? state.plan_scope
        : 'merchant_all_in_one';

  const sortOrder = isDefaultFree
    ? 0
    : Math.max(0, Math.floor(Number(state.sort_order) || 0));

  // v40-C1 Add-on & Co-Term metadata
  const addonDurationMode: AddonDurationMode = isAddon
    ? normalizeAddonDurationMode(state.addon_duration_mode)
    : 'co_term_with_base';
  const addonAppliesTo: AddonAppliesTo = isAddon
    ? normalizeAddonAppliesTo(state.addon_applies_to)
    : 'account';
  const maxStackQty = isAddon
    ? Math.max(1, Math.min(50, Math.floor(Number(state.max_stack_qty) || 1)))
    : 1;
  const eligibleBaseScope: EligibleBaseScope = isAddon
    ? normalizeEligibleBaseScope(state.eligible_base_scope)
    : 'any_including_free';
  const eligibleBasePlanIds =
    isAddon && eligibleBaseScope === 'specific_plans'
      ? Array.from(new Set(state.eligible_base_plan_ids.filter(Boolean)))
      : [];
  const prorateCoterm = isAddon ? Boolean(state.prorate_coterm) : true;

  // Normalize price rows & locate default active slab
  const rawPrices =
    state.prices.length > 0
      ? state.prices
      : [
          {
            localKey: 'default-0',
            duration_label: isDefaultFree ? 'Free Forever' : 'Monthly',
            duration_days: 30,
            price_inr: 0,
            compare_at_inr: null,
            is_default: true,
            is_active: true,
            sort_order: 10,
          },
        ];

  const defaultActiveRow =
    rawPrices.find((p) => p.is_default && p.is_active) ||
    rawPrices.find((p) => p.is_default) ||
    rawPrices.find((p) => p.is_active) ||
    rawPrices[0];

  const priceRows: SerializedPlanPriceRow[] = isDefaultFree
    ? [
        {
          id: rawPrices[0]?.id,
          duration_label: 'Free Forever',
          duration_days: 30,
          price_inr: 0,
          compare_at_inr: null,
          is_default: true,
          is_active: true,
          sort_order: 10,
        },
      ]
    : rawPrices.map((row, idx) => {
          const days = Math.max(1, Math.floor(Number(row.duration_days) || 30));
          const priceInr = Math.max(0, Math.round(Number(row.price_inr) || 0));
          const compareAt =
            row.compare_at_inr !== null &&
            Number.isFinite(Number(row.compare_at_inr)) &&
            Number(row.compare_at_inr) > 0
              ? Math.round(Number(row.compare_at_inr))
              : null;
          return {
            ...(row.id ? { id: row.id } : {}),
            duration_label:
              row.duration_label.trim() || inferDurationLabel(days),
            duration_days: days,
            price_inr: priceInr,
            compare_at_inr: compareAt,
            is_default: row.localKey === defaultActiveRow.localKey,
            is_active: row.is_active !== false,
            sort_order: (idx + 1) * 10,
          };
        });

  const primaryPrice = priceRows.find((r) => r.is_default) || priceRows[0];
  const primaryPriceInr = isDefaultFree ? 0 : primaryPrice.price_inr;
  const primaryCompareAt = isDefaultFree ? null : primaryPrice.compare_at_inr;
  const primaryDurationDays = isDefaultFree ? 30 : primaryPrice.duration_days;
  const primaryBillingCycle = isDefaultFree
    ? 'monthly'
    : inferBillingCycle(primaryDurationDays, primaryPrice.duration_label);

  // Audience & Scope Sync (auto-derived from eligible base plans when inherit_base_audience is active)
  const inheritBaseAudience = isAddon ? Boolean(state.inherit_base_audience) : false;
  const derivedInherited =
    isAddon && inheritBaseAudience
      ? deriveInheritedAddonAudience(
          eligibleBaseScope,
          eligibleBasePlanIds,
          eligibleBasePlans ?? []
        )
      : null;

  const effectiveTargetScope: 'public' | 'selected_users' = derivedInherited
    ? derivedInherited.target_scope
    : targetScope;
  const effectiveTargetUserIds = derivedInherited
    ? derivedInherited.target_user_ids
    : isPrivate
      ? Array.from(new Set(state.target_user_ids))
      : [];
  const effectiveIsPrivate = effectiveTargetScope === 'selected_users';
  const effectiveIsPublicComparison = effectiveIsPrivate
    ? false
    : isPublicComparison;
  const effectiveIsFeatured =
    effectiveIsPrivate || !effectiveIsPublicComparison ? false : isFeatured;
  const effectiveIsCustomPlan = effectiveIsPrivate ? true : isCustomPlan;
  const effectivePlanScope = isAddon
    ? 'addon_pack'
    : effectiveIsPrivate
      ? 'custom_plan'
      : planScope;

  const rawRolesSource = derivedInherited
    ? derivedInherited.applicable_roles
    : state.applicable_roles;
  const rawRootsSource = derivedInherited
    ? derivedInherited.applicable_root_keys
    : state.applicable_root_keys;
  const rawCatIdsSource = derivedInherited
    ? derivedInherited.applicable_category_ids
    : state.applicable_category_ids;
  const rawCatsSource = derivedInherited
    ? derivedInherited.applicable_categories
    : state.applicable_categories;
  const rawSubsSource = derivedInherited
    ? derivedInherited.applicable_subcategories
    : state.applicable_subcategories;

  const applicableRoles = normalizeSubscribablePlanRoles(rawRolesSource, true);
  const isAllVerticals =
    rawRootsSource.length === 0 || rawRootsSource.includes('*');
  const applicableRootKeys = isAllVerticals
    ? ['*']
    : Array.from(new Set(rawRootsSource));
  const targetVerticals = isAllVerticals
    ? [...ALL_VERTICAL_KEYS]
    : applicableRootKeys.filter((k) => VALID_VERTICAL_KEY_SET.has(k));
  const applicableCategoryIds = Array.from(new Set(rawCatIdsSource));
  const applicableCategories =
    rawCatsSource.length > 0
      ? Array.from(new Set(rawCatsSource))
      : isAllVerticals
        ? ['*']
        : applicableRootKeys;
  const applicableSubcategories =
    rawSubsSource.length > 0 ? Array.from(new Set(rawSubsSource)) : ['*'];

  const trialDays =
    isDefaultFree || isAddon
      ? 0
      : Math.min(365, Math.max(0, Math.floor(Number(state.trial_days) || 0)));
  const autoTrialOnApproval =
    !isDefaultFree &&
    !isAddon &&
    trialDays > 0 &&
    Boolean(state.auto_trial_on_approval);
  const gracePeriodDays = isDefaultFree
    ? 0
    : Math.min(90, Math.max(0, Math.floor(Number(state.grace_period_days) || 0)));

  // Capabilities & Quotas 3-Way Sync
  let entitlements: Record<string, unknown>;
  let features: Record<string, boolean>;
  let limits: Record<string, number>;

  if (isAddon) {
    // ADD-ON DELTA MODE: Only serialize enabled features & positive/unlimited slot increments
    // Never write zeros or false for unrelated capabilities so base plan caps are never overwritten
    entitlements = {
      _addon_meta: {
        inherit_base_audience: inheritBaseAudience,
      },
    };
    features = {};
    limits = {};

    if (isPositiveQuota(state.max_listings)) {
      entitlements.max_listings = quotaToEnt(state.max_listings);
      limits.max_listings = quotaToLimit(state.max_listings);
      limits.max_active_listings = quotaToLimit(state.max_listings);
    }
    if (isPositiveQuota(state.max_real_estate_listings)) {
      entitlements.max_real_estate_listings = quotaToEnt(
        state.max_real_estate_listings
      );
      limits.max_real_estate_listings = quotaToLimit(
        state.max_real_estate_listings
      );
    }
    if (state.real_estate_poly) {
      entitlements.real_estate_poly = { enabled: true, limit: null };
      features.real_estate_polygon = true;
      features.real_estate_polygon_overlay = true;
    }
    if (
      state.vehicle_fleet_listings ||
      isPositiveQuota(state.max_vehicle_listings)
    ) {
      entitlements.vehicle_fleet_listings = true;
      features.vehicle_fleet_listings = true;
    }
    if (isPositiveQuota(state.max_vehicle_listings)) {
      entitlements.max_vehicle_listings = quotaToEnt(state.max_vehicle_listings);
      limits.max_vehicle_listings = quotaToLimit(state.max_vehicle_listings);
    }
    if (isPositiveQuota(state.max_gallery_photos)) {
      entitlements.max_gallery_photos = quotaToEnt(state.max_gallery_photos);
      limits.max_media_per_listing = quotaToLimit(state.max_gallery_photos);
      limits.max_gallery_photos = quotaToLimit(state.max_gallery_photos);
    }
    if (isPositiveQuota(state.max_360_views)) {
      const cap = quotaToEnt(state.max_360_views);
      entitlements.max_360_views = cap;
      entitlements.panorama_360 = {
        enabled: true,
        limit: cap,
        max_per_listing: cap,
      };
      features.panorama_360 = true;
      features.panorama_360_showcase = true;
      limits.max_360_views = quotaToLimit(state.max_360_views);
      limits.max_360_panoramas = quotaToLimit(state.max_360_views);
    }
    if (
      state.allow_listing_youtube ||
      isPositiveQuota(state.max_youtube_videos_per_listing)
    ) {
      const ytCap = isPositiveQuota(state.max_youtube_videos_per_listing)
        ? quotaToEnt(state.max_youtube_videos_per_listing)
        : null;
      const ytProd = Boolean(state.allow_product_youtube);
      entitlements.allow_listing_youtube = true;
      entitlements.allow_product_youtube = ytProd;
      if (isPositiveQuota(state.max_youtube_videos_per_listing)) {
        entitlements.max_youtube_videos_per_listing = ytCap;
        limits.max_youtube_videos_per_listing = quotaToLimit(
          state.max_youtube_videos_per_listing
        );
      }
      entitlements.youtube_embeds = {
        enabled: true,
        max_per_listing: ytCap,
        allow_on_products: ytProd,
      };
      features.listing_youtube_embeds = true;
      if (ytProd) {
        features.product_youtube_embeds = true;
      }
    }

    if (state.online_payment) {
      entitlements.online_payment = { enabled: true, limit: null };
      features.online_payment = true;
      features.online_payments = true;
    }
    const addonGrantsShop =
      Boolean(state.shop_basket_checkout) ||
      isPositiveQuota(state.max_marketplace_items);
    if (state.shop_basket_checkout) {
      features.shop_basket_checkout = true;
    }
    if (isPositiveQuota(state.max_marketplace_items)) {
      entitlements.max_marketplace_items = quotaToEnt(
        state.max_marketplace_items
      );
      limits.max_marketplace_items = quotaToLimit(state.max_marketplace_items);
      limits.max_catalogue_items = quotaToLimit(state.max_marketplace_items);
    }
    if (addonGrantsShop) {
      entitlements.inventory_sku_scan = true;
      features.inventory_sku_scan = true;
    }
    if (state.restaurant_menu_ordering) {
      features.restaurant_menu_ordering = true;
    }
    if (state.restaurant_table_booking) {
      features.restaurant_table_booking = true;
    }
    if (isPositiveQuota(state.max_menu_items)) {
      entitlements.max_menu_items = quotaToEnt(state.max_menu_items);
      limits.max_menu_items = quotaToLimit(state.max_menu_items);
    }
    if (state.can_use_pos) {
      entitlements.can_use_pos = true;
      entitlements.pos_counter = { enabled: true };
      entitlements.pos_barcode_billing = true;
      features.pos_counter = true;
      features.can_use_pos = true;
      features.pos_barcode_billing = true;
    }
    if (state.pnd_dispatch) {
      entitlements.pnd_dispatch = { enabled: true, limit: null };
      features.pick_n_drop_dispatch = true;
      features.pick_n_drop_merchant_dispatch = true;
    }

    const addonDerivedBookings = deriveBookingAggregatesFromModules(
      true,
      state.booking_modules,
      true
    );
    const addonEffectiveBookQuota = isPositiveQuota(
      addonDerivedBookings.max_bookable_resources
    )
      ? addonDerivedBookings.max_bookable_resources
      : state.max_bookable_resources;
    const addonGrantsBookings =
      Boolean(state.can_accept_bookings) ||
      addonDerivedBookings.can_accept_bookings ||
      isPositiveQuota(addonEffectiveBookQuota);
    if (addonGrantsBookings) {
      const bCap = isPositiveQuota(addonEffectiveBookQuota)
        ? quotaToEnt(addonEffectiveBookQuota)
        : null;
      const serializedAddonModules: Partial<
        Record<BookingSubModuleKey, BookingSubModuleConfig>
      > = {};
      for (const k of BOOKING_SUB_MODULE_KEYS) {
        const mod = addonDerivedBookings.modules[k];
        if (!mod.enabled && !isPositiveQuota(mod.quota)) continue;
        const meta = BOOKING_SUB_MODULE_META[k];
        serializedAddonModules[k] = {
          enabled: true,
          limit: isPositiveQuota(mod.quota) ? quotaToEnt(mod.quota) : null,
        };
        features[meta.featureKey] = true;
        if (isPositiveQuota(mod.quota)) {
          limits[meta.limitKey] = quotaToLimit(mod.quota);
        }
      }
      entitlements.bookings = {
        enabled: true,
        limit: bCap,
        ...(Object.keys(serializedAddonModules).length > 0
          ? { modules: serializedAddonModules }
          : {}),
      };
      features.booking_slots = true;
      features.table_bookings = true;
    }
    if (isPositiveQuota(addonEffectiveBookQuota)) {
      limits.max_bookable_resources = quotaToLimit(addonEffectiveBookQuota);
      limits.max_booking_resources = quotaToLimit(addonEffectiveBookQuota);
    }
    if (state.hotel_multi_room || addonDerivedBookings.hotel_multi_room) {
      features.hotel_multi_room = true;
    }
    if (state.can_use_seat_builder || addonDerivedBookings.can_use_seat_builder) {
      features.seat_builder = true;
    }
    if (state.print_order) {
      entitlements.print_order = { enabled: true, limit: null };
      features.print_online_orders = true;
    }
    if (state.print_custom_digital) {
      features.print_custom_digital = true;
    }
    if (state.counter_qr_posters) {
      features.counter_qr_posters = true;
    }
    const addonGrantsQrCheckin = Boolean(
      addonGrantsBookings ||
        addonGrantsShop ||
        state.restaurant_menu_ordering ||
        isPositiveQuota(state.max_menu_items) ||
        state.print_order ||
        isPositiveQuota(state.max_real_estate_listings) ||
        state.vehicle_fleet_listings ||
        isPositiveQuota(state.max_vehicle_listings)
    );
    if (addonGrantsQrCheckin) {
      entitlements.qr_checkin_gate = true;
      features.qr_checkin_gate = true;
    }

    if (state.staffing_enabled || isPositiveQuota(state.max_staff)) {
      const sCap = isPositiveQuota(state.max_staff)
        ? quotaToEnt(state.max_staff)
        : null;
      entitlements.staffing = {
        enabled: true,
        limit: sCap,
        max_staff: sCap,
      };
      features.staff_delegation = true;
      if (isPositiveQuota(state.max_staff)) {
        limits.max_staff_members = quotaToLimit(state.max_staff);
      }
    }
    if (state.can_post_bulletin || isPositiveQuota(state.monthly_bulletin_posts)) {
      const bulCap = isPositiveQuota(state.monthly_bulletin_posts)
        ? quotaToEnt(state.monthly_bulletin_posts)
        : null;
      entitlements.bulletins = {
        enabled: true,
        limit: bulCap,
        monthly_limit: bulCap,
        max_images: Math.max(0, state.max_images_per_post),
        allow_youtube: Boolean(state.allow_youtube),
      };
      features.bulletin_posting = true;
      if (isPositiveQuota(state.monthly_bulletin_posts)) {
        limits.max_monthly_bulletins = quotaToLimit(
          state.monthly_bulletin_posts
        );
        limits.max_active_bulletins = quotaToLimit(
          state.monthly_bulletin_posts
        );
      }
    }
    if (state.featured_boost_enabled || isPositiveQuota(state.active_boost_slots)) {
      const boostCap = isPositiveQuota(state.active_boost_slots)
        ? quotaToEnt(state.active_boost_slots)
        : null;
      entitlements.featured_boost = {
        enabled: true,
        limit: boostCap,
        monthly_limit: boostCap,
      };
      features.featured_boost = true;
      features.featured_map_pin = true;
      features.featured_slot_requests = true;
      if (isPositiveQuota(state.active_boost_slots)) {
        limits.active_boost_slots = quotaToLimit(state.active_boost_slots);
        limits.max_featured_requests_per_month = quotaToLimit(
          state.active_boost_slots
        );
      }
    }
    if (state.auto_verify_listings) {
      entitlements.auto_verify_listings = true;
      features.auto_verify_listings = true;
    }
    if (state.auto_verify_bulletins) {
      entitlements.auto_verify_bulletins = true;
      features.auto_verify_bulletins = true;
    }
  } else {
    // BASE PLAN MODE: Write complete canonical 3-way entitlements, features & limits
    // Enforce unified automatic derivations & strict Parent-Off zeroing so zero conflicting states can be saved.
    const posEnabled = Boolean(state.can_use_pos);
    const derivedPosBarcode = posEnabled;

    const shopEnabled = Boolean(state.shop_basket_checkout);
    const derivedInventorySku = shopEnabled;
    const shopEntQuota = shopEnabled ? quotaToEnt(state.max_marketplace_items) : 0;
    const shopLimQuota = shopEnabled ? quotaToLimit(state.max_marketplace_items) : 0;

    const restaurantEnabled = Boolean(state.restaurant_menu_ordering);
    const menuEntQuota = restaurantEnabled ? quotaToEnt(state.max_menu_items) : 0;
    const menuLimQuota = restaurantEnabled ? quotaToLimit(state.max_menu_items) : 0;
    const tableBookingEnabled = Boolean(
      restaurantEnabled && state.restaurant_table_booking
    );

    const derivedBaseBookings = deriveBookingAggregatesFromModules(
      Boolean(state.can_accept_bookings),
      state.booking_modules,
      false
    );
    const bookingsEnabled = derivedBaseBookings.can_accept_bookings;
    const bookEntQuota = bookingsEnabled
      ? quotaToEnt(derivedBaseBookings.max_bookable_resources)
      : 0;
    const bookLimQuota = bookingsEnabled
      ? quotaToLimit(derivedBaseBookings.max_bookable_resources)
      : 0;
    const vehicleFleetEnabled = Boolean(
      state.vehicle_fleet_listings || isPositiveQuota(state.max_vehicle_listings)
    );
    const vehicleEntQuota = vehicleFleetEnabled
      ? quotaToEnt(state.max_vehicle_listings)
      : 0;
    const vehicleLimQuota = vehicleFleetEnabled
      ? quotaToLimit(state.max_vehicle_listings)
      : 0;

    const seatBuilderEnabled = Boolean(
      derivedBaseBookings.can_use_seat_builder ||
        (vehicleFleetEnabled && state.can_use_seat_builder)
    );
    const hotelMultiRoomEnabled = derivedBaseBookings.hotel_multi_room;

    const serializedBookingModules: Record<
      BookingSubModuleKey,
      BookingSubModuleConfig
    > = {
      turfs_courts: {
        enabled: derivedBaseBookings.modules.turfs_courts.enabled,
        limit: derivedBaseBookings.modules.turfs_courts.enabled
          ? quotaToEnt(derivedBaseBookings.modules.turfs_courts.quota)
          : 0,
      },
      halls_venues: {
        enabled: derivedBaseBookings.modules.halls_venues.enabled,
        limit: derivedBaseBookings.modules.halls_venues.enabled
          ? quotaToEnt(derivedBaseBookings.modules.halls_venues.quota)
          : 0,
      },
      study_desks: {
        enabled: derivedBaseBookings.modules.study_desks.enabled,
        limit: derivedBaseBookings.modules.study_desks.enabled
          ? quotaToEnt(derivedBaseBookings.modules.study_desks.quota)
          : 0,
      },
      hotel_rooms: {
        enabled: derivedBaseBookings.modules.hotel_rooms.enabled,
        limit: derivedBaseBookings.modules.hotel_rooms.enabled
          ? quotaToEnt(derivedBaseBookings.modules.hotel_rooms.quota)
          : 0,
      },
      ticketed_events: {
        enabled: derivedBaseBookings.modules.ticketed_events.enabled,
        limit: derivedBaseBookings.modules.ticketed_events.enabled
          ? quotaToEnt(derivedBaseBookings.modules.ticketed_events.quota)
          : 0,
      },
    };

    const printEnabled = Boolean(state.print_order);
    const printCustomDigitalEnabled = Boolean(
      printEnabled && state.print_custom_digital
    );

    const hasRealEstateSlots = isPositiveQuota(state.max_real_estate_listings);
    const realEstatePolyEnabled = Boolean(
      hasRealEstateSlots && state.real_estate_poly
    );

    const derivedQrCheckin = Boolean(
      bookingsEnabled ||
        shopEnabled ||
        restaurantEnabled ||
        printEnabled ||
        hasRealEstateSlots ||
        vehicleFleetEnabled
    );

    const staffEnabled = Boolean(state.staffing_enabled);
    const staffEntQuota = staffEnabled ? quotaToEnt(state.max_staff) : 0;
    const staffLimQuota = staffEnabled ? quotaToLimit(state.max_staff) : 0;

    const bulletinEnabled = Boolean(state.can_post_bulletin);
    const bulEntQuota = bulletinEnabled
      ? quotaToEnt(state.monthly_bulletin_posts)
      : 0;
    const bulLimQuota = bulletinEnabled
      ? quotaToLimit(state.monthly_bulletin_posts)
      : 0;
    const activeBulLimQuota = bulletinEnabled
      ? quotaToLimit(
          isPositiveQuota(state.max_active_bulletins)
            ? state.max_active_bulletins
            : state.monthly_bulletin_posts
        )
      : 0;
    const bulMaxImages = bulletinEnabled
      ? Math.max(0, Math.min(10, Math.floor(Number(state.max_images_per_post) || 0)))
      : 0;
    const bulAllowYoutube = Boolean(bulletinEnabled && state.allow_youtube);

    const panoEnabled = isPositiveQuota(state.max_360_views);
    const panoEntQuota = panoEnabled ? quotaToEnt(state.max_360_views) : 0;
    const panoLimQuota = panoEnabled ? quotaToLimit(state.max_360_views) : 0;

    const ytEnabled = Boolean(state.allow_listing_youtube);
    const ytProductEnabled = Boolean(ytEnabled && state.allow_product_youtube);
    const ytEntQuota = ytEnabled
      ? quotaToEnt(state.max_youtube_videos_per_listing)
      : 0;
    const ytLimQuota = ytEnabled
      ? quotaToLimit(state.max_youtube_videos_per_listing)
      : 0;

    const boostEnabled = Boolean(state.featured_boost_enabled);
    const boostEntQuota = boostEnabled
      ? quotaToEnt(state.active_boost_slots)
      : 0;
    const boostLimQuota = boostEnabled
      ? quotaToLimit(state.active_boost_slots)
      : 0;

    entitlements = {
      allowed_listing_types:
        targetVerticals.length > 0 ? targetVerticals : [...ALL_VERTICAL_KEYS],
      max_listings: quotaToEnt(state.max_listings),
      max_real_estate_listings: quotaToEnt(state.max_real_estate_listings),
      max_vehicle_listings: vehicleEntQuota,
      vehicle_fleet_listings: vehicleFleetEnabled,
      max_marketplace_items: shopEntQuota,
      max_menu_items: menuEntQuota,
      max_gallery_photos: quotaToEnt(state.max_gallery_photos),
      max_360_views: panoEntQuota,
      allow_listing_youtube: ytEnabled,
      allow_product_youtube: ytProductEnabled,
      max_youtube_videos_per_listing: ytEntQuota,
      youtube_embeds: {
        enabled: ytEnabled,
        max_per_listing: ytEntQuota,
        allow_on_products: ytProductEnabled,
      },
      can_use_pos: posEnabled,
      pos_counter: { enabled: posEnabled },
      pos_barcode_billing: derivedPosBarcode,
      inventory_sku_scan: derivedInventorySku,
      qr_checkin_gate: derivedQrCheckin,
      online_payment: { enabled: Boolean(state.online_payment), limit: null },
      pnd_dispatch: { enabled: Boolean(state.pnd_dispatch), limit: null },
      print_order: { enabled: printEnabled, limit: null },
      bookings: {
        enabled: bookingsEnabled,
        limit: bookEntQuota,
        modules: serializedBookingModules,
      },
      real_estate_poly: {
        enabled: realEstatePolyEnabled,
        limit: null,
      },
      staffing: {
        enabled: staffEnabled,
        limit: staffEntQuota,
        max_staff: staffEntQuota,
      },
      bulletins: {
        enabled: bulletinEnabled,
        limit: bulEntQuota,
        monthly_limit: bulEntQuota,
        max_images: bulMaxImages,
        allow_youtube: bulAllowYoutube,
      },
      panorama_360: {
        enabled: panoEnabled,
        limit: panoEntQuota,
        max_per_listing: panoEntQuota,
      },
      featured_boost: {
        enabled: boostEnabled,
        limit: boostEntQuota,
        monthly_limit: boostEntQuota,
      },
      auto_verify_listings: Boolean(state.auto_verify_listings),
      auto_verify_bulletins: Boolean(state.auto_verify_bulletins),
    };

    features = {
      pos_counter: posEnabled,
      can_use_pos: posEnabled,
      online_payment: Boolean(state.online_payment),
      online_payments: Boolean(state.online_payment),
      shop_basket_checkout: shopEnabled,
      restaurant_menu_ordering: restaurantEnabled,
      restaurant_table_booking: tableBookingEnabled,
      print_online_orders: printEnabled,
      print_custom_digital: printCustomDigitalEnabled,
      booking_slots: bookingsEnabled,
      table_bookings: bookingsEnabled,
      booking_turfs_courts: serializedBookingModules.turfs_courts.enabled,
      booking_halls_venues: serializedBookingModules.halls_venues.enabled,
      booking_study_desks: serializedBookingModules.study_desks.enabled,
      hotel_multi_room: hotelMultiRoomEnabled,
      seat_builder: seatBuilderEnabled,
      vehicle_fleet_listings: vehicleFleetEnabled,
      booking_ticketed_events: serializedBookingModules.ticketed_events.enabled,
      pick_n_drop_dispatch: Boolean(state.pnd_dispatch),
      pick_n_drop_merchant_dispatch: Boolean(state.pnd_dispatch),
      real_estate_polygon: realEstatePolyEnabled,
      real_estate_polygon_overlay: realEstatePolyEnabled,
      staff_delegation: staffEnabled,
      bulletin_posting: bulletinEnabled,
      panorama_360: panoEnabled,
      panorama_360_showcase: panoEnabled,
      listing_youtube_embeds: ytEnabled,
      product_youtube_embeds: ytProductEnabled,
      featured_boost: boostEnabled,
      featured_map_pin: boostEnabled,
      featured_slot_requests: boostEnabled,
      counter_qr_posters: Boolean(state.counter_qr_posters),
      inventory_sku_scan: derivedInventorySku,
      pos_barcode_billing: derivedPosBarcode,
      qr_checkin_gate: derivedQrCheckin,
      auto_verify_listings: Boolean(state.auto_verify_listings),
      auto_verify_bulletins: Boolean(state.auto_verify_bulletins),
    };

    limits = {
      max_listings: quotaToLimit(state.max_listings),
      max_active_listings: quotaToLimit(state.max_listings),
      max_real_estate_listings: quotaToLimit(state.max_real_estate_listings),
      max_vehicle_listings: vehicleLimQuota,
      max_marketplace_items: shopLimQuota,
      max_catalogue_items: shopLimQuota,
      max_menu_items: menuLimQuota,
      max_bookable_resources: bookLimQuota,
      max_booking_resources: bookLimQuota,
      max_turfs_courts: derivedBaseBookings.modules.turfs_courts.enabled
        ? quotaToLimit(derivedBaseBookings.modules.turfs_courts.quota)
        : 0,
      max_halls_venues: derivedBaseBookings.modules.halls_venues.enabled
        ? quotaToLimit(derivedBaseBookings.modules.halls_venues.quota)
        : 0,
      max_study_desks: derivedBaseBookings.modules.study_desks.enabled
        ? quotaToLimit(derivedBaseBookings.modules.study_desks.quota)
        : 0,
      max_hotel_rooms: derivedBaseBookings.modules.hotel_rooms.enabled
        ? quotaToLimit(derivedBaseBookings.modules.hotel_rooms.quota)
        : 0,
      max_ticketed_events: derivedBaseBookings.modules.ticketed_events.enabled
        ? quotaToLimit(derivedBaseBookings.modules.ticketed_events.quota)
        : 0,
      max_staff_members: staffLimQuota,
      max_monthly_bulletins: bulLimQuota,
      max_active_bulletins: activeBulLimQuota,
      max_media_per_listing: quotaToLimit(state.max_gallery_photos),
      max_gallery_photos: quotaToLimit(state.max_gallery_photos),
      max_360_views: panoLimQuota,
      max_360_panoramas: panoLimQuota,
      max_youtube_videos_per_listing: ytLimQuota,
      active_boost_slots: boostLimQuota,
      max_featured_requests_per_month: boostLimQuota,
    };
  }

  // Top-level mirrored columns (non-negative integers for DB CHECK compatibility)
  const finalBookingSummary = deriveBookingAggregatesFromModules(
    isAddon ? true : Boolean(state.can_accept_bookings),
    state.booking_modules,
    isAddon
  );
  const topCanAcceptBookings = isAddon
    ? Boolean(
        state.can_accept_bookings ||
          finalBookingSummary.can_accept_bookings ||
          isPositiveQuota(state.max_bookable_resources)
      )
    : finalBookingSummary.can_accept_bookings;
  const topCanUseSeatBuilder = isAddon
    ? Boolean(state.can_use_seat_builder || finalBookingSummary.can_use_seat_builder)
    : Boolean(
        finalBookingSummary.can_use_seat_builder ||
          (state.vehicle_fleet_listings && state.can_use_seat_builder)
      );
  const topBookingQuotaSource = isAddon
    ? isPositiveQuota(finalBookingSummary.max_bookable_resources)
      ? finalBookingSummary.max_bookable_resources
      : state.max_bookable_resources
    : finalBookingSummary.max_bookable_resources;
  const topMonthlyBulletins = state.can_post_bulletin
    ? quotaToNonNegativeColumn(state.monthly_bulletin_posts, 500)
    : 0;
  const topActiveBulletins = state.can_post_bulletin
    ? quotaToNonNegativeColumn(
        state.max_active_bulletins.value > 0 || state.max_active_bulletins.unlimited
          ? state.max_active_bulletins
          : state.monthly_bulletin_posts,
        500
      )
    : 0;
  const topBookableResources = topCanAcceptBookings
    ? quotaToNonNegativeColumn(topBookingQuotaSource, 500)
    : 0;
  const topGalleryPhotos = isAddon
    ? quotaToNonNegativeColumn(state.max_gallery_photos, 50)
    : Math.max(1, quotaToNonNegativeColumn(state.max_gallery_photos, 50));
  const top360Views = quotaToNonNegativeColumn(state.max_360_views, 20);
  const topAllowListingYoutube = Boolean(
    state.allow_listing_youtube ||
      (isAddon && isPositiveQuota(state.max_youtube_videos_per_listing))
  );
  const topMaxYoutubeVideosPerListing = topAllowListingYoutube
    ? quotaToLimit(state.max_youtube_videos_per_listing)
    : 0;

  const planPayload: Record<string, unknown> = {
    slug: cleanSlug,
    name: cleanTitle,
    title: cleanTitle,
    tagline: cleanTagline || null,
    info: cleanInfo,
    highlights: cleanHighlights,
    price_inr: primaryPriceInr,
    original_price_inr: primaryCompareAt,
    duration_days: primaryDurationDays,
    billing_cycle: primaryBillingCycle,
    is_active: isDefaultFree ? true : Boolean(state.is_active),
    is_archived: isDefaultFree ? false : Boolean(state.is_archived),
    is_addon: isAddon,
    addon_type: isAddon ? state.addon_type || 'custom' : null,
    addon_duration_mode: addonDurationMode,
    addon_applies_to: addonAppliesTo,
    max_stack_qty: maxStackQty,
    eligible_base_scope: eligibleBaseScope,
    eligible_base_plan_ids: eligibleBasePlanIds,
    prorate_coterm: prorateCoterm,
    is_custom_plan: effectiveIsCustomPlan,
    is_featured: effectiveIsFeatured,
    is_popular: Boolean(state.is_popular),
    is_public_comparison: effectiveIsPublicComparison,
    plan_scope: effectivePlanScope,
    sort_order: sortOrder,
    display_order: sortOrder,
    trial_days: trialDays,
    auto_trial_on_approval: autoTrialOnApproval,
    grace_period_days: gracePeriodDays,
    applicable_roles: applicableRoles,
    applicable_root_keys: applicableRootKeys,
    applicable_category_ids: applicableCategoryIds,
    applicable_categories: applicableCategories,
    applicable_subcategories: applicableSubcategories,
    target_verticals: targetVerticals,
    target_scope: effectiveTargetScope,
    target_user_ids: effectiveTargetUserIds,
    can_post_bulletin: Boolean(state.can_post_bulletin),
    monthly_bulletin_posts: topMonthlyBulletins,
    max_active_bulletins: topActiveBulletins,
    max_monthly_posts: topMonthlyBulletins,
    max_images_per_post:
      isAddon || state.can_post_bulletin
        ? Math.max(
            0,
            Math.min(10, Math.floor(Number(state.max_images_per_post) || 0))
          )
        : 0,
    allow_youtube: Boolean(
      (isAddon || state.can_post_bulletin) && state.allow_youtube
    ),
    allow_listing_youtube: topAllowListingYoutube,
    max_youtube_videos_per_listing: topMaxYoutubeVideosPerListing,
    max_gallery_photos: topGalleryPhotos,
    max_360_views: top360Views,
    can_accept_bookings: topCanAcceptBookings,
    can_use_seat_builder: topCanUseSeatBuilder,
    max_bookable_resources: topBookableResources,
    can_use_pos: Boolean(state.can_use_pos),
    entitlements,
    features,
    limits,
  };

  return {
    planPayload,
    priceRows,
  };
}

// =============================================================================
// 5. PURE PREVIEW HELPERS (STACK SIMULATOR & CO-TERM PRORATION)
// =============================================================================

export interface StackedEntitlementDiff {
  key: string;
  label: string;
  kind: 'quota' | 'feature';
  scopeLabel?: 'Account-wide' | 'Per Listing';
  baseDisplay: string;
  addonDisplay: string;
  effectiveDisplay: string;
  formulaText: string;
}

export interface StackedEntitlementsResult {
  effective: PlanFormState;
  stackQty: number;
  diffs: StackedEntitlementDiff[];
  summaryLines: string[];
}

function addQuotaFields(
  base: PlanQuotaField,
  delta: PlanQuotaField,
  stackQty: number
): PlanQuotaField {
  if (base.unlimited || delta.unlimited) {
    return { value: Math.max(base.value, delta.value, 1), unlimited: true };
  }
  const addVal = Math.max(0, Math.floor(delta.value || 0)) * stackQty;
  return {
    value: Math.max(0, Math.floor(base.value || 0)) + addVal,
    unlimited: false,
  };
}

/**
 * Mirrors the exact SQL `get_effective_entitlements()` Layer 1 + Layer 2 math:
 * - Numeric quotas: Base + SUM(Add-On delta * stackQty) with sticky Unlimited
 * - Boolean capabilities: Logical OR (Base || Add-On) — Add-On only unlocks
 */
export function computeStackedEntitlements(
  basePlanState: PlanFormState,
  addonState: PlanFormState,
  stackQty = 1
): StackedEntitlementsResult {
  const safeQty = Math.max(1, Math.floor(Number(stackQty) || 1));

  const max_listings = addQuotaFields(
    basePlanState.max_listings,
    addonState.max_listings,
    safeQty
  );
  const max_real_estate_listings = addQuotaFields(
    basePlanState.max_real_estate_listings,
    addonState.max_real_estate_listings,
    safeQty
  );
  const max_vehicle_listings = addQuotaFields(
    basePlanState.max_vehicle_listings,
    addonState.max_vehicle_listings,
    safeQty
  );
  const max_gallery_photos = addQuotaFields(
    basePlanState.max_gallery_photos,
    addonState.max_gallery_photos,
    safeQty
  );
  const max_360_views = addQuotaFields(
    basePlanState.max_360_views,
    addonState.max_360_views,
    safeQty
  );
  const max_youtube_videos_per_listing = addQuotaFields(
    basePlanState.max_youtube_videos_per_listing,
    addonState.max_youtube_videos_per_listing,
    safeQty
  );
  const max_marketplace_items = addQuotaFields(
    basePlanState.max_marketplace_items,
    addonState.max_marketplace_items,
    safeQty
  );
  const max_menu_items = addQuotaFields(
    basePlanState.max_menu_items,
    addonState.max_menu_items,
    safeQty
  );
  const stackedBookingModules = createEmptyBookingModules();
  for (const k of BOOKING_SUB_MODULE_KEYS) {
    const baseMod = basePlanState.booking_modules?.[k] ?? {
      enabled: false,
      quota: { value: 0, unlimited: false },
    };
    const addonMod = addonState.booking_modules?.[k] ?? {
      enabled: false,
      quota: { value: 0, unlimited: false },
    };
    const modEnabled = Boolean(
      baseMod.enabled || addonMod.enabled || isPositiveQuota(addonMod.quota)
    );
    const stackedQuota = addQuotaFields(
      baseMod.enabled ? baseMod.quota : { value: 0, unlimited: false },
      addonMod.enabled || isPositiveQuota(addonMod.quota)
        ? addonMod.quota
        : { value: 0, unlimited: false },
      safeQty
    );
    stackedBookingModules[k] = modEnabled
      ? { enabled: true, quota: stackedQuota }
      : { enabled: false, quota: { value: 0, unlimited: false } };
  }
  const stackedBookingDerived = deriveBookingAggregatesFromModules(
    true,
    stackedBookingModules,
    false
  );
  const hasAddonGranularBooking = BOOKING_SUB_MODULE_KEYS.some((k) => {
    const m = addonState.booking_modules?.[k];
    return Boolean(m?.enabled || (m && isPositiveQuota(m.quota)));
  });
  const max_bookable_resources = hasAddonGranularBooking
    ? stackedBookingDerived.max_bookable_resources
    : addQuotaFields(
        basePlanState.max_bookable_resources,
        addonState.max_bookable_resources,
        safeQty
      );
  const max_staff = addQuotaFields(
    basePlanState.max_staff,
    addonState.max_staff,
    safeQty
  );
  const monthly_bulletin_posts = addQuotaFields(
    basePlanState.monthly_bulletin_posts,
    addonState.monthly_bulletin_posts,
    safeQty
  );
  const max_active_bulletins = addQuotaFields(
    basePlanState.max_active_bulletins,
    isPositiveQuota(addonState.max_active_bulletins)
      ? addonState.max_active_bulletins
      : addonState.monthly_bulletin_posts,
    safeQty
  );
  const active_boost_slots = addQuotaFields(
    basePlanState.active_boost_slots,
    addonState.active_boost_slots,
    safeQty
  );

  const real_estate_poly =
    basePlanState.real_estate_poly || addonState.real_estate_poly;
  const vehicle_fleet_listings = Boolean(
    basePlanState.vehicle_fleet_listings ||
      addonState.vehicle_fleet_listings ||
      isPositiveQuota(addonState.max_vehicle_listings)
  );
  const online_payment =
    basePlanState.online_payment || addonState.online_payment;
  const shop_basket_checkout =
    basePlanState.shop_basket_checkout || addonState.shop_basket_checkout;
  const restaurant_menu_ordering =
    basePlanState.restaurant_menu_ordering ||
    addonState.restaurant_menu_ordering;
  const restaurant_table_booking =
    basePlanState.restaurant_table_booking ||
    addonState.restaurant_table_booking;
  const can_use_pos = basePlanState.can_use_pos || addonState.can_use_pos;
  const pnd_dispatch = basePlanState.pnd_dispatch || addonState.pnd_dispatch;
  const can_accept_bookings =
    basePlanState.can_accept_bookings ||
    addonState.can_accept_bookings ||
    stackedBookingDerived.can_accept_bookings ||
    isPositiveQuota(addonState.max_bookable_resources);
  const hotel_multi_room =
    basePlanState.hotel_multi_room ||
    addonState.hotel_multi_room ||
    stackedBookingDerived.hotel_multi_room;
  const can_use_seat_builder =
    basePlanState.can_use_seat_builder ||
    addonState.can_use_seat_builder ||
    stackedBookingDerived.can_use_seat_builder;
  const print_order = basePlanState.print_order || addonState.print_order;
  const print_custom_digital =
    basePlanState.print_custom_digital || addonState.print_custom_digital;
  const counter_qr_posters =
    basePlanState.counter_qr_posters || addonState.counter_qr_posters;
  const inventory_sku_scan = Boolean(
    shop_basket_checkout || isPositiveQuota(max_marketplace_items)
  );
  const pos_barcode_billing = Boolean(can_use_pos);
  const qr_checkin_gate = Boolean(
    can_accept_bookings ||
      shop_basket_checkout ||
      restaurant_menu_ordering ||
      print_order ||
      isPositiveQuota(max_real_estate_listings) ||
      vehicle_fleet_listings ||
      isPositiveQuota(max_vehicle_listings)
  );
  const staffing_enabled =
    basePlanState.staffing_enabled ||
    addonState.staffing_enabled ||
    isPositiveQuota(addonState.max_staff);
  const can_post_bulletin =
    basePlanState.can_post_bulletin ||
    addonState.can_post_bulletin ||
    isPositiveQuota(addonState.monthly_bulletin_posts);
  const allow_listing_youtube =
    basePlanState.allow_listing_youtube ||
    addonState.allow_listing_youtube ||
    isPositiveQuota(addonState.max_youtube_videos_per_listing);
  const allow_product_youtube = Boolean(
    allow_listing_youtube &&
      (basePlanState.allow_product_youtube || addonState.allow_product_youtube)
  );
  const allow_youtube = basePlanState.allow_youtube || addonState.allow_youtube;
  const featured_boost_enabled =
    basePlanState.featured_boost_enabled ||
    addonState.featured_boost_enabled ||
    isPositiveQuota(addonState.active_boost_slots);
  const auto_verify_listings =
    basePlanState.auto_verify_listings || addonState.auto_verify_listings;
  const auto_verify_bulletins =
    basePlanState.auto_verify_bulletins || addonState.auto_verify_bulletins;

  const effective: PlanFormState = {
    ...basePlanState,
    max_listings,
    max_real_estate_listings,
    real_estate_poly,
    vehicle_fleet_listings,
    max_vehicle_listings,
    max_gallery_photos,
    max_360_views,
    allow_listing_youtube,
    allow_product_youtube,
    max_youtube_videos_per_listing,
    online_payment,
    shop_basket_checkout,
    max_marketplace_items,
    restaurant_menu_ordering,
    restaurant_table_booking,
    max_menu_items,
    can_use_pos,
    pnd_dispatch,
    can_accept_bookings,
    hotel_multi_room,
    max_bookable_resources,
    can_use_seat_builder,
    booking_modules: stackedBookingDerived.modules,
    print_order,
    print_custom_digital,
    counter_qr_posters,
    inventory_sku_scan,
    pos_barcode_billing,
    qr_checkin_gate,
    staffing_enabled,
    max_staff,
    can_post_bulletin,
    monthly_bulletin_posts,
    max_active_bulletins,
    max_images_per_post: Math.max(
      basePlanState.max_images_per_post,
      addonState.max_images_per_post
    ),
    allow_youtube,
    featured_boost_enabled,
    active_boost_slots,
    auto_verify_listings,
    auto_verify_bulletins,
  };

  const diffs: StackedEntitlementDiff[] = [];

  const pushQuotaDiff = (
    key: PlanQuotaKey,
    baseQ: PlanQuotaField,
    addonQ: PlanQuotaField,
    effQ: PlanQuotaField
  ) => {
    if (!isPositiveQuota(addonQ)) return;
    const meta = QUOTA_SCOPE_META[key];
    const baseStr = formatQuotaLabel(baseQ);
    const addUnit = addonQ.unlimited
      ? 'Unlimited'
      : safeQty > 1
        ? `${addonQ.value} × ${safeQty}`
        : String(addonQ.value);
    const effStr = formatQuotaLabel(effQ);
    const formulaText = baseQ.unlimited
      ? `${meta.label}: Unlimited (Base Plan already Unlimited)`
      : addonQ.unlimited
        ? `${meta.label}: ${baseStr} + Unlimited = Unlimited`
        : `${meta.label}: ${baseStr} + ${addUnit} = ${effStr}`;
    diffs.push({
      key,
      label: meta.label,
      kind: 'quota',
      scopeLabel: meta.scopeLabel,
      baseDisplay: baseStr,
      addonDisplay: addonQ.unlimited ? '+Unlimited' : `+${addUnit}`,
      effectiveDisplay: effStr,
      formulaText,
    });
  };

  pushQuotaDiff(
    'max_listings',
    basePlanState.max_listings,
    addonState.max_listings,
    max_listings
  );
  pushQuotaDiff(
    'max_real_estate_listings',
    basePlanState.max_real_estate_listings,
    addonState.max_real_estate_listings,
    max_real_estate_listings
  );
  pushQuotaDiff(
    'max_vehicle_listings',
    basePlanState.max_vehicle_listings,
    addonState.max_vehicle_listings,
    max_vehicle_listings
  );
  pushQuotaDiff(
    'max_staff_members',
    basePlanState.max_staff,
    addonState.max_staff,
    max_staff
  );
  pushQuotaDiff(
    'monthly_bulletin_posts',
    basePlanState.monthly_bulletin_posts,
    addonState.monthly_bulletin_posts,
    monthly_bulletin_posts
  );
  pushQuotaDiff(
    'active_boost_slots',
    basePlanState.active_boost_slots,
    addonState.active_boost_slots,
    active_boost_slots
  );
  pushQuotaDiff(
    'max_gallery_photos',
    basePlanState.max_gallery_photos,
    addonState.max_gallery_photos,
    max_gallery_photos
  );
  pushQuotaDiff(
    'max_360_views',
    basePlanState.max_360_views,
    addonState.max_360_views,
    max_360_views
  );
  pushQuotaDiff(
    'max_youtube_videos_per_listing',
    basePlanState.max_youtube_videos_per_listing,
    addonState.max_youtube_videos_per_listing,
    max_youtube_videos_per_listing
  );
  pushQuotaDiff(
    'max_marketplace_items',
    basePlanState.max_marketplace_items,
    addonState.max_marketplace_items,
    max_marketplace_items
  );
  pushQuotaDiff(
    'max_menu_items',
    basePlanState.max_menu_items,
    addonState.max_menu_items,
    max_menu_items
  );
  if (hasAddonGranularBooking) {
    for (const k of BOOKING_SUB_MODULE_KEYS) {
      const addonMod = addonState.booking_modules?.[k];
      if (!addonMod || (!addonMod.enabled && !isPositiveQuota(addonMod.quota))) {
        continue;
      }
      const meta = BOOKING_SUB_MODULE_META[k];
      const baseMod = basePlanState.booking_modules?.[k] ?? {
        enabled: false,
        quota: { value: 0, unlimited: false },
      };
      const effMod = stackedBookingDerived.modules[k];
      const baseQ = baseMod.enabled ? baseMod.quota : { value: 0, unlimited: false };
      if (isPositiveQuota(addonMod.quota)) {
        const baseStr = baseMod.enabled ? formatQuotaLabel(baseQ) : '0';
        const addUnit = addonMod.quota.unlimited
          ? 'Unlimited'
          : safeQty > 1
            ? `${addonMod.quota.value} × ${safeQty}`
            : String(addonMod.quota.value);
        const effStr = formatQuotaLabel(effMod.quota);
        diffs.push({
          key: meta.limitKey,
          label: meta.label,
          kind: 'quota',
          scopeLabel: 'Per Listing',
          baseDisplay: baseStr,
          addonDisplay: addonMod.quota.unlimited ? '+Unlimited' : `+${addUnit}`,
          effectiveDisplay: effStr,
          formulaText: baseQ.unlimited
            ? `${meta.label}: Unlimited (Base Plan already Unlimited)`
            : addonMod.quota.unlimited
              ? `${meta.label}: ${baseStr} + Unlimited = Unlimited`
              : `${meta.label}: ${baseStr} + ${addUnit} = ${effStr}`,
        });
      } else {
        diffs.push({
          key: meta.featureKey,
          label: meta.label,
          kind: 'feature',
          baseDisplay: baseMod.enabled ? 'Included' : 'Off',
          addonDisplay: 'Unlock',
          effectiveDisplay: 'Enabled',
          formulaText: baseMod.enabled
            ? `${meta.label}: Already included in Base Plan`
            : `${meta.label}: Unlocked by Add-On`,
        });
      }
    }
  } else {
    pushQuotaDiff(
      'max_bookable_resources',
      basePlanState.max_bookable_resources,
      addonState.max_bookable_resources,
      max_bookable_resources
    );
  }

  const pushFeatureDiff = (
    key: string,
    label: string,
    baseOn: boolean,
    addonOn: boolean
  ) => {
    if (!addonOn) return;
    diffs.push({
      key,
      label,
      kind: 'feature',
      baseDisplay: baseOn ? 'Included' : 'Off',
      addonDisplay: 'Unlock',
      effectiveDisplay: 'Enabled',
      formulaText: baseOn
        ? `${label}: Already included in Base Plan`
        : `${label}: Unlocked by Add-On`,
    });
  };

  pushFeatureDiff('can_use_pos', 'Counter POS Desk & Barcode Billing', basePlanState.can_use_pos, addonState.can_use_pos);
  pushFeatureDiff('online_payment', 'Online UPI Payments', basePlanState.online_payment, addonState.online_payment);
  pushFeatureDiff('shop_basket_checkout', 'Shop Catalogue & SKU Barcode Scan', basePlanState.shop_basket_checkout, addonState.shop_basket_checkout);
  pushFeatureDiff('restaurant_menu_ordering', 'Restaurant Digital Menu', basePlanState.restaurant_menu_ordering, addonState.restaurant_menu_ordering);
  pushFeatureDiff('restaurant_table_booking', 'Dine-In Table Booking', basePlanState.restaurant_table_booking, addonState.restaurant_table_booking);
  pushFeatureDiff('pnd_dispatch', 'Pick N Drop Dispatch', basePlanState.pnd_dispatch, addonState.pnd_dispatch);
  pushFeatureDiff('can_accept_bookings', 'Online Bookings Engine', basePlanState.can_accept_bookings, addonState.can_accept_bookings);
  pushFeatureDiff('hotel_multi_room', 'Multi-Room Hotel Inventory', basePlanState.hotel_multi_room, addonState.hotel_multi_room);
  pushFeatureDiff('can_use_seat_builder', '2D Seat & Desk Map Builder', basePlanState.can_use_seat_builder, addonState.can_use_seat_builder);
  pushFeatureDiff('print_order', 'Online Print Ordering', basePlanState.print_order, addonState.print_order);
  pushFeatureDiff('print_custom_digital', 'Custom Design & Flex Quotes', basePlanState.print_custom_digital, addonState.print_custom_digital);
  pushFeatureDiff('real_estate_poly', 'Real Estate Boundary Polygons', basePlanState.real_estate_poly, addonState.real_estate_poly);
  pushFeatureDiff('vehicle_fleet_listings', 'Vehicles & Fleet Listings', basePlanState.vehicle_fleet_listings, addonState.vehicle_fleet_listings);
  pushFeatureDiff('counter_qr_posters', 'Printable QR Kit Studio', basePlanState.counter_qr_posters, addonState.counter_qr_posters);
  pushFeatureDiff('staffing_enabled', 'Staff Delegation', basePlanState.staffing_enabled, addonState.staffing_enabled);
  pushFeatureDiff('can_post_bulletin', 'Community Bulletins', basePlanState.can_post_bulletin, addonState.can_post_bulletin);
  pushFeatureDiff('featured_boost_enabled', 'Featured Spotlight Boost', basePlanState.featured_boost_enabled, addonState.featured_boost_enabled);
  pushFeatureDiff('auto_verify_listings', 'Auto-Verify Listings', basePlanState.auto_verify_listings, addonState.auto_verify_listings);
  pushFeatureDiff('auto_verify_bulletins', 'Auto-Verify Bulletins', basePlanState.auto_verify_bulletins, addonState.auto_verify_bulletins);
  pushFeatureDiff('allow_listing_youtube', 'YouTube Video Embeds', basePlanState.allow_listing_youtube, addonState.allow_listing_youtube);

  return {
    effective,
    stackQty: safeQty,
    diffs,
    summaryLines: diffs.map((d) => d.formulaText),
  };
}

export interface DerivedInheritedAudience {
  isDynamic: boolean;
  applicable_roles: string[];
  applicable_root_keys: string[];
  applicable_category_ids: string[];
  applicable_categories: string[];
  applicable_subcategories: string[];
  target_scope: 'public' | 'selected_users';
  target_user_ids: string[];
  matchedPlanNames: string[];
  summaryLabel: string;
}

/**
 * Derives effective add-on audience/scope from eligible Base Plans when
 * `inherit_base_audience` is enabled.
 */
export function deriveInheritedAddonAudience(
  eligibleScope: EligibleBaseScope,
  eligiblePlanIds: string[],
  basePlans: PlanFormState[]
): DerivedInheritedAudience {
  const activeBases = basePlans.filter((p) => !p.is_addon && !p.is_archived);
  const selectedBases =
    eligibleScope === 'specific_plans' && eligiblePlanIds.length > 0
      ? activeBases.filter((p) => p.id && eligiblePlanIds.includes(p.id))
      : [];

  if (eligibleScope !== 'specific_plans' || selectedBases.length === 0) {
    return {
      isDynamic: true,
      applicable_roles: ['owner'],
      applicable_root_keys: ['*'],
      applicable_category_ids: [],
      applicable_categories: ['*'],
      applicable_subcategories: ['*'],
      target_scope: 'public',
      target_user_ids: [],
      matchedPlanNames: [],
      summaryLabel: "Inherits dynamically from customer's active Base Plan",
    };
  }

  const rolesSet = new Set<string>();
  const rootSet = new Set<string>();
  const catIdSet = new Set<string>();
  const catSet = new Set<string>();
  const subSet = new Set<string>();
  const vipUserSet = new Set<string>();
  let anyAllVerticals = false;
  let anyPublicPlan = false;

  for (const bp of selectedBases) {
    for (const r of bp.applicable_roles) {
      if (r.trim()) rolesSet.add(r.trim());
    }
    const bpIsAll =
      bp.applicable_root_keys.length === 0 ||
      bp.applicable_root_keys.includes('*');
    if (bpIsAll) {
      anyAllVerticals = true;
    } else {
      for (const rk of bp.applicable_root_keys) {
        if (rk.trim() && rk !== '*') rootSet.add(rk.trim());
      }
    }
    for (const cid of bp.applicable_category_ids) {
      if (cid.trim()) catIdSet.add(cid.trim());
    }
    for (const c of bp.applicable_categories) {
      if (c.trim() && c !== '*') catSet.add(c.trim());
    }
    for (const s of bp.applicable_subcategories) {
      if (s.trim() && s !== '*') subSet.add(s.trim());
    }
    if (bp.target_scope === 'selected_users') {
      for (const uid of bp.target_user_ids) {
        if (uid.trim()) vipUserSet.add(uid.trim());
      }
    } else {
      anyPublicPlan = true;
    }
  }

  const applicable_roles = normalizeSubscribablePlanRoles(
    Array.from(rolesSet),
    true
  );
  const applicable_root_keys =
    anyAllVerticals || rootSet.size === 0 ? ['*'] : Array.from(rootSet);
  const isAllRoots = applicable_root_keys.includes('*');
  const applicable_category_ids = isAllRoots ? [] : Array.from(catIdSet);
  const applicable_categories = isAllRoots
    ? ['*']
    : catSet.size > 0
      ? Array.from(catSet)
      : applicable_root_keys;
  const applicable_subcategories =
    subSet.size > 0 ? Array.from(subSet) : ['*'];
  const target_scope: 'public' | 'selected_users' =
    !anyPublicPlan && vipUserSet.size > 0 ? 'selected_users' : 'public';
  const target_user_ids =
    target_scope === 'selected_users' ? Array.from(vipUserSet) : [];

  const matchedPlanNames = selectedBases.map(
    (bp) => bp.title.trim() || bp.slug || 'Base Plan'
  );
  const planNamesLabel =
    matchedPlanNames.length === 1
      ? matchedPlanNames[0]
      : matchedPlanNames.length === 2
        ? `${matchedPlanNames[0]} + ${matchedPlanNames[1]}`
        : `${matchedPlanNames[0]} + ${matchedPlanNames.length - 1} more`;

  const roleLabels = formatCanonicalRoleLabels(applicable_roles, ', ');

  const verticalLabels = isAllRoots
    ? 'All Verticals'
    : applicable_root_keys
        .map((k) => PLAN_VERTICAL_OPTIONS.find((v) => v.key === k)?.label || k)
        .join(', ');

  const audienceLabel =
    target_scope === 'selected_users'
      ? `VIP (${target_user_ids.length})`
      : 'Public';

  return {
    isDynamic: false,
    applicable_roles,
    applicable_root_keys,
    applicable_category_ids,
    applicable_categories,
    applicable_subcategories,
    target_scope,
    target_user_ids,
    matchedPlanNames,
    summaryLabel: `Inherited from ${planNamesLabel}: ${roleLabels} · ${verticalLabels} · ${audienceLabel}`,
  };
}

export interface CoTermCyclePreset {
  duration_days: number;
  duration_label: string;
  sort_order: number;
}

/**
 * Inspects active `subscription_plan_prices` slabs of the eligible Base Plan(s)
 * and returns deduplicated, sorted billing cycle presets for Co-Term Add-On pricing.
 */
export function deriveCoTermCyclesFromBasePlans(
  eligibleScope: EligibleBaseScope,
  eligiblePlanIds: string[],
  basePlans: PlanFormState[],
  basePricesMap?: Record<string, PlanPriceTierDraft[]>
): CoTermCyclePreset[] {
  const nonAddonActive = basePlans.filter((p) => !p.is_addon && !p.is_archived);
  let targetBases: PlanFormState[];

  if (eligibleScope === 'specific_plans' && eligiblePlanIds.length > 0) {
    targetBases = nonAddonActive.filter(
      (p) => p.id && eligiblePlanIds.includes(p.id)
    );
  } else if (eligibleScope === 'paid_base_only') {
    targetBases = nonAddonActive.filter((p) => !p.is_default_free);
  } else {
    const paid = nonAddonActive.filter((p) => !p.is_default_free);
    targetBases = paid.length > 0 ? paid : nonAddonActive;
  }

  const cycleByDays = new Map<number, string>();

  for (const bp of targetBases) {
    const mapKey = bp.id || bp.slug;
    const rawSlabs =
      (mapKey && basePricesMap?.[mapKey]) || bp.prices || [];
    for (const slab of rawSlabs) {
      if (slab.is_active === false) continue;
      if (bp.is_default_free && slab.price_inr === 0 && targetBases.some((x) => !x.is_default_free)) {
        continue;
      }
      const days = Math.max(1, Math.floor(Number(slab.duration_days) || 0));
      if (days <= 0) continue;
      const candidateLabel =
        slab.duration_label?.trim() &&
        !/free forever/i.test(slab.duration_label)
          ? slab.duration_label.trim()
          : inferDurationLabel(days);
      if (!cycleByDays.has(days)) {
        cycleByDays.set(days, candidateLabel);
      }
    }
  }

  if (cycleByDays.size === 0) {
    cycleByDays.set(30, 'Monthly');
    cycleByDays.set(360, 'Annual (360d)');
  }

  return Array.from(cycleByDays.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([duration_days, duration_label], idx) => ({
      duration_days,
      duration_label,
      sort_order: (idx + 1) * 10,
    }));
}

export interface AddonCycleRateInput {
  duration_label: string;
  duration_days: number;
  price_inr: number;
}

export interface CotermProrationInput {
  addonCycleRates?: AddonCycleRateInput[];
  baseCycleDays?: number;
  addonPriceInr?: number;
  addonCycleDays?: number;
  baseDaysRemaining: number;
  stackQty?: number;
  prorateCoterm: boolean;
  minFloorInr?: number;
}

export interface CotermProrationResult {
  payableInr: number;
  fullPriceInr: number;
  unitCyclePriceInr: number;
  matchedCycleLabel: string;
  matchedCycleDays: number;
  wasScaledFromFallback: boolean;
  rawProratedInr: number;
  savingsInr: number;
  effectiveDays: number;
  isProrated: boolean;
  minFloorApplied: boolean;
  recommendCombinedRenewal: boolean;
  breakdownText: string;
}

/**
 * Computes co-term prorated charge for stacking an add-on onto an active base plan.
 * Matches exact `duration_days === baseCycleDays` first; if absent, scales proportionally
 * from the default/closest add-on rate, multiplies by `stackQty`, then prorates by remaining days.
 */
export function computeCotermProration(
  input: CotermProrationInput
): CotermProrationResult {
  const stackQty = Math.max(1, Math.floor(Number(input.stackQty ?? 1) || 1));
  const baseCycleDays = Math.max(
    1,
    Math.floor(Number(input.baseCycleDays ?? input.addonCycleDays ?? 30) || 30)
  );
  const baseDaysRemaining = Math.max(
    0,
    Math.floor(Number(input.baseDaysRemaining) || 0)
  );
  const minFloorInr = Math.max(0, Math.round(Number(input.minFloorInr ?? 29)));
  const recommendCombinedRenewal = baseDaysRemaining < 5;

  let unitCyclePriceInr = 0;
  let matchedCycleLabel = inferDurationLabel(baseCycleDays);
  let matchedCycleDays = baseCycleDays;
  let wasScaledFromFallback = false;

  const rates = Array.isArray(input.addonCycleRates)
    ? input.addonCycleRates.filter((r) => r && r.duration_days > 0)
    : [];

  if (rates.length > 0) {
    const exactMatch = rates.find((r) => r.duration_days === baseCycleDays);
    if (exactMatch) {
      unitCyclePriceInr = Math.max(
        0,
        Math.round(Number(exactMatch.price_inr) || 0)
      );
      matchedCycleLabel =
        exactMatch.duration_label?.trim() || inferDurationLabel(baseCycleDays);
      matchedCycleDays = exactMatch.duration_days;
      wasScaledFromFallback = false;
    } else {
      const monthlyRate = rates.find((r) => r.duration_days === 30);
      const closestRate = [...rates].sort(
        (a, b) =>
          Math.abs(a.duration_days - baseCycleDays) -
          Math.abs(b.duration_days - baseCycleDays)
      )[0];
      const fallback = monthlyRate || closestRate || rates[0];
      const fallbackDays = Math.max(1, Math.floor(fallback.duration_days || 30));
      const fallbackPrice = Math.max(0, Number(fallback.price_inr) || 0);
      unitCyclePriceInr = Math.max(
        0,
        Math.round((baseCycleDays / fallbackDays) * fallbackPrice)
      );
      matchedCycleLabel = `${inferDurationLabel(baseCycleDays)} (scaled from ${fallback.duration_label || `${fallbackDays}d`})`;
      matchedCycleDays = baseCycleDays;
      wasScaledFromFallback = true;
    }
  } else {
    unitCyclePriceInr = Math.max(
      0,
      Math.round(Number(input.addonPriceInr) || 0)
    );
    matchedCycleDays = baseCycleDays;
  }

  const fullPriceInr = unitCyclePriceInr * stackQty;

  if (fullPriceInr === 0) {
    return {
      payableInr: 0,
      fullPriceInr: 0,
      unitCyclePriceInr: 0,
      matchedCycleLabel,
      matchedCycleDays,
      wasScaledFromFallback,
      rawProratedInr: 0,
      savingsInr: 0,
      effectiveDays: baseDaysRemaining > 0 ? baseDaysRemaining : baseCycleDays,
      isProrated: false,
      minFloorApplied: false,
      recommendCombinedRenewal,
      breakdownText:
        '₹0 (Free add-on — aligns with your active plan cycle).',
    };
  }

  const qtyPrefix =
    stackQty > 1
      ? `${matchedCycleLabel} ₹${unitCyclePriceInr.toLocaleString('en-IN')} × ${stackQty} = ₹${fullPriceInr.toLocaleString('en-IN')}`
      : `${matchedCycleLabel} ₹${fullPriceInr.toLocaleString('en-IN')}`;

  if (!input.prorateCoterm) {
    return {
      payableInr: fullPriceInr,
      fullPriceInr,
      unitCyclePriceInr,
      matchedCycleLabel,
      matchedCycleDays,
      wasScaledFromFallback,
      rawProratedInr: fullPriceInr,
      savingsInr: 0,
      effectiveDays: baseDaysRemaining > 0 ? baseDaysRemaining : baseCycleDays,
      isProrated: false,
      minFloorApplied: false,
      recommendCombinedRenewal,
      breakdownText: recommendCombinedRenewal
        ? `${qtyPrefix} flat cycle fee (${baseDaysRemaining} day${baseDaysRemaining === 1 ? '' : 's'} left). Fewer than 5 days left — combined Base + Add-On renewal recommended.`
        : `${qtyPrefix} flat cycle fee synced to your ${baseDaysRemaining}-day remaining base cycle.`,
    };
  }

  const rawExact = fullPriceInr * (baseDaysRemaining / baseCycleDays);
  const rawProratedInr = Math.max(0, Math.round(rawExact));
  const effectiveFloor = Math.min(fullPriceInr, minFloorInr);
  const clamped = Math.min(
    fullPriceInr,
    Math.max(effectiveFloor, rawProratedInr)
  );
  const minFloorApplied =
    rawProratedInr < effectiveFloor && clamped === effectiveFloor;
  const savingsInr = Math.max(0, fullPriceInr - clamped);

  let breakdownText: string;
  if (recommendCombinedRenewal) {
    breakdownText = `${qtyPrefix} → ₹${clamped.toLocaleString('en-IN')} prorated for ${baseDaysRemaining}/${baseCycleDays}d left${minFloorApplied ? ` (₹${effectiveFloor} min checkout floor)` : ''}. Fewer than 5 days left on base plan — recommend renewing Base + Add-On together.`;
  } else if (baseDaysRemaining >= baseCycleDays) {
    breakdownText = `${qtyPrefix} for ${baseCycleDays}-day cycle (capped at standard cycle price).`;
  } else {
    breakdownText = `${qtyPrefix} → ₹${clamped.toLocaleString('en-IN')} prorated for ${baseDaysRemaining}/${baseCycleDays}d remaining${minFloorApplied ? ` (₹${effectiveFloor} minimum floor applied)` : savingsInr > 0 ? ` (save ₹${savingsInr.toLocaleString('en-IN')})` : ''}.`;
  }

  return {
    payableInr: clamped,
    fullPriceInr,
    unitCyclePriceInr,
    matchedCycleLabel,
    matchedCycleDays,
    wasScaledFromFallback,
    rawProratedInr,
    savingsInr,
    effectiveDays: baseDaysRemaining,
    isProrated: baseDaysRemaining < baseCycleDays,
    minFloorApplied,
    recommendCombinedRenewal,
    breakdownText,
  };
}

// =============================================================================
// 6. DISPLAY FORMATTERS & AUTO-HIGHLIGHTS
// =============================================================================

/**
 * Formats a PlanQuotaField into a human-friendly label (e.g. "Unlimited" or "5").
 */
export function formatQuotaLabel(q: PlanQuotaField): string {
  return q.unlimited ? 'Unlimited' : String(Math.max(0, Math.floor(q.value)));
}

/**
 * Auto-derives clean customer-facing highlights for `/pricing` preview
 * whenever custom highlights are left empty.
 */
export function derivePlanHighlights(state: PlanFormState): string[] {
  if (state.highlights.length > 0) {
    return state.highlights;
  }

  const lines: string[] = [];
  const prefix = state.is_addon ? '+' : '';

  if (isPositiveQuota(state.max_listings)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.max_listings)} Business Storefront${
        !state.max_listings.unlimited && state.max_listings.value === 1
          ? ''
          : 's'
      }`
    );
  }
  if (isPositiveQuota(state.max_real_estate_listings)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.max_real_estate_listings)} Active Real Estate Slot${
        !state.max_real_estate_listings.unlimited &&
        state.max_real_estate_listings.value === 1
          ? ''
          : 's'
      }${state.real_estate_poly ? ' + Boundary Polygons' : ''}`
    );
  } else if (state.real_estate_poly) {
    lines.push('Interactive Real Estate Boundary Polygons');
  }
  if (
    state.vehicle_fleet_listings &&
    isPositiveQuota(state.max_vehicle_listings)
  ) {
    const unitNoun =
      !state.max_vehicle_listings.unlimited &&
      state.max_vehicle_listings.value === 1
        ? 'Active Vehicle / Fleet Listing'
        : 'Active Vehicle / Fleet Listings';
    lines.push(
      state.is_addon
        ? `+${formatQuotaLabel(state.max_vehicle_listings)} Extra Vehicle / Fleet Listings`
        : state.max_vehicle_listings.unlimited
          ? 'Unlimited Active Vehicle / Fleet Listings'
          : `Up to ${formatQuotaLabel(state.max_vehicle_listings)} ${unitNoun}`
    );
    if (state.can_use_seat_builder) {
      lines.push('2D Bus & Coach Seat Map Builder');
    }
  } else if (state.vehicle_fleet_listings) {
    lines.push('Vehicles & Fleet Listings');
    if (state.can_use_seat_builder) {
      lines.push('2D Bus & Coach Seat Map Builder');
    }
  } else if (state.is_addon && isPositiveQuota(state.max_vehicle_listings)) {
    lines.push(
      `+${formatQuotaLabel(state.max_vehicle_listings)} Extra Vehicle / Fleet Listings`
    );
  }

  if (state.can_use_pos) {
    lines.push('Counter POS Desk, Barcode Billing & 80mm Receipts');
  }
  if (state.online_payment) {
    lines.push('Protected Online UPI Checkout');
  }
  if (
    state.shop_basket_checkout &&
    isPositiveQuota(state.max_marketplace_items)
  ) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.max_marketplace_items)} Shop Catalogue Items + SKU Scan`
    );
  }
  if (state.restaurant_menu_ordering && isPositiveQuota(state.max_menu_items)) {
    lines.push(
      `Digital Menu Ordering (${prefix}${formatQuotaLabel(state.max_menu_items)} Dishes)`
    );
  }
  if (state.pnd_dispatch) {
    lines.push('1-Tap Pick N Drop Courier Dispatch');
  }
  if (state.can_accept_bookings) {
    const enabledSubKeys = BOOKING_SUB_MODULE_KEYS.filter(
      (k) => state.booking_modules?.[k]?.enabled
    );
    if (enabledSubKeys.length > 0) {
      for (const k of enabledSubKeys) {
        const mod = state.booking_modules[k];
        const meta = BOOKING_SUB_MODULE_META[k];
        if (mod.quota.unlimited) {
          lines.push(
            state.is_addon
              ? `+Unlimited ${meta.pluralUnit}`
              : `Unlimited ${meta.pluralUnit}`
          );
        } else if (mod.quota.value > 0) {
          const unitNoun =
            mod.quota.value === 1 ? meta.singularUnit : meta.pluralUnit;
          lines.push(
            state.is_addon
              ? `+${mod.quota.value} ${unitNoun}`
              : `Up to ${mod.quota.value} ${unitNoun}`
          );
        } else {
          lines.push(meta.label);
        }
      }
    } else {
      const unitLabel = isPositiveQuota(state.max_bookable_resources)
        ? ` (${prefix}${formatQuotaLabel(state.max_bookable_resources)} Units)`
        : '';
      lines.push(
        `Online Bookings Engine${unitLabel}${state.can_use_seat_builder ? ' + 2D Seat Builder' : ''}`
      );
    }
  }
  if (state.print_order) {
    lines.push('Online Print & Digital Order Desk');
  }
  if (state.staffing_enabled && isPositiveQuota(state.max_staff)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.max_staff)} Delegated Staff Seat${
        !state.max_staff.unlimited && state.max_staff.value === 1 ? '' : 's'
      }`
    );
  }
  if (state.can_post_bulletin && isPositiveQuota(state.monthly_bulletin_posts)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.monthly_bulletin_posts)} Community Bulletin Posts / mo`
    );
  }
  if (isPositiveQuota(state.max_gallery_photos) && !state.is_addon) {
    lines.push(
      `Up to ${formatQuotaLabel(state.max_gallery_photos)} Gallery Photos${
        isPositiveQuota(state.max_360_views)
          ? ` & ${formatQuotaLabel(state.max_360_views)} 360° Views`
          : ''
      }`
    );
  } else if (isPositiveQuota(state.max_360_views)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.max_360_views)} 360° Virtual Tour Views`
    );
  }
  if (state.allow_listing_youtube) {
    const itemSuffix = state.allow_product_youtube ? ' + Item Videos' : '';
    if (state.max_youtube_videos_per_listing.unlimited) {
      lines.push(
        `${prefix}Unlimited YouTube Videos / listing${itemSuffix}`
      );
    } else if (state.max_youtube_videos_per_listing.value > 0) {
      lines.push(
        `${state.is_addon ? '+' : 'Up to '}${formatQuotaLabel(state.max_youtube_videos_per_listing)} YouTube Videos / listing${itemSuffix}`
      );
    } else {
      lines.push(`YouTube Video Embeds${itemSuffix}`);
    }
  }
  if (state.featured_boost_enabled && isPositiveQuota(state.active_boost_slots)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.active_boost_slots)} Featured Spotlight Boost Slot${
        !state.active_boost_slots.unlimited &&
        state.active_boost_slots.value === 1
          ? ''
          : 's'
      }`
    );
  }

  return lines.slice(0, 8);
}
