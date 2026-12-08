/**
 * Pass v17b: Privacy-Safe Customer-Facing Listing Capability Resolver
 *
 * Calls `public.get_listing_public_capabilities(p_listing_id)` which evaluates
 * the listing owner's live subscription/trial entitlements + 3-tier payment
 * method policies server-side in PostgreSQL and returns ONLY public boolean
 * capability flags (zero billing, plan name, price, or owner PII).
 *
 * Safe to import from BOTH Next.js Server Components (`app/listing/[id]/page.tsx`)
 * and Client Components.
 */

export interface ListingPublicCapabilities {
  can_pay_upi: boolean;
  can_pay_manual: boolean;
  escrow_required: boolean;
  can_book_online: boolean;
  can_order_print: boolean;
  can_dispatch_pnd: boolean;
  can_show_360: boolean;
  can_show_youtube?: boolean;
  can_show_marketplace: boolean;
  has_auto_verified: boolean;
  is_owner_plan_active: boolean;
}

export const DEFAULT_LISTING_PUBLIC_CAPABILITIES: ListingPublicCapabilities = {
  can_pay_upi: false,
  can_pay_manual: true,
  escrow_required: false,
  can_book_online: false,
  can_order_print: false,
  can_dispatch_pnd: false,
  can_show_360: false,
  can_show_youtube: false,
  can_show_marketplace: true,
  has_auto_verified: false,
  is_owner_plan_active: false,
};

export function normalizeListingPublicCapabilities(
  raw: unknown,
  fallback: ListingPublicCapabilities = DEFAULT_LISTING_PUBLIC_CAPABILITIES
): ListingPublicCapabilities {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...fallback };
  }
  const src = raw as Record<string, unknown>;
  return {
    can_pay_upi:
      typeof src.can_pay_upi === 'boolean'
        ? src.can_pay_upi
        : fallback.can_pay_upi,
    can_pay_manual:
      typeof src.can_pay_manual === 'boolean'
        ? src.can_pay_manual
        : fallback.can_pay_manual,
    escrow_required:
      typeof src.escrow_required === 'boolean'
        ? src.escrow_required
        : fallback.escrow_required,
    can_book_online:
      typeof src.can_book_online === 'boolean'
        ? src.can_book_online
        : fallback.can_book_online,
    can_order_print:
      typeof src.can_order_print === 'boolean'
        ? src.can_order_print
        : fallback.can_order_print,
    can_dispatch_pnd:
      typeof src.can_dispatch_pnd === 'boolean'
        ? src.can_dispatch_pnd
        : fallback.can_dispatch_pnd,
    can_show_360:
      typeof src.can_show_360 === 'boolean'
        ? src.can_show_360
        : fallback.can_show_360,
    can_show_youtube:
      typeof src.can_show_youtube === 'boolean'
        ? src.can_show_youtube
        : Boolean(fallback.can_show_youtube),
    can_show_marketplace:
      typeof src.can_show_marketplace === 'boolean'
        ? src.can_show_marketplace
        : fallback.can_show_marketplace,
    has_auto_verified:
      typeof src.has_auto_verified === 'boolean'
        ? src.has_auto_verified
        : fallback.has_auto_verified,
    is_owner_plan_active:
      typeof src.is_owner_plan_active === 'boolean'
        ? src.is_owner_plan_active
        : fallback.is_owner_plan_active,
  };
}

interface RpcCapableSupabaseClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Fetches privacy-safe public capabilities for a listing.
 * Falls back gracefully to `fallback` if the RPC is not yet provisioned.
 */
export async function fetchListingPublicCapabilities(
  client: RpcCapableSupabaseClient | null | undefined,
  listingId: string | null | undefined,
  fallback: ListingPublicCapabilities = DEFAULT_LISTING_PUBLIC_CAPABILITIES
): Promise<{ capabilities: ListingPublicCapabilities; fromRpc: boolean }> {
  if (!client || !listingId) {
    return { capabilities: { ...fallback }, fromRpc: false };
  }

  try {
    const { data, error } = await client.rpc('get_listing_public_capabilities', {
      p_listing_id: listingId,
    });

    if (error || !data) {
      return { capabilities: { ...fallback }, fromRpc: false };
    }

    return {
      capabilities: normalizeListingPublicCapabilities(data, fallback),
      fromRpc: true,
    };
  } catch {
    return { capabilities: { ...fallback }, fromRpc: false };
  }
}

export interface ListingPublicYouTubeEntitlement {
  canShowYouTube: boolean;
  /** `null` = Unlimited, `0` = locked */
  maxVideos: number | null;
}

/**
 * Privacy-safe server/public resolver for whether a listing's YouTube showcase
 * and product/dish demo videos may be rendered to public visitors.
 * Calls `get_effective_entitlements(p_user_id, p_listing_id)` (SECURITY DEFINER,
 * granted to anon/authenticated) so downgraded or expired plans immediately hide
 * embeds without wiping saved database URLs.
 */
export async function resolveListingPublicYouTubeEntitlement(
  client: RpcCapableSupabaseClient | null | undefined,
  params: {
    listingId: string | null | undefined;
    ownerId: string | null | undefined;
    officialAssetType?: string | null;
    paidUntil?: string | null;
  }
): Promise<ListingPublicYouTubeEntitlement> {
  const { listingId, ownerId, officialAssetType, paidUntil } = params;

  // Civic / official directory assets always allow official showcase videos
  if (officialAssetType && officialAssetType !== 'none') {
    return { canShowYouTube: true, maxVideos: null };
  }

  // Active Pay-Per Listing pass unlocks listing showcase videos while unexpired
  const hasActivePaidPass = Boolean(
    paidUntil &&
      Number.isFinite(Date.parse(paidUntil)) &&
      Date.parse(paidUntil) > Date.now()
  );

  if (!client || !ownerId) {
    return hasActivePaidPass
      ? { canShowYouTube: true, maxVideos: 3 }
      : { canShowYouTube: false, maxVideos: 0 };
  }

  try {
    const { data, error } = await client.rpc('get_effective_entitlements', {
      p_user_id: ownerId,
      p_listing_id: listingId ?? null,
    });

    if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
      return hasActivePaidPass
        ? { canShowYouTube: true, maxVideos: 3 }
        : { canShowYouTube: false, maxVideos: 0 };
    }

    const src = data as Record<string, unknown>;
    if (src.is_super_admin_bypass === true) {
      return { canShowYouTube: true, maxVideos: null };
    }

    const ytObj =
      src.youtube_embeds &&
      typeof src.youtube_embeds === 'object' &&
      !Array.isArray(src.youtube_embeds)
        ? (src.youtube_embeds as Record<string, unknown>)
        : {};
    const featObj =
      src.features &&
      typeof src.features === 'object' &&
      !Array.isArray(src.features)
        ? (src.features as Record<string, unknown>)
        : {};
    const limObj =
      src.limits &&
      typeof src.limits === 'object' &&
      !Array.isArray(src.limits)
        ? (src.limits as Record<string, unknown>)
        : {};

    const enabledByPlan =
      src.allow_listing_youtube === true ||
      ytObj.enabled === true ||
      featObj.listing_youtube_embeds === true;

    const rawLimit =
      src.max_youtube_videos_per_listing !== undefined
        ? src.max_youtube_videos_per_listing
        : ytObj.max_per_listing !== undefined
          ? ytObj.max_per_listing
          : limObj.max_youtube_videos_per_listing;

    let maxVideos: number | null = 0;
    if (rawLimit === null) {
      maxVideos = null;
    } else if (typeof rawLimit === 'number' && Number.isFinite(rawLimit)) {
      maxVideos = rawLimit < 0 ? null : Math.floor(rawLimit);
    } else if (enabledByPlan) {
      maxVideos = 3;
    }

    if (enabledByPlan) {
      return {
        canShowYouTube: true,
        maxVideos: maxVideos === 0 ? 1 : maxVideos,
      };
    }

    if (hasActivePaidPass) {
      return { canShowYouTube: true, maxVideos: 3 };
    }

    return { canShowYouTube: false, maxVideos: 0 };
  } catch {
    return hasActivePaidPass
      ? { canShowYouTube: true, maxVideos: 3 }
      : { canShowYouTube: false, maxVideos: 0 };
  }
}

