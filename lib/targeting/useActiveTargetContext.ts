'use client';

import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { cleanIdList, type TargetMatchContext } from '@/lib/targeting/matchTargetScope';

const LISTING_PATH_RE = /^\/listing\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Derives the visitor's active targeting context from `AppConfigProvider`,
 * current URL pathname / query parameters, and any explicit page-level overrides
 * (such as `/listing/[id]` storefront category/product IDs).
 *
 * Uses `window.location.search` defensively (avoiding Suspense requirements
 * from `useSearchParams` in global shell components like `GlobalAnnouncementBar`).
 */
export function useActiveTargetContext(
  override?: Partial<TargetMatchContext>
): TargetMatchContext {
  const pathname = usePathname() || '/';
  const { activeHub, categoriesFlat } = useAppConfig();

  const overrideHubId = override?.hubId ?? null;
  const overrideListingId = override?.listingId ?? null;
  const overrideCategoryKey = (override?.categoryIds || []).join(',');
  const overrideProductKey = (override?.productIds || []).join(',');

  return useMemo<TargetMatchContext>(() => {
    const hubId = overrideHubId || activeHub?.id || null;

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

    // Inspect URL query params safely in browser
    if (typeof window !== 'undefined' && window.location?.search) {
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
      listingId,
      categoryIds: Array.from(catSet),
      productIds: Array.from(prodSet),
    };
  }, [
    pathname,
    activeHub?.id,
    categoriesFlat,
    overrideHubId,
    overrideListingId,
    overrideCategoryKey,
    overrideProductKey,
  ]);
}
