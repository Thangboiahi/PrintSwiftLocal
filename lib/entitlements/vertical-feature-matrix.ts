/**
 * DD oodle — Sprint v40-N1: Vertical × Entitlement Feature Matrix
 * ----------------------------------------------------------------
 * Single source of truth that binds a listing's Primary Business Type
 * (`listing_vertical` / `root_key`) to the paid engines an owner's plan
 * actually covers. Used by BOTH client forms (ListingEditorModal, Feature
 * Switchboard) and server enforcement (mirrored 1:1 by the SQL helper
 * `public.v40n1_listing_feature_allowlist(...)` behind the listings trigger).
 *
 * Pure & isomorphic: zero React, zero Supabase, zero browser APIs
 * (strict v23b public bundle isolation).
 *
 * Rules:
 *  - All 6 commercial business types are ALWAYS selectable by KYC partners.
 *  - `general` is ALWAYS Free Directory Mode (no paid engines, ever).
 *  - Any other type runs `included_in_plan` ONLY when the owner's active
 *    paid plan covers that type's root key AND its primary paid engine;
 *    otherwise it runs in Free Directory Mode (1 photo, Call/WhatsApp/
 *    Enquiry, 0 paid engines, 0 360°, 0 YouTube).
 *  - Hybrid secondary engines are allowed only on non-`general` types, only
 *    for compatible pairs, and only when the plan covers that second type.
 */

export type CommercialVertical =
  | 'general'
  | 'print_digital'
  | 'shop_catalogue'
  | 'restaurant_food'
  | 'booking_venue'
  | 'hotel_stay';

export type ListingFeatureKey =
  | 'shop_catalogue'
  | 'restaurant_food'
  | 'print_order'
  | 'bookings'
  | 'pick_n_drop'
  | 'enquiries'
  | 'pos_counter'
  | 'staffing';

/** Paid engine keys (everything except always-free `enquiries`). */
export type PaidListingFeatureKey = Exclude<ListingFeatureKey, 'enquiries'>;

export type ListingEntitlementMode = 'included_in_plan' | 'free_directory_mode';

export const COMMERCIAL_VERTICALS: readonly CommercialVertical[] = [
  'general',
  'print_digital',
  'shop_catalogue',
  'restaurant_food',
  'booking_venue',
  'hotel_stay',
] as const;

export const LISTING_FEATURE_KEYS: readonly ListingFeatureKey[] = [
  'shop_catalogue',
  'restaurant_food',
  'print_order',
  'bookings',
  'pick_n_drop',
  'enquiries',
  'pos_counter',
  'staffing',
] as const;

export const PAID_LISTING_FEATURE_KEYS: readonly PaidListingFeatureKey[] = [
  'shop_catalogue',
  'restaurant_food',
  'print_order',
  'bookings',
  'pick_n_drop',
  'pos_counter',
  'staffing',
] as const;

export const COMMERCIAL_VERTICAL_LABELS: Record<CommercialVertical, string> = {
  general: 'General Store / Local Service',
  print_digital: 'Print & Digital Hub',
  shop_catalogue: 'Shop & Retail Catalogue',
  restaurant_food: 'Restaurant, Café & Bakery',
  booking_venue: 'Turf, Hall & Slot Booking Venue',
  hotel_stay: 'Hotel, Homestay & Lodge',
};

export const LISTING_FEATURE_LABELS: Record<ListingFeatureKey, string> = {
  shop_catalogue: 'Shop Catalogue & Orders',
  restaurant_food: 'Digital Menu & Food Orders',
  print_order: 'Online Print Orders',
  bookings: 'Bookings, Tables & Stays',
  pick_n_drop: 'Pick N Drop Delivery',
  enquiries: 'Direct Call, WhatsApp & Enquiries',
  pos_counter: 'Counter POS Desk & Barcode Billing',
  staffing: 'Staff Team Access',
};

/** Suggested plan name for each type's paid tools (plain-English upsell copy). */
export const VERTICAL_STARTER_PLAN_LABELS: Record<CommercialVertical, string | null> = {
  general: null,
  print_digital: 'Printer & Digital Starter',
  shop_catalogue: 'Shop Catalogue Starter',
  restaurant_food: 'Restaurant Starter',
  booking_venue: 'Booking Starter',
  hotel_stay: 'Hotels Starter',
};

/** The paid engine that defines each business type (its "primary module"). */
export const VERTICAL_PRIMARY_MODULE: Record<CommercialVertical, PaidListingFeatureKey | null> = {
  general: null,
  print_digital: 'print_order',
  shop_catalogue: 'shop_catalogue',
  restaurant_food: 'restaurant_food',
  booking_venue: 'bookings',
  hotel_stay: 'bookings',
};

/** Modules that structurally belong to each business type when its plan covers it. */
export const VERTICAL_NATIVE_MODULES: Record<CommercialVertical, readonly PaidListingFeatureKey[]> = {
  general: [],
  print_digital: ['print_order', 'pick_n_drop', 'pos_counter', 'staffing'],
  shop_catalogue: ['shop_catalogue', 'pick_n_drop', 'pos_counter', 'staffing'],
  restaurant_food: ['restaurant_food', 'bookings', 'pick_n_drop', 'pos_counter', 'staffing'],
  booking_venue: ['bookings', 'pos_counter', 'staffing'],
  hotel_stay: ['bookings', 'staffing'],
};

/**
 * Compatible hybrid secondary verticals (multi-vertical plans only).
 * Key = primary type; value = secondary types whose primary engine may be added.
 */
export const VERTICAL_HYBRID_SECONDARIES: Record<CommercialVertical, readonly CommercialVertical[]> = {
  general: [],
  print_digital: ['shop_catalogue'],
  shop_catalogue: ['print_digital', 'restaurant_food'],
  restaurant_food: ['shop_catalogue', 'hotel_stay'],
  booking_venue: ['shop_catalogue', 'restaurant_food'],
  hotel_stay: ['restaurant_food', 'booking_venue'],
};

/** Free Directory Mode media baseline. */
export const FREE_DIRECTORY_LIMITS = {
  maxPhotos: 1,
  max360: 0,
  maxYoutube: 0,
} as const;

type BoolLike = boolean | { enabled?: boolean | null } | null | undefined;

/**
 * Loose structural input accepted from `get_effective_entitlements()` raw
 * JSONB, `EffectiveEntitlementsSnapshot`, or a merged snapshot that also
 * carries the `features` / `limits` objects from `useEffectiveEntitlements`.
 */
export interface VerticalEntitlementInput {
  is_super_admin_bypass?: boolean | null;
  is_free_baseline?: boolean | null;
  has_active_subscription?: boolean | null;
  allowed_root_keys?: readonly string[] | null;
  allowed_listing_types?: readonly string[] | null;
  max_gallery_photos?: number | null;
  max_360_views?: number | null;
  allow_listing_youtube?: boolean | null;
  max_youtube_videos_per_listing?: number | null;
  max_marketplace_items?: number | null;
  max_menu_items?: number | null;
  print_order?: BoolLike;
  bookings?: BoolLike;
  pnd_dispatch?: BoolLike;
  pos_counter?: BoolLike;
  staffing?: BoolLike | { enabled?: boolean | null; max_staff?: number | null };
  can_use_pos?: boolean | null;
  features?: Record<string, boolean | null | undefined> | null;
  limits?: Record<string, number | null | undefined> | null;
}

export interface ListingFormEntitlements {
  vertical: CommercialVertical;
  mode: ListingEntitlementMode;
  isAdminBypass: boolean;
  /** Final allow-list per feature_config key (enquiries is always true). */
  allowedModules: Record<ListingFeatureKey, boolean>;
  /** Commercial types the owner's paid plan covers (excludes `general`). */
  coveredVerticals: CommercialVertical[];
  /** Media caps (`null` = unlimited). */
  maxPhotos: number | null;
  max360: number | null;
  maxYoutube: number | null;
  /** Plain-English reason shown when a paid toggle is locked, per key. */
  lockReasons: Partial<Record<ListingFeatureKey, string>>;
}

function readFlag(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (val && typeof val === 'object' && 'enabled' in val) {
    const e = (val as { enabled?: unknown }).enabled;
    if (typeof e === 'boolean') return e;
  }
  return undefined;
}

function readFeature(ent: VerticalEntitlementInput, ...keys: string[]): boolean | undefined {
  const feats = ent.features;
  if (!feats) return undefined;
  let sawFalse = false;
  for (const k of keys) {
    const v = feats[k];
    if (v === true) return true;
    if (v === false) sawFalse = true;
  }
  return sawFalse ? false : undefined;
}

/** `null`/negative/≥9999 → unlimited (`null`), otherwise a non-negative integer. */
function readLimit(...vals: unknown[]): number | null | undefined {
  for (const v of vals) {
    if (v === null) return null;
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (v < 0 || v >= 9999) return null;
      return Math.max(0, Math.floor(v));
    }
  }
  return undefined;
}

/** First finite numeric limit → whether it grants any capacity (-1 / 9999+ = unlimited). */
function limitGrantsCapacity(...vals: unknown[]): boolean | undefined {
  for (const v of vals) {
    if (typeof v === 'number' && Number.isFinite(v)) return v !== 0;
  }
  return undefined;
}

export function isCommercialVertical(value: unknown): value is CommercialVertical {
  return typeof value === 'string' && (COMMERCIAL_VERTICALS as readonly string[]).includes(value);
}

export function normalizeCommercialVertical(value: unknown): CommercialVertical {
  const v = String(value ?? '').trim().toLowerCase();
  return isCommercialVertical(v) ? v : 'general';
}

function rootKeyAllowed(ent: VerticalEntitlementInput, vertical: CommercialVertical): boolean {
  const roots = Array.isArray(ent.allowed_root_keys) ? ent.allowed_root_keys : [];
  const types = Array.isArray(ent.allowed_listing_types) ? ent.allowed_listing_types : [];
  if (roots.length === 0 && types.length === 0) return false;
  return roots.includes('*') || roots.includes(vertical) || (roots.length === 0 && types.includes(vertical));
}

/** Whether the owner's plan carries the primary paid engine of `vertical`. */
function engineEntitled(ent: VerticalEntitlementInput, vertical: CommercialVertical): boolean {
  switch (vertical) {
    case 'print_digital':
      return readFeature(ent, 'print_online_orders') ?? readFlag(ent.print_order) ?? false;
    case 'shop_catalogue': {
      const f = readFeature(ent, 'shop_basket_checkout');
      if (typeof f === 'boolean') return f;
      return limitGrantsCapacity(ent.max_marketplace_items, ent.limits?.max_catalogue_items) ?? false;
    }
    case 'restaurant_food': {
      const f = readFeature(ent, 'restaurant_menu_ordering');
      if (typeof f === 'boolean') return f;
      return limitGrantsCapacity(ent.max_menu_items, ent.limits?.max_menu_items) ?? false;
    }
    case 'booking_venue':
      return readFeature(ent, 'booking_slots') ?? readFlag(ent.bookings) ?? false;
    case 'hotel_stay':
      return (
        readFeature(ent, 'hotel_multi_room') ??
        readFeature(ent, 'booking_slots') ??
        readFlag(ent.bookings) ??
        false
      );
    default:
      return false;
  }
}

/** Plan-level availability of each paid module, independent of business type. */
function planModuleFlags(ent: VerticalEntitlementInput): Record<PaidListingFeatureKey, boolean> {
  const staffingObj = ent.staffing as { enabled?: boolean | null; max_staff?: number | null } | null | undefined;
  const staffEnabled =
    readFeature(ent, 'staff_delegation') ??
    readFlag(staffingObj) ??
    (typeof staffingObj?.max_staff === 'number' ? staffingObj.max_staff > 0 : undefined) ??
    false;
  return {
    print_order: engineEntitled(ent, 'print_digital'),
    shop_catalogue: engineEntitled(ent, 'shop_catalogue'),
    restaurant_food: engineEntitled(ent, 'restaurant_food'),
    bookings: Boolean(
      readFeature(
        ent,
        'booking_slots',
        'restaurant_table_booking',
        'table_bookings',
        'hotel_multi_room'
      ) === true || readFlag(ent.bookings) === true
    ),
    pick_n_drop: Boolean(
      readFeature(ent, 'pick_n_drop_merchant_dispatch', 'pick_n_drop_dispatch') === true ||
        readFlag(ent.pnd_dispatch) === true
    ),
    pos_counter: Boolean(
      readFeature(ent, 'pos_counter', 'can_use_pos', 'pos_barcode_billing') === true ||
        readFlag(ent.pos_counter) === true ||
        ent.can_use_pos === true
    ),
    staffing: staffEnabled,
  };
}

function allFalseModules(): Record<ListingFeatureKey, boolean> {
  return {
    shop_catalogue: false,
    restaurant_food: false,
    print_order: false,
    bookings: false,
    pick_n_drop: false,
    enquiries: true,
    pos_counter: false,
    staffing: false,
  };
}

/** Commercial types (excluding `general`) the owner's PAID plan covers. */
export function resolveCoveredVerticals(ent: VerticalEntitlementInput | null | undefined): CommercialVertical[] {
  if (!ent) return [];
  if (ent.is_super_admin_bypass) {
    return COMMERCIAL_VERTICALS.filter((v) => v !== 'general');
  }
  if (ent.is_free_baseline === true) return [];
  return COMMERCIAL_VERTICALS.filter(
    (v) => v !== 'general' && rootKeyAllowed(ent, v) && engineEntitled(ent, v)
  );
}

export function resolveListingFormEntitlements(
  effectiveEntitlements: VerticalEntitlementInput | null | undefined,
  primaryVertical: unknown
): ListingFormEntitlements {
  const vertical = normalizeCommercialVertical(primaryVertical);
  const ent: VerticalEntitlementInput = effectiveEntitlements || {};
  const isAdminBypass = Boolean(ent.is_super_admin_bypass);
  const coveredVerticals = resolveCoveredVerticals(ent);

  const freeResult = (reasons: Partial<Record<ListingFeatureKey, string>>): ListingFormEntitlements => ({
    vertical,
    mode: 'free_directory_mode',
    isAdminBypass,
    allowedModules: allFalseModules(),
    coveredVerticals,
    // Admin officials keep full media capacity; paid engines stay off regardless.
    maxPhotos: isAdminBypass ? null : FREE_DIRECTORY_LIMITS.maxPhotos,
    max360: isAdminBypass ? null : FREE_DIRECTORY_LIMITS.max360,
    maxYoutube: isAdminBypass ? null : FREE_DIRECTORY_LIMITS.maxYoutube,
    lockReasons: reasons,
  });

  // `general` is ALWAYS Free Directory Mode — even for admins and paid plans.
  if (vertical === 'general') {
    const reasons: Partial<Record<ListingFeatureKey, string>> = {};
    const hint = coveredVerticals[0]
      ? `Switch type to ${COMMERCIAL_VERTICAL_LABELS[coveredVerticals[0]]} to use your plan's paid tools.`
      : 'General Store / Local Service listings run in Free Directory Mode. Pick a specific business type to unlock paid tools.';
    for (const k of PAID_LISTING_FEATURE_KEYS) reasons[k] = hint;
    return freeResult(reasons);
  }

  if (isAdminBypass) {
    const allowed = allFalseModules();
    for (const k of VERTICAL_NATIVE_MODULES[vertical]) allowed[k] = true;
    for (const sec of VERTICAL_HYBRID_SECONDARIES[vertical]) {
      const mod = VERTICAL_PRIMARY_MODULE[sec];
      if (mod) allowed[mod] = true;
    }
    return {
      vertical,
      mode: 'included_in_plan',
      isAdminBypass,
      allowedModules: allowed,
      coveredVerticals,
      maxPhotos: null,
      max360: null,
      maxYoutube: null,
      lockReasons: {},
    };
  }

  const included = coveredVerticals.includes(vertical);
  if (!included) {
    const reasons: Partial<Record<ListingFeatureKey, string>> = {};
    const matching = coveredVerticals[0];
    const upgrade = VERTICAL_STARTER_PLAN_LABELS[vertical];
    const hint = matching
      ? `Switch type to ${COMMERCIAL_VERTICAL_LABELS[matching]} to use your plan's paid tools, or upgrade to ${upgrade ?? 'a matching plan'}.`
      : `Upgrade to ${upgrade ?? 'a matching plan'} to unlock these tools.`;
    for (const k of PAID_LISTING_FEATURE_KEYS) reasons[k] = hint;
    return freeResult(reasons);
  }

  const planFlags = planModuleFlags(ent);
  const allowed = allFalseModules();
  const reasons: Partial<Record<ListingFeatureKey, string>> = {};

  for (const k of VERTICAL_NATIVE_MODULES[vertical]) {
    allowed[k] = planFlags[k];
    if (!planFlags[k]) reasons[k] = `Your current plan does not include ${LISTING_FEATURE_LABELS[k]}.`;
  }

  // Hybrid secondaries: only compatible types the plan ALSO covers.
  for (const sec of VERTICAL_HYBRID_SECONDARIES[vertical]) {
    const mod = VERTICAL_PRIMARY_MODULE[sec];
    if (!mod || allowed[mod]) continue;
    if (coveredVerticals.includes(sec) && planFlags[mod]) {
      allowed[mod] = true;
      delete reasons[mod];
    }
  }

  for (const k of PAID_LISTING_FEATURE_KEYS) {
    if (!allowed[k] && !reasons[k]) {
      reasons[k] = `${LISTING_FEATURE_LABELS[k]} is not available on a ${COMMERCIAL_VERTICAL_LABELS[vertical]} listing with your current plan.`;
    }
  }

  const photos = readLimit(ent.max_gallery_photos, ent.limits?.max_gallery_photos, ent.limits?.max_media_per_listing);
  const pano = readLimit(ent.max_360_views, ent.limits?.max_360_views, ent.limits?.max_360_panoramas);
  const ytAllowed =
    Boolean(ent.allow_listing_youtube) || readFeature(ent, 'listing_youtube_embeds') === true;
  const yt = ytAllowed
    ? readLimit(ent.max_youtube_videos_per_listing, ent.limits?.max_youtube_videos_per_listing)
    : 0;

  return {
    vertical,
    mode: 'included_in_plan',
    isAdminBypass,
    allowedModules: allowed,
    coveredVerticals,
    maxPhotos: photos === undefined ? FREE_DIRECTORY_LIMITS.maxPhotos : photos,
    max360: pano === undefined ? 0 : pano,
    maxYoutube: yt === undefined ? 0 : yt,
    lockReasons: reasons,
  };
}

/**
 * Strips any disallowed / unentitled boolean from `feature_config` so UI
 * submit and server enforcement share the exact same boundary.
 * Unknown keys are preserved untouched; `enquiries` defaults to `true`.
 */
export function sanitizeListingFeatureConfig(
  rawFeatureConfig: Record<string, unknown> | null | undefined,
  effectiveEntitlements: VerticalEntitlementInput | null | undefined,
  primaryVertical: unknown
): Record<string, unknown> {
  const source =
    rawFeatureConfig && typeof rawFeatureConfig === 'object' && !Array.isArray(rawFeatureConfig)
      ? rawFeatureConfig
      : {};
  const resolved = resolveListingFormEntitlements(effectiveEntitlements, primaryVertical);
  const out: Record<string, unknown> = { ...source };
  for (const k of PAID_LISTING_FEATURE_KEYS) {
    out[k] = resolved.allowedModules[k] ? source[k] === true : false;
  }
  out.enquiries = source.enquiries === false ? false : true;
  return out;
}

/** Short pill label for a business-type selector button. */
export function resolveVerticalPlanBadge(
  effectiveEntitlements: VerticalEntitlementInput | null | undefined,
  vertical: CommercialVertical
): { mode: ListingEntitlementMode; label: string } {
  const r = resolveListingFormEntitlements(effectiveEntitlements, vertical);
  return r.mode === 'included_in_plan'
    ? { mode: r.mode, label: 'Included in Plan' }
    : { mode: r.mode, label: 'Free Directory' };
}

function pickTypedEntries<T>(
  raw: unknown,
  guard: (v: unknown) => v is T
): Record<string, T> {
  const out: Record<string, T> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (guard(v)) out[k] = v;
  }
  return out;
}

const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isNumOrNull = (v: unknown): v is number | null =>
  v === null || (typeof v === 'number' && Number.isFinite(v));

/**
 * Merges the client entitlement snapshot (`useEntitlements`) with the server
 * effective-entitlement payload (`useEffectiveEntitlements`, carries `features` /
 * `limits` + per-listing overrides) into one matrix input. The server payload wins
 * wherever it defines a value.
 */
export function mergeVerticalEntitlementInputs(
  snapshot: object | null | undefined,
  effective: object | null | undefined,
  forceAdminBypass = false
): VerticalEntitlementInput {
  const s = (snapshot ?? {}) as Record<string, unknown>;
  const e = (effective ?? {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...s };
  for (const [k, v] of Object.entries(e)) {
    if (v !== undefined) merged[k] = v;
  }
  const ov = (e.entitlement_overrides ?? {}) as { features?: unknown; limits?: unknown };
  merged.features = {
    ...pickTypedEntries(s.features, isBool),
    ...pickTypedEntries(e.features, isBool),
    ...pickTypedEntries(ov.features, isBool),
  };
  merged.limits = {
    ...pickTypedEntries(s.limits, isNumOrNull),
    ...pickTypedEntries(e.limits, isNumOrNull),
    ...pickTypedEntries(ov.limits, isNumOrNull),
  };
  merged.is_super_admin_bypass =
    forceAdminBypass || s.is_super_admin_bypass === true || e.is_super_admin_bypass === true;
  return merged as VerticalEntitlementInput;
}
