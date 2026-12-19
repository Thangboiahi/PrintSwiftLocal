/**
 * DD oodle — Standardized 30d/360d Per-Day Cost Engine & Dynamic Plan Perks Extractor
 * (Sprint v40-G)
 *
 * Pure TypeScript module (zero React hooks, zero workspace/admin imports —
 * strictly compliant with v23b public bundle isolation).
 *
 * Shared by:
 *   1. Homepage Plan Compare Strip (`components/home/LandingClient.tsx`)
 *   2. `/pricing` Cards & Side-by-Side Comparison Matrix (`components/pricing/PricingComparisonClient.tsx`)
 *   3. Superadmin Base Plan Editor Live Preview (`components/workspaces/superadmin/BasePlanEditorModal.tsx`)
 */

import {
  formatCanonicalRoleLabels,
  normalizeSubscribablePlanRoles,
} from '@/lib/auth/role-registry';
import {
  BOOKING_SUB_MODULE_KEYS,
  BOOKING_SUB_MODULE_META,
  PLAN_VERTICAL_OPTIONS,
  formatQuotaLabel,
  hydratePlanFormState,
  type PlanFormState,
  type PlanQuotaField,
} from '@/lib/subscriptions/plan-form-serializer';

export const DAYS_PER_MONTH = 30;
export const DAYS_PER_QUARTER = 90;
export const DAYS_PER_HALF_YEAR = 180;
export const DAYS_PER_YEAR = 360;

export const STANDARD_DURATION_NOTE =
  'All comparisons are calculated per day (1 month = 30 days · 1 year = 360 days).';

/**
 * Standardizes duration days for fair per-day comparisons:
 * - Legacy annual slabs (350–370 days, e.g. 365d) normalize to `360` days.
 * - Monthly slabs (28–31 days) normalize to `30` days.
 */
export function normalizeStandardDurationDays(
  durationDays: number,
  durationLabel?: string | null
): number {
  const raw = Math.max(1, Math.round(Number(durationDays) || DAYS_PER_MONTH));
  const label = String(durationLabel || '').toLowerCase();

  if ((raw >= 350 && raw <= 370) || (/annual|year/.test(label) && raw >= 350)) {
    return DAYS_PER_YEAR;
  }
  if ((raw >= 88 && raw <= 93) || (/quarter/.test(label) && raw >= 80 && raw <= 100)) {
    return DAYS_PER_QUARTER;
  }
  if ((raw >= 178 && raw <= 185) || (/half[- ]?year|6\s*mo/.test(label) && raw >= 170 && raw <= 190)) {
    return DAYS_PER_HALF_YEAR;
  }
  if ((raw >= 28 && raw <= 31) || (/month/.test(label) && raw >= 25 && raw <= 35)) {
    return DAYS_PER_MONTH;
  }
  return raw;
}

/**
 * Computes exact per-day cost in INR using standardized 30d/360d cycles.
 */
export function computePerDayPrice(
  priceInr: number,
  durationDays: number,
  durationLabel?: string | null
): number {
  const safePrice = Number(priceInr);
  if (!Number.isFinite(safePrice) || safePrice <= 0) return 0;
  const effectiveDays = normalizeStandardDurationDays(durationDays, durationLabel);
  return safePrice / effectiveDays;
}

/**
 * Formats a per-day INR value cleanly without trailing `.00`
 * (e.g., `14` → `"₹14 / day"`, `13.888` → `"₹13.89 / day"`, `0` → `"₹0 / day"`).
 */
export function formatPerDayPrice(
  priceInr: number,
  durationDays: number,
  durationLabel?: string | null
): string {
  const perDay = computePerDayPrice(priceInr, durationDays, durationLabel);
  if (perDay <= 0) return '₹0 / day';

  const rounded = Math.round(perDay * 100) / 100;
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.005;
  if (isWhole) {
    return `₹${Math.round(rounded).toLocaleString('en-IN')} / day`;
  }
  const formatted = rounded.toFixed(2).replace(/\.00$/, '');
  return `₹${formatted} / day`;
}

/**
 * Computes percentage savings strictly from the per-day rate compared to the
 * monthly (30d) per-day rate: `1 - (slabPerDay / monthlyPerDay)`.
 */
export function computeSavingsVsMonthlyPerDay(
  slabPriceInr: number,
  slabDurationDays: number,
  monthlyPriceInr: number,
  monthlyDurationDays = DAYS_PER_MONTH,
  slabDurationLabel?: string | null
): number {
  const monthlyPerDay = computePerDayPrice(monthlyPriceInr, monthlyDurationDays);
  const slabPerDay = computePerDayPrice(
    slabPriceInr,
    slabDurationDays,
    slabDurationLabel
  );
  if (monthlyPerDay <= 0 || slabPerDay <= 0 || slabPerDay >= monthlyPerDay) {
    return 0;
  }
  return Math.max(0, Math.min(99, Math.round((1 - slabPerDay / monthlyPerDay) * 100)));
}

/**
 * Clean duration suffix for display totals (`30 days`, `90 days`, `360 days`, or `Free Forever`).
 */
export function formatStandardDurationSuffix(
  durationDays: number,
  durationLabel?: string | null,
  isDefaultFree = false
): string {
  if (isDefaultFree) return 'Free Forever';
  const days = normalizeStandardDurationDays(durationDays, durationLabel);
  return `${days} days`;
}

/**
 * Formats a concise period cycle label matching the 30d/90d/360d standard
 * (e.g. "/ month (30d)", "/ quarter (90d)", "/ year (360d)", or "/ 180 days").
 */
export function formatPeriodCycleSuffix(
  durationDays: number,
  durationLabel?: string | null,
  isDefaultFree = false
): string {
  if (isDefaultFree) return 'Forever';
  const days = normalizeStandardDurationDays(durationDays, durationLabel);
  if (days === DAYS_PER_MONTH) return '/ month (30d)';
  if (days === DAYS_PER_QUARTER) return '/ quarter (90d)';
  if (days === DAYS_PER_HALF_YEAR) return '/ 6 months (180d)';
  if (days === DAYS_PER_YEAR) return '/ year (360d)';
  return `/ ${days}d`;
}

export interface PlanIsolationCandidate {
  is_active?: boolean | null;
  is_archived?: boolean | null;
  is_addon?: boolean | null;
  is_default_free?: boolean | null;
  plan_scope?: string | null;
  slug?: string | null;
  title?: string | null;
  name?: string | null;
  sort_order?: number | null;
  display_order?: number | null;
  price_inr?: number | null;
}

/**
 * Strictly identifies an active, non-archived, non-add-on public Base Plan.
 * Guarantees stackable add-ons (even legacy/malformed rows missing `is_addon`)
 * can NEVER leak into Base Plans grids, Comparison matrices, or the Homepage strip.
 */
export function isStrictPublicBasePlan(
  plan: PlanIsolationCandidate | Record<string, unknown> | null | undefined
): boolean {
  if (!plan || typeof plan !== 'object') return false;
  const p = plan as PlanIsolationCandidate;
  if (p.is_active !== true) return false;
  if (p.is_archived === true) return false;
  if (p.is_addon === true) return false;

  const scope = String(p.plan_scope || '').trim().toLowerCase();
  if (scope === 'addon_pack') return false;

  const slug = String(p.slug || '').trim().toLowerCase();
  if (slug.startsWith('addon_') || slug.startsWith('addon-')) return false;

  const title = String(p.title || p.name || '').trim();
  if (title.startsWith('+')) return false;

  return true;
}

/**
 * Strictly identifies an active, non-archived Stackable Add-On Pack.
 */
export function isStrictActiveAddonPlan(
  plan: PlanIsolationCandidate | Record<string, unknown> | null | undefined
): boolean {
  if (!plan || typeof plan !== 'object') return false;
  const p = plan as PlanIsolationCandidate;
  if (p.is_active !== true) return false;
  if (p.is_archived === true) return false;
  if (p.is_default_free === true) return false;

  const scope = String(p.plan_scope || '').trim().toLowerCase();
  const slug = String(p.slug || '').trim().toLowerCase();
  return (
    p.is_addon === true ||
    scope === 'addon_pack' ||
    slug.startsWith('addon_') ||
    slug.startsWith('addon-')
  );
}

/**
 * Resolves a plan's canonical numeric sort order (`sort_order`, falling back to `display_order`, then `999`).
 */
export function resolveCanonicalPlanSortOrder(
  plan: PlanIsolationCandidate | Record<string, unknown>
): number {
  const p = plan as PlanIsolationCandidate;
  if (p.is_default_free === true) return 0;
  const raw = p.sort_order ?? p.display_order;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 999;
}

/**
 * Canonical comparator across Admin Builder, `/pricing`, and Homepage:
 * `is_default_free DESC` -> `Number(sort_order ?? display_order ?? 999) ASC` -> `price_inr ASC`.
 */
export function sortPlansCanonical(
  a: PlanIsolationCandidate | Record<string, unknown>,
  b: PlanIsolationCandidate | Record<string, unknown>
): number {
  const aFree = Boolean((a as PlanIsolationCandidate).is_default_free);
  const bFree = Boolean((b as PlanIsolationCandidate).is_default_free);
  if (aFree !== bFree) return aFree ? -1 : 1;

  const aSort = resolveCanonicalPlanSortOrder(a);
  const bSort = resolveCanonicalPlanSortOrder(b);
  if (aSort !== bSort) return aSort - bSort;

  const aPrice = Number((a as PlanIsolationCandidate).price_inr ?? 0) || 0;
  const bPrice = Number((b as PlanIsolationCandidate).price_inr ?? 0) || 0;
  return aPrice - bPrice;
}

export type PlanPerkCategory =
  | 'storefronts'
  | 'real_estate'
  | 'vehicle_fleet'
  | 'bulletins'
  | 'staff'
  | 'boost'
  | 'media'
  | 'shop'
  | 'restaurant'
  | 'bookings'
  | 'pos'
  | 'payments'
  | 'delivery'
  | 'print'
  | 'qr'
  | 'verify'
  | 'custom';

export interface PlanDisplayPerk {
  key: string;
  label: string;
  valueLabel?: string;
  scope: 'account_wide' | 'per_listing' | 'feature';
  category: PlanPerkCategory;
  /** Concise single-line copy for plan cards and live previews */
  text: string;
}

function isPositiveQuotaField(q: PlanQuotaField | undefined): boolean {
  if (!q) return false;
  return q.unlimited || q.value > 0;
}

function isPlanFormState(
  input: PlanFormState | Record<string, unknown>
): input is PlanFormState {
  if (!input || typeof input !== 'object') return false;
  const candidate = input as Record<string, unknown>;
  return (
    typeof candidate.max_listings === 'object' &&
    candidate.max_listings !== null &&
    'unlimited' in (candidate.max_listings as Record<string, unknown>) &&
    typeof candidate.max_gallery_photos === 'object' &&
    candidate.max_gallery_photos !== null
  );
}

/**
 * Resolves either a `PlanFormState` or a raw `subscription_plans` row into a
 * normalized `PlanFormState`.
 */
export function resolvePlanFormStateForDisplay(
  input: PlanFormState | Record<string, unknown>
): PlanFormState {
  if (isPlanFormState(input)) return input;
  return hydratePlanFormState(input);
}

/**
 * Extracts ONLY enabled / positive (`> 0` or `Unlimited`) perks and quotas for a plan.
 * Zero dead `0`, disabled vertical, or `—` rows ever leak into cards or live previews.
 */
export function extractPlanDisplayPerks(
  input: PlanFormState | Record<string, unknown>
): PlanDisplayPerk[] {
  const state = resolvePlanFormStateForDisplay(input);
  const perks: PlanDisplayPerk[] = [];
  const prefix = state.is_addon ? '+' : '';

  const hasStorefronts = isPositiveQuotaField(state.max_listings);
  const hasRealEstate = isPositiveQuotaField(state.max_real_estate_listings);
  const hasVehicleSlots = isPositiveQuotaField(state.max_vehicle_listings);
  const hasVehicles = Boolean(state.vehicle_fleet_listings) || hasVehicleSlots;
  const hasListingsOrProperties = hasStorefronts || hasRealEstate || hasVehicles;

  // 1. Account-Wide Quotas
  if (hasStorefronts) {
    const val = formatQuotaLabel(state.max_listings);
    const plural = !state.max_listings.unlimited && state.max_listings.value === 1 ? '' : 's';
    perks.push({
      key: 'max_listings',
      label: 'Permanent Storefronts',
      valueLabel: `${prefix}${val}`,
      scope: 'account_wide',
      category: 'storefronts',
      text: `${prefix}${val} Permanent Storefront${plural}`,
    });
  }

  if (hasRealEstate) {
    const val = formatQuotaLabel(state.max_real_estate_listings);
    const plural =
      !state.max_real_estate_listings.unlimited &&
      state.max_real_estate_listings.value === 1
        ? ''
        : 's';
    perks.push({
      key: 'max_real_estate_listings',
      label: 'Real Estate Property Slots',
      valueLabel: `${prefix}${val}`,
      scope: 'account_wide',
      category: 'real_estate',
      text: `${prefix}${val} Active Property Slot${plural}${
        state.real_estate_poly ? ' + Boundary Polygons' : ''
      }`,
    });
  }

  if (hasVehicleSlots) {
    const val = formatQuotaLabel(state.max_vehicle_listings);
    const plural =
      !state.max_vehicle_listings.unlimited &&
      state.max_vehicle_listings.value === 1
        ? ''
        : 's';
    perks.push({
      key: 'max_vehicle_listings',
      label: 'Vehicles & Fleet Listings',
      valueLabel: `${prefix}${val}`,
      scope: 'account_wide',
      category: 'vehicle_fleet',
      text: state.is_addon
        ? `+${val} Extra Vehicle / Fleet Listing${plural}`
        : state.max_vehicle_listings.unlimited
          ? 'Unlimited Vehicle / Fleet Listings'
          : `Up to ${val} Active Vehicle / Fleet Listing${plural}`,
    });
  } else if (state.vehicle_fleet_listings) {
    perks.push({
      key: 'vehicle_fleet_listings',
      label: 'Vehicles & Fleet Listings',
      scope: 'feature',
      category: 'vehicle_fleet',
      text: 'Vehicles & Fleet Listings Enabled',
    });
  }

  if (
    state.can_use_seat_builder &&
    (hasVehicles || state.is_addon || !state.can_accept_bookings)
  ) {
    perks.push({
      key: 'can_use_seat_builder',
      label: '2D Bus & Coach Seat Map Builder',
      scope: 'feature',
      category: 'vehicle_fleet',
      text: '2D Bus & Coach Seat Map Builder',
    });
  }

  if (state.can_post_bulletin && isPositiveQuotaField(state.monthly_bulletin_posts)) {
    const val = formatQuotaLabel(state.monthly_bulletin_posts);
    const plural =
      !state.monthly_bulletin_posts.unlimited &&
      state.monthly_bulletin_posts.value === 1
        ? ''
        : 's';
    perks.push({
      key: 'monthly_bulletin_posts',
      label: 'Monthly Bulletins',
      valueLabel: `${prefix}${val}/mo`,
      scope: 'account_wide',
      category: 'bulletins',
      text: `${prefix}${val} Community Bulletin${plural} / mo`,
    });
  }

  if (state.can_post_bulletin && !hasListingsOrProperties && state.max_images_per_post > 0) {
    perks.push({
      key: 'bulletin_media',
      label: 'Bulletin Images',
      valueLabel: `${state.max_images_per_post} / post`,
      scope: 'feature',
      category: 'media',
      text: `Up to ${state.max_images_per_post} Image${
        state.max_images_per_post === 1 ? '' : 's'
      } / post${state.allow_youtube ? ' + YouTube Embeds' : ''}`,
    });
  }

  // 2. Vertical-Gated Per-Listing Quotas (ONLY for enabled verticals)
  if (state.shop_basket_checkout && isPositiveQuotaField(state.max_marketplace_items)) {
    const val = formatQuotaLabel(state.max_marketplace_items);
    perks.push({
      key: 'max_marketplace_items',
      label: 'Shop Catalogue & SKU Scan',
      valueLabel: `${prefix}${val} / shop`,
      scope: 'per_listing',
      category: 'shop',
      text: `${prefix}${val} Shop Catalogue Items / shop + SKU Barcode Scan`,
    });
  } else if (state.shop_basket_checkout) {
    perks.push({
      key: 'shop_basket_checkout',
      label: 'Shop Catalogue & SKU Scan',
      scope: 'feature',
      category: 'shop',
      text: '0% Commission Shop Cart & SKU Barcode Scan',
    });
  }

  if (state.restaurant_menu_ordering && isPositiveQuotaField(state.max_menu_items)) {
    const val = formatQuotaLabel(state.max_menu_items);
    perks.push({
      key: 'max_menu_items',
      label: 'Restaurant Digital Menu',
      valueLabel: `${prefix}${val} / restaurant`,
      scope: 'per_listing',
      category: 'restaurant',
      text: `Digital Menu (${prefix}${val} Dishes / restaurant)${
        state.restaurant_table_booking ? ' + Table Booking' : ''
      }`,
    });
  } else if (state.restaurant_table_booking) {
    perks.push({
      key: 'restaurant_table_booking',
      label: 'Dine-In Table Booking',
      scope: 'feature',
      category: 'restaurant',
      text: 'Dine-In Table Booking Enabled',
    });
  }

  if (state.can_accept_bookings) {
    const enabledSubKeys = BOOKING_SUB_MODULE_KEYS.filter((subKey) =>
      Boolean(state.booking_modules?.[subKey]?.enabled)
    );
    if (enabledSubKeys.length > 0) {
      for (const subKey of enabledSubKeys) {
        const meta = BOOKING_SUB_MODULE_META[subKey];
        const q = state.booking_modules[subKey].quota;
        const val = formatQuotaLabel(q);
        const unitName =
          !q.unlimited && q.value === 1 ? meta.singularUnit : meta.pluralUnit;
        const text = q.unlimited
          ? state.is_addon
            ? `+Unlimited ${meta.pluralUnit} / listing`
            : `Unlimited ${meta.pluralUnit}`
          : q.value > 0
            ? state.is_addon
              ? `+${val} ${unitName} / listing`
              : `Up to ${val} ${unitName}`
            : `${meta.label} Enabled`;

        perks.push({
          key: `booking_${subKey}`,
          label: meta.label,
          valueLabel:
            q.unlimited || q.value > 0
              ? `${prefix}${val} / listing`
              : 'Enabled',
          scope: 'per_listing',
          category: 'bookings',
          text,
        });
      }
    } else {
      const hasResources = isPositiveQuotaField(state.max_bookable_resources);
      const val = hasResources
        ? formatQuotaLabel(state.max_bookable_resources)
        : null;
      const extras: string[] = [];
      if (state.can_use_seat_builder) extras.push('2D Seat Map');
      if (state.hotel_multi_room) extras.push('Multi-Room');
      const extraSuffix = extras.length > 0 ? ` + ${extras.join(' & ')}` : '';
      perks.push({
        key: 'bookings',
        label: 'Online Bookings',
        valueLabel: val ? `${prefix}${val} / listing` : 'Enabled',
        scope: 'per_listing',
        category: 'bookings',
        text: val
          ? `Up to ${prefix}${val} Bookable Resources / listing${extraSuffix}`
          : `Online Bookings Engine${extraSuffix}`,
      });
    }
  }

  if (state.can_use_pos) {
    perks.push({
      key: 'can_use_pos',
      label: 'Counter POS & Barcode Billing',
      scope: 'feature',
      category: 'pos',
      text: 'Counter POS Desk, Barcode Billing & 80mm Receipts',
    });
  }

  if (state.online_payment) {
    perks.push({
      key: 'online_payment',
      label: 'Online UPI Checkout',
      scope: 'feature',
      category: 'payments',
      text: 'Protected Online UPI Checkout',
    });
  }

  if (state.pnd_dispatch) {
    perks.push({
      key: 'pnd_dispatch',
      label: 'Pick N Drop Dispatch',
      scope: 'feature',
      category: 'delivery',
      text: '1-Tap Pick N Drop Dispatch',
    });
  }

  if (state.print_order) {
    perks.push({
      key: 'print_order',
      label: 'Online Print Orders',
      scope: 'feature',
      category: 'print',
      text: state.print_custom_digital
        ? 'Online Print & Custom Design Orders'
        : 'Online Print & Digital Orders',
    });
  }

  if (state.staffing_enabled && isPositiveQuotaField(state.max_staff)) {
    const val = formatQuotaLabel(state.max_staff);
    const plural = !state.max_staff.unlimited && state.max_staff.value === 1 ? '' : 's';
    perks.push({
      key: 'max_staff',
      label: 'Delegated Staff Seats',
      valueLabel: `${prefix}${val}`,
      scope: 'account_wide',
      category: 'staff',
      text: `${prefix}${val} Delegated Staff Seat${plural}`,
    });
  }

  if (
    hasListingsOrProperties &&
    (isPositiveQuotaField(state.max_gallery_photos) ||
      isPositiveQuotaField(state.max_360_views))
  ) {
    const photosVal = isPositiveQuotaField(state.max_gallery_photos)
      ? formatQuotaLabel(state.max_gallery_photos)
      : null;
    const views360Val = isPositiveQuotaField(state.max_360_views)
      ? formatQuotaLabel(state.max_360_views)
      : null;

    let text: string;
    if (photosVal && views360Val) {
      text = `${photosVal} Gallery Photos & ${views360Val} 360° Views / listing`;
    } else if (photosVal) {
      const plural =
        !state.max_gallery_photos.unlimited && state.max_gallery_photos.value === 1
          ? ''
          : 's';
      text = `Up to ${photosVal} Gallery Photo${plural} / listing`;
    } else {
      text = `${prefix}${views360Val} 360° Virtual Tour Views / listing`;
    }

    perks.push({
      key: 'media_caps',
      label: 'Gallery & 360° Media',
      valueLabel: photosVal
        ? `${photosVal} photos${views360Val ? ` · ${views360Val} 360°` : ''}`
        : `${views360Val} 360°`,
      scope: 'per_listing',
      category: 'media',
      text,
    });
  }

  if (
    state.allow_listing_youtube ||
    (state.is_addon && isPositiveQuotaField(state.max_youtube_videos_per_listing))
  ) {
    const isUnlimitedYt = state.max_youtube_videos_per_listing.unlimited;
    const hasCountYt = state.max_youtube_videos_per_listing.value > 0;
    const ytVal = formatQuotaLabel(state.max_youtube_videos_per_listing);
    const itemSuffix = state.allow_product_youtube ? ' + Item Videos' : '';
    const ytText = isUnlimitedYt
      ? `${prefix}Unlimited YouTube Videos / listing${itemSuffix}`
      : hasCountYt
        ? `${state.is_addon ? `+${ytVal}` : `Up to ${ytVal}`} YouTube Videos / listing${itemSuffix}`
        : `YouTube Video Embeds${itemSuffix}`;

    perks.push({
      key: 'youtube_embeds',
      label: 'YouTube Video Embeds',
      valueLabel: isUnlimitedYt
        ? `${prefix}Unlimited`
        : hasCountYt
          ? `${prefix}${ytVal} / listing`
          : 'Included',
      scope: 'per_listing',
      category: 'media',
      text: ytText,
    });
  }

  if (state.featured_boost_enabled && isPositiveQuotaField(state.active_boost_slots)) {
    const val = formatQuotaLabel(state.active_boost_slots);
    const plural =
      !state.active_boost_slots.unlimited && state.active_boost_slots.value === 1
        ? ''
        : 's';
    perks.push({
      key: 'active_boost_slots',
      label: 'Featured Boost Slots',
      valueLabel: `${prefix}${val}`,
      scope: 'account_wide',
      category: 'boost',
      text: `${prefix}${val} Featured Spotlight Boost Slot${plural}`,
    });
  }

  if (state.real_estate_poly && !hasRealEstate) {
    perks.push({
      key: 'real_estate_poly',
      label: 'Boundary Polygons',
      scope: 'feature',
      category: 'real_estate',
      text: 'Interactive Property Boundary Polygons',
    });
  }

  if (state.counter_qr_posters) {
    perks.push({
      key: 'counter_qr_posters',
      label: 'Printable QR Kit Studio',
      scope: 'feature',
      category: 'qr',
      text: 'Printable QR Kit Studio (Standees, Table Tents & Signboards)',
    });
  }

  if (state.auto_verify_listings || state.auto_verify_bulletins) {
    const label =
      state.auto_verify_listings && state.auto_verify_bulletins
        ? 'Priority Auto-Verify Listings & Bulletins'
        : state.auto_verify_listings
          ? 'Priority Auto-Verify Listings'
          : 'Priority Auto-Verify Bulletins';
    perks.push({
      key: 'auto_verify',
      label: 'Priority Verification',
      scope: 'feature',
      category: 'verify',
      text: label,
    });
  }

  return perks;
}

/**
 * Returns a short, high-signal Role / Vertical badge label for plan cards.
 */
export function getPlanRoleVerticalBadge(
  input: PlanFormState | Record<string, unknown>
): string {
  const state = resolvePlanFormStateForDisplay(input);
  const roles = normalizeSubscribablePlanRoles(state.applicable_roles, true);

  if (roles.length === 1 && roles[0] === 'advertiser') {
    return 'Bulletin Advertisers';
  }

  const roots = (state.applicable_root_keys || [])
    .filter((k) => k && k !== '*')
    .map((k) => (k === 'vehicles' ? 'vehicle_fleet' : k));
  if (roots.length === 1) {
    const found = PLAN_VERTICAL_OPTIONS.find((v) => v.key === roots[0]);
    if (found) return found.label;
  }
  if (roots.length === 2) {
    const labels = roots
      .map((rk) => PLAN_VERTICAL_OPTIONS.find((v) => v.key === rk)?.label)
      .filter(Boolean);
    if (labels.length === 2) return labels.join(' & ');
  }

  return formatCanonicalRoleLabels(roles);
}

/**
 * Returns exact per-module booking limit labels for comparison tables and summaries
 * (e.g., ["Up to 2 Turfs / Courts", "Up to 10 Study Desks"]).
 * Falls back cleanly to the legacy aggregate label only when no sub-modules are defined.
 */
export function formatBookingSubModuleChips(
  input: PlanFormState | Record<string, unknown>
): string[] {
  const state = resolvePlanFormStateForDisplay(input);
  if (!state.can_accept_bookings) return [];

  const enabledSubKeys = BOOKING_SUB_MODULE_KEYS.filter((subKey) =>
    Boolean(state.booking_modules?.[subKey]?.enabled)
  );
  if (enabledSubKeys.length > 0) {
    return enabledSubKeys.map((subKey) => {
      const meta = BOOKING_SUB_MODULE_META[subKey];
      const q = state.booking_modules[subKey].quota;
      if (q.unlimited) return `Unlimited ${meta.pluralUnit}`;
      if (q.value > 0) {
        const unitName = q.value === 1 ? meta.singularUnit : meta.pluralUnit;
        return `Up to ${q.value} ${unitName}`;
      }
      return meta.shortLabel;
    });
  }

  const extras: string[] = [];
  if (state.can_use_seat_builder) extras.push('2D Seat Map');
  if (state.hotel_multi_room) extras.push('Multi-Room');
  const suffix = extras.length > 0 ? ` + ${extras.join(' & ')}` : '';
  return [`${formatQuotaLabel(state.max_bookable_resources)} Units${suffix}`];
}
