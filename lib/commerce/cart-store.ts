'use client';

/**
 * DD oodle Phase C-1 — Persistent Shop & Food Cart Store
 *
 * Persists the active single-shop/single-restaurant cart in `localStorage`,
 * scoped cleanly to guest (`dd_cart_v1:guest`) vs signed-in user
 * (`dd_cart_v1:user:<uid>`).
 *
 * Guarantees:
 * - Auto-merges guest cart into the signed-in user's cart on sign-in without
 *   losing quantities, dish variants, add-ons, or notes.
 * - Single-Shop-Per-Checkout conflict detection so customers never silently
 *   mix items from two different shops/restaurants in one checkout.
 * - Clean purge on sign-out and completed order placement.
 */

export type PersistedCartKind = 'shop' | 'restaurant';

export interface PersistedRestaurantCartLine {
  lineKey: string;
  menuItemId: string;
  variantKey: string | null;
  variantLabel: string | null;
  addonKeys: string[];
  addonLabels: string[];
  unitPriceInr: number;
  qty: number;
}

export interface PersistedCartSnapshot {
  version: 1;
  kind: PersistedCartKind;
  listingId: string;
  listingTitle: string;
  /** Product ID -> quantity (for `kind === 'shop'`) */
  shopItems: Record<string, number>;
  /** Serialized dish lines with variants & add-ons (for `kind === 'restaurant'`) */
  restaurantLines: PersistedRestaurantCartLine[];
  note: string;
  updatedAt: string;
}

const GUEST_CART_KEY = 'dd_cart_v1:guest';
const USER_CART_PREFIX = 'dd_cart_v1:user:';
export const CART_STORE_UPDATED_EVENT = 'ddoodle:cart-store-updated';

function getStorageKey(userId?: string | null): string {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return clean ? `${USER_CART_PREFIX}${clean}` : GUEST_CART_KEY;
}

function isSnapshotNonEmpty(snap: PersistedCartSnapshot | null): boolean {
  if (!snap || !snap.listingId) return false;
  if (snap.kind === 'shop') {
    return Object.values(snap.shopItems || {}).some((q) => Number(q) > 0);
  }
  return Array.isArray(snap.restaurantLines) && snap.restaurantLines.some((l) => Number(l.qty) > 0);
}

function parseSnapshot(raw: string | null): PersistedCartSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedCartSnapshot>;
    if (!parsed || typeof parsed !== 'object' || !parsed.listingId) return null;
    const kind: PersistedCartKind = parsed.kind === 'restaurant' ? 'restaurant' : 'shop';
    const shopItems: Record<string, number> = {};
    if (parsed.shopItems && typeof parsed.shopItems === 'object') {
      for (const [k, v] of Object.entries(parsed.shopItems)) {
        const qty = Math.floor(Number(v) || 0);
        if (k && qty > 0) shopItems[k] = Math.min(50, qty);
      }
    }
    const restaurantLines: PersistedRestaurantCartLine[] = Array.isArray(parsed.restaurantLines)
      ? parsed.restaurantLines
          .filter((l): l is PersistedRestaurantCartLine => Boolean(l && l.lineKey && l.menuItemId && Number(l.qty) > 0))
          .map((l) => ({
            lineKey: String(l.lineKey),
            menuItemId: String(l.menuItemId),
            variantKey: l.variantKey ? String(l.variantKey) : null,
            variantLabel: l.variantLabel ? String(l.variantLabel) : null,
            addonKeys: Array.isArray(l.addonKeys) ? l.addonKeys.map(String) : [],
            addonLabels: Array.isArray(l.addonLabels) ? l.addonLabels.map(String) : [],
            unitPriceInr: Number(l.unitPriceInr) || 0,
            qty: Math.min(30, Math.max(1, Math.floor(Number(l.qty) || 1))),
          }))
      : [];

    const normalized: PersistedCartSnapshot = {
      version: 1,
      kind,
      listingId: String(parsed.listingId),
      listingTitle: String(parsed.listingTitle || 'Business'),
      shopItems,
      restaurantLines,
      note: typeof parsed.note === 'string' ? parsed.note : '',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };

    return isSnapshotNonEmpty(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

function dispatchCartUpdated(userId?: string | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(CART_STORE_UPDATED_EVENT, {
      detail: { userId: userId || null },
    })
  );
}

export function readPersistedCart(userId?: string | null): PersistedCartSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseSnapshot(window.localStorage.getItem(getStorageKey(userId)));
  } catch {
    return null;
  }
}

export function writePersistedCart(
  userId: string | null | undefined,
  snapshot: Omit<PersistedCartSnapshot, 'version' | 'updatedAt'>
): void {
  if (typeof window === 'undefined') return;
  const full: PersistedCartSnapshot = {
    ...snapshot,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  try {
    const key = getStorageKey(userId);
    if (!isSnapshotNonEmpty(full)) {
      // Only remove if this listing owns the stored cart
      const existing = parseSnapshot(window.localStorage.getItem(key));
      if (!existing || existing.listingId === snapshot.listingId) {
        window.localStorage.removeItem(key);
        dispatchCartUpdated(userId);
      }
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(full));
    dispatchCartUpdated(userId);
  } catch {
    // ignore storage quota errors
  }
}

export function clearPersistedCart(
  userId?: string | null,
  onlyIfListingId?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getStorageKey(userId);
    if (onlyIfListingId) {
      const existing = parseSnapshot(window.localStorage.getItem(key));
      if (existing && existing.listingId !== onlyIfListingId) return;
    }
    window.localStorage.removeItem(key);
    if (!userId && !onlyIfListingId) {
      // On full sign-out, also remove any user-scoped cart keys so shared devices stay clean
      for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
        const k = window.localStorage.key(i);
        if (k && (k === GUEST_CART_KEY || k.startsWith(USER_CART_PREFIX))) {
          window.localStorage.removeItem(k);
        }
      }
    }
    dispatchCartUpdated(userId);
  } catch {
    // ignore storage errors
  }
}

/**
 * Returns the active persisted cart if it belongs to a DIFFERENT listing than
 * `currentListingId` and has at least one item — used to trigger the
 * Single-Shop-Per-Checkout `<ConfirmDialog />`.
 */
export function getConflictingCartListing(
  userId: string | null | undefined,
  currentListingId: string
): PersistedCartSnapshot | null {
  const existing = readPersistedCart(userId);
  if (!existing || existing.listingId === currentListingId) return null;
  return existing;
}

/**
 * Auto-merges any guest cart (`dd_cart_v1:guest`) into `dd_cart_v1:user:<userId>`
 * upon sign-in, preserving quantities, variants, add-ons, and customer notes.
 * If both guest and user carts belong to the same listing, quantities are summed.
 * If the guest cart belongs to a different listing than an older user cart, the
 * fresher guest cart (what the user was actively building right before signing in)
 * takes precedence so nothing the user just tapped is lost.
 */
export function mergeGuestCartOnSignIn(userId: string): PersistedCartSnapshot | null {
  if (typeof window === 'undefined' || !userId?.trim()) return null;
  const cleanUid = userId.trim();
  const guest = readPersistedCart(null);
  const existingUser = readPersistedCart(cleanUid);

  if (!guest) return existingUser;

  let merged: PersistedCartSnapshot;

  if (existingUser && existingUser.listingId === guest.listingId && existingUser.kind === guest.kind) {
    if (guest.kind === 'shop') {
      const mergedShop: Record<string, number> = { ...existingUser.shopItems };
      for (const [prodId, qty] of Object.entries(guest.shopItems)) {
        mergedShop[prodId] = Math.min(50, (mergedShop[prodId] || 0) + qty);
      }
      merged = {
        ...guest,
        shopItems: mergedShop,
        note: guest.note?.trim() || existingUser.note || '',
        updatedAt: new Date().toISOString(),
      };
    } else {
      const byKey = new Map<string, PersistedRestaurantCartLine>();
      for (const line of existingUser.restaurantLines) {
        byKey.set(line.lineKey, { ...line });
      }
      for (const line of guest.restaurantLines) {
        const prev = byKey.get(line.lineKey);
        if (prev) {
          byKey.set(line.lineKey, {
            ...prev,
            qty: Math.min(30, prev.qty + line.qty),
          });
        } else {
          byKey.set(line.lineKey, { ...line });
        }
      }
      merged = {
        ...guest,
        restaurantLines: Array.from(byKey.values()),
        note: guest.note?.trim() || existingUser.note || '',
        updatedAt: new Date().toISOString(),
      };
    }
  } else {
    // Guest cart was built right before login — keep it active for the signed-in user
    merged = {
      ...guest,
      updatedAt: new Date().toISOString(),
    };
  }

  try {
    window.localStorage.setItem(getStorageKey(cleanUid), JSON.stringify(merged));
    window.localStorage.removeItem(GUEST_CART_KEY);
    dispatchCartUpdated(cleanUid);
  } catch {
    // ignore storage errors
  }

  return merged;
}
