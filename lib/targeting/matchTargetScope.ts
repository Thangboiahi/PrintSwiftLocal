/**
 * v30b / v30c — Pure Entity-Level Targeting Engine
 *
 * Shared across Promo Codes, Announcements, Promo Banners, and Featured Slots/Ads.
 * Evaluates whether a targetable record matches the visitor's / checkout's active context
 * (Hub, Localities [with L1 Area → L2 Sub-Locality roll-up], Categories, Listing, or Products).
 */

import {
  expandLocalityMatchSet,
  type LocalityInputItem,
} from '@/lib/geography/localityTree';

export type TargetScope =
  | 'all'
  | 'hubs'
  | 'localities'
  | 'categories'
  | 'listings'
  | 'products';

export const VALID_TARGET_SCOPES: ReadonlySet<TargetScope> = new Set([
  'all',
  'hubs',
  'localities',
  'categories',
  'listings',
  'products',
]);

export interface TargetableRecord {
  target_scope?: TargetScope | string | null;
  target_hub_ids?: string[] | null;
  target_locality_ids?: string[] | null;
  target_category_ids?: string[] | null;
  target_listing_ids?: string[] | null;
  target_product_ids?: string[] | null;
  /** Legacy multi-hub flag preserved for backward compatibility */
  is_global?: boolean | null;
}

export interface TargetMatchContext {
  hubId?: string | null;
  localityId?: string | null;
  parentLocalityId?: string | null;
  localitySlug?: string | null;
  localityName?: string | null;
  localityIds?: string[] | null;
  localities?: readonly LocalityInputItem[] | null;
  categoryIds?: string[] | null;
  listingId?: string | null;
  productIds?: string[] | null;
}

export interface TargetingDraftState {
  target_scope: TargetScope;
  target_hub_ids: string[];
  target_locality_ids?: string[];
  target_category_ids: string[];
  target_listing_ids: string[];
  target_product_ids: string[];
}

export function cleanIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const id = String(item ?? '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Resolves the canonical `TargetScope` for a DB row, transparently upgrading
 * pre-v30b rows that used `is_global = false` + `target_hub_ids`.
 */
export function normalizeTargetScope(
  record: TargetableRecord | null | undefined
): TargetScope {
  if (!record) return 'all';
  const rawScope = String(record.target_scope ?? '').trim().toLowerCase();
  if (VALID_TARGET_SCOPES.has(rawScope as TargetScope)) {
    const scope = rawScope as TargetScope;
    if (
      scope === 'all' &&
      record.is_global === false &&
      cleanIdList(record.target_hub_ids).length > 0
    ) {
      return 'hubs';
    }
    return scope;
  }
  if (
    record.is_global === false &&
    cleanIdList(record.target_hub_ids).length > 0
  ) {
    return 'hubs';
  }
  return 'all';
}

export function extractTargetingDraft(
  record: TargetableRecord | null | undefined
): TargetingDraftState {
  const scope = normalizeTargetScope(record);
  return {
    target_scope: scope,
    target_hub_ids: cleanIdList(record?.target_hub_ids),
    target_locality_ids: cleanIdList(record?.target_locality_ids),
    target_category_ids: cleanIdList(record?.target_category_ids),
    target_listing_ids: cleanIdList(record?.target_listing_ids),
    target_product_ids: cleanIdList(record?.target_product_ids),
  };
}

/**
 * Builds the canonical database payload columns for any targetable table,
 * keeping legacy `is_global` in sync when requested.
 */
export function buildTargetingDbColumns(
  draft: TargetingDraftState,
  options?: { includeIsGlobal?: boolean }
): Record<string, unknown> {
  const scope: TargetScope = VALID_TARGET_SCOPES.has(draft.target_scope)
    ? draft.target_scope
    : 'all';
  const hubIds = scope === 'hubs' ? cleanIdList(draft.target_hub_ids) : [];
  const localityIds =
    scope === 'localities' ? cleanIdList(draft.target_locality_ids) : [];
  const categoryIds =
    scope === 'categories' ? cleanIdList(draft.target_category_ids) : [];
  const listingIds =
    scope === 'listings' ? cleanIdList(draft.target_listing_ids) : [];
  const productIds =
    scope === 'products' ? cleanIdList(draft.target_product_ids) : [];

  const payload: Record<string, unknown> = {
    target_scope: scope,
    target_hub_ids: hubIds,
    target_locality_ids: localityIds,
    target_category_ids: categoryIds,
    target_listing_ids: listingIds,
    target_product_ids: productIds,
  };

  if (options?.includeIsGlobal) {
    payload.is_global = scope !== 'hubs';
  }

  return payload;
}

/**
 * Validates that a non-global target scope has at least one entity selected.
 */
export function validateTargetingDraft(
  draft: TargetingDraftState
): string | null {
  if (draft.target_scope === 'all') return null;
  if (draft.target_scope === 'hubs' && cleanIdList(draft.target_hub_ids).length === 0) {
    return 'Select at least 1 service hub when targeting Selected Hubs.';
  }
  if (
    draft.target_scope === 'localities' &&
    cleanIdList(draft.target_locality_ids).length === 0
  ) {
    return 'Select at least 1 locality when targeting Selected Localities.';
  }
  if (
    draft.target_scope === 'categories' &&
    cleanIdList(draft.target_category_ids).length === 0
  ) {
    return 'Select at least 1 category when targeting Selected Categories.';
  }
  if (
    draft.target_scope === 'listings' &&
    cleanIdList(draft.target_listing_ids).length === 0
  ) {
    return 'Select at least 1 listing when targeting Selected Listings.';
  }
  if (
    draft.target_scope === 'products' &&
    cleanIdList(draft.target_product_ids).length === 0
  ) {
    return 'Select at least 1 product or menu item when targeting Selected Products.';
  }
  return null;
}

/**
 * Strict pure matcher: returns `true` ONLY when the record's target_scope
 * matches the supplied visitor / checkout context.
 * For `scope === 'localities'`, targeting an L1 Area automatically rolls up
 * and matches visitors/listings in any of its L2 Sub-Localities.
 */
export function matchTargetScope(
  record: TargetableRecord | null | undefined,
  context: TargetMatchContext
): boolean {
  if (!record) return false;
  const scope = normalizeTargetScope(record);

  if (scope === 'all') {
    return true;
  }

  if (scope === 'hubs') {
    const allowedHubs = cleanIdList(record.target_hub_ids);
    const activeHubId = String(context.hubId ?? '').trim();
    if (!activeHubId || allowedHubs.length === 0) return false;
    return allowedHubs.includes(activeHubId);
  }

  if (scope === 'localities') {
    const allowedLocalities = cleanIdList(record.target_locality_ids);
    if (allowedLocalities.length === 0) return false;

    const allowedSet = new Set<string>(allowedLocalities);

    // Expand L1 Area targets to include all their L2 Sub-Localities when locality catalog is provided
    const catalog = context.localities || [];
    if (catalog.length > 0) {
      for (const targetId of allowedLocalities) {
        const expanded = expandLocalityMatchSet(targetId, catalog);
        for (const id of expanded.ids) {
          allowedSet.add(id);
        }
      }
    }

    const activeIds = new Set<string>(cleanIdList(context.localityIds));
    const directId = String(context.localityId ?? '').trim();
    if (directId) activeIds.add(directId);
    const parentId = String(context.parentLocalityId ?? '').trim();
    if (parentId) activeIds.add(parentId);

    // Also resolve active locality slug/name against catalog if provided
    if (catalog.length > 0 && (context.localitySlug || context.localityName)) {
      const token = String(context.localitySlug || context.localityName || '').trim();
      if (token) {
        const expandedActive = expandLocalityMatchSet(token, catalog);
        for (const id of expandedActive.ids) {
          activeIds.add(id);
        }
      }
    }

    if (activeIds.size === 0) return false;
    for (const id of activeIds) {
      if (allowedSet.has(id)) return true;
    }
    return false;
  }

  if (scope === 'categories') {
    const allowedCategories = new Set(cleanIdList(record.target_category_ids));
    const activeCategories = cleanIdList(context.categoryIds);
    if (allowedCategories.size === 0 || activeCategories.length === 0) {
      return false;
    }
    return activeCategories.some((id) => allowedCategories.has(id));
  }

  if (scope === 'listings') {
    const allowedListings = cleanIdList(record.target_listing_ids);
    const activeListingId = String(context.listingId ?? '').trim();
    if (!activeListingId || allowedListings.length === 0) return false;
    return allowedListings.includes(activeListingId);
  }

  if (scope === 'products') {
    const allowedProducts = new Set(cleanIdList(record.target_product_ids));
    const activeProducts = cleanIdList(context.productIds);
    if (allowedProducts.size === 0 || activeProducts.length === 0) {
      return false;
    }
    return activeProducts.some((id) => allowedProducts.has(id));
  }

  return false;
}

/**
 * Produces a clear user-facing rejection message when a promo code is applied
 * outside its targeted scope.
 */
export function getTargetMismatchMessage(
  record: TargetableRecord | null | undefined,
  label = 'This promo code'
): string {
  const scope = normalizeTargetScope(record);
  switch (scope) {
    case 'hubs':
      return `${label} applies only to selected service hubs.`;
    case 'localities':
      return `${label} applies only to selected localities.`;
    case 'categories':
      return `${label} applies only to selected categories.`;
    case 'listings':
      return `${label} applies only to selected listings.`;
    case 'products':
      return `${label} applies only to selected products.`;
    default:
      return `${label} does not apply to this order.`;
  }
}

export interface TargetScopeBadgeSummary {
  scope: TargetScope;
  label: string;
  count: number;
  tone: 'neutral' | 'blue' | 'purple' | 'emerald' | 'amber';
}

export function formatTargetScopeSummary(
  record: TargetableRecord | null | undefined,
  lookups?: {
    hubNameById?: Map<string, string>;
    localityNameById?: Map<string, string>;
    categoryNameById?: Map<string, string>;
    listingTitleById?: Map<string, string>;
    productTitleById?: Map<string, string>;
  }
): TargetScopeBadgeSummary {
  const scope = normalizeTargetScope(record);
  if (scope === 'all') {
    return {
      scope: 'all',
      label: 'All Platform',
      count: 0,
      tone: 'neutral',
    };
  }

  if (scope === 'hubs') {
    const ids = cleanIdList(record?.target_hub_ids);
    if (ids.length === 1) {
      const name = lookups?.hubNameById?.get(ids[0]);
      return {
        scope,
        label: name ? `${name} Hub` : '1 Hub',
        count: 1,
        tone: 'blue',
      };
    }
    return {
      scope,
      label: `${ids.length} Hubs`,
      count: ids.length,
      tone: 'blue',
    };
  }

  if (scope === 'localities') {
    const ids = cleanIdList(record?.target_locality_ids);
    if (ids.length === 1) {
      const name = lookups?.localityNameById?.get(ids[0]);
      return {
        scope,
        label: name || '1 Locality',
        count: 1,
        tone: 'blue',
      };
    }
    return {
      scope,
      label: `${ids.length} Localities`,
      count: ids.length,
      tone: 'blue',
    };
  }

  if (scope === 'categories') {
    const ids = cleanIdList(record?.target_category_ids);
    if (ids.length === 1) {
      const name = lookups?.categoryNameById?.get(ids[0]);
      return {
        scope,
        label: name || '1 Category',
        count: 1,
        tone: 'purple',
      };
    }
    return {
      scope,
      label: `${ids.length} Categories`,
      count: ids.length,
      tone: 'purple',
    };
  }

  if (scope === 'listings') {
    const ids = cleanIdList(record?.target_listing_ids);
    if (ids.length === 1) {
      const name = lookups?.listingTitleById?.get(ids[0]);
      return {
        scope,
        label: name || '1 Listing',
        count: 1,
        tone: 'emerald',
      };
    }
    return {
      scope,
      label: `${ids.length} Listings`,
      count: ids.length,
      tone: 'emerald',
    };
  }

  const ids = cleanIdList(record?.target_product_ids);
  if (ids.length === 1) {
    const name = lookups?.productTitleById?.get(ids[0]);
    return {
      scope: 'products',
      label: name || '1 Product',
      count: 1,
      tone: 'amber',
    };
  }
  return {
    scope: 'products',
    label: `${ids.length} Products`,
    count: ids.length,
    tone: 'amber',
  };
}
