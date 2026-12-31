import 'server-only';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createServerClient } from '@supabase/ssr';
import { getPublicSupabaseConfig } from '@/lib/env';
import {
  requireWorkspaceAccess,
  type WorkspaceAccessContext,
} from '@/lib/auth/workspace-guard';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OwnedVehicleSummary {
  id: string;
  owner_id: string;
  hub_id?: string | null;
  origin_hub_id?: string | null;
  title: string;
  vehicle_category: string | null;
  vehicle_reg_no: string | null;
  booking_mode: string | null;
  stand_locality: string | null;
  thumbnail_url: string | null;
  total_seats: number;
  is_active: boolean;
  is_verified: boolean;
  stand_mode?: string | null;
  transport_stand_id?: string | null;
  counter_listing_id?: string | null;
  counter_link_status?: string | null;
  allow_counter_staff_ops?: boolean;
  seat_matrix_rows?: number | null;
  seat_matrix_cols?: number | null;
  seat_matrix_json?: unknown;
  seat_layout_json?: unknown;
  panorama_url?: string | null;
  panorama_360_urls?: unknown;
}

export interface OwnedListingSummary {
  id: string;
  owner_id: string;
  hub_id: string | null;
  title: string;
  listing_vertical: string | null;
  category: string | null;
  category_id: string | null;
  subcategory_id: string | null;
  locality: string | null;
  address: string | null;
  status: string | null;
  verification_status: string | null;
  is_verified: boolean;
  is_booking_counter: boolean;
  thumbnail_url: string | null;
  images: string[] | null;
  price_inr: number | null;
  price_display: string | null;
  property_status: string | null;
  property_type: string | null;
  property_area_sqft: number | null;
  property_area_sqm: number | null;
  patta_status: string | null;
  boundary_geojson: unknown;
  panorama_url: string | null;
  panorama_360_urls: unknown;
  lat: number | null;
  lng: number | null;
  feature_config: Record<string, unknown> | null;
  freshness_confirmed_at: string | null;
  paid_until: string | null;
  plan_slot_used: boolean | null;
  listing_phone: string | null;
}

async function getAuthedServerSupabase() {
  const { url, anonKey } = getPublicSupabaseConfig();
  if (!url || !anonKey) return null;
  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll() {
        // Server Components cannot mutate response cookies
      },
    },
  });
}

function isPropertyVertical(vertical: string | null | undefined, category: string | null | undefined): boolean {
  const v = String(vertical || '').toLowerCase();
  const c = String(category || '').toLowerCase();
  return v === 'real_estate' || c === 'real_estate' || c.startsWith('real_estate');
}

export async function requireOwnedVehicle(vehicleId: string): Promise<{
  ctx: WorkspaceAccessContext;
  vehicle: OwnedVehicleSummary;
  siblingVehicles: Array<{
    id: string;
    title: string;
    vehicle_reg_no: string | null;
    booking_mode: string | null;
    stand_locality: string | null;
  }>;
}> {
  const nextPath = `/workspace/owner/vehicles/${vehicleId}`;
  const ctx = await requireWorkspaceAccess(['owner'], nextPath);

  if (!UUID_RE.test(vehicleId)) {
    redirect('/workspace/owner?tab=vehicles&notFound=1');
  }

  const supabase = await getAuthedServerSupabase();
  if (!supabase) {
    redirect('/workspace/owner?tab=vehicles&notFound=1');
  }

  const { data: row, error } = await supabase
    .from('vehicle_listings')
    .select(
      'id, owner_id, origin_hub_id, title, vehicle_category, vehicle_reg_no, booking_mode, stand_locality, thumbnail_url, total_seats, is_active, is_verified, stand_mode, transport_stand_id, counter_listing_id, counter_link_status, allow_counter_staff_ops, seat_matrix_rows, seat_matrix_cols, seat_matrix_json, seat_layout_json, panorama_url, panorama_360_urls'
    )
    .eq('id', vehicleId)
    .maybeSingle();

  if (error || !row) {
    redirect('/workspace/owner?tab=vehicles&notFound=1');
  }

  const vehicle = row as unknown as OwnedVehicleSummary;
  const isOwner = vehicle.owner_id === ctx.userId;
  const isAdmin = ctx.isSuperAdmin || ctx.authorizedHats.includes('master_control');
  if (!isOwner && !isAdmin) {
    redirect('/workspace/owner?tab=vehicles&notFound=1');
  }

  const { data: siblings } = await supabase
    .from('vehicle_listings')
    .select('id, title, vehicle_reg_no, booking_mode, stand_locality')
    .eq('owner_id', vehicle.owner_id)
    .order('title', { ascending: true })
    .limit(50);

  return {
    ctx,
    vehicle: { ...vehicle, hub_id: vehicle.origin_hub_id ?? null },
    siblingVehicles: Array.isArray(siblings)
      ? (siblings as Array<{
          id: string;
          title: string;
          vehicle_reg_no: string | null;
          booking_mode: string | null;
          stand_locality: string | null;
        }>)
      : [],
  };
}

export async function requireOwnedListing(
  listingId: string,
  expectedVertical: 'property' | 'business'
): Promise<{
  ctx: WorkspaceAccessContext;
  listing: OwnedListingSummary;
  siblingListings: Array<{
    id: string;
    title: string;
    locality: string | null;
    listing_vertical: string | null;
  }>;
}> {
  const baseSeg = expectedVertical === 'property' ? 'properties' : 'listings';
  const fallbackTab = expectedVertical === 'property' ? 'properties' : 'listings';
  const nextPath = `/workspace/owner/${baseSeg}/${listingId}`;
  const ctx = await requireWorkspaceAccess(['owner'], nextPath);

  if (!UUID_RE.test(listingId)) {
    redirect(`/workspace/owner?tab=${fallbackTab}&notFound=1`);
  }

  const supabase = await getAuthedServerSupabase();
  if (!supabase) {
    redirect(`/workspace/owner?tab=${fallbackTab}&notFound=1`);
  }

  const { data: row, error } = await supabase
    .from('listings')
    .select(
      'id, owner_id, hub_id, title, listing_vertical, category, category_id, subcategory, locality, address, status, verification_status, is_verified, is_booking_counter, cover_image, gallery_images, price, lat, lng, feature_config, paid_until, contact_phone, phone, panoramas_360, panorama_scenes, real_estate_details'
    )
    .eq('id', listingId)
    .maybeSingle();

  if (error || !row) {
    redirect(`/workspace/owner?tab=${fallbackTab}&notFound=1`);
  }

  const raw = row as Record<string, unknown>;
  const ownerId = String(raw.owner_id || '');
  const isOwner = ownerId === ctx.userId;
  const isAdmin = ctx.isSuperAdmin || ctx.authorizedHats.includes('master_control');
  if (!isOwner && !isAdmin) {
    redirect(`/workspace/owner?tab=${fallbackTab}&notFound=1`);
  }

  const vertical = raw.listing_vertical ? String(raw.listing_vertical) : null;
  const category = raw.category ? String(raw.category) : null;
  const isProp = isPropertyVertical(vertical, category);

  // Cross-route safely if a property UUID is visited on /listings/[id] or vice versa
  if (expectedVertical === 'business' && isProp) {
    redirect(`/workspace/owner/properties/${listingId}`);
  }
  if (expectedVertical === 'property' && !isProp) {
    redirect(`/workspace/owner/listings/${listingId}`);
  }

  // Real-estate profile fields live in public.listing_real_estate_profiles
  let ext: Record<string, unknown> = {};
  if (isProp) {
    const { data: reRow } = await supabase
      .from('listing_real_estate_profiles')
      .select(
        'price_inr, availability_status, property_type, area_sqft, patta_status, last_confirmed_available_at, boundary_geojson, panorama_scenes'
      )
      .eq('listing_id', listingId)
      .maybeSingle();
    if (reRow) ext = reRow as Record<string, unknown>;
  }

  const reDetails =
    raw.real_estate_details && typeof raw.real_estate_details === 'object'
      ? (raw.real_estate_details as Record<string, unknown>)
      : {};
  const rawPanoramas = raw.panoramas_360 ?? ext.panorama_scenes ?? raw.panorama_scenes ?? null;
  const firstPanoramaUrl = (() => {
    if (Array.isArray(rawPanoramas) && rawPanoramas.length > 0) {
      const first = rawPanoramas[0];
      if (typeof first === 'string') return first;
      if (first && typeof first === 'object' && 'url' in first) {
        return String((first as { url?: unknown }).url || '') || null;
      }
    }
    return null;
  })();
  const rawAvail = ext.availability_status
    ? String(ext.availability_status)
    : reDetails.availability
      ? String(reDetails.availability)
      : null;
  const normalizedPropStatus =
    rawAvail === 'under_offer'
      ? 'under_negotiation'
      : rawAvail === 'sold_rented'
        ? 'sold'
        : rawAvail;
  const areaSqftVal =
    ext.area_sqft != null
      ? Number(ext.area_sqft)
      : reDetails.area_sqft != null
        ? Number(reDetails.area_sqft)
        : null;
  const priceVal =
    ext.price_inr != null
      ? Number(ext.price_inr)
      : raw.price != null
        ? Number(raw.price)
        : null;

  const listing: OwnedListingSummary = {
    id: String(raw.id),
    owner_id: ownerId,
    hub_id: raw.hub_id ? String(raw.hub_id) : null,
    title: String(raw.title || 'Listing'),
    listing_vertical: vertical,
    category,
    category_id: raw.category_id ? String(raw.category_id) : null,
    subcategory_id: raw.subcategory ? String(raw.subcategory) : null,
    locality: raw.locality ? String(raw.locality) : null,
    address: raw.address ? String(raw.address) : null,
    status: raw.status ? String(raw.status) : 'draft',
    verification_status: raw.verification_status ? String(raw.verification_status) : null,
    is_verified: Boolean(raw.is_verified),
    is_booking_counter: Boolean(raw.is_booking_counter),
    thumbnail_url: raw.cover_image ? String(raw.cover_image) : null,
    images: Array.isArray(raw.gallery_images) ? raw.gallery_images.map(String) : null,
    price_inr: priceVal,
    price_display: null,
    property_status: normalizedPropStatus,
    property_type: ext.property_type
      ? String(ext.property_type)
      : reDetails.propertyType
        ? String(reDetails.propertyType)
        : null,
    property_area_sqft: areaSqftVal,
    property_area_sqm:
      areaSqftVal != null ? Math.round(areaSqftVal * 0.092903) : null,
    patta_status: ext.patta_status ? String(ext.patta_status) : null,
    boundary_geojson: ext.boundary_geojson ?? null,
    panorama_url: firstPanoramaUrl,
    panorama_360_urls: rawPanoramas,
    lat: raw.lat != null ? Number(raw.lat) : null,
    lng: raw.lng != null ? Number(raw.lng) : null,
    feature_config:
      raw.feature_config && typeof raw.feature_config === 'object'
        ? (raw.feature_config as Record<string, unknown>)
        : null,
    freshness_confirmed_at: ext.last_confirmed_available_at
      ? String(ext.last_confirmed_available_at)
      : null,
    paid_until: raw.paid_until ? String(raw.paid_until) : null,
    plan_slot_used: null,
    listing_phone: raw.contact_phone
      ? String(raw.contact_phone)
      : raw.phone
        ? String(raw.phone)
        : null,
  };

  const { data: siblingRows } = await supabase
    .from('listings')
    .select('id, title, locality, listing_vertical, category')
    .eq('owner_id', ownerId)
    .order('title', { ascending: true })
    .limit(50);

  const filteredSiblings = Array.isArray(siblingRows)
    ? (siblingRows as Array<Record<string, unknown>>)
        .filter((s) =>
          isPropertyVertical(
            s.listing_vertical ? String(s.listing_vertical) : null,
            s.category ? String(s.category) : null
          ) === (expectedVertical === 'property')
        )
        .map((s) => ({
          id: String(s.id),
          title: String(s.title || 'Listing'),
          locality: s.locality ? String(s.locality) : null,
          listing_vertical: s.listing_vertical ? String(s.listing_vertical) : null,
        }))
    : [];

  return { ctx, listing, siblingListings: filteredSiblings };
}
