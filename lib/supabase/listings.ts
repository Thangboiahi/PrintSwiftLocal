import { isUuid } from '@/lib/payments/types';
import { fetchAppSettings, isSampleListing } from '@/lib/supabase/admin';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { fetchHideSampleDataFlag } from '@/lib/supabase/platform-settings';
import {
  fetchProfilesByIds,
  mapRowToLiveProfile,
  type SupabaseProfileRow,
} from '@/lib/supabase/profiles';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import type {
  Listing,
  ListingCategory,
  ListingStatus,
  MapViewportBounds,
} from '@/lib/types';
import {
  isValidListingVertical,
  type ListingVertical,
  type VerticalSummary,
} from '@/lib/verticals/types';
import { resolveListingRootKey } from '@/lib/taxonomy/categories';
import { normalizeDaywiseHours } from '@/lib/hours/daywise';

export interface SupabaseListingRow {
  id: string;
  hub_id?: string | null;
  category_id?: string | null;
  root_key?: string | null;
  locality_id?: string | null;
  custom_tags?: string[] | null;
  listing_vertical?: string | null;
  vertical_summary?: Record<string, unknown> | null;
  is_civic_record?: boolean | null;
  is_booking_counter?: boolean | null;
  is_unclaimed?: boolean | null;
  claim_status?: string | null;
  lifecycle_status?: string | null;
  payment_mode?: 'upi' | 'manual' | 'both' | string | null;
  paid_until?: string | null;
  is_verified?: boolean | null;
  is_founding_partner?: boolean | null;
  founding_partner_number?: number | null;
  verification_status?: string | null;
  logo_url?: string | null;
  whatsapp?: string | null;
  opening_hours?: string | null;
  daywise_hours?: Record<string, unknown> | null;
  is_temporarily_closed?: boolean | null;
  temporary_closed_until?: string | null;
  temporary_closed_reason?: string | null;
  booking_mode?: string | null;
  booking_enabled?: boolean | null;
  panoramas_360?: Array<{
    id?: string;
    label?: string;
    url?: string;
    width?: number;
    height?: number;
  }> | null;
  boundary_geojson?: unknown;
  feature_config?: Record<string, boolean> | null;
  is_primary_free_listing?: boolean | null;
  official_asset_type?: string | null;
  attached_hub_ids?: string[] | null;
  payment_refund_policy?: string | null;
  owner_id?: string;
  owner_name?: string | null;
  owner_avatar_url?: string | null;
  profiles?: SupabaseProfileRow | SupabaseProfileRow[] | null;
  title: string;
  category: ListingCategory;
  subcategory?: string;
  price?: number | null;
  thumbnail_url?: string | null;
  status: ListingStatus;
  short_description?: string;
  description?: string;
  locality?: string;
  address?: string;
  contact_phone?: string;
  contact_email?: string | null;
  coordinates?: { lat: number; lng: number } | null;
  lat?: number | null;
  lng?: number | null;
  cover_image?: string;
  gallery_images?: string[] | null;
  youtube_urls?: string[] | null;
  real_estate_details?: Listing['realEstateDetails'] | null;
  business_details?: Listing['businessDetails'] | null;
  service_details?: Listing['serviceDetails'] | null;
  public_place_details?: Listing['publicPlaceDetails'] | null;
  sports_details?: Listing['sportsDetails'] | null;
  rating?: number | null;
  review_count?: number | null;
  created_at?: string;
  updated_at?: string;
}

export const BRIEF_LISTING_SELECT_FIELDS =
  'id, title, category, price, lat, lng, cover_image, logo_url, status, created_at';

export interface ListingPaginationParams {
  offset?: number;
  limit?: number;
  bounds?: MapViewportBounds;
  ownerId?: string;
}

function normalizeListingCategory(rawCategory?: string | null): ListingCategory {
  const normalized = String(rawCategory || 'business')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  if (normalized === 'real_estate') return 'real_estate';
  if (normalized === 'service' || normalized === 'services') return 'service';
  if (normalized === 'public_interest' || normalized === 'public_place') {
    return 'public_place';
  }
  if (normalized === 'sports') return 'sports';
  return 'business';
}

export function normalizeListingCoordinates(input: {
  lat?: unknown;
  lng?: unknown;
  coordinates?: { lat?: unknown; lng?: unknown } | null;
}): { lat: number; lng: number } | null {
  const rawLat = input.lat ?? input.coordinates?.lat;
  const rawLng = input.lng ?? input.coordinates?.lng;
  const lat = parseFloat(String(rawLat ?? ''));
  const lng = parseFloat(String(rawLng ?? ''));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export function mapRowToListing(row: SupabaseListingRow): Listing {
  const joinedProfileRaw = Array.isArray(row.profiles)
    ? row.profiles[0] ?? null
    : row.profiles ?? null;
  const joinedProfile = joinedProfileRaw
    ? mapRowToLiveProfile(joinedProfileRaw)
    : null;

  const normalizedCoords = normalizeListingCoordinates(row);
  const resolvedLat = normalizedCoords ? normalizedCoords.lat : 24.3335;
  const resolvedLng = normalizedCoords ? normalizedCoords.lng : 93.6978;

  const normalizedCategory = normalizeListingCategory(row.category);
  const rawImage = row.thumbnail_url || row.cover_image || '';
  const fallbackPrice =
    typeof row.price === 'number' && Number.isFinite(row.price)
      ? row.price
      : undefined;

  const isCivicRecord = Boolean(
    row.is_civic_record ||
      row.root_key === 'public_civic' ||
      row.listing_vertical === 'public_civic'
  );
  const rawRootKey =
    typeof row.root_key === 'string' && row.root_key.trim()
      ? row.root_key.trim()
      : null;
  const rawListingVertical =
    typeof row.listing_vertical === 'string' && row.listing_vertical.trim()
      ? row.listing_vertical.trim()
      : null;
  const effectiveVerticalHint =
    rawRootKey && rawRootKey !== 'general'
      ? rawRootKey
      : rawListingVertical && rawListingVertical !== 'general'
        ? rawListingVertical
        : rawRootKey || rawListingVertical;
  const resolvedRootKey: ListingVertical = resolveListingRootKey(
    effectiveVerticalHint,
    normalizedCategory,
    isCivicRecord
  );
  const resolvedVertical: ListingVertical = isCivicRecord
    ? 'public_civic'
    : isValidListingVertical(rawRootKey) && rawRootKey !== 'general'
      ? rawRootKey
      : isValidListingVertical(rawListingVertical)
        ? rawListingVertical
        : isValidListingVertical(rawRootKey)
          ? rawRootKey
          : resolvedRootKey;
  const resolvedVerticalSummary: VerticalSummary | null =
    row.vertical_summary &&
    typeof row.vertical_summary === 'object' &&
    !Array.isArray(row.vertical_summary)
      ? (row.vertical_summary as VerticalSummary)
      : null;

  return {
    id: row.id,
    hub_id: row.hub_id ?? null,
    category_id: row.category_id ?? null,
    root_key: resolvedRootKey,
    locality_id: row.locality_id ?? null,
    custom_tags: Array.isArray(row.custom_tags)
      ? row.custom_tags.filter((t): t is string => typeof t === 'string')
      : null,
    listing_vertical: resolvedVertical,
    vertical_summary: resolvedVerticalSummary,
    is_civic_record: isCivicRecord,
    is_booking_counter: Boolean(row.is_booking_counter),
    is_unclaimed: Boolean(row.is_unclaimed),
    claim_status: typeof row.claim_status === 'string' ? row.claim_status : null,
    lifecycle_status: row.lifecycle_status ?? 'active',
    payment_mode:
      row.payment_mode === 'upi' ||
      row.payment_mode === 'manual' ||
      row.payment_mode === 'both'
        ? row.payment_mode
        : 'both',
    paid_until: typeof row.paid_until === 'string' ? row.paid_until : null,
    is_verified: Boolean(row.is_verified || row.verification_status === 'verified_demo' || row.verification_status === 'verified'),
    is_founding_partner: Boolean(row.is_founding_partner),
    founding_partner_number:
      typeof row.founding_partner_number === 'number' ? row.founding_partner_number : null,
    logo_url: row.logo_url ? resolveRemoteMediaUrl(row.logo_url) : null,
    whatsapp: row.whatsapp ?? null,
    opening_hours: row.opening_hours ?? null,
    daywise_hours:
      row.daywise_hours && typeof row.daywise_hours === 'object'
        ? normalizeDaywiseHours(row.daywise_hours, row.opening_hours)
        : null,
    is_temporarily_closed: Boolean(row.is_temporarily_closed),
    temporary_closed_until:
      typeof row.temporary_closed_until === 'string'
        ? row.temporary_closed_until
        : null,
    temporary_closed_reason:
      typeof row.temporary_closed_reason === 'string'
        ? row.temporary_closed_reason
        : null,
    booking_mode: row.booking_mode ?? null,
    booking_enabled:
      typeof row.booking_enabled === 'boolean' ? row.booking_enabled : null,
    panoramas_360: Array.isArray(row.panoramas_360)
      ? row.panoramas_360
          .filter((p) => Boolean(p && typeof p.url === 'string' && p.url.trim()))
          .map((p, idx) => ({
            id: String(p.id || `pano-${idx + 1}`),
            label: String(p.label || `360° View ${idx + 1}`),
            url: resolveRemoteMediaUrl(String(p.url)),
            width: typeof p.width === 'number' ? p.width : 2048,
            height: typeof p.height === 'number' ? p.height : 1024,
          }))
      : null,
    boundary_geojson:
      row.boundary_geojson ??
      (resolvedVerticalSummary as Record<string, unknown> | null)
        ?.boundary_geojson ??
      null,
    feature_config:
      row.feature_config &&
      typeof row.feature_config === 'object' &&
      !Array.isArray(row.feature_config)
        ? row.feature_config
        : null,
    is_primary_free_listing:
      typeof row.is_primary_free_listing === 'boolean'
        ? row.is_primary_free_listing
        : null,
    official_asset_type: row.official_asset_type ?? null,
    attached_hub_ids: Array.isArray(row.attached_hub_ids)
      ? row.attached_hub_ids
      : null,
    payment_refund_policy:
      typeof row.payment_refund_policy === 'string'
        ? row.payment_refund_policy
        : null,
    title: row.title || 'Untitled Listing',
    category: normalizedCategory,
    subcategory: row.subcategory || 'General',
    status: row.status || 'published',
    verificationStatus:
      row.verification_status === 'verified_demo' || row.verification_status === 'verified' || row.is_verified
        ? 'verified_demo'
        : row.verification_status === 'pending_review'
        ? 'pending_review'
        : row.verification_status === 'info_requested'
        ? 'info_requested'
        : 'unverified_sample',
    description: row.description || '',
    shortDescription: row.short_description || '',
    locality: row.locality || 'New Lamka',
    address: row.address || 'Churachandpur',
    coordinates: { lat: resolvedLat, lng: resolvedLng },
    contactPhone: row.contact_phone || '',
    contactEmail: row.contact_email || '',
    coverImage: resolveRemoteMediaUrl(rawImage),
    galleryImages: Array.isArray(row.gallery_images)
      ? row.gallery_images
          .map((img) => resolveRemoteMediaUrl(img))
          .filter(Boolean)
      : [],
    youtube_urls: Array.isArray(row.youtube_urls)
      ? row.youtube_urls.map((u) => String(u).trim()).filter(Boolean)
      : [],
    ownerId: row.owner_id || '',
    ownerName: joinedProfile?.fullName || row.owner_name || 'Verified Owner',
    ownerAvatarUrl:
      joinedProfile?.avatarUrl ||
      resolveRemoteMediaUrl(row.owner_avatar_url || ''),
    assignedStaffIds: [],
    createdAt: row.created_at
      ? row.created_at.slice(0, 10)
      : new Date().toISOString().slice(0, 10),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
    isFeaturedDemo: false,
    rating:
      typeof row.rating === 'number' && Number.isFinite(row.rating)
        ? row.rating
        : 4.5,
    reviewCount:
      typeof row.review_count === 'number' && Number.isFinite(row.review_count)
        ? row.review_count
        : 0,
    viewsCount: 0,
    mapImpressionsCount: 0,
    detailVisitsCount: 0,
    directionClicksCount: 0,
    followsCount: 0,
    enquiriesCount: 0,
    versionHistory: [],
    realEstateDetails: row.real_estate_details
      ? {
          ...row.real_estate_details,
          utilities: Array.isArray(row.real_estate_details.utilities)
            ? row.real_estate_details.utilities
            : [],
          amenities: Array.isArray(row.real_estate_details.amenities)
            ? row.real_estate_details.amenities
            : [],
          panoramas: Array.isArray(row.real_estate_details.panoramas)
            ? row.real_estate_details.panoramas
            : [],
          tenure:
            row.real_estate_details.tenure ??
            (row.real_estate_details as unknown as Record<string, unknown>)
              .tenure?.toString() ??
            row.real_estate_details.ownershipLabel,
          pricePerSqft:
            row.real_estate_details.pricePerSqft ??
            (typeof (
              row.real_estate_details as unknown as Record<string, unknown>
            ).price_per_sqft === 'number'
              ? Number(
                  (
                    row.real_estate_details as unknown as Record<
                      string,
                      unknown
                    >
                  ).price_per_sqft
                )
              : fallbackPrice),
          panoramaUrl:
            row.real_estate_details.panoramaUrl ??
            (row.real_estate_details as unknown as Record<string, unknown>)
              .panorama_url?.toString(),
        }
      : undefined,
    businessDetails: row.business_details ?? undefined,
    serviceDetails: row.service_details ?? undefined,
    publicPlaceDetails: row.public_place_details ?? undefined,
    sportsDetails: row.sports_details ?? undefined,
  };
}

async function enrichListingsWithLiveProfiles(
  items: Listing[]
): Promise<Listing[]> {
  if (items.length === 0) return items;
  const ownerIds = items.map((item) => item.ownerId).filter(Boolean);
  if (ownerIds.length === 0) return items;
  const profilesById = await fetchProfilesByIds(ownerIds);

  return items.map((item) => {
    const liveProfile = profilesById[item.ownerId];
    if (!liveProfile) return item;
    return {
      ...item,
      ownerName: liveProfile.fullName || item.ownerName,
      ownerAvatarUrl: liveProfile.avatarUrl || item.ownerAvatarUrl,
    };
  });
}

function mapListingToRow(
  listing: Listing,
  ownerId: string
): Omit<SupabaseListingRow, 'id'> & { id?: string } {
  return {
    ...(isUuid(listing.id) ? { id: listing.id } : {}),
    owner_id: ownerId,
    owner_name: listing.ownerName,
    title: listing.title,
    category: listing.category,
    subcategory: listing.subcategory,
    status: listing.status,
    short_description: listing.shortDescription,
    description: listing.description,
    locality: listing.locality,
    address: listing.address,
    contact_phone: listing.contactPhone,
    contact_email: listing.contactEmail || null,
    coordinates: listing.coordinates,
    cover_image: resolveRemoteMediaUrl(listing.coverImage),
    gallery_images: (listing.galleryImages || [])
      .map((img) => resolveRemoteMediaUrl(img))
      .filter(Boolean),
    ...(listing.youtube_urls !== undefined
      ? { youtube_urls: listing.youtube_urls ?? [] }
      : {}),
    real_estate_details: listing.realEstateDetails ?? null,
    business_details: listing.businessDetails ?? null,
    service_details: listing.serviceDetails ?? null,
    public_place_details: listing.publicPlaceDetails ?? null,
    sports_details: listing.sportsDetails ?? null,
    updated_at: new Date().toISOString(),
  };
}

const OWNER_OR_FULL_LISTING_SELECT_FIELDS =
  'id, owner_id, owner_name, hub_id, category_id, root_key, locality_id, custom_tags, listing_vertical, vertical_summary, is_civic_record, is_booking_counter, is_unclaimed, claim_status, lifecycle_status, payment_mode, payment_refund_policy, paid_until, is_verified, verification_status, is_founding_partner, founding_partner_number, logo_url, whatsapp, opening_hours, daywise_hours, is_temporarily_closed, temporary_closed_until, temporary_closed_reason, booking_mode, booking_enabled, panoramas_360, feature_config, is_primary_free_listing, official_asset_type, attached_hub_ids, title, category, subcategory, price, status, short_description, description, locality, address, contact_phone, contact_email, coordinates, lat, lng, cover_image, gallery_images, youtube_urls, real_estate_details, business_details, service_details, public_place_details, sports_details, rating, review_count, created_at, updated_at';

/**
 * Phase 50-B / v40-L1: Fetches full listings from the Supabase `listings` table
 * with resilient schema fallback and retains owner-paused rows when queried by ownerId.
 */
export async function fetchListings(
  ownerId?: string,
  offset = 0,
  limit = 20
): Promise<Listing[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const [appSettings, hideSampleFlag] = await Promise.all([
    fetchAppSettings(),
    fetchHideSampleDataFlag(),
  ]);
  const hideSamples = hideSampleFlag || appSettings.show_sample_data === false;

  let query = supabase
    .from('listings')
    .select(OWNER_OR_FULL_LISTING_SELECT_FIELDS)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (ownerId) {
    query = query.eq('owner_id', ownerId);
  }
  if (hideSamples) {
    query = query.not('title', 'ilike', '[SAMPLE]%');
  }

  const { data, error } = await query;
  let rawRows: unknown[] | null = data;

  if (error) {
    let fallbackQuery = supabase
      .from('listings')
      .select(
        'id, owner_id, owner_name, hub_id, category_id, locality_id, custom_tags, listing_vertical, vertical_summary, is_civic_record, lifecycle_status, paid_until, is_verified, verification_status, is_founding_partner, founding_partner_number, logo_url, whatsapp, opening_hours, booking_mode, booking_enabled, feature_config, is_primary_free_listing, title, category, subcategory, price, status, short_description, description, locality, address, contact_phone, contact_email, coordinates, lat, lng, cover_image, gallery_images, real_estate_details, business_details, service_details, rating, review_count, created_at, updated_at'
      )
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (ownerId) {
      fallbackQuery = fallbackQuery.eq('owner_id', ownerId);
    }
    if (hideSamples) {
      fallbackQuery = fallbackQuery.not('title', 'ilike', '[SAMPLE]%');
    }
    const fallbackRes = await fallbackQuery;
    if (fallbackRes.error) {
      throw new Error(fallbackRes.error.message);
    }
    rawRows = fallbackRes.data;
  }

  const baseItems = Array.isArray(rawRows)
    ? (rawRows as SupabaseListingRow[])
        .map(mapRowToListing)
        .filter((item) =>
          ownerId
            ? true
            : !item.lifecycle_status || item.lifecycle_status === 'active'
        )
    : [];

  const combinedItems = hideSamples
    ? baseItems.filter((item) => !isSampleListing(item))
    : baseItems;

  return enrichListingsWithLiveProfiles(combinedItems);
}

function isListingWithinBounds(
  listing: Listing,
  bounds?: MapViewportBounds
): boolean {
  if (!bounds) return true;
  const lat = listing.coordinates?.lat;
  const lng = listing.coordinates?.lng;
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  return (
    lat <= bounds.north &&
    lat >= bounds.south &&
    lng <= bounds.east &&
    lng >= bounds.west
  );
}

/**
 * Phase 50-B: Fetches published listings (`status === 'published'`) using partial field selection
 * and `.range(offset, offset + limit - 1)` pagination.
 */
export async function fetchPublishedListings(
  bounds?: MapViewportBounds,
  offsetOrOptions:
    | number
    | { hubId?: string | null; hubSlug?: string | null } = 0,
  limit = 20,
  options?: { hubId?: string | null; hubSlug?: string | null }
): Promise<Listing[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const offset = typeof offsetOrOptions === 'number' ? offsetOrOptions : 0;
  const resolvedOptions =
    typeof offsetOrOptions === 'object' && offsetOrOptions !== null
      ? offsetOrOptions
      : options;
  const requestedHubId = resolvedOptions?.hubId?.trim() || null;

  const [appSettings, hideSampleFlag] = await Promise.all([
    fetchAppSettings(),
    fetchHideSampleDataFlag(),
  ]);
  const hideSamples = hideSampleFlag || appSettings.show_sample_data === false;

  let primaryQuery = supabase
    .from('listings')
    .select(
      'id, hub_id, category_id, root_key, locality_id, custom_tags, listing_vertical, vertical_summary, is_civic_record, lifecycle_status, paid_until, opening_hours, daywise_hours, is_temporarily_closed, temporary_closed_until, temporary_closed_reason, booking_mode, booking_enabled, feature_config, official_asset_type, is_primary_free_listing, title, category, subcategory, locality, address, short_description, contact_phone, price, lat, lng, cover_image, logo_url, status, created_at'
    )
    .eq('status', 'published')
    .eq('lifecycle_status', 'active')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (isUuid(requestedHubId)) {
    primaryQuery = primaryQuery.eq('hub_id', requestedHubId);
  }
  if (hideSamples) {
    primaryQuery = primaryQuery.not('title', 'ilike', '[SAMPLE]%');
  }

  const { data, error } = await primaryQuery;

  let rawRows: unknown[] | null = data;

  if (error) {
    // Pre-v16b fallback without root_key column
    let preV16bQuery = supabase
      .from('listings')
      .select(
        'id, hub_id, category_id, locality_id, custom_tags, listing_vertical, vertical_summary, is_civic_record, lifecycle_status, title, category, subcategory, locality, address, short_description, contact_phone, price, lat, lng, cover_image, logo_url, status, created_at'
      )
      .eq('status', 'published')
      .eq('lifecycle_status', 'active')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (isUuid(requestedHubId)) {
      preV16bQuery = preV16bQuery.eq('hub_id', requestedHubId);
    }
    if (hideSamples) {
      preV16bQuery = preV16bQuery.not('title', 'ilike', '[SAMPLE]%');
    }
    const preV16bRes = await preV16bQuery;
    if (!preV16bRes.error) {
      rawRows = preV16bRes.data;
    } else {
      let fallbackQuery = supabase
        .from('listings')
        .select(
          'id, title, category, subcategory, locality, lat, lng, coordinates, cover_image, status, created_at, owner_id, owner_name, rating, real_estate_details'
        )
        .eq('status', 'published')
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);
      if (isUuid(requestedHubId)) {
        fallbackQuery = fallbackQuery.eq('hub_id', requestedHubId);
      }
      if (hideSamples) {
        fallbackQuery = fallbackQuery.not('title', 'ilike', '[SAMPLE]%');
      }
      const fallbackRes = await fallbackQuery;
      if (fallbackRes.error) {
        throw new Error(fallbackRes.error.message);
      }
      rawRows = fallbackRes.data;
    }
  }

  const nowMs = Date.now();
  const baseItems = Array.isArray(rawRows)
    ? (rawRows as SupabaseListingRow[])
        .map(mapRowToListing)
        .filter((item) => {
          if (item.lifecycle_status && item.lifecycle_status !== 'active') {
            return false;
          }
          if (item.paid_until) {
            const paidUntilMs = Date.parse(item.paid_until);
            if (!Number.isNaN(paidUntilMs) && paidUntilMs <= nowMs) {
              return false;
            }
          }
          return true;
        })
    : [];

  const visibleItems = hideSamples
    ? baseItems.filter((item) => !isSampleListing(item))
    : baseItems;

  const boundedItems = bounds
    ? visibleItems.filter((item) => isListingWithinBounds(item, bounds))
    : visibleItems;

  return enrichListingsWithLiveProfiles(boundedItems);
}

/**
 * v40-M7: Dedicated lightweight hub-scoped query that fetches ALL active published
 * civic records (`listing_vertical = 'public_civic' OR is_civic_record = true`, up to 500)
 * independently of commercial list pagination, skipping only invalid/NaN/(0,0) coordinates.
 */
export async function fetchPublishedCivicListings(options?: {
  hubId?: string | null;
  hubSlug?: string | null;
  limit?: number;
}): Promise<Listing[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const requestedHubId = options?.hubId?.trim() || null;
  const rowLimit = Math.max(1, Math.min(1000, options?.limit ?? 500));

  const [appSettings, hideSampleFlag] = await Promise.all([
    fetchAppSettings(),
    fetchHideSampleDataFlag(),
  ]);
  const hideSamples = hideSampleFlag || appSettings.show_sample_data === false;

  let primaryQuery = supabase
    .from('listings')
    .select(
      'id, hub_id, category_id, root_key, locality_id, custom_tags, listing_vertical, vertical_summary, is_civic_record, lifecycle_status, paid_until, opening_hours, daywise_hours, is_temporarily_closed, temporary_closed_until, temporary_closed_reason, official_asset_type, title, category, subcategory, locality, address, short_description, contact_phone, lat, lng, coordinates, cover_image, logo_url, status, created_at'
    )
    .eq('status', 'published')
    .eq('lifecycle_status', 'active')
    .or('listing_vertical.eq.public_civic,is_civic_record.eq.true')
    .order('created_at', { ascending: false })
    .limit(rowLimit);

  if (isUuid(requestedHubId)) {
    primaryQuery = primaryQuery.eq('hub_id', requestedHubId);
  }
  if (hideSamples) {
    primaryQuery = primaryQuery.not('title', 'ilike', '[SAMPLE]%');
  }

  const { data, error } = await primaryQuery;
  let rawRows: unknown[] | null = data;

  if (error) {
    let fallbackQuery = supabase
      .from('listings')
      .select(
        'id, hub_id, category_id, locality_id, custom_tags, listing_vertical, vertical_summary, is_civic_record, lifecycle_status, title, category, subcategory, locality, address, short_description, contact_phone, lat, lng, cover_image, logo_url, status, created_at'
      )
      .eq('status', 'published')
      .eq('lifecycle_status', 'active')
      .or('listing_vertical.eq.public_civic,is_civic_record.eq.true')
      .order('created_at', { ascending: false })
      .limit(rowLimit);
    if (isUuid(requestedHubId)) {
      fallbackQuery = fallbackQuery.eq('hub_id', requestedHubId);
    }
    if (hideSamples) {
      fallbackQuery = fallbackQuery.not('title', 'ilike', '[SAMPLE]%');
    }
    const fallbackRes = await fallbackQuery;
    if (fallbackRes.error) {
      throw new Error(fallbackRes.error.message);
    }
    rawRows = fallbackRes.data;
  }

  if (!Array.isArray(rawRows)) {
    return [];
  }

  const nowMs = Date.now();
  const result: Listing[] = [];
  const seenIds = new Set<string>();

  for (const rawRow of rawRows as SupabaseListingRow[]) {
    if (!rawRow?.id || seenIds.has(rawRow.id)) continue;
    const coords = normalizeListingCoordinates(rawRow);
    if (!coords) continue;

    const mapped = mapRowToListing(rawRow);
    mapped.coordinates = coords;
    mapped.is_civic_record = true;
    mapped.listing_vertical = 'public_civic';

    if (mapped.lifecycle_status && mapped.lifecycle_status !== 'active') {
      continue;
    }
    if (mapped.paid_until) {
      const paidUntilMs = Date.parse(mapped.paid_until);
      if (!Number.isNaN(paidUntilMs) && paidUntilMs <= nowMs) {
        continue;
      }
    }
    if (hideSamples && isSampleListing(mapped)) {
      continue;
    }

    seenIds.add(mapped.id);
    result.push(mapped);
  }

  return result;
}

/**
 * Phase 50-B: Single-Listing Full Fetch on Selection.
 * Deferred full JSON payload query executed when a marker or list card is clicked.
 */
export async function fetchFullListingById(
  selectedId: string
): Promise<Listing | null> {
  if (!selectedId || !selectedId.trim()) return null;
  const trimmedId = selectedId.trim();

  if (isSupabaseConfigured() && isUuid(trimmedId)) {
    const { data, error } = await supabase
      .from('listings')
      .select('*')
      .eq('id', trimmedId)
      .single();

    if (!error && data) {
      const mapped = mapRowToListing(data as unknown as SupabaseListingRow);
      const [enriched] = await enrichListingsWithLiveProfiles([mapped]);
      return enriched || mapped;
    }
  }

  return null;
}

/**
 * Creates a new listing in the Supabase `listings` table under the authenticated owner's ID (RLS-compliant).
 */
export async function createListing(
  listing: Listing,
  ownerId: string
): Promise<Listing> {
  if (!ownerId || !ownerId.trim()) {
    throw new Error(
      'Authenticated ownerId is required to create a listing under Row-Level Security (RLS).'
    );
  }

  const payload = mapListingToRow(
    {
      ...listing,
      ownerId,
    },
    ownerId
  );

  if (!isSupabaseConfigured()) {
    return mapRowToListing({
      ...payload,
      id: payload.id || crypto.randomUUID(),
    });
  }

  const { data, error } = await supabase
    .from('listings')
    .insert(payload)
    .select('*')
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return mapRowToListing(data as SupabaseListingRow);
}

export function formatRlsMutationError(
  operation: 'update' | 'delete',
  rawError?: { code?: string; message?: string } | Error | null
): string {
  const code =
    rawError && typeof rawError === 'object' && 'code' in rawError
      ? String(rawError.code || '')
      : '';
  const msg =
    rawError && typeof rawError === 'object' && 'message' in rawError
      ? String(rawError.message || '')
      : '';

  const isRlsOrPermissionError =
    code === '42501' ||
    code === 'PGRST116' ||
    /row-level security|permission denied|insufficient_privilege|not authorized|0 rows/i.test(
      msg
    );

  if (operation === 'delete') {
    if (isRlsOrPermissionError || !msg) {
      return 'Permission denied by Row-Level Security (RLS): Only the listing Owner (or a Super Admin) can delete this listing. Delegated Staff have update-only access.';
    }
    return `Unable to delete listing (${msg}). Only the listing Owner or a Super Admin has destructive delete permissions.`;
  }

  if (isRlsOrPermissionError || !msg) {
    return 'Permission denied by Row-Level Security (RLS): You can only update listings that you own or have been explicitly delegated to manage in staff_delegations.';
  }
  return `Unable to update listing (${msg}). Verify that you are the listing Owner or an assigned Staff delegate.`;
}

/**
 * Updates an existing listing in the Supabase `listings` table.
 * Enforces Owner (`owner_id = auth.uid()`), Delegated Staff (`staff_delegations`), or Super Admin RLS policies
 * and returns a clear, user-friendly error message if rejected by RLS.
 */
export async function updateListing(
  listingId: string,
  updates: Partial<Listing>,
  ownerId: string
): Promise<Listing> {
  if (!isUuid(listingId)) {
    throw new Error(
      'Save listing first in Supabase so it has a valid UUID before updating.'
    );
  }
  if (!ownerId || !ownerId.trim()) {
    throw new Error(
      'Permission denied: An authenticated user ID is required to update a listing under Row-Level Security (RLS).'
    );
  }

  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (updates.title !== undefined) updatePayload.title = updates.title;
  if (updates.category !== undefined) updatePayload.category = updates.category;
  if (updates.subcategory !== undefined)
    updatePayload.subcategory = updates.subcategory;
  if (updates.status !== undefined) updatePayload.status = updates.status;
  if (updates.shortDescription !== undefined)
    updatePayload.short_description = updates.shortDescription;
  if (updates.description !== undefined)
    updatePayload.description = updates.description;
  if (updates.locality !== undefined) updatePayload.locality = updates.locality;
  if (updates.address !== undefined) updatePayload.address = updates.address;
  if (updates.contactPhone !== undefined)
    updatePayload.contact_phone = updates.contactPhone;
  if (updates.contactEmail !== undefined)
    updatePayload.contact_email = updates.contactEmail;
  if (updates.coordinates !== undefined)
    updatePayload.coordinates = updates.coordinates;
  if (updates.coverImage !== undefined)
    updatePayload.cover_image = updates.coverImage;
  if (updates.galleryImages !== undefined)
    updatePayload.gallery_images = updates.galleryImages;
  if (updates.youtube_urls !== undefined)
    updatePayload.youtube_urls = updates.youtube_urls ?? [];
  if (updates.realEstateDetails !== undefined)
    updatePayload.real_estate_details = updates.realEstateDetails;
  if (updates.businessDetails !== undefined)
    updatePayload.business_details = updates.businessDetails;
  if (updates.serviceDetails !== undefined)
    updatePayload.service_details = updates.serviceDetails;
  if (updates.publicPlaceDetails !== undefined)
    updatePayload.public_place_details = updates.publicPlaceDetails;
  if (updates.sportsDetails !== undefined)
    updatePayload.sports_details = updates.sportsDetails;
  if (updates.ownerId !== undefined) updatePayload.owner_id = updates.ownerId;
  if (updates.ownerName !== undefined)
    updatePayload.owner_name = updates.ownerName;

  if (!isSupabaseConfigured()) {
    return mapRowToListing({
      id: listingId,
      owner_id: updates.ownerId || ownerId,
      owner_name: updates.ownerName || 'Verified Owner',
      title: updates.title || 'Updated Listing',
      category: updates.category || 'business',
      subcategory: updates.subcategory || 'General',
      status: updates.status || 'draft',
      short_description: updates.shortDescription || '',
      description: updates.description || '',
      locality: updates.locality || 'New Lamka',
      address: updates.address || 'Churachandpur',
      contact_phone: updates.contactPhone || '+91 98620 00000',
      coordinates: updates.coordinates || { lat: 24.3335, lng: 93.6978 },
      cover_image: updates.coverImage || '',
    });
  }

  const { data, error } = await supabase
    .from('listings')
    .update(updatePayload)
    .eq('id', listingId)
    .select('*')
    .maybeSingle();

  if (error) {
    throw new Error(formatRlsMutationError('update', error));
  }

  if (!data) {
    throw new Error(formatRlsMutationError('update', null));
  }

  return mapRowToListing(data as SupabaseListingRow);
}

/**
 * Deletes a listing from the Supabase `listings` table.
 * Restricted by RLS to the listing Owner (`owner_id = auth.uid()`) or `super_admin`.
 * Delegated Staff cannot delete listings and receive a clear permission error.
 */
export async function deleteListing(
  listingId: string,
  ownerId: string
): Promise<{ deletedId: string }> {
  if (!isUuid(listingId)) {
    throw new Error(
      'Listing must have a valid Supabase UUID before it can be deleted.'
    );
  }
  if (!ownerId || !ownerId.trim()) {
    throw new Error(
      'Permission denied: Only the authenticated listing Owner (or a Super Admin) can delete a listing under Row-Level Security (RLS).'
    );
  }

  if (!isSupabaseConfigured()) {
    return { deletedId: listingId };
  }

  const { data, error } = await supabase
    .from('listings')
    .delete()
    .eq('id', listingId)
    .select('id');

  if (error) {
    throw new Error(formatRlsMutationError('delete', error));
  }

  if (Array.isArray(data) && data.length === 0) {
    throw new Error(formatRlsMutationError('delete', null));
  }

  return { deletedId: listingId };
}

export interface SupabaseCategoryRow {
  id: string;
  name: string;
  slug?: string | null;
  description?: string | null;
  type?: string | null;
  color_bg?: string | null;
  color_border?: string | null;
  color_text?: string | null;
}

export interface SupabaseListingMediaRow {
  id: string;
  listing_id: string;
  media_type?: string | null;
  url: string;
  is_primary?: boolean | null;
  caption?: string | null;
  name?: string | null;
  is_equirectangular?: boolean | null;
  created_at?: string | null;
}

export interface SupabaseRealEstateRow {
  listing_id: string;
  property_type?: string | null;
  price?: number | null;
  asking_price?: number | null;
  price_label?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  area_sqft?: number | null;
  plot_area_sqm?: number | null;
  built_up_area_sqm?: number | null;
  is_rental?: boolean | null;
  availability?: string | null;
  boundary_polygon?: Array<{ lat: number; lng: number }> | null;
  utilities?: string[] | null;
  amenities?: string[] | null;
  tenure?: string | null;
  price_per_sqft?: number | null;
  facing?: string | null;
  panorama_url?: string | null;
}

export interface SupabaseBusinessRow {
  listing_id: string;
  opening_hours?: unknown;
  opening_hours_text?: string | null;
  website_url?: string | null;
  contact_phone?: string | null;
  verified?: boolean | null;
  subcategory?: string | null;
  price_range?: string | null;
  delivery_info?: string | null;
}

export interface SupabaseServiceRow {
  listing_id: string;
  service_radius_km?: number | null;
  pricing_model?: string | null;
  starting_price?: number | null;
  emergency_service?: boolean | null;
  service_type?: string | null;
  working_hours?: string | null;
  availability_status?: string | null;
}

export interface SupabasePublicInterestRow {
  listing_id: string;
  organization_type?: string | null;
  is_emergency_facility?: boolean | null;
  helpline_number?: string | null;
  place_type?: string | null;
  opening_hours?: string | null;
  public_info?: string | null;
}

export interface ListingDetailRecord extends Listing {
  category_id?: string | null;
  listing_type:
    | 'business'
    | 'service'
    | 'real_estate'
    | 'public_interest'
    | 'public_place'
    | 'sports';
  price?: number | null;
  location?: unknown;
  categoryDetails?: SupabaseCategoryRow | null;
  realEstateRow?: SupabaseRealEstateRow | null;
  businessRow?: SupabaseBusinessRow | null;
  serviceRow?: SupabaseServiceRow | null;
  publicInterestRow?: SupabasePublicInterestRow | null;
  boundaryPolygonPoints: Array<{ lat: number; lng: number }>;
  listingMedia: SupabaseListingMediaRow[];
}

function extractPolygonPoints(
  locationValue: unknown,
  fallbackPolygon?: Array<{ lat: number; lng: number }> | null
): Array<{ lat: number; lng: number }> {
  if (Array.isArray(fallbackPolygon) && fallbackPolygon.length >= 3) {
    const valid = fallbackPolygon.filter(
      (pt) =>
        pt &&
        typeof pt.lat === 'number' &&
        typeof pt.lng === 'number' &&
        Number.isFinite(pt.lat) &&
        Number.isFinite(pt.lng)
    );
    if (valid.length >= 3) return valid;
  }

  if (!locationValue) return [];

  // Handle array of { lat, lng } directly in location
  if (Array.isArray(locationValue) && locationValue.length >= 3) {
    const valid = locationValue
      .map((item) => {
        if (
          item &&
          typeof item === 'object' &&
          'lat' in item &&
          'lng' in item
        ) {
          return {
            lat: Number((item as { lat: unknown }).lat),
            lng: Number((item as { lng: unknown }).lng),
          };
        }
        if (Array.isArray(item) && item.length >= 2) {
          return { lng: Number(item[0]), lat: Number(item[1]) };
        }
        return null;
      })
      .filter(
        (pt): pt is { lat: number; lng: number } =>
          pt !== null && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)
      );
    if (valid.length >= 3) return valid;
  }

  // Handle GeoJSON Polygon object { type: 'Polygon', coordinates: [[[lng, lat], ...]] }
  if (typeof locationValue === 'object' && locationValue !== null) {
    const geo = locationValue as {
      type?: string;
      coordinates?: unknown;
      boundaryPolygon?: Array<{ lat: number; lng: number }>;
    };
    if (
      Array.isArray(geo.boundaryPolygon) &&
      geo.boundaryPolygon.length >= 3
    ) {
      return geo.boundaryPolygon;
    }
    if (
      geo.type === 'Polygon' &&
      Array.isArray(geo.coordinates) &&
      Array.isArray(geo.coordinates[0])
    ) {
      const ring = geo.coordinates[0] as unknown[];
      const pts = ring
        .map((coord) =>
          Array.isArray(coord) && coord.length >= 2
            ? { lng: Number(coord[0]), lat: Number(coord[1]) }
            : null
        )
        .filter(
          (pt): pt is { lat: number; lng: number } =>
            pt !== null && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)
        );
      if (pts.length >= 3) return pts;
    }
  }

  // Handle WKT POLYGON((lng lat, lng lat, ...))
  if (typeof locationValue === 'string') {
    const match = locationValue.match(/POLYGON\s*\(\(\s*([^)]+)\s*\)\)/i);
    if (match?.[1]) {
      const pts = match[1]
        .split(',')
        .map((pair) => {
          const parts = pair.trim().split(/\s+/);
          if (parts.length >= 2) {
            return { lng: Number(parts[0]), lat: Number(parts[1]) };
          }
          return null;
        })
        .filter(
          (pt): pt is { lat: number; lng: number } =>
            pt !== null && Number.isFinite(pt.lat) && Number.isFinite(pt.lng)
        );
      if (pts.length >= 3) return pts;
    }
  }

  return [];
}

/**
 * Fetches a single listing by ID from the Supabase `listings` table,
 * joining/fetching its associated `category_id` details (to determine `listing_type`),
 * category sub-table records (`business_listings`, `service_listings`, `real_estate_listings`, `public_interest_listings`),
 * and its `listing_media` records.
 */
export async function fetchListingById(
  id: string
): Promise<ListingDetailRecord | null> {
  if (!id || !id.trim() || !isSupabaseConfigured()) {
    return null;
  }

  const trimmedId = id.trim();

  // Attempt relational join query first
  const { data: joinedData, error: joinError } = await supabase
    .from('listings')
    .select(
      '*, categories(*), listing_media(*), real_estate_listings(*), business_listings(*), service_listings(*), public_interest_listings(*)'
    )
    .eq('id', trimmedId)
    .maybeSingle();

  type JoinedListingRow = SupabaseListingRow & {
    category_id?: string | null;
    listing_type?: string | null;
    price?: number | null;
    location?: unknown;
    categories?: SupabaseCategoryRow | SupabaseCategoryRow[] | null;
    listing_media?: SupabaseListingMediaRow[] | null;
    real_estate_listings?:
      | SupabaseRealEstateRow
      | SupabaseRealEstateRow[]
      | null;
    business_listings?: SupabaseBusinessRow | SupabaseBusinessRow[] | null;
    service_listings?: SupabaseServiceRow | SupabaseServiceRow[] | null;
    public_interest_listings?:
      | SupabasePublicInterestRow
      | SupabasePublicInterestRow[]
      | null;
  };

  let rawRow: JoinedListingRow;

  if (!joinError && joinedData) {
    rawRow = joinedData as unknown as JoinedListingRow;
  } else {
    // Fallback to primary query + secondary queries
    const { data: baseRow, error: baseError } = await supabase
      .from('listings')
      .select('*')
      .eq('id', trimmedId)
      .maybeSingle();

    if (baseError || !baseRow) {
      return null;
    }

    rawRow = baseRow as unknown as JoinedListingRow;
  }

  let categoryDetails: SupabaseCategoryRow | null = null;
  if (rawRow.categories) {
    categoryDetails = Array.isArray(rawRow.categories)
      ? rawRow.categories[0] ?? null
      : rawRow.categories;
  } else if (rawRow.category_id) {
    const { data: catData } = await supabase
      .from('categories')
      .select('*')
      .eq('id', rawRow.category_id)
      .maybeSingle();
    if (catData) {
      categoryDetails = catData as SupabaseCategoryRow;
    }
  }

  let listingMedia: SupabaseListingMediaRow[] = [];
  if (Array.isArray(rawRow.listing_media)) {
    listingMedia = rawRow.listing_media;
  } else {
    const { data: mediaData } = await supabase
      .from('listing_media')
      .select('*')
      .eq('listing_id', trimmedId);
    if (Array.isArray(mediaData)) {
      listingMedia = mediaData as SupabaseListingMediaRow[];
    }
  }

  let realEstateRow: SupabaseRealEstateRow | null = null;
  if (rawRow.real_estate_listings) {
    realEstateRow = Array.isArray(rawRow.real_estate_listings)
      ? rawRow.real_estate_listings[0] ?? null
      : rawRow.real_estate_listings;
  } else {
    const { data: reData } = await supabase
      .from('real_estate_listings')
      .select('*')
      .eq('listing_id', trimmedId)
      .maybeSingle();
    if (reData) {
      realEstateRow = reData as SupabaseRealEstateRow;
    }
  }

  let businessRow: SupabaseBusinessRow | null = null;
  if (rawRow.business_listings) {
    businessRow = Array.isArray(rawRow.business_listings)
      ? rawRow.business_listings[0] ?? null
      : rawRow.business_listings;
  } else {
    const { data: bizData } = await supabase
      .from('business_listings')
      .select('*')
      .eq('listing_id', trimmedId)
      .maybeSingle();
    if (bizData) {
      businessRow = bizData as SupabaseBusinessRow;
    }
  }

  let serviceRow: SupabaseServiceRow | null = null;
  if (rawRow.service_listings) {
    serviceRow = Array.isArray(rawRow.service_listings)
      ? rawRow.service_listings[0] ?? null
      : rawRow.service_listings;
  } else {
    const { data: svcData } = await supabase
      .from('service_listings')
      .select('*')
      .eq('listing_id', trimmedId)
      .maybeSingle();
    if (svcData) {
      serviceRow = svcData as SupabaseServiceRow;
    }
  }

  let publicInterestRow: SupabasePublicInterestRow | null = null;
  if (rawRow.public_interest_listings) {
    publicInterestRow = Array.isArray(rawRow.public_interest_listings)
      ? rawRow.public_interest_listings[0] ?? null
      : rawRow.public_interest_listings;
  } else {
    const { data: pubData } = await supabase
      .from('public_interest_listings')
      .select('*')
      .eq('listing_id', trimmedId)
      .maybeSingle();
    if (pubData) {
      publicInterestRow = pubData as SupabasePublicInterestRow;
    }
  }

  const rawType = (
    rawRow.listing_type ||
    categoryDetails?.type ||
    categoryDetails?.slug ||
    rawRow.category ||
    (realEstateRow
      ? 'real_estate'
      : serviceRow
        ? 'service'
        : publicInterestRow
          ? 'public_interest'
          : 'business')
  )
    .toString()
    .toLowerCase()
    .replace(/-/g, '_');

  const resolvedListingType: ListingDetailRecord['listing_type'] =
    rawType === 'real_estate'
      ? 'real_estate'
      : rawType === 'service' || rawType === 'services'
        ? 'service'
        : rawType === 'public_interest' || rawType === 'public_place'
          ? 'public_interest'
          : rawType === 'sports'
            ? 'sports'
            : 'business';

  const normalizedCategory: ListingCategory =
    resolvedListingType === 'public_interest'
      ? 'public_place'
      : (resolvedListingType as ListingCategory);

  const baseListing = mapRowToListing({
    ...rawRow,
    category: rawRow.category || normalizedCategory,
  });

  if (!baseListing.coverImage && listingMedia.length > 0) {
    const primaryMedia =
      listingMedia.find((m) => m.is_primary) || listingMedia[0];
    if (primaryMedia?.url) {
      baseListing.coverImage = primaryMedia.url;
    }
  }

  if (baseListing.galleryImages.length === 0 && listingMedia.length > 0) {
    baseListing.galleryImages = listingMedia
      .map((m) => m.url)
      .filter((u): u is string => Boolean(u));
  }

  const boundaryPolygonPoints = extractPolygonPoints(
    rawRow.location,
    realEstateRow?.boundary_polygon ??
      baseListing.realEstateDetails?.boundaryPolygon ??
      null
  );

  return {
    ...baseListing,
    boundary_geojson:
      (rawRow as unknown as Record<string, unknown>).boundary_geojson ??
      baseListing.boundary_geojson ??
      null,
    category_id: rawRow.category_id ?? categoryDetails?.id ?? null,
    listing_type: resolvedListingType,
    price:
      realEstateRow?.price ??
      realEstateRow?.asking_price ??
      rawRow.price ??
      baseListing.realEstateDetails?.askingPrice ??
      null,
    location: rawRow.location ?? null,
    categoryDetails,
    realEstateRow,
    businessRow,
    serviceRow,
    publicInterestRow,
    boundaryPolygonPoints,
    listingMedia,
  };
}



