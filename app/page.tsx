import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import {
  ACTIVE_BULLETIN_STATUSES,
  buildActiveBulletinOrFilter,
} from '@/lib/bulletins/active-filter';
import { createClient } from '@supabase/supabase-js';
import {
  EMPTY_PUBLIC_USER_PLAN_SNAPSHOT,
  fetchPublicUserPlanSnapshot,
  type PublicUserPlanSnapshot,
} from '@/lib/subscriptions/public-plan-state';
import LandingClient, {
  type LandingBulletinPreview,
  type LandingFeaturedPlanPreview,
  type LandingListingPreview,
  type LandingMarketPreview,
  type LandingSnapshot,
  type LandingVehiclePreview,
} from '@/components/home/LandingClient';
import {
  extractPlanDisplayPerks,
  getPlanRoleVerticalBadge,
  isStrictPublicBasePlan,
  normalizeStandardDurationDays,
  sortPlansCanonical,
} from '@/lib/subscriptions/plan-perks';
import {
  FALLBACK_VEHICLE_TYPES,
  type DeliveryServiceMode,
  type VehicleTypeItem,
} from '@/lib/pick-n-drop/types';
import {
  isPrintProfileBusyPaused,
  normalizeClientPrintProfile,
  type PrintSpotlightItem,
} from '@/lib/print-orders/client-helpers';
import type {
  LandingCivicAlertItem,
  LandingCivicHighlightItem,
  LandingDishPreviewItem,
  LandingFoodShopItem,
  LandingRealEstateItem,
  LandingVenueStayItem,
} from '@/lib/home/landing-types';
import { isRealEstateBoostActive } from '@/lib/verticals/filter-catalog';
import { resolveRemoteMediaUrl } from '@/lib/supabase/storage';
import {
  DEFAULT_HOMEPAGE_BANNERS,
  DEFAULT_HOMEPAGE_CONTAINERS,
  DEFAULT_HOMEPAGE_QUICK_JUMPS,
  DEFAULT_HOMEPAGE_SHORTCUTS,
  DEFAULT_POPULAR_LOCALITIES,
  normalizeContainerStyle,
  normalizeQueryParamsRecord,
  type HomepageContainerGroup,
  type HomepageContainerRecord,
  type HomepageItemRecord,
  type HomepageSection,
  type PopularLocalityRecord,
} from '@/lib/home/homepage-config';
import { normalizeIconKey } from '@/lib/icons/registry';
import { attachPublicAuthorProfiles } from '@/lib/supabase/public-profiles';
import { getPublicSupabaseConfig } from '@/lib/env';
import {
  matchTargetScope,
  type TargetableRecord,
} from '@/lib/targeting/matchTargetScope';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'DD oodle | Churachandpur Local Discovery, Marketplace, Rides & Print',
  description:
    'Discover verified local businesses, shop catalogues, hot food, scheduled vehicles, Pick N Drop courier rides, community bulletins, and 24×7 civic helplines in Churachandpur.',
  openGraph: {
    title: 'DD oodle | Churachandpur Local Super-App',
    description:
      'Explore interactive map places, marketplace products, scheduled rides, Pick N Drop courier, and community notices.',
    type: 'website',
    url: '/',
    siteName: 'DD oodle',
    images: [
      {
        url: '/api/og/share?title=DD%20oodle&subtitle=Local%20Discovery%2C%20Bookings%2C%20Rides%2C%20Print%20%26%20Civic%20Help&badge=Lamka%20Super-App&url=/',
        width: 1200,
        height: 630,
        alt: 'DD oodle Local Super-App',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'DD oodle | Churachandpur Local Super-App',
    description:
      'Explore interactive map places, marketplace products, scheduled rides, Pick N Drop courier, and community notices.',
    images: [
      '/api/og/share?title=DD%20oodle&subtitle=Local%20Discovery%2C%20Bookings%2C%20Rides%2C%20Print%20%26%20Civic%20Help&badge=Lamka%20Super-App&url=/',
    ],
  },
};

interface RawListingPreviewRow {
  id: string;
  title: string | null;
  category: string | null;
  subcategory: string | null;
  listing_vertical?: string | null;
  vertical_summary?: Record<string, unknown> | null;
  locality: string | null;
  address: string | null;
  rating: number | null;
  review_count: number | null;
  thumbnail_url?: string | null;
  cover_image: string | null;
  logo_url?: string | null;
  is_featured?: boolean | null;
  featured_order?: number | null;
}

const BUS_TRAVEL_RE =
  /\b(bus|buses|travel|travels|shuttle|coach|transport|sumo|winger|inter-?city|inter-?hub)\b/i;

function isBusOrTravelListingRow(row: {
  title?: unknown;
  subcategory?: unknown;
  vertical_summary?: unknown;
  booking_mode?: unknown;
}): boolean {
  // v38e: the live column is `listings.booking_mode` ('per_seat_matrix' for bus
  // operators); vertical_summary rarely carries it.
  const columnMode = String(row.booking_mode || '').toLowerCase();
  if (columnMode.startsWith('per_seat')) return true;
  const s =
    row.vertical_summary && typeof row.vertical_summary === 'object'
      ? (row.vertical_summary as Record<string, unknown>)
      : {};
  if (
    String(s.booking_mode || '').startsWith('per_seat') ||
    Boolean(s.has_bus_routes) ||
    Boolean(s.is_bus_operator) ||
    Number(s.bus_routes_count ?? 0) > 0
  ) {
    return true;
  }
  const text = `${String(row.subcategory || '')} ${String(row.title || '')}`;
  return BUS_TRAVEL_RE.test(text);
}

interface RawMarketProductRow {
  id: string;
  title: string | null;
  price: number | string | null;
  unit: string | null;
  category: string | null;
  in_stock: boolean | null;
  thumbnail_url: string | null;
  listings?:
    | { id?: string; title?: string | null; locality?: string | null }
    | Array<{ id?: string; title?: string | null; locality?: string | null }>
    | null;
}

interface RawBulletinRow {
  id: string;
  author_id?: string | null;
  title: string | null;
  excerpt: string | null;
  category: string | null;
  is_pinned: boolean | null;
  youtube_video_id: string | null;
  linked_listing_id?: string | null;
  linked_product_id?: string | null;
  linked_url?: string | null;
  created_at: string | null;
  profiles?:
    | { full_name?: string | null; name?: string | null }
    | Array<{ full_name?: string | null; name?: string | null }>
    | null;
}

interface RawVehicleTypeRow {
  id: string;
  slug?: string | null;
  name?: string | null;
  display_name?: string | null;
  icon?: string | null;
  icon_name?: string | null;
  base_fare_inr: number | string;
  per_km_rate_inr: number | string;
  wait_per_10min_inr?: number | string | null;
  waiting_charge_per_min_inr?: number | string | null;
  free_wait_minutes?: number | null;
  free_waiting_mins?: number | null;
  two_way_multiplier?: number | string | null;
  max_weight_kg: number | string | null;
  max_dimensions?: string | null;
  capacity_label?: string | null;
  supported_modes: string[] | null;
  sort_order?: number | null;
  is_active: boolean | null;
}

interface RawFixedRoute {
  origin?: string;
  destination?: string;
  fare_inr?: number | string | null;
  full_vehicle_fare_inr?: number | string | null;
}

interface RawVehicleListingRow {
  id: string;
  origin_hub_id?: string | null;
  destination_hub_ids?: string[] | null;
  title: string | null;
  stand_locality: string | null;
  booking_mode: string | null;
  total_seats: number | null;
  rate_hourly_inr: number | string | null;
  rate_daily_inr: number | string | null;
  rate_per_km_inr: number | string | null;
  fixed_routes: RawFixedRoute[] | null;
  advance_percent: number | null;
  with_driver: boolean | null;
  thumbnail_url: string | null;
  is_verified: boolean | null;
}

function resolveVehicleStartingRate(row: RawVehicleListingRow): {
  price: number;
  unit: string;
} {
  const routes = Array.isArray(row.fixed_routes) ? row.fixed_routes : [];
  const firstSeatFare = routes
    .map((r) => Number(r?.fare_inr))
    .find((n) => Number.isFinite(n) && n > 0);
  if (firstSeatFare && row.booking_mode !== 'full_vehicle') {
    return { price: Math.round(firstSeatFare), unit: '/seat' };
  }
  const hourly = Number(row.rate_hourly_inr);
  if (Number.isFinite(hourly) && hourly > 0) {
    return { price: Math.round(hourly), unit: '/hr' };
  }
  const daily = Number(row.rate_daily_inr);
  if (Number.isFinite(daily) && daily > 0) {
    return { price: Math.round(daily), unit: '/day' };
  }
  const perKm = Number(row.rate_per_km_inr);
  if (Number.isFinite(perKm) && perKm > 0) {
    return { price: Math.round(perKm), unit: '/km' };
  }
  const firstFullFare = routes
    .map((r) => Number(r?.full_vehicle_fare_inr))
    .find((n) => Number.isFinite(n) && n > 0);
  if (firstFullFare) {
    return { price: Math.round(firstFullFare), unit: '/trip' };
  }
  return { price: 0, unit: '' };
}

function normalizeModes(
  raw: string[] | null | undefined,
  slug: string
): DeliveryServiceMode[] {
  const valid: DeliveryServiceMode[] = ['parcel', 'passenger', 'gas'];
  if (Array.isArray(raw) && raw.length > 0) {
    const filtered = raw.filter((m): m is DeliveryServiceMode =>
      valid.includes(m as DeliveryServiceMode)
    );
    if (filtered.length > 0) return filtered;
  }
  const s = slug.toLowerCase();
  if (s.includes('cycle')) {
    return ['parcel', 'gas'];
  }
  if (s.includes('two_wheeler') || s.includes('scooty') || s.includes('e_rickshaw')) {
    return ['parcel', 'passenger', 'gas'];
  }
  if (s.includes('van') || s.includes('auto')) {
    return ['parcel', 'passenger'];
  }
  return ['parcel', 'gas'];
}

function toMediaUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const resolved = resolveRemoteMediaUrl(raw);
  return resolved || null;
}

async function fetchLiveDistrictSnapshot(): Promise<LandingSnapshot> {
  const fallback: LandingSnapshot = {
    counts: {
      // v28b: zero-data truth — never advertise fake counts or sample cards
      listings: 0,
      marketplaceProducts: 0,
      bulletins: 0,
      vehicleTypes: FALLBACK_VEHICLE_TYPES.length,
      vehicleListings: 0,
    },
    featuredListings: [],
    latestProducts: [],
    latestBulletins: [],
    featuredVehicles: [],
    vehicleTypes: FALLBACK_VEHICLE_TYPES,
    printSpotlight: {
      officialPrintSwift: null,
      printProShops: [],
    },
    civicAlerts: [],
    civicHighlights: [],
    foodAndShops: [],
    venuesAndStays: [],
    featuredRealEstate: [],
    popularDishes: [],
    homepageContainers: DEFAULT_HOMEPAGE_CONTAINERS,
    homepageShortcuts: DEFAULT_HOMEPAGE_SHORTCUTS,
    homepageQuickJumps: DEFAULT_HOMEPAGE_QUICK_JUMPS,
    homepageBanners: DEFAULT_HOMEPAGE_BANNERS,
    popularLocalities: DEFAULT_POPULAR_LOCALITIES,
    featuredPlans: [],
  };

  const { url: supabaseUrl, anonKey: supabaseAnonKey } =
    getPublicSupabaseConfig();

  if (!supabaseUrl || !supabaseAnonKey) {
    return fallback;
  }

  try {
    const serverSupabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const [{ data: launchRow }, { data: defaultHubRow }] = await Promise.all([
      serverSupabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'hide_sample_data')
        .maybeSingle(),
      serverSupabase
        .from('service_hubs')
        .select('id, slug')
        .eq('is_default', true)
        .maybeSingle(),
    ]);

    const hideSamples = Boolean(
      (launchRow as { value?: { enabled?: boolean } | null } | null)?.value
        ?.enabled
    );
    const ssrHubId =
      (defaultHubRow as { id?: string } | null)?.id?.trim() || null;
    const ssrHubSlug =
      (defaultHubRow as { slug?: string } | null)?.slug?.trim().toLowerCase() ||
      'churachandpur';

    const nowIso = new Date().toISOString();

    let listingsCountQuery = serverSupabase
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'published')
      .eq('lifecycle_status', 'active')
      .or(`paid_until.is.null,paid_until.gt.${nowIso}`);
    let marketCountQuery = serverSupabase
      .from('marketplace_products')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true)
      .or(`paid_until.is.null,paid_until.gt.${nowIso}`);
    const bulletinOrFilter = buildActiveBulletinOrFilter(nowIso, ssrHubId);

    let bulletinsCountQuery = serverSupabase
      .from('bulletins')
      .select('id', { count: 'exact', head: true })
      .in('status', [...ACTIVE_BULLETIN_STATUSES])
      .or(bulletinOrFilter);
    let featuredListingsQuery = serverSupabase
      .from('listings')
      .select(
        'id, title, category, subcategory, listing_vertical, vertical_summary, locality, address, rating, review_count, cover_image, logo_url, is_featured, featured_order'
      )
      .eq('status', 'published')
      .eq('lifecycle_status', 'active')
      .or(`paid_until.is.null,paid_until.gt.${nowIso}`)
      .order('is_featured', { ascending: false, nullsFirst: false })
      .order('featured_order', { ascending: true, nullsFirst: false })
      .order('rating', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(12);
    let latestProductsQuery = serverSupabase
      .from('marketplace_products')
      .select('*, listings(id, title, locality)')
      .eq('is_active', true)
      .or(`paid_until.is.null,paid_until.gt.${nowIso}`)
      .order('created_at', { ascending: false })
      .limit(8);
    let latestBulletinsQuery = serverSupabase
      .from('bulletins')
      .select(
        // v21a (P0-16): profiles is no longer public — bylines come from public_profiles
        'id, author_id, title, excerpt, category, is_pinned, youtube_video_id, linked_listing_id, linked_product_id, linked_url, created_at'
      )
      .in('status', [...ACTIVE_BULLETIN_STATUSES])
      .or(bulletinOrFilter)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(3);

    const vehicleOrFilter = ssrHubId
      ? `and(or(paid_until.is.null,paid_until.gt.${nowIso}),or(origin_hub_id.eq.${ssrHubId},destination_hub_ids.cs.{${ssrHubId}}))`
      : `paid_until.is.null,paid_until.gt.${nowIso}`;

    let vehicleListingsCountQuery = serverSupabase
      .from('vehicle_listings')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true)
      .or(vehicleOrFilter);
    let featuredVehiclesQuery = serverSupabase
      .from('vehicle_listings')
      .select(
        'id, origin_hub_id, destination_hub_ids, title, stand_locality, booking_mode, total_seats, rate_hourly_inr, rate_daily_inr, rate_per_km_inr, fixed_routes, advance_percent, with_driver, thumbnail_url, is_verified'
      )
      .eq('is_active', true)
      .or(vehicleOrFilter)
      .order('is_verified', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(4);

    if (ssrHubId) {
      listingsCountQuery = listingsCountQuery.eq('hub_id', ssrHubId);
      marketCountQuery = marketCountQuery.eq('hub_id', ssrHubId);
      featuredListingsQuery = featuredListingsQuery.eq('hub_id', ssrHubId);
      latestProductsQuery = latestProductsQuery.eq('hub_id', ssrHubId);
    }

    if (hideSamples) {
      listingsCountQuery = listingsCountQuery.not('title', 'ilike', '[SAMPLE]%');
      marketCountQuery = marketCountQuery.not('title', 'ilike', '[SAMPLE]%');
      bulletinsCountQuery = bulletinsCountQuery.not('title', 'ilike', '[SAMPLE]%');
      featuredListingsQuery = featuredListingsQuery.not('title', 'ilike', '[SAMPLE]%');
      latestProductsQuery = latestProductsQuery.not('title', 'ilike', '[SAMPLE]%');
      latestBulletinsQuery = latestBulletinsQuery.not('title', 'ilike', '[SAMPLE]%');
      vehicleListingsCountQuery = vehicleListingsCountQuery.not(
        'title',
        'ilike',
        '[SAMPLE]%'
      );
      featuredVehiclesQuery = featuredVehiclesQuery.not(
        'title',
        'ilike',
        '[SAMPLE]%'
      );
    }

    const [
      listingsCountRes,
      marketCountRes,
      bulletinsCountRes,
      featuredListingsRes,
      latestProductsRes,
      latestBulletinsRes,
      vehicleTypesRes,
      vehicleListingsCountRes,
      featuredVehiclesRes,
      homepageItemsRes,
      popularLocalitiesRes,
      homepageContainersRes,
      featuredSlotsRes,
    ] = await Promise.allSettled([
      listingsCountQuery,
      marketCountQuery,
      bulletinsCountQuery,
      featuredListingsQuery,
      latestProductsQuery,
      latestBulletinsQuery,
      serverSupabase
        .from('vehicle_types')
        .select('*')
        .eq('is_active', true)
        .order('base_fare_inr', { ascending: true }),
      vehicleListingsCountQuery,
      featuredVehiclesQuery,
      serverSupabase
        .from('homepage_items')
        .select('*')
        .eq('is_enabled', true)
        .order('sort_order', { ascending: true }),
      serverSupabase
        .from('popular_localities')
        .select('*')
        .eq('is_enabled', true)
        .order('sort_order', { ascending: true }),
      serverSupabase
        .from('homepage_containers')
        .select('*')
        .eq('is_enabled', true)
        .order('sort_order', { ascending: true }),
      serverSupabase
        .from('featured_slots')
        .select('*')
        .eq('is_active', true)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order('priority', { ascending: true }),
    ]);

    // v30b: strictly filter featured_slots by active hub targeting scope via matchTargetScope
    const matchingFeaturedPlacePriority = new Map<string, number>();
    if (
      featuredSlotsRes.status === 'fulfilled' &&
      !featuredSlotsRes.value.error &&
      Array.isArray(featuredSlotsRes.value.data)
    ) {
      for (const rawSlot of featuredSlotsRes.value.data as Array<
        Record<string, unknown> & TargetableRecord
      >) {
        if (
          rawSlot.starts_at &&
          Date.parse(String(rawSlot.starts_at)) > Date.now()
        ) {
          continue;
        }
        if (!matchTargetScope(rawSlot, { hubId: ssrHubId })) {
          continue;
        }
        if (
          rawSlot.slot_section === 'featured_places' &&
          rawSlot.entity_id
        ) {
          const eid = String(rawSlot.entity_id);
          const prio = Number(rawSlot.priority ?? 100);
          if (!matchingFeaturedPlacePriority.has(eid)) {
            matchingFeaturedPlacePriority.set(eid, prio);
          }
        }
      }
    }

    // Graceful fallback if featured_order / is_featured columns are not yet migrated
    let resolvedFeaturedRows: RawListingPreviewRow[] =
      featuredListingsRes.status === 'fulfilled' &&
      !featuredListingsRes.value.error &&
      Array.isArray(featuredListingsRes.value.data)
        ? (featuredListingsRes.value.data as RawListingPreviewRow[])
        : [];

    if (
      resolvedFeaturedRows.length === 0 &&
      featuredListingsRes.status === 'fulfilled' &&
      featuredListingsRes.value.error
    ) {
      let legacyFeaturedQuery = serverSupabase
        .from('listings')
        .select(
          'id, title, category, subcategory, locality, address, rating, review_count, cover_image, logo_url'
        )
        .eq('status', 'published')
        .eq('lifecycle_status', 'active')
        .order('rating', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(6);
      if (ssrHubId) legacyFeaturedQuery = legacyFeaturedQuery.eq('hub_id', ssrHubId);
      if (hideSamples) {
        legacyFeaturedQuery = legacyFeaturedQuery.not('title', 'ilike', '[SAMPLE]%');
      }
      const legacyRes = await legacyFeaturedQuery;
      if (!legacyRes.error && Array.isArray(legacyRes.data)) {
        resolvedFeaturedRows = legacyRes.data as RawListingPreviewRow[];
      }
    }

    const sortedFeaturedRows = [...resolvedFeaturedRows].sort((a, b) => {
      const aSlotPrio = matchingFeaturedPlacePriority.get(a.id);
      const bSlotPrio = matchingFeaturedPlacePriority.get(b.id);
      const aHasSlot = aSlotPrio !== undefined;
      const bHasSlot = bSlotPrio !== undefined;
      if (aHasSlot !== bHasSlot) return aHasSlot ? -1 : 1;
      if (aHasSlot && bHasSlot && aSlotPrio !== bSlotPrio) {
        return aSlotPrio - bSlotPrio;
      }
      const aPinned = Boolean(a.is_featured) || Number(a.featured_order ?? 0) > 0;
      const bPinned = Boolean(b.is_featured) || Number(b.featured_order ?? 0) > 0;
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (aPinned && bPinned) {
        const ao = Number(a.featured_order ?? 9999) || 9999;
        const bo = Number(b.featured_order ?? 9999) || 9999;
        if (ao !== bo) return ao - bo;
      }
      return (Number(b.rating ?? 0) || 0) - (Number(a.rating ?? 0) || 0);
    });

    const featuredListings: LandingListingPreview[] =
      sortedFeaturedRows.length > 0
        ? sortedFeaturedRows.slice(0, 10).map((row) => ({
            id: row.id,
            title: row.title || 'Local Place',
            category: row.category || 'business',
            subcategory: row.subcategory || 'General',
            listingVertical: row.listing_vertical || null,
            verticalSummary:
              row.vertical_summary && typeof row.vertical_summary === 'object'
                ? row.vertical_summary
                : null,
            isBusTravel: isBusOrTravelListingRow(row),
            locality: row.locality || 'Churachandpur',
            address: row.address || 'Churachandpur',
            rating:
              typeof row.rating === 'number' && Number.isFinite(row.rating)
                ? row.rating
                : 0,
            reviewCount:
              typeof row.review_count === 'number' &&
              Number.isFinite(row.review_count)
                ? row.review_count
                : 0,
            imageUrl: toMediaUrl(row.cover_image || row.logo_url || null),
          }))
        : [];

    const parsedHomepageItems: HomepageItemRecord[] =
      homepageItemsRes.status === 'fulfilled' &&
      !homepageItemsRes.value.error &&
      Array.isArray(homepageItemsRes.value.data)
        ? (homepageItemsRes.value.data as Array<Record<string, unknown>>).map(
            (r) => {
              const sec: HomepageSection =
                r.section === 'quick_jump' || r.section === 'featured_banner'
                  ? r.section
                  : 'shortcut_grid';
              return {
                id: String(r.id),
                item_key: r.item_key ? String(r.item_key) : null,
                container_id: r.container_id ? String(r.container_id) : null,
                section: sec,
                title: String(r.title || ''),
                subtitle: r.subtitle ? String(r.subtitle) : null,
                container_style: normalizeContainerStyle(
                  r.container_style,
                  sec === 'quick_jump'
                    ? 'pill'
                    : sec === 'featured_banner'
                      ? 'banner'
                      : 'card'
                ),
                icon_key: normalizeIconKey(String(r.icon_key || 'tag')),
                accent_color: String(r.accent_color || '#2563EB'),
                route_key: String(r.route_key || 'explore'),
                query_params: normalizeQueryParamsRecord(r.query_params),
                sort_order: Number(r.sort_order ?? 0),
                is_enabled: Boolean(r.is_enabled ?? true),
                updated_at: r.updated_at ? String(r.updated_at) : null,
              };
            }
          )
        : [];

    const dbHomepageContainers: HomepageContainerRecord[] =
      homepageContainersRes.status === 'fulfilled' &&
      !homepageContainersRes.value.error &&
      Array.isArray(homepageContainersRes.value.data) &&
      homepageContainersRes.value.data.length > 0
        ? (
            homepageContainersRes.value.data as Array<Record<string, unknown>>
          ).map((r) => ({
            id: String(r.id),
            slug: String(r.slug || ''),
            title: String(r.title || ''),
            subtitle: r.subtitle ? String(r.subtitle) : null,
            icon_key: normalizeIconKey(String(r.icon_key || 'layout-grid')),
            accent_color: String(r.accent_color || '#2563EB'),
            section_group: (r.section_group === 'quick_jump'
              ? 'quick_jump'
              : 'shortcut_grid') as HomepageContainerGroup,
            sort_order: Number(r.sort_order ?? 0),
            is_enabled: Boolean(r.is_enabled ?? true),
            updated_at: r.updated_at ? String(r.updated_at) : null,
          }))
        : DEFAULT_HOMEPAGE_CONTAINERS;

    const dbShortcuts = parsedHomepageItems.filter(
      (i) => i.section === 'shortcut_grid'
    );
    const dbQuickJumps = parsedHomepageItems.filter(
      (i) => i.section === 'quick_jump'
    );
    const dbBanners = parsedHomepageItems.filter(
      (i) => i.section === 'featured_banner'
    );

    const homepageShortcuts =
      dbShortcuts.length > 0 ? dbShortcuts : DEFAULT_HOMEPAGE_SHORTCUTS;
    const homepageQuickJumps =
      dbQuickJumps.length > 0 ? dbQuickJumps : DEFAULT_HOMEPAGE_QUICK_JUMPS;
    const homepageBanners =
      dbBanners.length > 0 ? dbBanners : DEFAULT_HOMEPAGE_BANNERS;

    const dbPopularLocalities: PopularLocalityRecord[] =
      popularLocalitiesRes.status === 'fulfilled' &&
      !popularLocalitiesRes.value.error &&
      Array.isArray(popularLocalitiesRes.value.data) &&
      popularLocalitiesRes.value.data.length > 0
        ? (
            popularLocalitiesRes.value.data as Array<Record<string, unknown>>
          ).map((r) => {
            const isL2 = Boolean(r.parent_locality_id) || Number(r.depth) === 2;
            return {
              id: String(r.id),
              name: String(r.display_name || r.name || ''),
              slug: String(r.slug || ''),
              icon_key: normalizeIconKey(String(r.icon_key || 'map-pin')),
              lat: Number(r.latitude ?? r.lat ?? 24.3335),
              lng: Number(r.longitude ?? r.lng ?? 93.6946),
              default_zoom: Number(r.default_zoom ?? (isL2 ? 16 : 14.5)),
              sort_order: Number(r.sort_order ?? 0),
              is_enabled: r.is_active !== false && r.is_popular !== false,
            };
          })
        : DEFAULT_POPULAR_LOCALITIES;

    const latestProducts: LandingMarketPreview[] =
      latestProductsRes.status === 'fulfilled' &&
      !latestProductsRes.value.error &&
      Array.isArray(latestProductsRes.value.data) &&
      latestProductsRes.value.data.length > 0
        ? (latestProductsRes.value.data as Array<RawMarketProductRow & { is_published?: boolean }>)
            .filter((row) => row.is_published !== false) // v28b: published only
            .slice(0, 4)
            .map((row) => {
            const joinedShop = Array.isArray(row.listings)
              ? row.listings[0]
              : row.listings;
            return {
              id: row.id,
              listingId: joinedShop?.id || undefined,
              title: row.title || 'Local Product',
              price: Number(row.price) || 0,
              unit: row.unit || 'piece',
              category: row.category || 'General',
              inStock: row.in_stock !== false,
              thumbnailUrl: toMediaUrl(row.thumbnail_url),
              shopName: joinedShop?.title || 'Local Shop',
              shopLocality: joinedShop?.locality || 'Churachandpur',
            };
          })
        : [];

    let rawBulletinsForHome: RawBulletinRow[] = [];
    if (
      latestBulletinsRes.status === 'fulfilled' &&
      !latestBulletinsRes.value.error &&
      Array.isArray(latestBulletinsRes.value.data)
    ) {
      rawBulletinsForHome = latestBulletinsRes.value.data as RawBulletinRow[];
    } else if (
      latestBulletinsRes.status === 'fulfilled' &&
      latestBulletinsRes.value.error
    ) {
      let fallbackBulletinQ = serverSupabase
        .from('bulletins')
        .select(
          'id, author_id, title, excerpt, category, is_pinned, youtube_video_id, linked_listing_id, created_at'
        )
        .in('status', [...ACTIVE_BULLETIN_STATUSES])
        .or(bulletinOrFilter)
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(3);
      if (hideSamples) {
        fallbackBulletinQ = fallbackBulletinQ.not('title', 'ilike', '[SAMPLE]%');
      }
      const fbRes = await fallbackBulletinQ;
      if (!fbRes.error && Array.isArray(fbRes.data)) {
        rawBulletinsForHome = fbRes.data as RawBulletinRow[];
      }
    }

    const bulletinRowsWithAuthors: RawBulletinRow[] =
      rawBulletinsForHome.length > 0
        ? await attachPublicAuthorProfiles(serverSupabase, rawBulletinsForHome)
        : [];
    const latestBulletins: LandingBulletinPreview[] =
      bulletinRowsWithAuthors.length > 0
        ? bulletinRowsWithAuthors.map((row) => {
            const authorProfile = Array.isArray(row.profiles)
              ? row.profiles[0]
              : row.profiles;
            return {
              id: row.id,
              title: row.title || 'Community Notice',
              excerpt: row.excerpt || '',
              category: row.category || 'announcement',
              isPinned: Boolean(row.is_pinned),
              hasVideo: Boolean(row.youtube_video_id),
              authorName:
                authorProfile?.full_name ||
                authorProfile?.name ||
                'Verified Publisher',
              createdAt: row.created_at || new Date().toISOString(),
              linkedListingId: row.linked_listing_id ?? null,
              linkedProductId: row.linked_product_id ?? null,
              linkedUrl: row.linked_url ?? null,
            };
          })
        : [];

    const rawMappedVehicleTypes: VehicleTypeItem[] =
      vehicleTypesRes.status === 'fulfilled' &&
      !vehicleTypesRes.value.error &&
      Array.isArray(vehicleTypesRes.value.data) &&
      vehicleTypesRes.value.data.length > 0
        ? [...(vehicleTypesRes.value.data as RawVehicleTypeRow[])]
            .sort((a, b) => {
              const ao =
                typeof a.sort_order === 'number' && a.sort_order > 0
                  ? a.sort_order
                  : 9999;
              const bo =
                typeof b.sort_order === 'number' && b.sort_order > 0
                  ? b.sort_order
                  : 9999;
              return ao - bo || Number(a.base_fare_inr) - Number(b.base_fare_inr);
            })
            .map((row) => {
              const resolvedSlug = row.slug || row.id;
              return {
              id: row.id,
              slug: resolvedSlug,
              name: row.name || row.display_name || resolvedSlug,
              icon: row.icon || row.icon_name || 'Truck',
              base_fare_inr: Number(row.base_fare_inr) || 40,
              per_km_rate_inr: Number(row.per_km_rate_inr) || 12,
              wait_per_10min_inr:
                Number(row.wait_per_10min_inr) ||
                (Number(row.waiting_charge_per_min_inr)
                  ? Number(row.waiting_charge_per_min_inr) * 10
                  : 15),
              free_wait_minutes:
                row.free_wait_minutes ?? row.free_waiting_mins ?? 10,
              two_way_multiplier: Number(row.two_way_multiplier) || 1.7,
              max_weight_kg: Number(row.max_weight_kg) || 25,
              max_dimensions: row.max_dimensions || row.capacity_label || null,
              supported_modes: normalizeModes(row.supported_modes, resolvedSlug),
              is_active: row.is_active !== false,
            };
          })
        : FALLBACK_VEHICLE_TYPES;

    const hasLiveVehicleRows =
      vehicleTypesRes.status === 'fulfilled' &&
      !vehicleTypesRes.value.error &&
      Array.isArray(vehicleTypesRes.value.data) &&
      vehicleTypesRes.value.data.length > 0;

    const baseVehicleTypes: VehicleTypeItem[] = hasLiveVehicleRows
      ? [...rawMappedVehicleTypes].sort(
          (a, b) => a.base_fare_inr - b.base_fare_inr
        )
      : FALLBACK_VEHICLE_TYPES;

    const existingVtSlugs = new Set(
      baseVehicleTypes.map((v) => (v.slug || v.id).toLowerCase())
    );
    // v28b: seed classes only fill an EMPTY fleet — never pad configured classes
    const liveVehicleTypes: VehicleTypeItem[] =
      ssrHubSlug === 'churachandpur' &&
      !hasLiveVehicleRows &&
      baseVehicleTypes.length < FALLBACK_VEHICLE_TYPES.length
        ? [
            ...baseVehicleTypes,
            ...FALLBACK_VEHICLE_TYPES.filter(
              (fb) =>
                !existingVtSlugs.has(fb.slug.toLowerCase()) &&
                !existingVtSlugs.has(fb.id.toLowerCase())
            ),
          ].sort((a, b) => a.base_fare_inr - b.base_fare_inr)
        : baseVehicleTypes;

    const listingsCount =
      listingsCountRes.status === 'fulfilled' &&
      !listingsCountRes.value.error &&
      typeof listingsCountRes.value.count === 'number'
        ? Math.max(0, listingsCountRes.value.count)
        : 0;

    const marketCount =
      marketCountRes.status === 'fulfilled' &&
      !marketCountRes.value.error &&
      typeof marketCountRes.value.count === 'number'
        ? Math.max(0, marketCountRes.value.count)
        : 0;

    const bulletinsCount =
      bulletinsCountRes.status === 'fulfilled' &&
      !bulletinsCountRes.value.error &&
      typeof bulletinsCountRes.value.count === 'number'
        ? Math.max(0, bulletinsCountRes.value.count)
        : 0;

    const vehiclesCount = liveVehicleTypes.length;

    const featuredVehicles: LandingVehiclePreview[] =
      featuredVehiclesRes.status === 'fulfilled' &&
      !featuredVehiclesRes.value.error &&
      Array.isArray(featuredVehiclesRes.value.data) &&
      featuredVehiclesRes.value.data.length > 0
        ? (featuredVehiclesRes.value.data as RawVehicleListingRow[]).map(
            (row) => {
              const rate = resolveVehicleStartingRate(row);
              return {
                id: row.id,
                originHubId: row.origin_hub_id || null,
                destinationHubIds: Array.isArray(row.destination_hub_ids)
                  ? row.destination_hub_ids.filter(
                      (id): id is string => typeof id === 'string'
                    )
                  : [],
                title: (row.title || 'Local Charter Vehicle').replace(
                  /^\[SAMPLE\]\s*/i,
                  ''
                ),
                standLocality: row.stand_locality || 'Lamka Stand',
                bookingMode:
                  row.booking_mode === 'per_seat'
                    ? 'per_seat'
                    : row.booking_mode === 'both'
                      ? 'both'
                      : 'full_vehicle',
                totalSeats: Number(row.total_seats) || 4,
                startingPriceInr: rate.price,
                startingPriceUnit: rate.unit,
                advancePercent: Number(row.advance_percent) || 20,
                withDriver: row.with_driver !== false,
                isVerified: Boolean(row.is_verified),
                thumbnailUrl: toMediaUrl(row.thumbnail_url),
              };
            }
          )
        : [];

    const vehicleListingsCount =
      vehicleListingsCountRes.status === 'fulfilled' &&
      !vehicleListingsCountRes.value.error &&
      typeof vehicleListingsCountRes.value.count === 'number'
        ? Math.max(0, vehicleListingsCountRes.value.count)
        : 0;

    // Phase 71-D: Fetch hub-scoped Official PrintSwift + up to 4 active Print Pro shops
    let officialPrintSwift: PrintSpotlightItem | null = null;
    const printProShops: PrintSpotlightItem[] = [];
    try {
      const { data: rawPrintRows, error: printErr } = await serverSupabase
        .from('listing_print_profiles')
        .select(
          'listing_id, hub_id, is_first_party_printswift, is_accepting_orders, busy_until, turnaround_badge, capabilities, verified_capabilities, rate_card, payment_policy, listings!inner(id, title, locality, address, hub_id, status, cover_image, logo_url)'
        )
        .limit(20);

      if (!printErr && Array.isArray(rawPrintRows) && rawPrintRows.length > 0) {
        const nowMs = Date.now();
        const candidateItems: Array<{
          item: PrintSpotlightItem;
          rawId: string;
        }> = [];

        for (const row of rawPrintRows as Array<Record<string, unknown>>) {
          const joined = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          if (!joined) continue;
          const status = String(joined.status || '').toLowerCase();
          if (status !== 'published' && status !== 'active') continue;
          const listingHubId = joined.hub_id ? String(joined.hub_id) : null;
          if (ssrHubId && listingHubId && listingHubId !== ssrHubId) continue;
          const title = String(joined.title || 'Print Counter');
          if (hideSamples && title.trim().toUpperCase().startsWith('[SAMPLE]')) {
            continue;
          }

          const normalized = normalizeClientPrintProfile(row);
          if (!normalized) continue;

          candidateItems.push({
            rawId: normalized.listing_id,
            item: {
              listingId: normalized.listing_id,
              title: title.replace(/^\[SAMPLE\]\s*/i, ''),
              locality: String(joined.locality || 'Churachandpur'),
              address: joined.address ? String(joined.address) : null,
              coverImage: toMediaUrl(
                (joined.cover_image as string | null) ||
                  (joined.logo_url as string | null)
              ),
              hubId: listingHubId,
              isFirstParty: normalized.is_first_party_printswift,
              isAcceptingOrders: normalized.is_accepting_orders,
              isBusyPaused: isPrintProfileBusyPaused(
                normalized.busy_until,
                nowMs
              ),
              turnaroundBadge: normalized.turnaround_badge,
              capabilities: normalized.capabilities,
              verifiedCapabilities: normalized.verified_capabilities,
              rateCard: normalized.rate_card,
              directPayMaxInr: normalized.payment_policy.direct_pay_max_inr,
              allowEscrow: normalized.payment_policy.allow_escrow,
            },
          });
        }

        const entitlementChecks = await Promise.allSettled(
          candidateItems.map(async ({ rawId, item }) => {
            if (item.isFirstParty) return { item, entitled: true };
            const rpcRes = await serverSupabase.rpc(
              'has_active_print_entitlement',
              { p_listing_id: rawId }
            );
            return {
              item,
              entitled:
                typeof rpcRes.data === 'boolean'
                  ? rpcRes.data
                  : item.isAcceptingOrders,
            };
          })
        );

        for (const check of entitlementChecks) {
          if (check.status !== 'fulfilled') continue;
          const { item, entitled } = check.value;
          if (item.isFirstParty) {
            if (!officialPrintSwift) officialPrintSwift = item;
          } else if (entitled && item.isAcceptingOrders && !item.isBusyPaused) {
            if (printProShops.length < 4) {
              printProShops.push(item);
            }
          }
        }
      }
    } catch {
      // Non-blocking fallback when table/RPC is not yet present
    }

    // Pass R4: Fetch hub-scoped active verticals (Food/Shops, Venues/Stays, Real Estate, Civic & Dishes)
    const civicAlerts: LandingCivicAlertItem[] = [];
    const civicHighlights: LandingCivicHighlightItem[] = [];
    const foodAndShops: LandingFoodShopItem[] = [];
    const venuesAndStays: LandingVenueStayItem[] = [];
    const featuredRealEstate: LandingRealEstateItem[] = [];
    const popularDishes: LandingDishPreviewItem[] = [];

    try {
      let verticalListingsQuery = serverSupabase
        .from('listings')
        .select(
          'id, hub_id, title, subcategory, price, locality, listing_vertical, vertical_summary, cover_image, logo_url, lifecycle_status, booking_mode'
        )
        .eq('status', 'published')
        .eq('lifecycle_status', 'active')
        .in('listing_vertical', [
          'restaurant_food',
          'shop_catalogue',
          'booking_venue',
          'hotel_stay',
          'real_estate',
        ])
        .order('created_at', { ascending: false })
        .limit(40);

      let reProfilesQuery = serverSupabase
        .from('listing_real_estate_profiles')
        .select('listing_id, deal_type, price_inr, price_period')
        .limit(40);

      let civicQuery = serverSupabase
        .from('listing_civic_profiles')
        .select(
          'listing_id, department_type, is_24x7, helplines, live_civic_alert, listings!inner(id, hub_id, title, locality, status, lifecycle_status)'
        )
        .order('is_24x7', { ascending: false })
        .limit(12);

      const dishesQuery = serverSupabase
        .from('restaurant_menu_items')
        .select(
          'id, listing_id, name, base_price_inr, diet_type, listings!inner(id, hub_id, title, lifecycle_status)'
        )
        .eq('in_stock', true)
        .limit(20);

      if (ssrHubId) {
        verticalListingsQuery = verticalListingsQuery.eq('hub_id', ssrHubId);
        reProfilesQuery = reProfilesQuery.eq('hub_id', ssrHubId);
        civicQuery = civicQuery.eq('listings.hub_id', ssrHubId);
      }

      const [vertRes, civicRes, dishesRes, reProfilesRes] =
        await Promise.allSettled([
          verticalListingsQuery,
          civicQuery,
          dishesQuery,
          reProfilesQuery,
        ]);

      const reProfileByListingId = new Map<
        string,
        { deal_type?: string | null; price_inr?: number | string | null; price_period?: string | null }
      >();
      if (
        reProfilesRes.status === 'fulfilled' &&
        !reProfilesRes.value.error &&
        Array.isArray(reProfilesRes.value.data)
      ) {
        for (const p of reProfilesRes.value.data as Array<Record<string, unknown>>) {
          if (p.listing_id) {
            reProfileByListingId.set(String(p.listing_id), {
              deal_type: p.deal_type ? String(p.deal_type) : null,
              price_inr: (p.price_inr as number | string | null) ?? null,
              price_period: p.price_period ? String(p.price_period) : null,
            });
          }
        }
      }

      const nowMs = Date.now();

      if (
        vertRes.status === 'fulfilled' &&
        !vertRes.value.error &&
        Array.isArray(vertRes.value.data)
      ) {
        for (const row of vertRes.value.data as Array<Record<string, unknown>>) {
          const title = String(row.title || 'Local Place');
          if (hideSamples && title.trim().toUpperCase().startsWith('[SAMPLE]')) {
            continue;
          }
          const cleanTitle = title.replace(/^\[SAMPLE\]\s*/i, '');
          const id = String(row.id || '');
          const locality = String(row.locality || 'Churachandpur');
          const vertical = String(row.listing_vertical || '');
          const s = (
            row.vertical_summary && typeof row.vertical_summary === 'object'
              ? row.vertical_summary
              : {}
          ) as Record<string, unknown>;
          const img = toMediaUrl(
            (row.cover_image as string | null) ||
              (row.logo_url as string | null)
          );

          if (vertical === 'restaurant_food' || vertical === 'shop_catalogue') {
            foodAndShops.push({
              id,
              title: cleanTitle,
              vertical,
              locality,
              imageUrl: img,
              isPureVeg: Boolean(s.is_pure_veg || s.pure_veg),
              fssaiVerified: Boolean(s.fssai_verified || s.fssai_license_no),
              prepEtaMins:
                typeof s.prep_time_mins === 'number'
                  ? s.prep_time_mins
                  : null,
              pickNDropReady: Boolean(
                s.supports_pick_n_drop || s.delivery_ready
              ),
              inStockCount: Number(s.in_stock_count ?? 0),
            });
          } else if (vertical === 'booking_venue' || vertical === 'hotel_stay') {
            const isBusTravel =
              vertical === 'booking_venue' && isBusOrTravelListingRow(row);
            // Exclude bus/travel operators from Turf/Hall & Stay cards — they belong under Vehicles & Routes
            if (isBusTravel) {
              continue;
            }
            const rawRate = Number(
              s.min_rate_inr ?? s.starting_price_inr ?? s.hourly_rate_inr ?? 0
            );
            venuesAndStays.push({
              id,
              title: cleanTitle,
              vertical,
              locality,
              imageUrl: img,
              startingRateInr: Number.isFinite(rawRate) ? rawRate : 0,
              rateUnit: vertical === 'hotel_stay' ? '/night' : '/hr',
            });
          } else if (vertical === 'real_estate') {
            const reProfile = reProfileByListingId.get(id);
            const resolvedDealType = String(
              reProfile?.deal_type || s.deal_type || 'sale'
            )
              .trim()
              .toLowerCase();
            const parsedSummaryPrice = Number(s.price_inr ?? 0);
            const parsedProfilePrice = Number(reProfile?.price_inr ?? 0);
            const parsedListingPrice = Number(row.price ?? 0);
            const rawPrice =
              (Number.isFinite(parsedSummaryPrice) && parsedSummaryPrice > 0
                ? parsedSummaryPrice
                : 0) ||
              (Number.isFinite(parsedProfilePrice) && parsedProfilePrice > 0
                ? parsedProfilePrice
                : 0) ||
              (Number.isFinite(parsedListingPrice) && parsedListingPrice > 0
                ? parsedListingPrice
                : 0);
            const rawPeriod = s.price_period || reProfile?.price_period;
            const period: 'total' | 'monthly' | 'yearly' =
              rawPeriod === 'monthly' || rawPeriod === 'yearly'
                ? rawPeriod
                : rawPeriod === 'total'
                  ? 'total'
                  : resolvedDealType === 'rent' || resolvedDealType === 'pg_hostel'
                    ? 'monthly'
                    : 'total';
            featuredRealEstate.push({
              id,
              title: cleanTitle,
              locality,
              imageUrl: img,
              priceInr: Number.isFinite(rawPrice) ? rawPrice : 0,
              pricePeriod: period,
              transactionType:
                resolvedDealType === 'pg_hostel'
                  ? 'PG / Hostel'
                  : resolvedDealType || 'sale',
              pattaVerified: Boolean(
                s.patta_verified || s.land_title_type === 'patta'
              ),
              water24x7: Boolean(
                s.water_24x7 || s.water_supply === '24x7_piped'
              ),
              carRoad: Boolean(
                s.road_access === 'car_accessible' ||
                  s.road_access === 'highway_front' ||
                  s.car_road_access
              ),
              isBoosted: isRealEstateBoostActive(s, nowMs),
            });
          }
        }

        // Prioritize verified boosted properties first
        featuredRealEstate.sort(
          (a, b) => Number(b.isBoosted) - Number(a.isBoosted)
        );
      }

      if (
        civicRes.status === 'fulfilled' &&
        !civicRes.value.error &&
        Array.isArray(civicRes.value.data)
      ) {
        for (const row of civicRes.value.data as Array<Record<string, unknown>>) {
          const joined = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          if (!joined) continue;
          if (joined.lifecycle_status && joined.lifecycle_status !== 'active') {
            continue;
          }
          const listingId = String(row.listing_id || joined.id || '');
          const title = String(joined.title || 'Public Service');
          const dept = String(row.department_type || 'government_office');
          const helplines = Array.isArray(row.helplines)
            ? (row.helplines as Array<{ phone?: string }>)
            : [];
          const primaryPhone =
            typeof helplines[0]?.phone === 'string'
              ? helplines[0].phone
              : null;

          civicHighlights.push({
            id: listingId,
            title,
            locality: String(joined.locality || 'Central'),
            departmentType: dept,
            is24x7: Boolean(row.is_24x7),
            primaryPhone,
          });

          if (
            typeof row.live_civic_alert === 'string' &&
            row.live_civic_alert.trim().length > 0
          ) {
            civicAlerts.push({
              listingId,
              title,
              alertText: row.live_civic_alert.trim(),
              isEmergency: dept === 'emergency_medical',
            });
          }
        }
      }

      if (
        dishesRes.status === 'fulfilled' &&
        !dishesRes.value.error &&
        Array.isArray(dishesRes.value.data)
      ) {
        for (const row of dishesRes.value.data as Array<Record<string, unknown>>) {
          const joined = Array.isArray(row.listings)
            ? (row.listings[0] as Record<string, unknown> | undefined)
            : (row.listings as Record<string, unknown> | undefined);
          if (!joined) continue;
          if (joined.lifecycle_status && joined.lifecycle_status !== 'active') {
            continue;
          }
          if (ssrHubId && joined.hub_id && String(joined.hub_id) !== ssrHubId) {
            continue;
          }
          popularDishes.push({
            id: String(row.id || ''),
            listingId: String(row.listing_id || joined.id || ''),
            name: String(row.name || 'Dish'),
            priceInr: Number(row.base_price_inr ?? 0),
            restaurantName: String(joined.title || 'Local Restaurant'),
            dietaryType: String(row.diet_type || 'veg'),
          });
        }
      }
    } catch {
      // Non-blocking
    }

    // v40-H: Fetch Featured Public Comparison Base Plans (strictly isolated from Add-Ons) + active duration slabs
    const featuredPlans: LandingFeaturedPlanPreview[] = [];
    try {
      let { data: planRows, error: planErr } = await serverSupabase
        .from('subscription_plans')
        .select(
          'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_featured, is_popular, is_public_comparison, is_addon, plan_scope, target_scope, trial_days, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, allow_listing_youtube, max_youtube_videos_per_listing, can_use_pos, applicable_roles, applicable_root_keys, sort_order, display_order, entitlements, features, limits, highlights'
        )
        .eq('is_active', true)
        .eq('is_featured', true)
        .eq('is_public_comparison', true)
        .eq('target_scope', 'public')
        .order('sort_order', { ascending: true })
        .limit(16);

      if (planErr) {
        const fb = await serverSupabase
          .from('subscription_plans')
          .select(
            'id, slug, name, title, info, tagline, price_inr, duration_days, is_active, is_default_free, is_archived, is_featured, is_public_comparison, is_addon, plan_scope, target_scope, trial_days, monthly_bulletin_posts, max_monthly_posts, can_post_bulletin, can_accept_bookings, can_use_seat_builder, max_bookable_resources, max_gallery_photos, max_360_views, can_use_pos, applicable_roles, sort_order, display_order, entitlements'
          )
          .eq('is_active', true)
          .eq('is_featured', true)
          .eq('is_public_comparison', true)
          .eq('target_scope', 'public')
          .order('sort_order', { ascending: true })
          .limit(16);
        planRows = fb.data as typeof planRows;
        planErr = fb.error;
      }

      if (!planErr && Array.isArray(planRows)) {
        const strictBaseRows = (planRows as Array<Record<string, unknown>>)
          .filter((r) => {
            if (!isStrictPublicBasePlan(r)) return false;
            if (r.is_featured !== true) return false;
            if (r.is_public_comparison === false) return false;
            const slugLower = String(r.slug || '').toLowerCase();
            const nameLower = String(r.name || r.title || '').toLowerCase();
            if (
              slugLower.startsWith('bulletin-') ||
              slugLower.startsWith('bulletin_') ||
              slugLower === 'bulletin' ||
              nameLower.includes('bulletin subscription') ||
              nameLower.includes('bulletin-only')
            ) {
              return false;
            }
            return true;
          })
          .sort(sortPlansCanonical);

        const planIds = strictBaseRows
          .map((r) => String(r.id || ''))
          .filter(Boolean);
        const pricesByPlan = new Map<
          string,
          Array<{
            id: string;
            billing_cycle?: string | null;
            duration_label: string;
            duration_days: number;
            price_inr: number;
            is_default: boolean;
          }>
        >();

        if (planIds.length > 0) {
          const { data: priceRows } = await serverSupabase
            .from('subscription_plan_prices')
            .select(
              'id, plan_id, duration_label, duration_days, price_inr, is_default, is_active, sort_order'
            )
            .in('plan_id', planIds)
            .eq('is_active', true)
            .order('sort_order', { ascending: true })
            .order('duration_days', { ascending: true });

          if (Array.isArray(priceRows)) {
            for (const pr of priceRows as Array<Record<string, unknown>>) {
              const pid = String(pr.plan_id || '');
              if (!pid) continue;
              const list = pricesByPlan.get(pid) ?? [];
              list.push({
                id: String(pr.id || `${pid}-${list.length}`),
                billing_cycle:
                  typeof pr.billing_cycle === 'string' ? pr.billing_cycle : null,
                duration_label: String(pr.duration_label || 'Monthly'),
                duration_days: normalizeStandardDurationDays(
                  Number(pr.duration_days || 30),
                  typeof pr.duration_label === 'string' ? pr.duration_label : null
                ),
                price_inr: Math.max(0, Number(pr.price_inr || 0)),
                is_default: Boolean(pr.is_default),
              });
              pricesByPlan.set(pid, list);
            }
          }
        }

        for (const r of strictBaseRows) {
          const id = String(r.id || '');
          const slug = String(r.slug || '');
          const isDefaultFree = Boolean(r.is_default_free);
          const isPopular = !isDefaultFree && Boolean(r.is_popular);
          const ent =
            r.entitlements && typeof r.entitlements === 'object'
              ? (r.entitlements as Record<string, unknown>)
              : {};
          const entBulletins =
            ent.bulletins && typeof ent.bulletins === 'object'
              ? (ent.bulletins as Record<string, unknown>)
              : {};
          const maxListings =
            ent.max_listings === null
              ? null
              : Number(ent.max_listings ?? 3);
          const maxProducts =
            ent.max_marketplace_items === null
              ? null
              : Number(ent.max_marketplace_items ?? 15);
          const rawMonthlyBulletins = Math.max(
            0,
            Number(
              r.monthly_bulletin_posts ??
                r.max_monthly_posts ??
                entBulletins.limit ??
                0
            )
          );
          const canPostBulletin =
            typeof r.can_post_bulletin === 'boolean'
              ? r.can_post_bulletin
              : rawMonthlyBulletins > 0;
          const monthlyBulletins = canPostBulletin ? rawMonthlyBulletins : 0;
          const canAcceptBookings =
            typeof r.can_accept_bookings === 'boolean'
              ? r.can_accept_bookings
              : Boolean((ent.bookings as { enabled?: unknown } | undefined)?.enabled);
          const canUseSeatBuilder = Boolean(r.can_use_seat_builder);
          const maxBookableResources = Math.max(
            0,
            Number(
              r.max_bookable_resources ??
                (ent.bookings as { limit?: unknown } | undefined)?.limit ??
                (canAcceptBookings ? 3 : 0)
            )
          );
          const displayPerks = extractPlanDisplayPerks(r);
          const roleBadge = getPlanRoleVerticalBadge(r);
          const rawDuration = Math.max(1, Number(r.duration_days || 30));
          const planSlabs = isDefaultFree ? [] : pricesByPlan.get(id) ?? [];

          featuredPlans.push({
            id,
            slug,
            title: String(r.title || r.name || 'Business Plan'),
            info: String(
              r.info ||
                r.tagline ||
                'Unified local storefront, inventory & bulletin plan.'
            ),
            priceInr: isDefaultFree ? 0 : Math.max(0, Number(r.price_inr || 0)),
            durationDays: isDefaultFree
              ? 30
              : normalizeStandardDurationDays(rawDuration),
            trialDays: isDefaultFree ? 0 : Math.max(0, Number(r.trial_days || 0)),
            isDefaultFree,
            isPopular,
            isActive: true,
            isArchived: false,
            isAddon: false,
            planScope: typeof r.plan_scope === 'string' ? r.plan_scope : null,
            sortOrder: Number(r.sort_order ?? r.display_order ?? 999),
            prices: planSlabs,
            roleBadge,
            displayPerks,
            maxListings,
            maxMarketplaceItems: maxProducts,
            monthlyBulletinPosts: monthlyBulletins,
            canPostBulletin,
            canAcceptBookings,
            canUseSeatBuilder,
            maxBookableResources,
            maxGalleryPhotos: Math.max(
              1,
              Number(r.max_gallery_photos ?? ent.max_gallery_photos ?? 8)
            ),
            max360Views: Math.max(
              0,
              Number(r.max_360_views ?? ent.max_360_views ?? 1)
            ),
            canUsePos:
              typeof r.can_use_pos === 'boolean'
                ? r.can_use_pos
                : typeof ent.can_use_pos === 'boolean'
                  ? ent.can_use_pos
                  : !isDefaultFree && Number(r.price_inr || 0) > 0,
          });
        }
      }
    } catch {
      // Non-blocking if subscription columns are unavailable
    }

    return {
      ssrHubId,
      counts: {
        listings: listingsCount,
        marketplaceProducts: marketCount,
        bulletins: bulletinsCount,
        vehicleTypes: vehiclesCount,
        vehicleListings: vehicleListingsCount,
      },
      featuredListings,
      latestProducts,
      latestBulletins,
      featuredVehicles,
      vehicleTypes: liveVehicleTypes,
      printSpotlight: {
        officialPrintSwift,
        printProShops,
      },
      civicAlerts,
      civicHighlights,
      foodAndShops: foodAndShops.slice(0, 6),
      venuesAndStays: venuesAndStays.slice(0, 6),
      featuredRealEstate: featuredRealEstate.slice(0, 6),
      popularDishes: popularDishes.slice(0, 16),
      homepageContainers: dbHomepageContainers,
      homepageShortcuts,
      homepageQuickJumps,
      homepageBanners,
      popularLocalities: dbPopularLocalities,
      featuredPlans,
    };
  } catch {
    return fallback;
  }
}

async function fetchInitialHomeUserPlanSnapshot(
  featuredPlans: LandingFeaturedPlanPreview[]
): Promise<PublicUserPlanSnapshot> {
  const { url, anonKey } = getPublicSupabaseConfig();
  if (!url || !anonKey) return EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;

  try {
    const cookieStore = await cookies();
    const ssrClient = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll() {
          // Read-only inside Server Component render
        },
      },
    });
    const {
      data: { user },
    } = await ssrClient.auth.getUser();
    if (!user?.id) return EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;

    return await fetchPublicUserPlanSnapshot(
      ssrClient,
      user.id,
      featuredPlans.map((p) => ({
        id: p.id,
        title: p.title,
        slug: p.slug,
        isAddon: Boolean(p.isAddon),
        isDefaultFree: Boolean(p.isDefaultFree),
      }))
    );
  } catch {
    return EMPTY_PUBLIC_USER_PLAN_SNAPSHOT;
  }
}

export default async function HomePage() {
  const snapshot = await fetchLiveDistrictSnapshot();
  const initialUserPlanSnapshot = await fetchInitialHomeUserPlanSnapshot(
    snapshot.featuredPlans ?? []
  );
  return (
    <LandingClient
      snapshot={snapshot}
      initialUserPlanSnapshot={initialUserPlanSnapshot}
    />
  );
}
