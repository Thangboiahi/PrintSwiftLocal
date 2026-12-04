/**
 * Server loaders for the `UniversalActionHost` embedded bodies.
 *
 * Mirrors (exactly) the data the `/listing/[id]` Server Component fetches for the
 * Restaurant menu, Shop storefront and Real Estate site-visit sections so those
 * clients can run in-place on `/explore` (or inside `UniversalActionModal`) without
 * a page navigation. Served by `GET /api/listings/[id]/action-context?kind=…`.
 *
 * Security notes:
 * - Uses the anon/RLS read client only (no service role).
 * - Real-estate owner contact stays gated SERVER-SIDE by `contact_reveal_policy`
 *   + the viewer's accepted visit (same rule as v21a P0-16 on the detail page).
 */

import { getServerSessionContext } from '@/lib/auth-server';
import { isRealHubUuid } from '@/lib/config/types';
import {
  normalizeMenuItemRow,
  normalizeRestaurantProfileRow,
  normalizeShopProfileRow,
} from '@/lib/commerce/server-helpers';
import type {
  ListingRestaurantProfile,
  ListingShopProfile,
  RestaurantMenuItem,
} from '@/lib/commerce/types';
import { isUuid } from '@/lib/payments/types';
import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';
import {
  loadPrintOrderContext,
  type PrintOrderContext,
} from '@/lib/print-orders/load-print-context';
import type {
  ListingRealEstateProfile,
  PropertyVisitRequest,
} from '@/lib/real-estate/types';
import { fetchListingPublicCapabilities } from '@/lib/subscriptions/public-capabilities';
import { splitSamplePrefix } from '@/lib/utils/display-title';

export type ListingActionContextKind = 'print' | 'restaurant' | 'shop' | 'visit';

export interface ActionListingBasics {
  id: string;
  title: string;
  locality: string;
  lat: number;
  lng: number;
  contactPhone: string | null;
  hubId: string | null;
}

export interface StorefrontProductRow {
  id: string;
  title: string;
  description: string | null;
  price: number;
  unit: string | null;
  unit_label: string | null;
  shop_category_tag: string | null;
  in_stock: boolean;
  image_url: string | null;
  stock_quantity: number | null;
}

export interface RestaurantActionContext {
  kind: 'restaurant';
  listing: ActionListingBasics;
  profile: ListingRestaurantProfile;
  menuItems: RestaurantMenuItem[];
  hasActiveEntitlement: boolean;
  isModuleEnabled: boolean;
  canPayUpi: boolean;
  canPayManual: boolean;
  canDispatchPnd: boolean;
  canBookTable: boolean;
  escrowRequired: boolean;
}

export interface ShopActionContext {
  kind: 'shop';
  listing: ActionListingBasics;
  profile: ListingShopProfile;
  products: StorefrontProductRow[];
  hasActiveEntitlement: boolean;
  isModuleEnabled: boolean;
  canPayUpi: boolean;
  canPayManual: boolean;
  canDispatchPnd: boolean;
  escrowRequired: boolean;
}

export interface VisitActionContext {
  kind: 'visit';
  listing: ActionListingBasics;
  profile: ListingRealEstateProfile;
  existingVisitRequest: PropertyVisitRequest | null;
  isModuleEnabled: boolean;
}

export interface PrintActionContext extends PrintOrderContext {
  kind: 'print';
}

export type ListingActionContext =
  | PrintActionContext
  | RestaurantActionContext
  | ShopActionContext
  | VisitActionContext;

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function toNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isSwitchOff(value: unknown): boolean {
  return value === false || asRecord(value).enabled === false;
}

async function loadListingBasics(
  supabase: NonNullable<ReturnType<typeof createServerSupabaseReadClient>>,
  listingId: string
): Promise<ActionListingBasics | null> {
  const { data, error } = await supabase
    .from('listings')
    .select(
      'id, title, locality, lat, lng, coordinates, phone, contact_phone, hub_id, status, lifecycle_status'
    )
    .eq('id', listingId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as UnknownRecord;
  const status = String(row.status || 'published').toLowerCase();
  const lifecycle = String(row.lifecycle_status || 'active').toLowerCase();
  if (status !== 'published' || (lifecycle !== 'active' && lifecycle !== 'draining')) {
    return null;
  }
  const coords = asRecord(row.coordinates);
  const lat = toNum(row.lat) ?? toNum(coords.lat) ?? 0;
  const lng = toNum(row.lng) ?? toNum(coords.lng) ?? 0;
  const phone =
    (typeof row.phone === 'string' && row.phone.trim()) ||
    (typeof row.contact_phone === 'string' && row.contact_phone.trim()) ||
    null;
  return {
    id: String(row.id),
    title: splitSamplePrefix(String(row.title || 'Listing')).title,
    locality: String(row.locality || ''),
    lat,
    lng,
    contactPhone: phone,
    hubId: row.hub_id ? String(row.hub_id) : null,
  };
}

async function loadHubSwitches(
  supabase: NonNullable<ReturnType<typeof createServerSupabaseReadClient>>,
  hubId: string | null
): Promise<UnknownRecord | null> {
  if (!isRealHubUuid(hubId)) return null;
  const { data } = await supabase
    .from('service_hubs')
    .select('module_switches')
    .eq('id', hubId)
    .maybeSingle();
  const switches = (data as { module_switches?: unknown } | null)?.module_switches;
  return switches && typeof switches === 'object' ? (switches as UnknownRecord) : null;
}

async function loadRestaurantContext(
  supabase: NonNullable<ReturnType<typeof createServerSupabaseReadClient>>,
  listing: ActionListingBasics
): Promise<RestaurantActionContext> {
  const [profileRes, menuRes, entitlementRes, switches, caps] = await Promise.all([
    supabase
      .from('listing_restaurant_profiles')
      .select('*')
      .eq('listing_id', listing.id)
      .maybeSingle(),
    supabase
      .from('restaurant_menu_items')
      .select('*')
      .eq('listing_id', listing.id)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true }),
    supabase.rpc('has_active_commerce_entitlement', {
      p_listing_id: listing.id,
      p_vertical: 'restaurant_food',
    }),
    loadHubSwitches(supabase, listing.hubId),
    fetchListingPublicCapabilities(supabase, listing.id),
  ]);

  const profile = profileRes.data
    ? normalizeRestaurantProfileRow(profileRes.data as UnknownRecord)
    : normalizeRestaurantProfileRow({
        listing_id: listing.id,
        hub_id: listing.hubId || 'churachandpur',
      });
  const menuItems = Array.isArray(menuRes.data)
    ? menuRes.data.map((row) => normalizeMenuItemRow(row as UnknownRecord))
    : [];
  const fromRpc = caps.fromRpc;
  const c = caps.capabilities;

  return {
    kind: 'restaurant',
    listing,
    profile,
    menuItems,
    hasActiveEntitlement: entitlementRes.data === true,
    isModuleEnabled: !(switches && switches.food_orders === false),
    canPayUpi: fromRpc ? c.can_pay_upi : true,
    canPayManual: fromRpc ? c.can_pay_manual : true,
    canDispatchPnd: fromRpc ? c.can_dispatch_pnd : true,
    canBookTable: fromRpc ? c.can_book_online : true,
    escrowRequired: fromRpc ? c.escrow_required : false,
  };
}

async function loadShopContext(
  supabase: NonNullable<ReturnType<typeof createServerSupabaseReadClient>>,
  listing: ActionListingBasics
): Promise<ShopActionContext> {
  const [profileRes, productsRes, entitlementRes, switches, caps] = await Promise.all([
    supabase
      .from('listing_shop_profiles')
      .select('*')
      .eq('listing_id', listing.id)
      .maybeSingle(),
    supabase
      .from('marketplace_products')
      .select('*')
      .eq('listing_id', listing.id)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('title', { ascending: true }),
    supabase.rpc('has_active_commerce_entitlement', {
      p_listing_id: listing.id,
      p_vertical: 'shop_catalogue',
    }),
    loadHubSwitches(supabase, listing.hubId),
    fetchListingPublicCapabilities(supabase, listing.id),
  ]);

  const profile = profileRes.data
    ? normalizeShopProfileRow(profileRes.data as UnknownRecord)
    : normalizeShopProfileRow({
        listing_id: listing.id,
        hub_id: listing.hubId || 'churachandpur',
      });

  const products: StorefrontProductRow[] = Array.isArray(productsRes.data)
    ? (productsRes.data as UnknownRecord[])
        // v28b: storefront shows published products only (vault drafts stay private)
        .filter((row) => row.is_published !== false)
        .map((row) => ({
          id: String(row.id),
          title: String(row.title ?? 'Item'),
          description: typeof row.description === 'string' ? row.description : null,
          price: Number(row.price ?? 0),
          unit: typeof row.unit === 'string' ? row.unit : null,
          unit_label: typeof row.unit_label === 'string' ? row.unit_label : null,
          shop_category_tag:
            typeof row.shop_category_tag === 'string' ? row.shop_category_tag : null,
          in_stock:
            row.track_inventory === true
              ? Number(row.stock_quantity ?? 0) > 0
              : row.in_stock !== false,
          image_url: Array.isArray(row.image_urls)
            ? ((row.image_urls as unknown[]).find(
                (u): u is string => typeof u === 'string' && u.trim().length > 0
              ) ?? null)
            : null,
          stock_quantity:
            row.track_inventory === true && toNum(row.stock_quantity) !== null
              ? Number(row.stock_quantity)
              : null,
        }))
    : [];

  const fromRpc = caps.fromRpc;
  const c = caps.capabilities;
  const hasEntitlement = entitlementRes.data === true;

  return {
    kind: 'shop',
    listing,
    profile,
    products,
    hasActiveEntitlement: fromRpc ? hasEntitlement && c.can_show_marketplace : hasEntitlement,
    isModuleEnabled: !(switches && switches.shop_orders === false),
    canPayUpi: fromRpc ? c.can_pay_upi : true,
    canPayManual: fromRpc ? c.can_pay_manual : true,
    canDispatchPnd: fromRpc ? c.can_dispatch_pnd : true,
    escrowRequired: fromRpc ? c.escrow_required : false,
  };
}

async function loadVisitContext(
  supabase: NonNullable<ReturnType<typeof createServerSupabaseReadClient>>,
  listing: ActionListingBasics
): Promise<VisitActionContext | null> {
  const [profileRes, switches] = await Promise.all([
    supabase
      .from('listing_real_estate_profiles')
      .select('*')
      .eq('listing_id', listing.id)
      .maybeSingle(),
    loadHubSwitches(supabase, listing.hubId),
  ]);
  if (!profileRes.data) return null;

  const rp = profileRes.data as UnknownRecord;
  const profile: ListingRealEstateProfile = {
    ...(rp as unknown as ListingRealEstateProfile),
    price_inr: Number(rp.price_inr ?? 0),
    deposit_inr: toNum(rp.deposit_inr),
    bedrooms: toNum(rp.bedrooms),
    bathrooms: toNum(rp.bathrooms),
    area_sqft: toNum(rp.area_sqft),
  };

  let existingVisitRequest: PropertyVisitRequest | null = null;
  try {
    const session = await getServerSessionContext();
    if (session.profile?.id) {
      const { data: visitRow } = await supabase
        .from('property_visit_requests')
        .select('*')
        .eq('listing_id', listing.id)
        .eq('requester_id', String(session.profile.id))
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (visitRow) existingVisitRequest = visitRow as PropertyVisitRequest;
    }
  } catch {
    // Non-blocking when unauthenticated
  }

  // v21a (P0-16): gated owner contact never leaves the server until unlocked.
  const contactUnlocked =
    profile.contact_reveal_policy === 'direct_call' ||
    Boolean(
      existingVisitRequest &&
        existingVisitRequest.status === 'accepted' &&
        existingVisitRequest.contact_revealed
    );

  return {
    kind: 'visit',
    listing: contactUnlocked ? listing : { ...listing, contactPhone: null },
    profile,
    existingVisitRequest,
    isModuleEnabled: !(switches && isSwitchOff(switches.real_estate)),
  };
}

/**
 * Loads the embedded-flow context for one listing + action kind.
 * Returns null when the listing is missing, unpublished, or has no matching profile.
 */
export async function loadListingActionContext(
  rawListingId: string,
  kind: ListingActionContextKind
): Promise<ListingActionContext | null> {
  let listingId = '';
  try {
    listingId = decodeURIComponent(rawListingId || '').trim();
  } catch {
    listingId = String(rawListingId || '').trim();
  }
  if (!isUuid(listingId)) return null;

  if (kind === 'print') {
    const ctx = await loadPrintOrderContext(listingId);
    return ctx.listing ? { kind: 'print', ...ctx } : null;
  }

  const supabase = createServerSupabaseReadClient();
  if (!supabase) return null;
  const listing = await loadListingBasics(supabase, listingId);
  if (!listing) return null;

  switch (kind) {
    case 'restaurant':
      return loadRestaurantContext(supabase, listing);
    case 'shop':
      return loadShopContext(supabase, listing);
    case 'visit':
      return loadVisitContext(supabase, listing);
    default:
      return null;
  }
}
