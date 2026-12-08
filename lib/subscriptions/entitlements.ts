'use client';

import { useCallback, useEffect, useState } from 'react';
import type { NestedCategoryNode } from '@/lib/config/types';
import type {
  AddonAppliesTo,
  AddonDurationMode,
  EligibleBaseScope,
} from '@/lib/subscriptions/plan-form-serializer';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { categoryNodeMatchesEntitlementScope } from '@/lib/taxonomy/categories';
import { LISTING_VERTICALS, type ListingVertical } from '@/lib/verticals/types';

export interface SubscriptionPlanAddonRules {
  addon_duration_mode?: AddonDurationMode | null;
  addon_applies_to?: AddonAppliesTo | null;
  max_stack_qty?: number | null;
  eligible_base_scope?: EligibleBaseScope | null;
  eligible_base_plan_ids?: string[] | null;
  prorate_coterm?: boolean | null;
}

export interface SubscriptionPlanRecord extends SubscriptionPlanAddonRules {
  id: string;
  slug: string;
  name: string;
  title?: string | null;
  tagline?: string | null;
  info?: string | null;
  highlights?: string[] | null;
  price_inr: number;
  original_price_inr?: number | null;
  duration_days: number;
  billing_cycle?: string | null;
  is_active: boolean;
  is_archived?: boolean | null;
  is_default_free?: boolean | null;
  is_addon?: boolean | null;
  addon_type?: string | null;
  is_custom_plan?: boolean | null;
  is_featured?: boolean | null;
  is_popular?: boolean | null;
  is_public_comparison?: boolean | null;
  plan_scope?: string | null;
  sort_order?: number | null;
  display_order?: number | null;
  trial_days?: number | null;
  auto_trial_on_approval?: boolean | null;
  grace_period_days?: number | null;
  applicable_roles?: string[] | null;
  applicable_root_keys?: string[] | null;
  applicable_category_ids?: string[] | null;
  applicable_categories?: string[] | null;
  applicable_subcategories?: string[] | null;
  target_verticals?: string[] | null;
  target_scope?: 'public' | 'selected_users' | string | null;
  target_user_ids?: string[] | null;
  can_post_bulletin?: boolean | null;
  monthly_bulletin_posts?: number | null;
  max_active_bulletins?: number | null;
  max_monthly_posts?: number | null;
  max_images_per_post?: number | null;
  allow_youtube?: boolean | null;
  allow_listing_youtube?: boolean | null;
  max_youtube_videos_per_listing?: number | null;
  max_gallery_photos?: number | null;
  max_360_views?: number | null;
  can_accept_bookings?: boolean | null;
  can_use_seat_builder?: boolean | null;
  max_bookable_resources?: number | null;
  can_use_pos?: boolean | null;
  entitlements?: Record<string, unknown> | null;
  features?: Record<string, unknown> | null;
  limits?: Record<string, unknown> | null;
}

export interface UserSubscriptionRecord {
  id: string;
  user_id: string;
  plan_id: string;
  listing_id?: string | null;
  status: string;
  starts_at?: string | null;
  ends_at?: string | null;
  expires_at?: string | null;
  parent_subscription_id?: string | null;
  stack_quantity?: number | null;
  custom_overrides?: Record<string, unknown> | null;
  entitlement_overrides?: Record<string, unknown> | null;
  override_expires_at?: string | null;
  plan?: SubscriptionPlanRecord | null;
}

export interface QuotaScopesSnapshot {
  account_wide: string[];
  per_listing: string[];
}

export interface FeatureToggleLimit {
  enabled: boolean;
  /** `null` represents Unlimited quota; `0` or positive integer is a hard cap */
  limit: number | null;
  /** Alias synchronized with `limit` for `staffing` quota clarity */
  max_staff?: number | null;
}

export type EntitlementFeatureKey =
  | 'pnd_dispatch'
  | 'online_payment'
  | 'print_order'
  | 'real_estate_poly'
  | 'staffing'
  | 'bulletins'
  | 'bookings'
  | 'panorama_360'
  | 'featured_boost';

export interface PlanEntitlements {
  allowed_listing_types: ListingVertical[];
  /** `null` = unlimited */
  max_listings: number | null;
  /** `null` = unlimited */
  max_marketplace_items: number | null;
  /** v31a: Storage-saving per-listing gallery photos cap (`null` = unlimited) */
  max_gallery_photos: number | null;
  /** v31a: Storage-saving per-listing 360° panorama views cap (`null` = unlimited) */
  max_360_views: number | null;
  /** v40-I: YouTube showcase embeds on listings & demo video per product/dish */
  allow_listing_youtube: boolean;
  /** v40-I: Max YouTube videos per listing (`null` = unlimited, `0` = disabled) */
  max_youtube_videos_per_listing: number | null;
  pnd_dispatch: FeatureToggleLimit;
  online_payment: FeatureToggleLimit;
  print_order: FeatureToggleLimit;
  real_estate_poly: FeatureToggleLimit;
  staffing: FeatureToggleLimit;
  bulletins: FeatureToggleLimit;
  bookings: FeatureToggleLimit;
  panorama_360: FeatureToggleLimit;
  featured_boost: FeatureToggleLimit;
  /** v17b: Server-enforced auto-verification for listings created by subscribers */
  auto_verify_listings: boolean;
  /** v17b: Server-enforced auto-verification for bulletins published by subscribers */
  auto_verify_bulletins: boolean;
  /** v36b: Multi-vertical POS Counter & Shift Register entitlement */
  can_use_pos: boolean;
}

export type PlanEntitlementsOverride = Partial<{
  allowed_listing_types: ListingVertical[];
  max_listings: number | null;
  max_marketplace_items: number | null;
  max_gallery_photos: number | null;
  max_360_views: number | null;
  allow_listing_youtube: boolean;
  max_youtube_videos_per_listing: number | null;
  pnd_dispatch: Partial<FeatureToggleLimit>;
  online_payment: Partial<FeatureToggleLimit>;
  print_order: Partial<FeatureToggleLimit>;
  real_estate_poly: Partial<FeatureToggleLimit>;
  staffing: Partial<FeatureToggleLimit>;
  bulletins: Partial<FeatureToggleLimit>;
  bookings: Partial<FeatureToggleLimit>;
  panorama_360: Partial<FeatureToggleLimit>;
  featured_boost: Partial<FeatureToggleLimit>;
  auto_verify_listings: boolean;
  auto_verify_bulletins: boolean;
  can_use_pos: boolean;
}>;

export interface EffectiveEntitlementsSnapshot extends PlanEntitlements {
  is_free_baseline: boolean;
  has_active_subscription: boolean;
  subscription_status: string;
  ends_at: string | null;
  is_super_admin_bypass: boolean;
  active_plan_ids: string[];
  /** v40-C1: Active stackable add-on plan UUIDs layered on top of Base Plan */
  active_addon_ids?: string[];
  /** v40-C1: Canonical Account-wide vs. Per-Listing quota scope metadata */
  quota_scopes?: QuotaScopesSnapshot;
  /** v16b hierarchical scope: fixed L1 root_keys covered by active plans (or ['*'] for wildcard) */
  allowed_root_keys: string[];
  /** v16b hierarchical scope: specific L1/L2/L3 category UUIDs covered by active plans */
  allowed_category_ids: string[];
}

export interface EntitlementFeatureMeta {
  key: EntitlementFeatureKey;
  label: string;
  description: string;
  unitLabel: string;
  supportsNumericLimit: boolean;
}

export const CANONICAL_LISTING_TYPES: ListingVertical[] = [...LISTING_VERTICALS];

export const LISTING_VERTICAL_LABELS: Record<ListingVertical, string> = {
  general: 'General Business',
  print_digital: 'Print & Digital',
  booking_venue: 'Venue Bookings',
  shop_catalogue: 'Shop Catalogue',
  real_estate: 'Real Estate',
  restaurant_food: 'Food & Dining',
  hotel_stay: 'Hotels & Stays',
  public_civic: 'Public & Civic',
};

export const ENTITLEMENT_FEATURE_KEYS: EntitlementFeatureKey[] = [
  'pnd_dispatch',
  'online_payment',
  'print_order',
  'real_estate_poly',
  'staffing',
  'bulletins',
  'bookings',
  'panorama_360',
  'featured_boost',
];

export const ENTITLEMENT_FEATURE_META: EntitlementFeatureMeta[] = [
  {
    key: 'online_payment',
    label: 'Online UPI Checkout',
    description:
      'Allows listings owned by this subscriber to accept direct UPI payments (when enabled by system policy).',
    unitLabel: 'txns / mo',
    supportsNumericLimit: false,
  },
  {
    key: 'pnd_dispatch',
    label: 'Pick N Drop Dispatch',
    description: 'Attach instant district courier dispatch to orders and listings.',
    unitLabel: 'dispatches / mo',
    supportsNumericLimit: true,
  },
  {
    key: 'print_order',
    label: 'Print & Digital Ordering',
    description: 'Accept online document uploads, print specs, and fulfillment queues.',
    unitLabel: 'orders / mo',
    supportsNumericLimit: true,
  },
  {
    key: 'real_estate_poly',
    label: 'Real Estate Plot Polygons',
    description: 'Draw land boundary polygons with canonical m² / sq.ft measurements.',
    unitLabel: 'plots',
    supportsNumericLimit: true,
  },
  {
    key: 'staffing',
    label: 'Staff Delegation',
    description: 'Assign @username staff operators to manage listings and orders (enforced by Max Staff Quota).',
    unitLabel: 'max staff',
    supportsNumericLimit: true,
  },
  {
    key: 'bulletins',
    label: 'Community Bulletins',
    description: 'Publish announcements, offers, and notices to the District Bulletin Board.',
    unitLabel: 'active posts',
    supportsNumericLimit: true,
  },
  {
    key: 'bookings',
    label: 'Venue & Room Bookings',
    description: 'Enable slot calendars for sports venues, halls, hotels, and homestays.',
    unitLabel: 'resources',
    supportsNumericLimit: true,
  },
  {
    key: 'panorama_360',
    label: '360° Virtual Tours',
    description: 'Upload interactive equirectangular 360° panoramas on listings.',
    unitLabel: 'panoramas',
    supportsNumericLimit: true,
  },
  {
    key: 'featured_boost',
    label: 'Featured Spotlight Boost',
    description: 'Eligible for priority placement and featured badges in Explore.',
    unitLabel: 'boost slots',
    supportsNumericLimit: true,
  },
];

export const SUBSCRIPTION_ROLE_OPTIONS = [
  { id: 'user', label: 'Registered User' },
  { id: 'visitor', label: 'Visitor' },
  { id: 'owner', label: 'Business Owner' },
  { id: 'service_provider', label: 'Service Provider' },
  { id: 'partner', label: 'Partner' },
  { id: 'staff', label: 'Staff' },
  { id: 'driver', label: 'Driver / Fleet' },
  { id: 'hub_manager', label: 'Hub Manager' },
  { id: 'admin', label: 'Admin' },
] as const;

export const FREE_BASELINE_ENTITLEMENTS: PlanEntitlements = {
  allowed_listing_types: [
    'general',
    'shop_catalogue',
    'restaurant_food',
    'booking_venue',
    'hotel_stay',
    'print_digital',
    'real_estate',
  ],
  max_listings: 1,
  max_marketplace_items: 5,
  max_gallery_photos: 4,
  max_360_views: 0,
  allow_listing_youtube: false,
  max_youtube_videos_per_listing: 0,
  pnd_dispatch: { enabled: false, limit: 0 },
  online_payment: { enabled: false, limit: null },
  print_order: { enabled: false, limit: 0 },
  real_estate_poly: { enabled: false, limit: 0 },
  staffing: { enabled: false, limit: 0, max_staff: 0 },
  bulletins: { enabled: false, limit: 0 },
  bookings: { enabled: false, limit: 0 },
  panorama_360: { enabled: false, limit: 0 },
  featured_boost: { enabled: false, limit: 0 },
  auto_verify_listings: false,
  auto_verify_bulletins: false,
  can_use_pos: false,
};

export const FREE_BASELINE_SNAPSHOT: EffectiveEntitlementsSnapshot = {
  ...FREE_BASELINE_ENTITLEMENTS,
  is_free_baseline: true,
  has_active_subscription: false,
  subscription_status: 'none',
  ends_at: null,
  is_super_admin_bypass: false,
  active_plan_ids: [],
  allowed_root_keys: [
    'general',
    'shop_catalogue',
    'restaurant_food',
    'booking_venue',
    'hotel_stay',
    'print_digital',
    'real_estate',
  ],
  allowed_category_ids: [],
};

const VALID_VERTICAL_SET = new Set<string>(CANONICAL_LISTING_TYPES);

function parseNullableLimit(
  value: unknown,
  fallback: number | null
): number | null {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value < 0) return null;
    return Math.floor(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      if (parsed < 0) return null;
      return Math.floor(parsed);
    }
  }
  return fallback;
}

function parseFeatureToggleLimit(
  raw: unknown,
  fallback: FeatureToggleLimit,
  syncMaxStaff = false
): FeatureToggleLimit {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const enabled =
      typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled;
    const rawQuota =
      syncMaxStaff && 'max_staff' in obj
        ? obj.max_staff
        : 'limit' in obj
          ? obj.limit
          : undefined;
    const limit =
      rawQuota !== undefined
        ? parseNullableLimit(rawQuota, fallback.limit)
        : fallback.limit;
    if (syncMaxStaff) {
      const normalizedQuota = enabled ? limit : 0;
      return {
        enabled,
        limit: normalizedQuota,
        max_staff: normalizedQuota,
      };
    }
    return { enabled, limit };
  }
  if (typeof raw === 'boolean') {
    const quota = raw ? null : 0;
    return syncMaxStaff
      ? { enabled: raw, limit: quota, max_staff: quota }
      : { enabled: raw, limit: quota };
  }
  return syncMaxStaff
    ? {
        ...fallback,
        max_staff: fallback.max_staff ?? fallback.limit,
      }
    : { ...fallback };
}

export function normalizePlanEntitlements(
  raw: unknown,
  fallback: PlanEntitlements = FREE_BASELINE_ENTITLEMENTS
): PlanEntitlements {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const rawTypes = Array.isArray(src.allowed_listing_types)
    ? src.allowed_listing_types
        .map((t) => String(t))
        .filter((t): t is ListingVertical => VALID_VERTICAL_SET.has(t))
    : fallback.allowed_listing_types;

  const allowed_listing_types =
    rawTypes.length > 0 ? Array.from(new Set(rawTypes)) : [...fallback.allowed_listing_types];

  return {
    allowed_listing_types,
    max_listings:
      'max_listings' in src
        ? parseNullableLimit(src.max_listings, fallback.max_listings)
        : fallback.max_listings,
    max_marketplace_items:
      'max_marketplace_items' in src
        ? parseNullableLimit(
            src.max_marketplace_items,
            fallback.max_marketplace_items
          )
        : fallback.max_marketplace_items,
    max_gallery_photos:
      'max_gallery_photos' in src
        ? parseNullableLimit(
            src.max_gallery_photos,
            fallback.max_gallery_photos
          )
        : fallback.max_gallery_photos,
    max_360_views:
      'max_360_views' in src
        ? parseNullableLimit(src.max_360_views, fallback.max_360_views)
        : 'panorama_360' in src &&
            typeof src.panorama_360 === 'object' &&
            src.panorama_360 !== null
          ? parseFeatureToggleLimit(src.panorama_360, fallback.panorama_360).limit
          : fallback.max_360_views,
    allow_listing_youtube: (() => {
      if (typeof src.allow_listing_youtube === 'boolean') {
        return src.allow_listing_youtube;
      }
      if (
        src.youtube_embeds &&
        typeof src.youtube_embeds === 'object' &&
        !Array.isArray(src.youtube_embeds) &&
        typeof (src.youtube_embeds as Record<string, unknown>).enabled === 'boolean'
      ) {
        return Boolean((src.youtube_embeds as Record<string, unknown>).enabled);
      }
      if (
        src.features &&
        typeof src.features === 'object' &&
        !Array.isArray(src.features) &&
        typeof (src.features as Record<string, unknown>).listing_youtube_embeds ===
          'boolean'
      ) {
        return Boolean(
          (src.features as Record<string, unknown>).listing_youtube_embeds
        );
      }
      return fallback.allow_listing_youtube;
    })(),
    max_youtube_videos_per_listing: (() => {
      if ('max_youtube_videos_per_listing' in src) {
        return parseNullableLimit(
          src.max_youtube_videos_per_listing,
          fallback.max_youtube_videos_per_listing
        );
      }
      if (
        src.youtube_embeds &&
        typeof src.youtube_embeds === 'object' &&
        !Array.isArray(src.youtube_embeds) &&
        'max_per_listing' in (src.youtube_embeds as Record<string, unknown>)
      ) {
        return parseNullableLimit(
          (src.youtube_embeds as Record<string, unknown>).max_per_listing,
          fallback.max_youtube_videos_per_listing
        );
      }
      if (
        src.limits &&
        typeof src.limits === 'object' &&
        !Array.isArray(src.limits) &&
        'max_youtube_videos_per_listing' in (src.limits as Record<string, unknown>)
      ) {
        return parseNullableLimit(
          (src.limits as Record<string, unknown>).max_youtube_videos_per_listing,
          fallback.max_youtube_videos_per_listing
        );
      }
      return fallback.max_youtube_videos_per_listing;
    })(),
    pnd_dispatch: parseFeatureToggleLimit(
      src.pnd_dispatch,
      fallback.pnd_dispatch
    ),
    online_payment: parseFeatureToggleLimit(
      src.online_payment,
      fallback.online_payment
    ),
    print_order: parseFeatureToggleLimit(src.print_order, fallback.print_order),
    real_estate_poly: parseFeatureToggleLimit(
      src.real_estate_poly,
      fallback.real_estate_poly
    ),
    staffing: parseFeatureToggleLimit(src.staffing, fallback.staffing, true),
    bulletins: parseFeatureToggleLimit(src.bulletins, fallback.bulletins),
    bookings: parseFeatureToggleLimit(src.bookings, fallback.bookings),
    panorama_360: parseFeatureToggleLimit(
      src.panorama_360,
      fallback.panorama_360
    ),
    featured_boost: parseFeatureToggleLimit(
      src.featured_boost,
      fallback.featured_boost
    ),
    auto_verify_listings:
      typeof src.auto_verify_listings === 'boolean'
        ? src.auto_verify_listings
        : fallback.auto_verify_listings,
    auto_verify_bulletins:
      typeof src.auto_verify_bulletins === 'boolean'
        ? src.auto_verify_bulletins
        : fallback.auto_verify_bulletins,
    can_use_pos:
      typeof src.can_use_pos === 'boolean'
        ? src.can_use_pos
        : fallback.can_use_pos,
  };
}

export function mergeEntitlements(
  base: PlanEntitlements,
  overrides?: PlanEntitlementsOverride | Record<string, unknown> | null
): PlanEntitlements {
  if (!overrides || typeof overrides !== 'object') {
    return normalizePlanEntitlements(base);
  }
  const ov = overrides as Record<string, unknown>;
  const normalizedBase = normalizePlanEntitlements(base);
  const next: PlanEntitlements = { ...normalizedBase };

  if (Array.isArray(ov.allowed_listing_types)) {
    const filtered = ov.allowed_listing_types
      .map((t) => String(t))
      .filter((t): t is ListingVertical => VALID_VERTICAL_SET.has(t));
    if (filtered.length > 0) {
      next.allowed_listing_types = Array.from(new Set(filtered));
    }
  }

  if ('max_listings' in ov) {
    next.max_listings = parseNullableLimit(
      ov.max_listings,
      normalizedBase.max_listings
    );
  }
  if ('max_marketplace_items' in ov) {
    next.max_marketplace_items = parseNullableLimit(
      ov.max_marketplace_items,
      normalizedBase.max_marketplace_items
    );
  }
  if ('max_gallery_photos' in ov) {
    next.max_gallery_photos = parseNullableLimit(
      ov.max_gallery_photos,
      normalizedBase.max_gallery_photos
    );
  }
  if ('max_360_views' in ov) {
    next.max_360_views = parseNullableLimit(
      ov.max_360_views,
      normalizedBase.max_360_views
    );
  }
  if (typeof ov.allow_listing_youtube === 'boolean') {
    next.allow_listing_youtube = ov.allow_listing_youtube;
  }
  if ('max_youtube_videos_per_listing' in ov) {
    next.max_youtube_videos_per_listing = parseNullableLimit(
      ov.max_youtube_videos_per_listing,
      normalizedBase.max_youtube_videos_per_listing
    );
  }
  if (typeof ov.auto_verify_listings === 'boolean') {
    next.auto_verify_listings = ov.auto_verify_listings;
  }
  if (typeof ov.auto_verify_bulletins === 'boolean') {
    next.auto_verify_bulletins = ov.auto_verify_bulletins;
  }
  if (typeof ov.can_use_pos === 'boolean') {
    next.can_use_pos = ov.can_use_pos;
  }

  for (const key of ENTITLEMENT_FEATURE_KEYS) {
    if (key in ov && ov[key] !== undefined) {
      next[key] = parseFeatureToggleLimit(
        ov[key],
        normalizedBase[key],
        key === 'staffing'
      );
    }
  }

  return next;
}

export function normalizeEffectiveSnapshot(
  raw: unknown
): EffectiveEntitlementsSnapshot {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const entitlements = normalizePlanEntitlements(src);
  const rawAllowedRootKeys = Array.isArray(src.allowed_root_keys)
    ? src.allowed_root_keys.map((k) => String(k).trim()).filter(Boolean)
    : [];
  const rawAllowedCategoryIds = Array.isArray(src.allowed_category_ids)
    ? src.allowed_category_ids.map((id) => String(id).trim()).filter(Boolean)
    : [];

  const rawQuotaScopes =
    src.quota_scopes && typeof src.quota_scopes === 'object'
      ? (src.quota_scopes as Record<string, unknown>)
      : null;
  const quotaScopes: QuotaScopesSnapshot | undefined = rawQuotaScopes
    ? {
        account_wide: Array.isArray(rawQuotaScopes.account_wide)
          ? rawQuotaScopes.account_wide.map((k) => String(k))
          : [],
        per_listing: Array.isArray(rawQuotaScopes.per_listing)
          ? rawQuotaScopes.per_listing.map((k) => String(k))
          : [],
      }
    : undefined;

  return {
    ...entitlements,
    is_free_baseline:
      typeof src.is_free_baseline === 'boolean' ? src.is_free_baseline : true,
    has_active_subscription:
      typeof src.has_active_subscription === 'boolean'
        ? src.has_active_subscription
        : false,
    subscription_status: String(src.subscription_status || 'none'),
    ends_at: typeof src.ends_at === 'string' ? src.ends_at : null,
    is_super_admin_bypass: Boolean(src.is_super_admin_bypass),
    active_plan_ids: Array.isArray(src.active_plan_ids)
      ? src.active_plan_ids.map((id) => String(id))
      : [],
    active_addon_ids: Array.isArray(src.active_addon_ids)
      ? src.active_addon_ids.map((id) => String(id))
      : [],
    ...(quotaScopes ? { quota_scopes: quotaScopes } : {}),
    allowed_root_keys:
      rawAllowedRootKeys.length > 0
        ? Array.from(new Set(rawAllowedRootKeys))
        : [...entitlements.allowed_listing_types],
    allowed_category_ids: Array.from(new Set(rawAllowedCategoryIds)),
  };
}

export async function fetchEffectiveEntitlements(
  userId: string | null | undefined,
  listingId?: string | null
): Promise<EffectiveEntitlementsSnapshot> {
  if (!userId || !isSupabaseConfigured()) {
    return FREE_BASELINE_SNAPSHOT;
  }

  try {
    const { data, error } = await supabase.rpc('get_effective_entitlements', {
      p_user_id: userId,
      p_listing_id: listingId ?? null,
    });

    if (error || !data) {
      return FREE_BASELINE_SNAPSHOT;
    }

    return normalizeEffectiveSnapshot(data);
  } catch {
    return FREE_BASELINE_SNAPSHOT;
  }
}

export interface UseEntitlementsResult {
  entitlements: EffectiveEntitlementsSnapshot;
  isLoading: boolean;
  error: string | null;
  hasFeature: (feature: EntitlementFeatureKey) => boolean;
  getLimit: (feature: EntitlementFeatureKey) => number | null;
  canCreateListingType: (vertical: ListingVertical) => boolean;
  canUseCategory: (node: NestedCategoryNode) => boolean;
  refresh: () => Promise<void>;
}

export function useEntitlements(
  userId?: string | null,
  listingId?: string | null
): UseEntitlementsResult {
  const [entitlements, setEntitlements] =
    useState<EffectiveEntitlementsSnapshot>(FREE_BASELINE_SNAPSHOT);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId || !isSupabaseConfigured()) {
      setEntitlements(FREE_BASELINE_SNAPSHOT);
      setIsLoading(false);
      setError(null);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchEffectiveEntitlements(userId, listingId);
      setEntitlements(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load entitlements.'
      );
      setEntitlements(FREE_BASELINE_SNAPSHOT);
    } finally {
      setIsLoading(false);
    }
  }, [userId, listingId]);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const hasFeature = useCallback(
    (feature: EntitlementFeatureKey): boolean => {
      if (entitlements.is_super_admin_bypass) return true;
      return Boolean(entitlements[feature]?.enabled);
    },
    [entitlements]
  );

  const getLimit = useCallback(
    (feature: EntitlementFeatureKey): number | null => {
      if (entitlements.is_super_admin_bypass) return null;
      return entitlements[feature]?.limit ?? 0;
    },
    [entitlements]
  );

  const canCreateListingType = useCallback(
    (vertical: ListingVertical): boolean => {
      if (entitlements.is_super_admin_bypass) return true;
      if (entitlements.allowed_root_keys.includes('*')) return true;
      return (
        entitlements.allowed_listing_types.includes(vertical) ||
        entitlements.allowed_root_keys.includes(vertical)
      );
    },
    [entitlements]
  );

  const canUseCategory = useCallback(
    (node: NestedCategoryNode): boolean => {
      if (entitlements.is_super_admin_bypass) return true;
      return categoryNodeMatchesEntitlementScope(node, {
        allowedCategoryIds: entitlements.allowed_category_ids,
        allowedRootKeys: entitlements.allowed_root_keys,
        allowedListingTypes: entitlements.allowed_listing_types,
      });
    },
    [entitlements]
  );

  return {
    entitlements,
    isLoading,
    error,
    hasFeature,
    getLimit,
    canCreateListingType,
    canUseCategory,
    refresh: load,
  };
}

export interface OwnerCapabilitiesSnapshot {
  isLoading: boolean;
  planName: string;
  isFreeTier: boolean;
  isSuperAdminBypass: boolean;
  canUsePos: boolean;
  canPostBulletin: boolean;
  monthlyBulletinPosts: number;
  canAcceptBookings: boolean;
  canUseSeatBuilder: boolean;
  maxBookableResources: number | null;
  maxGalleryPhotos: number;
  max360Views: number;
  allowListingYoutube: boolean;
  /** `null` = Unlimited, `0` = disabled */
  maxYoutubeVideosPerListing: number | null;
}

export const DEFAULT_LOCKED_OWNER_CAPABILITIES: OwnerCapabilitiesSnapshot = {
  isLoading: false,
  planName: 'Free Default Tier',
  isFreeTier: true,
  isSuperAdminBypass: false,
  canUsePos: false,
  canPostBulletin: false,
  monthlyBulletinPosts: 0,
  canAcceptBookings: false,
  canUseSeatBuilder: false,
  maxBookableResources: 0,
  maxGalleryPhotos: 4,
  max360Views: 0,
  allowListingYoutube: false,
  maxYoutubeVideosPerListing: 0,
};

export async function resolveOwnerCapabilities(params: {
  ownerId?: string | null;
  listingId?: string | null;
  isSuperAdmin?: boolean;
}): Promise<OwnerCapabilitiesSnapshot> {
  const { ownerId, listingId, isSuperAdmin = false } = params;

  if (isSuperAdmin) {
    return {
      isLoading: false,
      planName: 'Superadmin Unlimited',
      isFreeTier: false,
      isSuperAdminBypass: true,
      canUsePos: true,
      canPostBulletin: true,
      monthlyBulletinPosts: 999,
      canAcceptBookings: true,
      canUseSeatBuilder: true,
      maxBookableResources: null,
      maxGalleryPhotos: 15,
      max360Views: 8,
      allowListingYoutube: true,
      maxYoutubeVideosPerListing: null,
    };
  }

  if (!isSupabaseConfigured()) {
    return DEFAULT_LOCKED_OWNER_CAPABILITIES;
  }

  let resolvedOwnerId = ownerId || null;
  if (!resolvedOwnerId && listingId) {
    try {
      const { data: listingRow } = await supabase
        .from('listings')
        .select('owner_id')
        .eq('id', listingId)
        .maybeSingle();
      if (listingRow && typeof listingRow.owner_id === 'string') {
        resolvedOwnerId = listingRow.owner_id;
      }
    } catch {
      // non-blocking
    }
  }

  if (!resolvedOwnerId) {
    return DEFAULT_LOCKED_OWNER_CAPABILITIES;
  }

  try {
    const nowIso = new Date().toISOString();
    const colsFull =
      'id, name, is_default_free, is_addon, addon_type, price_inr, can_use_pos, can_post_bulletin, monthly_bulletin_posts, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, allow_listing_youtube, max_youtube_videos_per_listing, entitlements';
    const colsFallback =
      'id, name, is_default_free, price_inr, monthly_bulletin_posts, max_gallery_photos, max_360_views, entitlements';

    const querySubs = async (cols: string) =>
      supabase
        .from('user_subscriptions')
        .select(`id, status, expires_at, entitlement_overrides, plan:subscription_plans(${cols})`)
        .eq('user_id', resolvedOwnerId!)
        .in('status', ['active', 'trialing'])
        .gt('expires_at', nowIso)
        .order('expires_at', { ascending: false })
        .limit(10);

    let subRes = await querySubs(colsFull);
    if (
      subRes.error &&
      /(can_use_pos|is_addon|addon_type|can_post_bulletin|can_accept_bookings|can_use_seat_builder|max_bookable_resources|allow_listing_youtube|max_youtube_videos_per_listing|entitlement_overrides)/i.test(
        subRes.error.message
      )
    ) {
      subRes = (await supabase
        .from('user_subscriptions')
        .select(`id, status, expires_at, plan:subscription_plans(${colsFallback})`)
        .eq('user_id', resolvedOwnerId!)
        .in('status', ['active', 'trialing'])
        .gt('expires_at', nowIso)
        .order('expires_at', { ascending: false })
        .limit(10)) as unknown as typeof subRes;
    }

    const subRows = Array.isArray(subRes.data)
      ? (subRes.data as unknown as Array<Record<string, unknown>>)
      : [];

    let basePlanObj: Record<string, unknown> | null = null;
    let baseSubRow: Record<string, unknown> | null = null;
    const addonPlanObjs: Array<Record<string, unknown>> = [];

    for (const row of subRows) {
      const p = row.plan
        ? Array.isArray(row.plan)
          ? ((row.plan[0] as Record<string, unknown>) ?? null)
          : (row.plan as Record<string, unknown>)
        : null;
      if (!p) continue;
      if (p.is_addon === true) {
        addonPlanObjs.push(p);
      } else if (!basePlanObj) {
        basePlanObj = p;
        baseSubRow = row;
      }
    }

    if (!basePlanObj) {
      let freeRes = await supabase
        .from('subscription_plans')
        .select(colsFull)
        .eq('is_default_free', true)
        .limit(1)
        .maybeSingle();
      if (
        freeRes.error &&
        /(can_use_pos|is_addon|addon_type|can_post_bulletin|can_accept_bookings|can_use_seat_builder|max_bookable_resources|allow_listing_youtube|max_youtube_videos_per_listing)/i.test(
          freeRes.error.message
        )
      ) {
        freeRes = (await supabase
          .from('subscription_plans')
          .select(colsFallback)
          .eq('is_default_free', true)
          .limit(1)
          .maybeSingle()) as typeof freeRes;
      }
      if (freeRes.data) {
        basePlanObj = freeRes.data as Record<string, unknown>;
      }
    }

    if (!basePlanObj) {
      return DEFAULT_LOCKED_OWNER_CAPABILITIES;
    }

    let listingPosToggleOff = false;
    if (listingId) {
      try {
        const { data: lRow } = await supabase
          .from('listings')
          .select('feature_config, listing_vertical, root_key, category')
          .eq('id', listingId)
          .maybeSingle();
        if (lRow) {
          const vert = String(
            lRow.root_key || lRow.listing_vertical || lRow.category || ''
          ).toLowerCase();
          if (vert === 'real_estate' || vert === 'public_civic') {
            listingPosToggleOff = true;
          }
          const fc =
            lRow.feature_config && typeof lRow.feature_config === 'object'
              ? (lRow.feature_config as Record<string, unknown>)
              : {};
          if (fc.pos_counter === false) {
            listingPosToggleOff = true;
          }
        }
      } catch {
        // non-blocking
      }
    }

    const isDefaultFree = Boolean(basePlanObj.is_default_free);
    const priceInr = Number(basePlanObj.price_inr ?? 0);
    const ent =
      basePlanObj.entitlements && typeof basePlanObj.entitlements === 'object'
        ? (basePlanObj.entitlements as Record<string, unknown>)
        : {};
    const entBulletins =
      ent.bulletins && typeof ent.bulletins === 'object'
        ? (ent.bulletins as Record<string, unknown>)
        : {};
    const entBookings =
      ent.bookings && typeof ent.bookings === 'object'
        ? (ent.bookings as Record<string, unknown>)
        : {};

    const overrides =
      baseSubRow?.entitlement_overrides &&
      typeof baseSubRow.entitlement_overrides === 'object'
        ? (baseSubRow.entitlement_overrides as {
            features?: Record<string, unknown>;
            expires_at?: string | null;
          })
        : null;
    const ovExpired =
      overrides?.expires_at &&
      Number.isFinite(Date.parse(overrides.expires_at)) &&
      Date.parse(overrides.expires_at) <= Date.now();
    const activeOvFeatures = !ovExpired ? overrides?.features || {} : {};

    const ovPos =
      typeof activeOvFeatures.can_use_pos === 'boolean'
        ? activeOvFeatures.can_use_pos
        : typeof activeOvFeatures.pos_counter === 'boolean'
          ? activeOvFeatures.pos_counter
          : null;

    const hasPosAddon = addonPlanObjs.some((ap) => {
      const apEnt =
        ap.entitlements && typeof ap.entitlements === 'object'
          ? (ap.entitlements as Record<string, unknown>)
          : {};
      return (
        ap.can_use_pos === true ||
        apEnt.can_use_pos === true ||
        ap.addon_type === 'counter_pos' ||
        String(ap.id || '').includes('counter-pos')
      );
    });

    const planPermitsPos =
      ovPos !== null
        ? ovPos
        : hasPosAddon ||
          (typeof basePlanObj.can_use_pos === 'boolean'
            ? basePlanObj.can_use_pos
            : typeof ent.can_use_pos === 'boolean'
              ? ent.can_use_pos
              : !isDefaultFree && priceInr > 0);

    const canUsePos = planPermitsPos && !listingPosToggleOff;

    const monthlyBulletinPosts = Math.max(
      0,
      Number(basePlanObj.monthly_bulletin_posts ?? entBulletins.limit ?? 0)
    );
    const canPostBulletin =
      typeof basePlanObj.can_post_bulletin === 'boolean'
        ? basePlanObj.can_post_bulletin
        : Boolean(entBulletins.enabled) || monthlyBulletinPosts > 0;
    const canAcceptBookings =
      typeof basePlanObj.can_accept_bookings === 'boolean'
        ? basePlanObj.can_accept_bookings
        : Boolean(entBookings.enabled);
    const canUseSeatBuilder =
      typeof basePlanObj.can_use_seat_builder === 'boolean'
        ? basePlanObj.can_use_seat_builder
        : false;
    const maxBookableResources =
      typeof basePlanObj.max_bookable_resources === 'number' &&
      Number.isFinite(basePlanObj.max_bookable_resources)
        ? Math.max(0, Math.floor(basePlanObj.max_bookable_resources))
        : null;

    const basePlanTitle = String(
      basePlanObj.name || (isDefaultFree ? 'Free Default Tier' : 'Active Plan')
    );
    const planName =
      addonPlanObjs.length > 0
        ? `${basePlanTitle} + ${addonPlanObjs.length} Add-On${addonPlanObjs.length > 1 ? 's' : ''}`
        : basePlanTitle;

    const entYoutube =
      ent.youtube_embeds && typeof ent.youtube_embeds === 'object'
        ? (ent.youtube_embeds as Record<string, unknown>)
        : {};
    const ovYoutube =
      typeof activeOvFeatures.allow_listing_youtube === 'boolean'
        ? activeOvFeatures.allow_listing_youtube
        : typeof activeOvFeatures.listing_youtube_embeds === 'boolean'
          ? activeOvFeatures.listing_youtube_embeds
          : null;

    const baseAllowYoutube =
      typeof basePlanObj.allow_listing_youtube === 'boolean'
        ? basePlanObj.allow_listing_youtube
        : typeof ent.allow_listing_youtube === 'boolean'
          ? ent.allow_listing_youtube
          : Boolean(entYoutube.enabled);

    const parseRawYtLimit = (val: unknown): number | null => {
      if (val === null) return null;
      if (typeof val === 'number' && Number.isFinite(val)) {
        return val < 0 ? null : Math.floor(val);
      }
      return 0;
    };

    let resolvedYtCap: number | null =
      basePlanObj.max_youtube_videos_per_listing !== undefined
        ? parseRawYtLimit(basePlanObj.max_youtube_videos_per_listing)
        : ent.max_youtube_videos_per_listing !== undefined
          ? parseRawYtLimit(ent.max_youtube_videos_per_listing)
          : entYoutube.max_per_listing !== undefined
            ? parseRawYtLimit(entYoutube.max_per_listing)
            : baseAllowYoutube
              ? 1
              : 0;

    let addonUnlocksYoutube = false;
    for (const ap of addonPlanObjs) {
      const apEnt =
        ap.entitlements && typeof ap.entitlements === 'object'
          ? (ap.entitlements as Record<string, unknown>)
          : {};
      const apYt =
        apEnt.youtube_embeds && typeof apEnt.youtube_embeds === 'object'
          ? (apEnt.youtube_embeds as Record<string, unknown>)
          : {};
      if (
        ap.allow_listing_youtube === true ||
        apEnt.allow_listing_youtube === true ||
        apYt.enabled === true
      ) {
        addonUnlocksYoutube = true;
      }
      const rawAddonCap =
        ap.max_youtube_videos_per_listing ??
        apEnt.max_youtube_videos_per_listing ??
        apYt.max_per_listing;
      if (rawAddonCap !== undefined) {
        const parsedDelta = parseRawYtLimit(rawAddonCap);
        if (parsedDelta === null) {
          resolvedYtCap = null;
          addonUnlocksYoutube = true;
        } else if (parsedDelta > 0) {
          resolvedYtCap =
            resolvedYtCap === null ? null : resolvedYtCap + parsedDelta;
          addonUnlocksYoutube = true;
        }
      }
    }

    const allowListingYoutube =
      ovYoutube !== null ? ovYoutube : baseAllowYoutube || addonUnlocksYoutube;

    return {
      isLoading: false,
      planName,
      isFreeTier: isDefaultFree && addonPlanObjs.length === 0,
      isSuperAdminBypass: false,
      canUsePos,
      canPostBulletin,
      monthlyBulletinPosts: canPostBulletin ? monthlyBulletinPosts : 0,
      canAcceptBookings,
      canUseSeatBuilder,
      maxBookableResources,
      maxGalleryPhotos: Math.max(
        1,
        Number(basePlanObj.max_gallery_photos ?? ent.max_gallery_photos ?? 4)
      ),
      max360Views: Math.max(
        0,
        Number(basePlanObj.max_360_views ?? ent.max_360_views ?? 0)
      ),
      allowListingYoutube,
      maxYoutubeVideosPerListing: allowListingYoutube ? resolvedYtCap : 0,
    };
  } catch {
    return DEFAULT_LOCKED_OWNER_CAPABILITIES;
  }
}

export function useOwnerCapabilities(
  ownerId?: string | null,
  listingId?: string | null,
  isSuperAdmin = false
): OwnerCapabilitiesSnapshot & { refresh: () => Promise<void> } {
  const [snapshot, setSnapshot] = useState<OwnerCapabilitiesSnapshot>(() =>
    isSuperAdmin
      ? {
          isLoading: false,
          planName: 'Superadmin Unlimited',
          isFreeTier: false,
          isSuperAdminBypass: true,
          canUsePos: true,
          canPostBulletin: true,
          monthlyBulletinPosts: 999,
          canAcceptBookings: true,
          canUseSeatBuilder: true,
          maxBookableResources: null,
          maxGalleryPhotos: 15,
          max360Views: 8,
          allowListingYoutube: true,
          maxYoutubeVideosPerListing: null,
        }
      : {
          ...DEFAULT_LOCKED_OWNER_CAPABILITIES,
          isLoading: Boolean(ownerId || listingId),
        }
  );

  const load = useCallback(async () => {
    if (isSuperAdmin) {
      const next = await resolveOwnerCapabilities({
        ownerId,
        listingId,
        isSuperAdmin: true,
      });
      setSnapshot(next);
      return;
    }
    if (!ownerId && !listingId) {
      setSnapshot(DEFAULT_LOCKED_OWNER_CAPABILITIES);
      return;
    }
    setSnapshot((prev) => ({ ...prev, isLoading: true }));
    const next = await resolveOwnerCapabilities({
      ownerId,
      listingId,
      isSuperAdmin: false,
    });
    setSnapshot(next);
  }, [ownerId, listingId, isSuperAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  return {
    ...snapshot,
    refresh: load,
  };
}

