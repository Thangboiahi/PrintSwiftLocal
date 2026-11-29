import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import {
  fetchListings,
  fetchPublishedListings,
  fetchFullListingById,
  fetchListingById,
  mapRowToListing,
  BRIEF_LISTING_SELECT_FIELDS,
  type SupabaseListingRow,
  type ListingPaginationParams,
} from '@/lib/supabase/listings';
import type { Listing, MapViewportBounds } from '@/lib/types';

export {
  fetchListings,
  fetchPublishedListings,
  fetchFullListingById,
  fetchListingById,
  mapRowToListing,
  BRIEF_LISTING_SELECT_FIELDS,
  type SupabaseListingRow,
  type ListingPaginationParams,
};

/**
 * Phase 50-B: Partial Fetching & Pagination Engine
 * Explicitly selects ONLY brief data for the Map and Listings List
 * with `.range(offset, offset + limit - 1)` pagination.
 */
export async function fetchBriefListingsPage(
  offset = 0,
  limit = 20,
  bounds?: MapViewportBounds
): Promise<Listing[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  const { data, error } = await supabase
    .from('listings')
    .select('id, title, category, price, lat, lng, cover_image, logo_url, status, created_at')
    .eq('status', 'published')
    .eq('lifecycle_status', 'active')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error || !Array.isArray(data)) {
    return fetchPublishedListings(bounds, offset, limit);
  }

  const mapped = (data as unknown as SupabaseListingRow[]).map(mapRowToListing);
  if (!bounds) return mapped;
  return mapped.filter((item) => {
    const lat = item.coordinates?.lat;
    const lng = item.coordinates?.lng;
    if (typeof lat !== 'number' || typeof lng !== 'number') return false;
    return (
      lat <= bounds.north &&
      lat >= bounds.south &&
      lng <= bounds.east &&
      lng >= bounds.west
    );
  });
}

/**
 * Phase 50-B: Single-Listing Full Fetch on Selection
 * Defers full JSON payload until a marker or list item is clicked:
 * `await supabase.from('listings').select('*').eq('id', selectedId).single()`
 */
export async function fetchSingleListingFullDetails(
  selectedId: string
): Promise<Listing | null> {
  if (!selectedId || !selectedId.trim()) return null;

  if (isSupabaseConfigured()) {
    const { data, error } = await supabase
      .from('listings')
      .select('*')
      .eq('id', selectedId.trim())
      .single();

    if (!error && data) {
      return mapRowToListing(data as unknown as SupabaseListingRow);
    }
  }

  return fetchFullListingById(selectedId);
}
