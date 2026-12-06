/**
 * DD oodle — Sprint v40-C: Unified Bidirectional Subscription Plan Serializer
 *
 * Pure TypeScript module (zero client hooks, zero workspace/admin imports —
 * strictly compliant with v23b public bundle isolation).
 *
 * Keeps `public.subscription_plans` (top-level columns + `entitlements`,
 * `features`, `limits` JSONB) and `public.subscription_plan_prices`
 * atomically in lockstep across the Superadmin Plan Builder, `/pricing`,
 * `/workspace/pos`, and `public.get_effective_entitlements()`.
 */

import type { ListingVertical } from '@/lib/verticals/types';

export type AddonTypeKey =
  | 'storefront_slot'
  | 'pos_desk'
  | 'staff_seats'
  | 'print_ordering'
  | 'property_pack'
  | 'boost'
  | 'custom';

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
    label: 'Counter POS Desk',
    description: 'Unlocks /workspace/pos billing, cash shifts & 80mm thermal receipts.',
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

export const PLAN_ROLE_OPTIONS = [
  { id: 'owner', label: 'Owner' },
  { id: 'business_owner', label: 'Business Owner' },
  { id: 'driver', label: 'Driver / Fleet' },
  { id: 'advertiser', label: 'Advertiser' },
  { id: 'vehicle_owner', label: 'Vehicle Owner' },
] as const;

export const PLAN_VERTICAL_OPTIONS: ReadonlyArray<{
  key: ListingVertical;
  label: string;
}> = [
  { key: 'shop_catalogue', label: 'Shop Catalogue' },
  { key: 'restaurant_food', label: 'Food & Dining' },
  { key: 'booking_venue', label: 'Booking & Venues' },
  { key: 'hotel_stay', label: 'Hotels & Stays' },
  { key: 'print_digital', label: 'Print & Digital' },
  { key: 'real_estate', label: 'Real Estate' },
  { key: 'general', label: 'General Business' },
] as const;

const ALL_VERTICAL_KEYS: ListingVertical[] = PLAN_VERTICAL_OPTIONS.map(
  (v) => v.key
);

const VALID_VERTICAL_KEY_SET = new Set<string>(ALL_VERTICAL_KEYS);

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
  max_gallery_photos: PlanQuotaField;
  max_360_views: PlanQuotaField;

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
  print_order: boolean;
  print_custom_digital: boolean;
  counter_qr_posters: boolean;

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
  if (s === 'boost' || s === 'featured_boost') {
    return 'boost';
  }
  return 'custom';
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

    applicable_roles: ['owner', 'business_owner'],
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
        duration_label: 'Annual',
        duration_days: 365,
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
    max_gallery_photos: { value: 8, unlimited: false },
    max_360_views: { value: 2, unlimited: false },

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
    max_bookable_resources: { value: 5, unlimited: false },
    can_use_seat_builder: false,
    print_order: true,
    print_custom_digital: true,
    counter_qr_posters: true,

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

  const entStaffing = asRecord(ent.staffing);
  const entBulletins = asRecord(ent.bulletins);
  const entBookings = asRecord(ent.bookings);
  const entPano = asRecord(ent.panorama_360);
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
  const applicableRoles = rawRoles.length > 0 ? rawRoles : ['owner'];

  const rawRootKeys = asStringArray(plan.applicable_root_keys);
  const rawTargetVerticals = asStringArray(
    plan.target_verticals ?? planMeta.target_verticals
  );
  const rawEntAllowed = asStringArray(ent.allowed_listing_types);
  let applicableRootKeys: string[];
  if (rawRootKeys.includes('*')) {
    applicableRootKeys = ['*'];
  } else if (rawRootKeys.length > 0) {
    applicableRootKeys = rawRootKeys;
  } else if (rawTargetVerticals.length > 0) {
    applicableRootKeys = rawTargetVerticals;
  } else if (
    rawEntAllowed.length > 0 &&
    rawEntAllowed.length < ALL_VERTICAL_KEYS.length
  ) {
    applicableRootKeys = rawEntAllowed.filter((k) =>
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

  // Default fallback baseline differs for Add-Ons (sparse deltas = 0/false) vs Base Plans
  const fallbackListings = isAddon ? 0 : isDefaultFree ? 1 : 2;
  const fallbackRealEstate = isAddon ? 0 : isDefaultFree ? 0 : 2;
  const fallbackGallery = isAddon ? 0 : isDefaultFree ? 4 : 8;
  const fallback360 = isAddon ? 0 : isDefaultFree ? 0 : 1;
  const fallbackMarketplace = isAddon ? 0 : isDefaultFree ? 5 : 20;
  const fallbackMenu = isAddon ? 0 : isDefaultFree ? 5 : 25;
  const fallbackBookable = isAddon ? 0 : isDefaultFree ? 0 : 3;
  const fallbackStaff = isAddon ? 0 : 0;
  const fallbackBulletin = isAddon ? 0 : 0;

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

  // For top-level integer columns, check JSONB first so `-1` / `null` (Unlimited) isn't masked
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
    [lim.max_menu_items, ent.max_marketplace_items, lim.max_marketplace_items],
    fallbackMenu
  );
  const canUsePos = readBoolFlag(
    [plan.can_use_pos, ent.can_use_pos, ent.pos_counter, feat.can_use_pos, feat.pos_counter],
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

  // Bookings & Print
  const canAcceptBookings = readBoolFlag(
    [plan.can_accept_bookings, ent.bookings, feat.booking_slots],
    false
  );
  const hotelMultiRoom = readBoolFlag(
    [feat.hotel_multi_room, ent.hotel_stays],
    false
  );
  const maxBookableResources = parseQuotaFromSources(
    [
      entBookings.limit,
      lim.max_booking_resources,
      isAddon ? undefined : plan.max_bookable_resources,
    ],
    fallbackBookable
  );
  const canUseSeatBuilder = readBoolFlag(
    [plan.can_use_seat_builder, feat.seat_builder],
    false
  );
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
      entBulletins.limit,
      lim.max_monthly_bulletins,
    ],
    monthlyBulletinPosts.value,
    monthlyBulletinPosts.unlimited
  );
  const canPostBulletin = readBoolFlag(
    [plan.can_post_bulletin, ent.bulletins, feat.bulletin_posting],
    !isAddon && (monthlyBulletinPosts.unlimited || monthlyBulletinPosts.value > 0)
  );
  const maxImagesPerPost = Math.max(
    0,
    Math.min(
      10,
      Math.floor(
        Number(entBulletins.max_images ?? plan.max_images_per_post ?? (isAddon ? 0 : 3))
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
    trial_days: isDefaultFree || isAddon ? 0 : Math.max(0, Number(plan.trial_days ?? 0)),
    auto_trial_on_approval:
      !isDefaultFree && !isAddon && Boolean(plan.auto_trial_on_approval),
    grace_period_days: Math.max(
      0,
      Number(plan.grace_period_days ?? planMeta.grace_period_days ?? 3)
    ),

    max_listings: maxListings,
    max_real_estate_listings: maxRealEstateListings,
    real_estate_poly: realEstatePoly,
    max_gallery_photos: maxGalleryPhotos,
    max_360_views: max360Views,

    online_payment: onlinePayment,
    shop_basket_checkout: shopBasketCheckout,
    max_marketplace_items: maxMarketplaceItems,
    restaurant_menu_ordering: restaurantMenuOrdering,
    restaurant_table_booking: restaurantTableBooking,
    max_menu_items: maxMenuItems,
    can_use_pos: canUsePos,
    pnd_dispatch: pndDispatch,

    can_accept_bookings: canAcceptBookings,
    hotel_multi_room: hotelMultiRoom,
    max_bookable_resources: maxBookableResources,
    can_use_seat_builder: canUseSeatBuilder,
    print_order: printOrder,
    print_custom_digital: printCustomDigital,
    counter_qr_posters: counterQrPosters,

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

function quotaToNonNegativeColumn(q: PlanQuotaField, unlimitedProxy = 999): number {
  return q.unlimited ? unlimitedProxy : Math.max(0, Math.floor(q.value || 0));
}

function isPositiveQuota(q: PlanQuotaField): boolean {
  return q.unlimited || q.value > 0;
}

/**
 * Serializes `PlanFormState` into atomic `{ planPayload, priceRows }`
 * keeping all top-level columns + `entitlements` + `features` + `limits`
 * synchronized in lockstep.
 */
export function serializePlanFormState(
  state: PlanFormState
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

  // Audience & Scope Sync
  const applicableRoles =
    state.applicable_roles.length > 0
      ? Array.from(new Set(state.applicable_roles))
      : ['owner'];
  const isAllVerticals =
    state.applicable_root_keys.length === 0 ||
    state.applicable_root_keys.includes('*');
  const applicableRootKeys = isAllVerticals
    ? ['*']
    : Array.from(new Set(state.applicable_root_keys));
  const targetVerticals = isAllVerticals
    ? [...ALL_VERTICAL_KEYS]
    : applicableRootKeys.filter((k) => VALID_VERTICAL_KEY_SET.has(k));
  const applicableCategoryIds = Array.from(
    new Set(state.applicable_category_ids)
  );
  const applicableCategories =
    state.applicable_categories.length > 0
      ? Array.from(new Set(state.applicable_categories))
      : isAllVerticals
        ? ['*']
        : applicableRootKeys;
  const applicableSubcategories =
    state.applicable_subcategories.length > 0
      ? Array.from(new Set(state.applicable_subcategories))
      : ['*'];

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
    entitlements = {};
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

    if (state.online_payment) {
      entitlements.online_payment = { enabled: true, limit: null };
      features.online_payment = true;
    }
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
    if (state.restaurant_menu_ordering) {
      features.restaurant_menu_ordering = true;
    }
    if (state.restaurant_table_booking) {
      features.restaurant_table_booking = true;
    }
    if (isPositiveQuota(state.max_menu_items)) {
      limits.max_menu_items = quotaToLimit(state.max_menu_items);
    }
    if (state.can_use_pos) {
      entitlements.can_use_pos = true;
      entitlements.pos_counter = { enabled: true };
      features.pos_counter = true;
      features.can_use_pos = true;
    }
    if (state.pnd_dispatch) {
      entitlements.pnd_dispatch = { enabled: true, limit: null };
      features.pick_n_drop_dispatch = true;
      features.pick_n_drop_merchant_dispatch = true;
    }

    if (state.can_accept_bookings) {
      const bCap = isPositiveQuota(state.max_bookable_resources)
        ? quotaToEnt(state.max_bookable_resources)
        : null;
      entitlements.bookings = { enabled: true, limit: bCap };
      features.booking_slots = true;
    }
    if (isPositiveQuota(state.max_bookable_resources)) {
      limits.max_booking_resources = quotaToLimit(state.max_bookable_resources);
    }
    if (state.hotel_multi_room) {
      features.hotel_multi_room = true;
    }
    if (state.can_use_seat_builder) {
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
    }
    if (state.auto_verify_bulletins) {
      entitlements.auto_verify_bulletins = true;
    }
  } else {
    // BASE PLAN MODE: Write complete canonical 3-way entitlements, features & limits
    const staffEntQuota = state.staffing_enabled ? quotaToEnt(state.max_staff) : 0;
    const staffLimQuota = state.staffing_enabled
      ? quotaToLimit(state.max_staff)
      : 0;
    const bulEntQuota = state.can_post_bulletin
      ? quotaToEnt(state.monthly_bulletin_posts)
      : 0;
    const bulLimQuota = state.can_post_bulletin
      ? quotaToLimit(state.monthly_bulletin_posts)
      : 0;
    const bookEntQuota = state.can_accept_bookings
      ? quotaToEnt(state.max_bookable_resources)
      : 0;
    const bookLimQuota = state.can_accept_bookings
      ? quotaToLimit(state.max_bookable_resources)
      : 0;
    const panoEnabled = isPositiveQuota(state.max_360_views);
    const panoEntQuota = panoEnabled ? quotaToEnt(state.max_360_views) : 0;
    const panoLimQuota = panoEnabled ? quotaToLimit(state.max_360_views) : 0;
    const boostEntQuota = state.featured_boost_enabled
      ? quotaToEnt(state.active_boost_slots)
      : 0;
    const boostLimQuota = state.featured_boost_enabled
      ? quotaToLimit(state.active_boost_slots)
      : 0;

    entitlements = {
      allowed_listing_types:
        targetVerticals.length > 0 ? targetVerticals : [...ALL_VERTICAL_KEYS],
      max_listings: quotaToEnt(state.max_listings),
      max_real_estate_listings: quotaToEnt(state.max_real_estate_listings),
      max_marketplace_items: quotaToEnt(state.max_marketplace_items),
      max_gallery_photos: quotaToEnt(state.max_gallery_photos),
      max_360_views: panoEntQuota,
      can_use_pos: Boolean(state.can_use_pos),
      pos_counter: { enabled: Boolean(state.can_use_pos) },
      online_payment: { enabled: Boolean(state.online_payment), limit: null },
      pnd_dispatch: { enabled: Boolean(state.pnd_dispatch), limit: null },
      print_order: { enabled: Boolean(state.print_order), limit: null },
      bookings: {
        enabled: Boolean(state.can_accept_bookings),
        limit: bookEntQuota,
      },
      real_estate_poly: {
        enabled: Boolean(state.real_estate_poly),
        limit: null,
      },
      staffing: {
        enabled: Boolean(state.staffing_enabled),
        limit: staffEntQuota,
        max_staff: staffEntQuota,
      },
      bulletins: {
        enabled: Boolean(state.can_post_bulletin),
        limit: bulEntQuota,
        monthly_limit: bulEntQuota,
        max_images: Math.max(0, state.max_images_per_post),
        allow_youtube: Boolean(state.allow_youtube),
      },
      panorama_360: {
        enabled: panoEnabled,
        limit: panoEntQuota,
        max_per_listing: panoEntQuota,
      },
      featured_boost: {
        enabled: Boolean(state.featured_boost_enabled),
        limit: boostEntQuota,
        monthly_limit: boostEntQuota,
      },
      auto_verify_listings: Boolean(state.auto_verify_listings),
      auto_verify_bulletins: Boolean(state.auto_verify_bulletins),
    };

    features = {
      pos_counter: Boolean(state.can_use_pos),
      can_use_pos: Boolean(state.can_use_pos),
      online_payment: Boolean(state.online_payment),
      shop_basket_checkout: Boolean(state.shop_basket_checkout),
      restaurant_menu_ordering: Boolean(state.restaurant_menu_ordering),
      restaurant_table_booking: Boolean(state.restaurant_table_booking),
      print_online_orders: Boolean(state.print_order),
      print_custom_digital: Boolean(state.print_custom_digital),
      booking_slots: Boolean(state.can_accept_bookings),
      hotel_multi_room: Boolean(state.hotel_multi_room),
      seat_builder: Boolean(state.can_use_seat_builder),
      pick_n_drop_dispatch: Boolean(state.pnd_dispatch),
      pick_n_drop_merchant_dispatch: Boolean(state.pnd_dispatch),
      real_estate_polygon: Boolean(state.real_estate_poly),
      real_estate_polygon_overlay: Boolean(state.real_estate_poly),
      staff_delegation: Boolean(state.staffing_enabled),
      bulletin_posting: Boolean(state.can_post_bulletin),
      panorama_360: panoEnabled,
      panorama_360_showcase: panoEnabled,
      featured_map_pin: Boolean(state.featured_boost_enabled),
      featured_slot_requests: Boolean(state.featured_boost_enabled),
      counter_qr_posters: Boolean(state.counter_qr_posters),
    };

    limits = {
      max_listings: quotaToLimit(state.max_listings),
      max_active_listings: quotaToLimit(state.max_listings),
      max_real_estate_listings: quotaToLimit(state.max_real_estate_listings),
      max_marketplace_items: quotaToLimit(state.max_marketplace_items),
      max_catalogue_items: quotaToLimit(state.max_marketplace_items),
      max_menu_items: quotaToLimit(state.max_menu_items),
      max_booking_resources: bookLimQuota,
      max_staff_members: staffLimQuota,
      max_monthly_bulletins: bulLimQuota,
      max_media_per_listing: quotaToLimit(state.max_gallery_photos),
      max_gallery_photos: quotaToLimit(state.max_gallery_photos),
      max_360_views: panoLimQuota,
      max_360_panoramas: panoLimQuota,
      active_boost_slots: boostLimQuota,
      max_featured_requests_per_month: boostLimQuota,
    };
  }

  // Top-level mirrored columns (non-negative integers for DB CHECK compatibility)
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
  const topBookableResources = state.can_accept_bookings
    ? quotaToNonNegativeColumn(state.max_bookable_resources, 500)
    : 0;
  const topGalleryPhotos = isAddon
    ? quotaToNonNegativeColumn(state.max_gallery_photos, 50)
    : Math.max(1, quotaToNonNegativeColumn(state.max_gallery_photos, 50));
  const top360Views = quotaToNonNegativeColumn(state.max_360_views, 20);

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
    is_custom_plan: isCustomPlan,
    is_featured: isFeatured,
    is_popular: Boolean(state.is_popular),
    is_public_comparison: isPublicComparison,
    plan_scope: planScope,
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
    target_scope: targetScope,
    target_user_ids: isPrivate
      ? Array.from(new Set(state.target_user_ids))
      : [],
    can_post_bulletin: Boolean(state.can_post_bulletin),
    monthly_bulletin_posts: topMonthlyBulletins,
    max_active_bulletins: topActiveBulletins,
    max_monthly_posts: topMonthlyBulletins,
    max_images_per_post: Math.max(
      0,
      Math.min(10, Math.floor(Number(state.max_images_per_post) || 0))
    ),
    allow_youtube: Boolean(state.allow_youtube),
    max_gallery_photos: topGalleryPhotos,
    max_360_views: top360Views,
    can_accept_bookings: Boolean(state.can_accept_bookings),
    can_use_seat_builder: Boolean(state.can_use_seat_builder),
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
        !state.max_listings.unlimited && state.max_listings.value === 1 ? '' : 's'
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

  if (state.can_use_pos) {
    lines.push('Counter POS Billing & 80mm Thermal Receipts');
  }
  if (state.online_payment) {
    lines.push('Protected Online UPI Checkout');
  }
  if (state.shop_basket_checkout && isPositiveQuota(state.max_marketplace_items)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.max_marketplace_items)} Shop & Catalogue Items`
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
    const unitLabel = isPositiveQuota(state.max_bookable_resources)
      ? ` (${prefix}${formatQuotaLabel(state.max_bookable_resources)} Units)`
      : '';
    lines.push(
      `Online Bookings Engine${unitLabel}${state.can_use_seat_builder ? ' + 2D Seat Builder' : ''}`
    );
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
    lines.push(`${prefix}${formatQuotaLabel(state.max_360_views)} 360° Virtual Tour Views`);
  }
  if (state.featured_boost_enabled && isPositiveQuota(state.active_boost_slots)) {
    lines.push(
      `${prefix}${formatQuotaLabel(state.active_boost_slots)} Featured Spotlight Boost Slot${
        !state.active_boost_slots.unlimited && state.active_boost_slots.value === 1
          ? ''
          : 's'
      }`
    );
  }

  return lines.slice(0, 8);
}
