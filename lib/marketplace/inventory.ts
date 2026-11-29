/**
 * v28b — Shop inventory helpers (1× publish / 2× vault limits).
 *
 * Mirrors `public.enforce_shop_inventory_limits()`:
 *   published = is_published && is_active !== false && not covered by an active Pay-Per pass
 *   inventory = every product with is_active !== false (published + vault drafts)
 */

export interface InventoryProductLike {
  is_active?: boolean | null;
  is_published?: boolean | null;
  paid_until?: string | null;
  track_inventory?: boolean | null;
  stock_quantity?: number | null;
  in_stock?: boolean | null;
}

export interface ListingInventoryUsage {
  publishLimit: number;
  inventoryLimit: number;
  publishedCount: number;
  inventoryCount: number;
  publishRemaining: number;
  inventoryRemaining: number;
}

export const DEFAULT_SHOP_PUBLISH_LIMIT = 10;

function hasActivePayPer(p: InventoryProductLike, nowMs: number): boolean {
  if (!p.paid_until) return false;
  const t = Date.parse(p.paid_until);
  return Number.isFinite(t) && nowMs > 0 && t > nowMs;
}

export function computeListingInventoryUsage(
  products: InventoryProductLike[],
  publishLimitRaw: number | null | undefined,
  nowMs: number
): ListingInventoryUsage {
  const limitNum = Number(publishLimitRaw);
  const publishLimit =
    Number.isFinite(limitNum) && limitNum > 0 ? Math.floor(limitNum) : DEFAULT_SHOP_PUBLISH_LIMIT;
  const inventoryLimit = publishLimit * 2;
  let publishedCount = 0;
  let inventoryCount = 0;
  for (const p of products) {
    if (p.is_active === false) continue;
    inventoryCount += 1;
    if (p.is_published !== false && !hasActivePayPer(p, nowMs)) publishedCount += 1;
  }
  return {
    publishLimit,
    inventoryLimit,
    publishedCount,
    inventoryCount,
    publishRemaining: Math.max(0, publishLimit - publishedCount),
    inventoryRemaining: Math.max(0, inventoryLimit - inventoryCount),
  };
}

/** "Out of Stock" when stock is tracked and nothing is on hand (or the legacy flag says so). */
export function isProductOutOfStock(p: InventoryProductLike): boolean {
  if (p.track_inventory === true) {
    return Number(p.stock_quantity ?? 0) <= 0;
  }
  return p.in_stock === false;
}

/** Visitors only ever see published products (RLS enforces this too). */
export function isProductPubliclyVisible(p: InventoryProductLike): boolean {
  return p.is_active !== false && p.is_published !== false;
}
