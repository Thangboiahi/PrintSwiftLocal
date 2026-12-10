import type { SupabaseClient } from '@supabase/supabase-js';
import type { LocalityInputItem } from '@/lib/geography/localityTree';
import { isUuid } from '@/lib/payments/types';
import {
  cleanIdList,
  getTargetMismatchMessage,
  matchTargetScope,
  type TargetableRecord,
  type TargetMatchContext,
} from '@/lib/targeting/matchTargetScope';

export interface ServerPromoRow extends TargetableRecord {
  id: string;
  code: string;
  description: string | null;
  discount_type: 'flat' | 'percent';
  discount_value: number;
  max_discount_inr: number | null;
  min_order_inr: number | null;
  applies_to: string[] | null;
  max_uses: number | null;
  used_count: number | null;
  starts_at: string | null;
  expires_at: string | null;
  is_active: boolean | null;
}

export interface PromoValidationSuccess {
  ok: true;
  promo: ServerPromoRow;
  discountInr: number;
  finalAmountInr: number;
}

export interface PromoValidationFailure {
  ok: false;
  error: string;
  code:
    | 'empty_code'
    | 'not_found'
    | 'inactive'
    | 'not_started'
    | 'expired'
    | 'usage_exhausted'
    | 'purpose_mismatch'
    | 'min_order_not_met'
    | 'target_scope_mismatch';
}

export type PromoValidationResult =
  | PromoValidationSuccess
  | PromoValidationFailure;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Expands any category UUIDs to include their parent / root L1–L2 ancestors
 * so a promo targeting a parent category matches child-category listings/products.
 */
export async function resolveCategoryAncestorIds(
  supabaseAdmin: SupabaseClient,
  initialCategoryIds: Array<string | null | undefined>
): Promise<string[]> {
  const collected = new Set<string>(
    initialCategoryIds
      .map((id) => String(id ?? '').trim())
      .filter((id) => id.length > 0)
  );
  if (collected.size === 0) return [];

  let frontier = Array.from(collected);
  for (let depth = 0; depth < 4 && frontier.length > 0; depth += 1) {
    const { data, error } = await supabaseAdmin
      .from('categories')
      .select('id, parent_id')
      .in('id', frontier);

    if (error || !Array.isArray(data) || data.length === 0) break;

    const nextFrontier: string[] = [];
    for (const row of data as Array<{ id?: string; parent_id?: string | null }>) {
      const pid = row.parent_id ? String(row.parent_id).trim() : '';
      if (pid && !collected.has(pid)) {
        collected.add(pid);
        nextFrontier.push(pid);
      }
    }
    frontier = nextFrontier;
  }

  return Array.from(collected);
}

/**
 * Extracts item IDs from a `shop_orders.items_snapshot` or `restaurant_orders.items_snapshot` JSONB array.
 */
function extractSnapshotItemIds(snapshot: unknown): string[] {
  if (!Array.isArray(snapshot)) return [];
  const ids: string[] = [];
  for (const item of snapshot) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawId =
      obj.product_id ??
      obj.productId ??
      obj.menu_item_id ??
      obj.menuItemId ??
      obj.id;
    const id = String(rawId ?? '').trim();
    if (id) ids.push(id);
  }
  return cleanIdList(ids);
}

/**
 * Resolves `hub_localities` rows for a hub so `matchTargetScope` can perform
 * 2-level L1 Area → L2 Sub-Locality roll-up matching on `target_scope = 'localities'`.
 */
export async function resolveLocalityTargetContext(
  supabaseAdmin: SupabaseClient,
  params: {
    hubId?: string | null;
    localityId?: string | null;
    localityName?: string | null;
  }
): Promise<Pick<TargetMatchContext, 'localityId' | 'localityName' | 'localities'>> {
  const cleanHubId = params.hubId ? String(params.hubId).trim() : '';
  const localityId = params.localityId ? String(params.localityId).trim() : null;
  const localityName = params.localityName
    ? String(params.localityName).trim()
    : null;

  let localities: LocalityInputItem[] = [];
  if (isUuid(cleanHubId)) {
    const { data, error } = await supabaseAdmin
      .from('hub_localities')
      .select('id, hub_id, parent_locality_id, depth, slug, display_name, aliases, is_active')
      .eq('hub_id', cleanHubId)
      .eq('is_active', true)
      .limit(500);
    if (!error && Array.isArray(data)) {
      localities = data as LocalityInputItem[];
    }
  }

  return {
    localityId,
    localityName,
    localities,
  };
}

/**
 * Resolves the authoritative TargetMatchContext (`hubId`, `listingId`, `localityId`, `localities`,
 * `categoryIds`, `productIds`) for a `payment_intents` row by inspecting linked records.
 */
export async function resolvePaymentIntentTargetContext(
  supabaseAdmin: SupabaseClient,
  intent: Record<string, unknown>
): Promise<TargetMatchContext> {
  let hubId = intent.hub_id ? String(intent.hub_id).trim() : null;
  let listingId: string | null = null;
  let localityId: string | null = null;
  let localityName: string | null = null;
  const rawCategoryIds: string[] = [];
  const productIds = new Set<string>();

  const purpose = String(intent.purpose ?? '').trim();
  const refId = intent.reference_id ? String(intent.reference_id).trim() : null;
  const shopOrderId = intent.shop_order_id
    ? String(intent.shop_order_id).trim()
    : null;
  const restaurantOrderId = intent.restaurant_order_id
    ? String(intent.restaurant_order_id).trim()
    : null;
  const printOrderId = intent.print_order_id
    ? String(intent.print_order_id).trim()
    : null;
  const bookingId = intent.booking_id ? String(intent.booking_id).trim() : null;

  if (shopOrderId || purpose === 'shop_order' || purpose === 'shop_order_with_delivery') {
    const orderLookupId = shopOrderId || refId;
    if (orderLookupId) {
      const { data: order } = await supabaseAdmin
        .from('shop_orders')
        .select('hub_id, listing_id, items_snapshot')
        .eq('id', orderLookupId)
        .maybeSingle();
      if (order) {
        if (!hubId && order.hub_id) hubId = String(order.hub_id);
        if (order.listing_id) listingId = String(order.listing_id);
        for (const pid of extractSnapshotItemIds(order.items_snapshot)) {
          productIds.add(pid);
        }
      }
    }
  } else if (
    restaurantOrderId ||
    purpose === 'restaurant_order' ||
    purpose === 'restaurant_order_with_delivery'
  ) {
    const orderLookupId = restaurantOrderId || refId;
    if (orderLookupId) {
      const { data: order } = await supabaseAdmin
        .from('restaurant_orders')
        .select('hub_id, listing_id, items_snapshot')
        .eq('id', orderLookupId)
        .maybeSingle();
      if (order) {
        if (!hubId && order.hub_id) hubId = String(order.hub_id);
        if (order.listing_id) listingId = String(order.listing_id);
        for (const pid of extractSnapshotItemIds(order.items_snapshot)) {
          productIds.add(pid);
        }
      }
    }
  } else if (
    printOrderId ||
    purpose === 'print_order' ||
    purpose === 'print_order_with_delivery'
  ) {
    const orderLookupId = printOrderId || refId;
    if (orderLookupId) {
      const { data: order } = await supabaseAdmin
        .from('print_orders')
        .select('hub_id, listing_id')
        .eq('id', orderLookupId)
        .maybeSingle();
      if (order) {
        if (!hubId && order.hub_id) hubId = String(order.hub_id);
        if (order.listing_id) listingId = String(order.listing_id);
      }
    }
  } else if (bookingId || purpose === 'resource_booking') {
    const lookupId = bookingId || refId;
    if (lookupId) {
      const { data: booking } = await supabaseAdmin
        .from('resource_bookings')
        .select('hub_id, listing_id')
        .eq('id', lookupId)
        .maybeSingle();
      if (booking) {
        if (!hubId && booking.hub_id) hubId = String(booking.hub_id);
        if (booking.listing_id) listingId = String(booking.listing_id);
      }
    }
  } else if (purpose === 'bus_ticket') {
    const busLookupId =
      (intent.bus_ticket_booking_id
        ? String(intent.bus_ticket_booking_id).trim()
        : null) || refId;
    if (busLookupId) {
      const { data: busBooking } = await supabaseAdmin
        .from('bus_ticket_bookings')
        .select('hub_id, listing_id')
        .eq('id', busLookupId)
        .maybeSingle();
      if (busBooking) {
        if (!hubId && busBooking.hub_id) hubId = String(busBooking.hub_id);
        if (busBooking.listing_id) listingId = String(busBooking.listing_id);
      }
    }
  } else if (refId) {
    // Could be a listing-level boost or subscription pointing directly to listings.id
    const { data: directListing } = await supabaseAdmin
      .from('listings')
      .select('id, hub_id, category_id, locality_id, locality')
      .eq('id', refId)
      .maybeSingle();
    if (directListing) {
      listingId = String(directListing.id);
      if (!hubId && directListing.hub_id) hubId = String(directListing.hub_id);
      if (directListing.locality_id) {
        localityId = String(directListing.locality_id);
      }
      if (directListing.locality) {
        localityName = String(directListing.locality);
      }
      if (directListing.category_id) {
        rawCategoryIds.push(String(directListing.category_id));
      }
    }
  }

  // Enrich listing category, hub & locality if we resolved a listingId
  if (listingId) {
    const { data: listingRow } = await supabaseAdmin
      .from('listings')
      .select('hub_id, category_id, locality_id, locality')
      .eq('id', listingId)
      .maybeSingle();
    if (listingRow) {
      if (!hubId && listingRow.hub_id) hubId = String(listingRow.hub_id);
      if (!localityId && listingRow.locality_id) {
        localityId = String(listingRow.locality_id);
      }
      if (!localityName && listingRow.locality) {
        localityName = String(listingRow.locality);
      }
      if (listingRow.category_id) {
        rawCategoryIds.push(String(listingRow.category_id));
      }
    }
  }

  // Enrich product category IDs if any marketplace products are in the basket
  if (productIds.size > 0) {
    const { data: prodRows } = await supabaseAdmin
      .from('marketplace_products')
      .select('id, category_id')
      .in('id', Array.from(productIds));
    if (Array.isArray(prodRows)) {
      for (const pr of prodRows as Array<{ category_id?: string | null }>) {
        if (pr.category_id) rawCategoryIds.push(String(pr.category_id));
      }
    }
  }

  const [expandedCategoryIds, localityCtx] = await Promise.all([
    resolveCategoryAncestorIds(supabaseAdmin, rawCategoryIds),
    resolveLocalityTargetContext(supabaseAdmin, {
      hubId,
      localityId,
      localityName,
    }),
  ]);

  return {
    hubId,
    listingId,
    localityId: localityCtx.localityId,
    localityName: localityCtx.localityName,
    localities: localityCtx.localities,
    categoryIds: expandedCategoryIds,
    productIds: Array.from(productIds),
  };
}

/**
 * Strictly validates a promo code against active schedule, usage cap, module purpose,
 * minimum order threshold, AND v30b entity-level targeting scope (`matchTargetScope`).
 */
/** Plain-English names for promo `applies_to` purposes (C3-04 refusal messages). */
const PROMO_PURPOSE_LABELS: Record<string, string> = {
  pick_n_drop: 'Pick N Drop deliveries',
  vehicle_booking: 'vehicle bookings',
  bulletin_subscription: 'plans & add-on packs',
  bulletin_post_pass: 'bulletin post passes',
  print_order: 'print orders',
  print_pro_subscription: 'Print Pro plans',
  resource_booking: 'venue & stay bookings',
  booking_pro_subscription: 'Booking Pro plans',
  stay_pro_subscription: 'Stay Pro plans',
  shop_order: 'shop orders',
  restaurant_order: 'restaurant orders',
  catalogue_pro_subscription: 'Catalogue Pro plans',
  restaurant_pro_subscription: 'Restaurant Pro plans',
  real_estate_boost_30d: 'property boosts',
  agent_pro_subscription: 'Agent Pro plans',
  bus_ticket: 'bus tickets',
};

export async function validatePromoCodeAgainstContext(params: {
  supabaseAdmin: SupabaseClient;
  code: string;
  purpose: string;
  baseAmountInr: number;
  context: TargetMatchContext;
  alreadyAppliedPromoId?: string | null;
  nowMs?: number;
}): Promise<PromoValidationResult> {
  const cleanCode = String(params.code ?? '').trim().toUpperCase();
  if (!cleanCode || !/^[A-Z0-9_-]{2,48}$/.test(cleanCode)) {
    return {
      ok: false,
      code: 'empty_code',
      error: 'Please enter a valid promo code.',
    };
  }

  const escapedCode = cleanCode.replace(/[\\%_]/g, '\\$&');
  const { data: promoRow, error } = await params.supabaseAdmin
    .from('promo_codes')
    .select('*')
    .ilike('code', escapedCode)
    .maybeSingle();

  if (
    error ||
    !promoRow ||
    String((promoRow as ServerPromoRow).code ?? '').trim().toUpperCase() !== cleanCode
  ) {
    return {
      ok: false,
      code: 'not_found',
      error: 'Promo code not found.',
    };
  }

  const promo = promoRow as ServerPromoRow;
  const now = params.nowMs ?? Date.now();

  if (promo.is_active === false) {
    return {
      ok: false,
      code: 'inactive',
      error: 'This promo code is currently inactive.',
    };
  }

  if (promo.starts_at) {
    const startMs = Date.parse(promo.starts_at);
    if (!Number.isNaN(startMs) && startMs > now) {
      return {
        ok: false,
        code: 'not_started',
        error: 'This promo code is not active yet.',
      };
    }
  }

  if (promo.expires_at) {
    const expMs = Date.parse(promo.expires_at);
    if (!Number.isNaN(expMs) && expMs < now) {
      return {
        ok: false,
        code: 'expired',
        error: 'This promo code has expired.',
      };
    }
  }

  const usedCount = Number(promo.used_count ?? 0);
  const isSameApplied =
    Boolean(params.alreadyAppliedPromoId) &&
    params.alreadyAppliedPromoId === promo.id;
  if (
    !isSameApplied &&
    promo.max_uses !== null &&
    promo.max_uses !== undefined &&
    usedCount >= Number(promo.max_uses)
  ) {
    return {
      ok: false,
      code: 'usage_exhausted',
      error: 'This promo code has reached its redemption limit.',
    };
  }

  // Module / purpose check (supports `shop_order_with_delivery` matching `shop_order`, etc.)
  const appliesTo = Array.isArray(promo.applies_to) ? promo.applies_to : [];
  if (appliesTo.length > 0) {
    const purposeNorm = params.purpose.trim();
    const purposeBase = purposeNorm.replace(/_with_delivery$/, '');
    const purposeMatches =
      appliesTo.includes(purposeNorm) || appliesTo.includes(purposeBase);
    if (!purposeMatches) {
      // v40q1 (C3-04): say exactly which service was refused and what the code does cover,
      // instead of a generic refusal that hides the real rule.
      const covered = Array.from(
        new Set(appliesTo.map((key) => PROMO_PURPOSE_LABELS[key] || key.replace(/_/g, ' ')))
      ).slice(0, 6);
      const here = PROMO_PURPOSE_LABELS[purposeBase] || purposeBase.replace(/_/g, ' ');
      return {
        ok: false,
        code: 'purpose_mismatch',
        error: `"${promo.code}" cannot be used for ${here}.${
          covered.length ? ` It is valid for: ${covered.join(', ')}.` : ''
        }`,
      };
    }
  }

  // Entity-level targeting scope check (v30b)
  if (!matchTargetScope(promo, params.context)) {
    return {
      ok: false,
      code: 'target_scope_mismatch',
      error: getTargetMismatchMessage(promo, `Promo code "${promo.code}"`),
    };
  }

  const baseAmt = Math.max(0, Number(params.baseAmountInr || 0));
  const minOrder = Number(promo.min_order_inr ?? 0);
  if (minOrder > 0 && baseAmt < minOrder) {
    return {
      ok: false,
      code: 'min_order_not_met',
      error: `Minimum order of ₹${Math.round(minOrder)} is required for "${promo.code}".`,
    };
  }

  let discountInr = 0;
  if (promo.discount_type === 'percent') {
    discountInr = round2((baseAmt * Number(promo.discount_value || 0)) / 100);
    if (
      promo.max_discount_inr !== null &&
      promo.max_discount_inr !== undefined &&
      Number(promo.max_discount_inr) > 0
    ) {
      discountInr = Math.min(discountInr, Number(promo.max_discount_inr));
    }
  } else {
    discountInr = round2(Number(promo.discount_value || 0));
  }

  discountInr = Math.max(0, Math.min(round2(discountInr), round2(baseAmt)));
  const finalAmountInr = Math.max(0, round2(baseAmt - discountInr));

  return {
    ok: true,
    promo,
    discountInr,
    finalAmountInr,
  };
}
