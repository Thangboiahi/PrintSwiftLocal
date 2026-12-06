'use client';

import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { cleanIdList, type TargetMatchContext } from '@/lib/targeting/matchTargetScope';
import { findLocalityNode } from '@/lib/geography/localityTree';
import { useHydrated } from '@/hooks/useHydrated';

const LISTING_PATH_RE = /^\/listing\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Derives the visitor's active targeting context from `AppConfigProvider`,
 * current URL pathname / query parameters, and any explicit page-level overrides
 * (such as `/listing/[id]` storefront category/product/locality IDs).
 *
 * Uses `window.location.search` defensively (avoiding Suspense requirements
 * from `useSearchParams` in global shell components like `GlobalAnnouncementBar`).
 */
export function useActiveTargetContext(
  override?: Partial<TargetMatchContext>
): TargetMatchContext {
  const pathname = usePathname() || '/';
  const isHydrated = useHydrated();
  const { activeHub, categoriesFlat, hubLocalities, localities } = useAppConfig();

  const overrideHubId = override?.hubId ?? null;
  const overrideLocalityId = override?.localityId ?? null;
  const overrideParentLocalityId = override?.parentLocalityId ?? null;
  const overrideLocalitySlug = override?.localitySlug ?? null;
  const overrideLocalityName = override?.localityName ?? null;
  const overrideLocalityKey = (override?.localityIds || []).join(',');
  const overrideListingId = override?.listingId ?? null;
  const overrideCategoryKey = (override?.categoryIds || []).join(',');
  const overrideProductKey = (override?.productIds || []).join(',');

  return useMemo<TargetMatchContext>(() => {
    const hubId = overrideHubId || activeHub?.id || null;
    const localityCatalog =
      hubLocalities && hubLocalities.length > 0 ? hubLocalities : localities || [];

    // Derive listingId from /listing/[uuid] pathname unless explicitly overridden
    let listingId = overrideListingId || null;
    if (!listingId) {
      const m = LISTING_PATH_RE.exec(pathname);
      if (m && m[1]) {
        listingId = m[1];
      }
    }

    const catSet = new Set<string>(
      cleanIdList(overrideCategoryKey ? overrideCategoryKey.split(',') : [])
    );
    const prodSet = new Set<string>(
      cleanIdList(overrideProductKey ? overrideProductKey.split(',') : [])
    );
    const locSet = new Set<string>(
      cleanIdList(overrideLocalityKey ? overrideLocalityKey.split(',') : [])
    );

    let localityId = overrideLocalityId || null;
    let parentLocalityId = overrideParentLocalityId || null;
    let localitySlug = overrideLocalitySlug || null;
    let localityName = overrideLocalityName || null;

    if (localityId) locSet.add(localityId);
    if (parentLocalityId) locSet.add(parentLocalityId);

    // Inspect URL query params safely in browser after hydration
    if (isHydrated && typeof window !== 'undefined' && window.location?.search) {
      try {
        const sp = new URLSearchParams(window.location.search);
        const rawCats = [
          sp.get('category'),
          sp.get('subcategory'),
          sp.get('vertical'),
        ]
          .map((v) => (v || '').trim())
          .filter(Boolean);

        if (rawCats.length > 0 && Array.isArray(categoriesFlat)) {
          const byId = new Map(categoriesFlat.map((c) => [c.id, c]));
          const bySlug = new Map(
            categoriesFlat.map((c) => [String(c.slug || '').toLowerCase(), c])
          );
          const byName = new Map(
            categoriesFlat.map((c) => [
              String(c.display_name || '').toLowerCase(),
              c,
            ])
          );

          for (const token of rawCats) {
            const lower = token.toLowerCase();
            const found =
              (UUID_RE.test(token) ? byId.get(token) : undefined) ||
              bySlug.get(lower) ||
              byName.get(lower);
            if (found) {
              // Include matched category + ancestors so L1/L2 targeting matches L3 filters
              let cursor: typeof found | undefined = found;
              let guard = 0;
              while (cursor && guard < 6) {
                catSet.add(cursor.id);
                cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined;
                guard += 1;
              }
            }
          }
        }

        const rawLocality = (
          sp.get('locality') ||
          sp.get('localityId') ||
          sp.get('area') ||
          ''
        ).trim();
        if (rawLocality) {
          const matchedNode = findLocalityNode(rawLocality, localityCatalog);
          if (matchedNode) {
            if (!localityId) localityId = matchedNode.id;
            if (!parentLocalityId && matchedNode.parent_locality_id) {
              parentLocalityId = matchedNode.parent_locality_id;
            }
            if (!localitySlug) localitySlug = matchedNode.slug;
            if (!localityName) localityName = matchedNode.display_name;
            locSet.add(matchedNode.id);
            if (matchedNode.parent_locality_id) {
              locSet.add(matchedNode.parent_locality_id);
            }
          } else {
            if (!localityName) localityName = rawLocality;
          }
        }

        const rawProduct = (sp.get('product') || sp.get('productId') || '').trim();
        if (rawProduct && UUID_RE.test(rawProduct)) {
          prodSet.add(rawProduct);
        }

        const rawListing = (sp.get('listing') || sp.get('listingId') || '').trim();
        if (!listingId && rawListing && UUID_RE.test(rawListing)) {
          listingId = rawListing;
        }
      } catch {
        // Ignore malformed URL params
      }
    }

    // Resolve explicit locality token against catalog so L2 -> L1 parent roll-up works automatically
    const tokenToResolve = localityId || localitySlug || localityName;
    if (tokenToResolve && localityCatalog.length > 0) {
      const matched = findLocalityNode(tokenToResolve, localityCatalog);
      if (matched) {
        localityId = matched.id;
        locSet.add(matched.id);
        if (matched.parent_locality_id) {
          parentLocalityId = matched.parent_locality_id;
          locSet.add(matched.parent_locality_id);
        }
      }
    }

    // Also expand explicit override category IDs to include their parent hierarchy
    if (catSet.size > 0 && Array.isArray(categoriesFlat)) {
      const byId = new Map(categoriesFlat.map((c) => [c.id, c]));
      for (const cid of Array.from(catSet)) {
        let cursor = byId.get(cid);
        let guard = 0;
        while (cursor?.parent_id && guard < 6) {
          catSet.add(cursor.parent_id);
          cursor = byId.get(cursor.parent_id);
          guard += 1;
        }
      }
    }

    return {
      hubId,
      localityId,
      parentLocalityId,
      localitySlug,
      localityName,
      localityIds: Array.from(locSet),
      localities: localityCatalog,
      listingId,
      categoryIds: Array.from(catSet),
      productIds: Array.from(prodSet),
    };
  }, [
    pathname,
    isHydrated,
    activeHub?.id,
    categoriesFlat,
    hubLocalities,
    localities,
    overrideHubId,
    overrideLocalityId,
    overrideParentLocalityId,
    overrideLocalitySlug,
    overrideLocalityName,
    overrideLocalityKey,
    overrideListingId,
    overrideCategoryKey,
    overrideProductKey,
  ]);
}
