import type { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@supabase/supabase-js';
import { ArrowLeft, Car } from 'lucide-react';
import {
  VehicleDetailClient,
  type VehicleBookedWindow,
  type VehicleDetailOwnerMeta,
  type VehicleReviewItem,
} from '@/components/vehicles/VehicleDetailClient';
import {
  isUuid,
  type VehicleAvailabilityBlockRecord,
  type VehicleListingRecord,
  normalizeVehicleFixedRoutes,
} from '@/lib/payments/types';
import {
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  normalizeSeatMatrix,
  type BusRouteRecord,
  type BusScheduleRecord,
  type BusVehicleCategory,
  type SeatPricingMode,
} from '@/lib/bookings/bus-types';
import { getTodayIstYmd } from '@/lib/bookings/client-helpers';
import { getPublicSupabaseConfig } from '@/lib/env';

export const dynamic = 'force-dynamic';

interface VehiclePageProps {
  params: Promise<{ id: string }>;
}

function getServerSupabase() {
  const { url: publicUrl, anonKey: publicAnonKey } = getPublicSupabaseConfig();
  const url = publicUrl || process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    publicAnonKey ||
    process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function cleanOperatorName(raw: string | null | undefined): string {
  const s = (raw || '').trim();
  if (!s) return '';
  return s
    .replace(
      /\s*\((?:[^)]*(?:mini\s*van|alto|eeco|bike|scooter|scooty|auto|rickshaw|sedan|suv|omni|pickup|truck|van|car|taxi|cab|sumo|bolero|winger|bus|coach|tempo|ev|two[- ]?wheeler|three[- ]?wheeler|four[- ]?wheeler)[^)]*)\)\s*/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function hydrateBusRouteServer(
  rt: Record<string, unknown>,
  vehicle: VehicleListingRecord
): BusRouteRecord {
  const baseFare = Number(rt.base_fare_inr ?? 0);
  const rawMode = String(rt.seat_pricing_mode || 'per_seat').toLowerCase();
  const pricingMode: SeatPricingMode =
    rawMode === 'per_person' ? 'per_person' : 'per_seat';
  const matrixSnap = normalizeSeatMatrix(rt.seat_matrix_json, baseFare);
  return {
    id: String(rt.id),
    listing_id: rt.listing_id ? String(rt.listing_id) : null,
    vehicle_listing_id: rt.vehicle_listing_id
      ? String(rt.vehicle_listing_id)
      : vehicle.id,
    hub_id: rt.hub_id ? String(rt.hub_id) : vehicle.origin_hub_id || null,
    route_name: String(rt.route_name || vehicle.title),
    origin_city: String(rt.origin_city || 'Churachandpur (Lamka)'),
    destination_city: String(rt.destination_city || ''),
    boarding_points: normalizeBusRoutePoints(rt.boarding_points),
    dropping_points: normalizeBusRoutePoints(rt.dropping_points),
    waypoints: normalizeBusRouteWaypoints(rt.waypoints),
    corridor_stops: Array.isArray(rt.corridor_stops)
      ? (rt.corridor_stops as unknown[]).map(String)
      : [],
    supports_reverse_leg: Boolean(rt.supports_reverse_leg),
    return_route_id: rt.return_route_id ? String(rt.return_route_id) : null,
    vehicle_category: String(
      rt.vehicle_category || 'ac_bus'
    ) as BusVehicleCategory,
    seat_layout: String(
      rt.seat_layout || '2x2_32'
    ) as BusRouteRecord['seat_layout'],
    seat_pricing_mode: pricingMode,
    seat_matrix_rows: Number(rt.seat_matrix_rows ?? 8),
    seat_matrix_cols: Number(rt.seat_matrix_cols ?? 5),
    seat_matrix_json: matrixSnap,
    total_seats: Number(rt.total_seats ?? vehicle.total_seats ?? 10),
    base_fare_inr: baseFare,
    estimated_duration_mins: rt.estimated_duration_mins
      ? Number(rt.estimated_duration_mins)
      : null,
    amenities: Array.isArray(rt.amenities)
      ? (rt.amenities as unknown[]).map((a) => String(a))
      : [],
    is_active: rt.is_active !== false,
    listing_title: vehicle.title,
    listing_locality: vehicle.stand_locality,
    listing_verified: Boolean(vehicle.is_verified),
    vehicle_title: vehicle.title,
    vehicle_stand_locality: vehicle.stand_locality,
    vehicle_verified: Boolean(vehicle.is_verified),
    // v42m independent doorstep pickup & drop-off policy
    custom_pickup_enabled: Boolean(rt.custom_pickup_enabled),
    custom_pickup_fee_inr: Number(rt.custom_pickup_fee_inr ?? 0),
    custom_pickup_fee_mode:
      rt.custom_pickup_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
    custom_pickup_radius_km:
      rt.custom_pickup_radius_km != null
        ? Number(rt.custom_pickup_radius_km)
        : null,
    custom_pickup_area_note:
      typeof rt.custom_pickup_area_note === 'string'
        ? rt.custom_pickup_area_note
        : null,
    custom_dropoff_enabled: Boolean(rt.custom_dropoff_enabled),
    custom_dropoff_fee_inr: Number(rt.custom_dropoff_fee_inr ?? 0),
    custom_dropoff_fee_mode:
      rt.custom_dropoff_fee_mode === 'per_seat' ? 'per_seat' : 'per_booking',
    custom_dropoff_radius_km:
      rt.custom_dropoff_radius_km != null
        ? Number(rt.custom_dropoff_radius_km)
        : null,
    custom_dropoff_area_note:
      typeof rt.custom_dropoff_area_note === 'string'
        ? rt.custom_dropoff_area_note
        : null,
  };
}

export async function generateMetadata({
  params,
}: VehiclePageProps): Promise<Metadata> {
  const { id } = await params;
  const baseUrl = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.APP_URL ||
    'https://ddoodle.in'
  ).replace(/\/+$/, '');
  const fallbackImage = `${baseUrl}/icons/icon-512x512.png`;

  if (!isUuid(id)) {
    return {
      title: 'Vehicle Not Found | DD oodle Fleet',
      description:
        'Explore verified local vehicles, fixed-route commuter seats, and private charters on DD oodle.',
    };
  }

  const db = getServerSupabase();
  if (!db) {
    return {
      title: 'Vehicle Charter & Commute | DD oodle Fleet',
      description:
        'Book verified local commuter seats, inter-hub buses, and private charters on DD oodle.',
    };
  }

  const [{ data: vehicle }, { data: busRouteRows }] = await Promise.all([
    db
      .from('vehicle_listings')
      .select(
        'id, title, description, stand_locality, rate_daily_inr, rate_hourly_inr, rate_per_km_inr, fixed_routes, thumbnail_url, image_urls, is_active, paid_until'
      )
      .eq('id', id)
      .eq('is_active', true)
      .maybeSingle(),
    db
      .from('bus_routes')
      .select('base_fare_inr')
      .eq('vehicle_listing_id', id)
      .eq('is_active', true),
  ]);

  const isExpired =
    vehicle &&
    (vehicle as { paid_until?: string | null }).paid_until &&
    Date.parse(String((vehicle as { paid_until?: string | null }).paid_until)) <=
      Date.now();

  if (!vehicle || isExpired) {
    return {
      title: 'Vehicle Unavailable | DD oodle Fleet',
      description:
        'Browse active local commuter vehicles, buses, and charter rentals on DD oodle.',
    };
  }

  const routes = normalizeVehicleFixedRoutes(vehicle.fixed_routes);
  let minSeatFare = routes.reduce<number | null>((acc, r) => {
    const fare = Number(
      r?.fare_inr ||
        (r as { fare_per_seat_inr?: number })?.fare_per_seat_inr ||
        0
    );
    if (fare > 0 && (acc === null || fare < acc)) return fare;
    return acc;
  }, null);

  if (Array.isArray(busRouteRows)) {
    for (const row of busRouteRows as Array<{ base_fare_inr?: number | null }>) {
      const fare = Number(row?.base_fare_inr || 0);
      if (fare > 0 && (minSeatFare === null || fare < minSeatFare)) {
        minSeatFare = fare;
      }
    }
  }

  const priceSummary = minSeatFare
    ? `From ₹${minSeatFare.toLocaleString('en-IN')}/seat`
    : vehicle.rate_daily_inr
      ? `₹${Number(vehicle.rate_daily_inr).toLocaleString('en-IN')}/day`
      : vehicle.rate_hourly_inr
        ? `₹${Number(vehicle.rate_hourly_inr).toLocaleString('en-IN')}/hr`
        : 'Available for booking';

  const localityText = vehicle.stand_locality
    ? ` · Stand: ${vehicle.stand_locality}`
    : '';
  const summary = (
    vehicle.description?.trim() ||
    `${vehicle.title} (${priceSummary}${localityText}) — Book seats or full vehicle charter on DD oodle.`
  ).slice(0, 160);

  const rawImages = Array.isArray(vehicle.image_urls)
    ? (vehicle.image_urls as string[])
    : [];
  const primaryImage =
    vehicle.thumbnail_url?.trim() ||
    rawImages.find((img) => Boolean(img?.trim()))?.trim() ||
    fallbackImage;
  const canonicalUrl = `${baseUrl}/vehicles/${encodeURIComponent(vehicle.id)}`;
  const vehOgParams = new URLSearchParams({
    title: vehicle.title,
    subtitle: [vehicle.stand_locality, priceSummary]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 100),
    badge: minSeatFare ? 'Intercity Bus & Fleet' : 'Vehicle Charter',
    url: `/vehicles/${encodeURIComponent(vehicle.id)}`,
  });
  const vehOgImageUrl = `${baseUrl}/api/og/share?${vehOgParams.toString()}`;

  return {
    title: `${vehicle.title} — ${priceSummary} | DD oodle Fleet`,
    description: summary,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: `${vehicle.title} (${priceSummary}) | DD oodle`,
      description: summary,
      url: canonicalUrl,
      siteName: 'DD oodle',
      locale: 'en_IN',
      type: 'website',
      images: [
        {
          url: vehOgImageUrl,
          width: 1200,
          height: 630,
          alt: `${vehicle.title} on DD oodle`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${vehicle.title} (${priceSummary}) | DD oodle`,
      description: summary,
      images: [vehOgImageUrl || primaryImage],
    },
  };
}

export default async function VehicleDetailPage({ params }: VehiclePageProps) {
  const { id } = await params;

  if (!isUuid(id)) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-[var(--ps-bg)] text-[var(--ps-text)] px-4 text-center space-y-3">
        <Car className="h-10 w-10 text-[var(--ps-text-muted)]" />
        <h1 className="text-lg font-bold">Vehicle Listing Not Found</h1>
        <p className="text-xs text-[var(--ps-text-muted)] max-w-sm">
          This vehicle listing ID is invalid or no longer available.
        </p>
        <Link
          href="/explore"
          className="inline-flex h-11 min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Explore</span>
        </Link>
      </div>
    );
  }

  const db = getServerSupabase();
  if (!db) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-[var(--ps-bg)] text-[var(--ps-text)] px-4 text-center space-y-3">
        <Car className="h-10 w-10 text-[var(--ps-text-muted)]" />
        <h1 className="text-lg font-bold">Service Unavailable</h1>
        <p className="text-xs text-[var(--ps-text-muted)]">
          Unable to connect to vehicle inventory right now.
        </p>
      </div>
    );
  }

  const nowIso = new Date().toISOString();
  const todayIstYmd = getTodayIstYmd();

  let { data: rawVehicle, error: rawVehErr } = await db
    .from('vehicle_listings')
    .select(
      'id, vehicle_id, owner_id, driver_id, vehicle_type_id, origin_hub_id, destination_hub_ids, category_id, subcategory_id, locality_id, title, description, stand_locality, lat, lng, booking_mode, total_seats, pricing_model, rate_hourly_inr, rate_daily_inr, rate_per_km_inr, fixed_routes, advance_percent, with_driver, features, thumbnail_url, image_urls, panorama_url, panorama_360_urls, seat_layout_json, seat_pricing_mode, vehicle_category, payment_policy, fixed_token_inr, blocked_dates, is_active, is_verified, paid_until, created_at, updated_at, contact_phone, operator_phone, stand_mode, transport_stand_id, counter_listing_id, counter_link_status, allow_counter_staff_ops'
    )
    .eq('id', id)
    // v21a (P0-16): paused/inactive vehicles are not publicly bookable
    .eq('is_active', true)
    .maybeSingle();

  if (
    rawVehErr &&
    /(origin_hub_id|destination_hub_ids|category_id|locality_id|paid_until|panorama_360_urls|seat_layout_json|payment_policy|blocked_dates)/i.test(
      rawVehErr.message || ''
    )
  ) {
    const retry = await db
      .from('vehicle_listings')
      .select(
        'id, vehicle_id, owner_id, driver_id, vehicle_type_id, title, description, stand_locality, lat, lng, booking_mode, total_seats, pricing_model, rate_hourly_inr, rate_daily_inr, rate_per_km_inr, fixed_routes, advance_percent, with_driver, features, thumbnail_url, image_urls, panorama_url, is_active, is_verified, created_at, updated_at'
      )
      .eq('id', id)
      .eq('is_active', true)
      .maybeSingle();
    rawVehicle = retry.data as typeof rawVehicle;
  }

  const isVehicleExpired =
    rawVehicle &&
    (rawVehicle as { paid_until?: string | null }).paid_until &&
    Date.parse(
      String((rawVehicle as { paid_until?: string | null }).paid_until)
    ) <= Date.now();

  if (!rawVehicle || isVehicleExpired) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-[var(--ps-bg)] text-[var(--ps-text)] px-4 text-center space-y-3">
        <Car className="h-10 w-10 text-[var(--ps-text-muted)]" />
        <h1 className="text-lg font-bold">Vehicle Listing Unavailable</h1>
        <p className="text-xs text-[var(--ps-text-muted)] max-w-sm">
          This vehicle may have been paused by its owner or removed from the stand.
        </p>
        <Link
          href="/explore"
          className="inline-flex h-11 min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--ps-accent)] px-4 text-xs font-bold text-[var(--ps-accent-fg)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Browse All Listings</span>
        </Link>
      </div>
    );
  }

  const [
    vTypeRes,
    ownerRes,
    driverRes,
    blocksRes,
    bookingsRes,
    catRes,
    subcatRes,
    standRes,
    counterRes,
    busRoutesRes,
    busSchedulesRes,
    reviewsRes,
  ] = await Promise.all([
    rawVehicle.vehicle_type_id
      ? db
          .from('vehicle_types')
          .select('name, slug')
          .eq('id', rawVehicle.vehicle_type_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    rawVehicle.owner_id
      ? db
          // v21a (P0-16): owner's private profile phone is never exposed publicly
          .from('public_profiles')
          .select('full_name, name')
          .eq('id', rawVehicle.owner_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    rawVehicle.driver_id
      ? db
          .from('drivers')
          .select('full_name, phone')
          .eq('id', rawVehicle.driver_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    db
      .from('vehicle_availability_blocks')
      .select(
        'id, vehicle_listing_id, start_time, end_time, reason, notes, created_by, created_at'
      )
      .eq('vehicle_listing_id', rawVehicle.id)
      .gte('end_time', nowIso)
      .order('start_time', { ascending: true }),
    db
      .from('vehicle_bookings')
      .select('id, start_time, end_time, booking_mode, seats_booked, status')
      .eq('vehicle_listing_id', rawVehicle.id)
      .in('status', [
        'soft_hold',
        'pending_payment_confirm',
        'confirmed',
        'in_progress',
      ])
      .gte('end_time', nowIso)
      .order('start_time', { ascending: true }),
    rawVehicle.category_id
      ? db
          .from('categories')
          .select('display_name, name')
          .eq('id', rawVehicle.category_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    (rawVehicle as { subcategory_id?: string | null }).subcategory_id
      ? db
          .from('categories')
          .select('display_name, name')
          .eq('id', (rawVehicle as { subcategory_id: string }).subcategory_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    (rawVehicle as { transport_stand_id?: string | null }).transport_stand_id
      ? db
          .from('transport_stands')
          .select('id, name, address, lat, lng')
          .eq(
            'id',
            (rawVehicle as { transport_stand_id: string }).transport_stand_id
          )
          .maybeSingle()
      : Promise.resolve({ data: null }),
    (
      rawVehicle as {
        counter_listing_id?: string | null;
        counter_link_status?: string | null;
      }
    ).counter_listing_id &&
    (rawVehicle as { counter_link_status?: string | null })
      .counter_link_status === 'confirmed_by_counter'
      ? db
          .from('listings')
          .select('id, title, locality')
          .eq(
            'id',
            (rawVehicle as { counter_listing_id: string }).counter_listing_id
          )
          .maybeSingle()
      : Promise.resolve({ data: null }),
    db
      .from('bus_routes')
      .select('*')
      .eq('vehicle_listing_id', rawVehicle.id)
      .eq('is_active', true)
      .is('archived_at', null),
    db
      .from('bus_schedules')
      .select('*, bus_routes!inner(*)')
      .eq('vehicle_listing_id', rawVehicle.id)
      .in('status', ['scheduled', 'boarding'])
      .is('archived_at', null)
      .gte('travel_date', todayIstYmd)
      .order('travel_date', { ascending: true })
      .order('departure_time', { ascending: true })
      .limit(60),
    db
      .from('vehicle_reviews')
      .select('id, reviewer_name, rating, comment, created_at')
      .eq('vehicle_listing_id', rawVehicle.id)
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  const vehicle: VehicleListingRecord = {
    ...(rawVehicle as unknown as VehicleListingRecord),
    lat: Number(rawVehicle.lat || 24.333),
    lng: Number(rawVehicle.lng || 93.699),
    total_seats: Number(rawVehicle.total_seats || 4),
    advance_percent: Number(rawVehicle.advance_percent || 20),
    rate_hourly_inr:
      rawVehicle.rate_hourly_inr != null
        ? Number(rawVehicle.rate_hourly_inr)
        : null,
    rate_daily_inr:
      rawVehicle.rate_daily_inr != null
        ? Number(rawVehicle.rate_daily_inr)
        : null,
    rate_per_km_inr:
      rawVehicle.rate_per_km_inr != null
        ? Number(rawVehicle.rate_per_km_inr)
        : null,
    fixed_routes: normalizeVehicleFixedRoutes(rawVehicle.fixed_routes),
    features: Array.isArray(rawVehicle.features)
      ? (rawVehicle.features as string[])
      : [],
    image_urls: Array.isArray(rawVehicle.image_urls)
      ? (rawVehicle.image_urls as string[])
      : [],
  };

  const initialBusRoutes: BusRouteRecord[] = Array.isArray(busRoutesRes.data)
    ? (busRoutesRes.data as Array<Record<string, unknown>>).map((rt) =>
        hydrateBusRouteServer(rt, vehicle)
      )
    : [];

  let initialBusSchedules: BusScheduleRecord[] = [];
  if (Array.isArray(busSchedulesRes.data) && busSchedulesRes.data.length > 0) {
    const schedRows = busSchedulesRes.data as Array<Record<string, unknown>>;
    const schedIds = schedRows.map((r) => String(r.id));
    const countMap = new Map<
      string,
      { booked_count: number; available_count: number }
    >();
    if (schedIds.length > 0) {
      try {
        const { data: counts } = await db.rpc('get_bus_schedules_seat_counts', {
          p_schedule_ids: schedIds,
        });
        if (Array.isArray(counts)) {
          for (const c of counts as Array<{
            schedule_id: string;
            booked_count: number;
            available_count: number;
          }>) {
            countMap.set(String(c.schedule_id), c);
          }
        }
      } catch {
        // Fallback to capacity minus blocked seats
      }
    }

    initialBusSchedules = schedRows.map((row) => {
      const rt = (row.bus_routes || {}) as Record<string, unknown>;
      const schedId = String(row.id);
      const route = hydrateBusRouteServer(rt, vehicle);
      const schedFare = Number(row.fare_inr ?? route.base_fare_inr ?? 0);
      const rawMode = String(
        row.seat_pricing_mode || route.seat_pricing_mode || 'per_seat'
      ).toLowerCase();
      const pricingMode: SeatPricingMode =
        rawMode === 'per_person' ? 'per_person' : 'per_seat';
      const matrixSnap = normalizeSeatMatrix(
        row.seat_matrix_snapshot ?? rt.seat_matrix_json,
        schedFare
      );
      const blocked = Array.isArray(row.blocked_seats)
        ? (row.blocked_seats as unknown[]).map((s) => String(s))
        : [];
      const total = Number(
        row.total_seats ?? route.total_seats ?? vehicle.total_seats ?? 10
      );
      const counts = countMap.get(schedId);
      const stopsSnapshot = Array.isArray(row.stops_snapshot)
        ? (row.stops_snapshot as BusScheduleRecord['stops_snapshot'])
        : undefined;

      return {
        id: schedId,
        route_id: String(row.route_id),
        listing_id: row.listing_id ? String(row.listing_id) : null,
        vehicle_listing_id: vehicle.id,
        hub_id: row.hub_id ? String(row.hub_id) : vehicle.origin_hub_id || null,
        travel_date: String(row.travel_date || ''),
        departure_time: String(row.departure_time || ''),
        arrival_time: row.arrival_time ? String(row.arrival_time) : null,
        vehicle_reg_no: row.vehicle_reg_no ? String(row.vehicle_reg_no) : null,
        driver_name: row.driver_name
          ? cleanOperatorName(String(row.driver_name))
          : null,
        driver_phone: row.driver_phone ? String(row.driver_phone) : null,
        fare_inr: schedFare,
        total_seats: total,
        seat_pricing_mode: pricingMode,
        seat_matrix_snapshot: matrixSnap,
        blocked_seats: blocked,
        status: String(row.status || 'scheduled') as BusScheduleRecord['status'],
        notes: row.notes ? String(row.notes) : null,
        stops_snapshot: stopsSnapshot,
        // v42m doorstep policy snapshot
        custom_pickup_enabled: Boolean(
          row.custom_pickup_enabled ?? rt.custom_pickup_enabled
        ),
        custom_pickup_fee_inr: Number(
          row.custom_pickup_fee_inr ?? rt.custom_pickup_fee_inr ?? 0
        ),
        custom_pickup_fee_mode:
          (row.custom_pickup_fee_mode || rt.custom_pickup_fee_mode) ===
          'per_seat'
            ? 'per_seat'
            : 'per_booking',
        custom_dropoff_enabled: Boolean(
          row.custom_dropoff_enabled ?? rt.custom_dropoff_enabled
        ),
        custom_dropoff_fee_inr: Number(
          row.custom_dropoff_fee_inr ?? rt.custom_dropoff_fee_inr ?? 0
        ),
        custom_dropoff_fee_mode:
          (row.custom_dropoff_fee_mode || rt.custom_dropoff_fee_mode) ===
          'per_seat'
            ? 'per_seat'
            : 'per_booking',
        route,
        booked_seats_count: counts?.booked_count ?? 0,
        available_seats_count:
          counts?.available_count ?? Math.max(0, total - blocked.length),
      };
    });
  }

  const initialReviews: VehicleReviewItem[] = Array.isArray(reviewsRes.data)
    ? (reviewsRes.data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        authorName: String(row.reviewer_name || 'Local Rider'),
        rating: Math.max(1, Math.min(5, Number(row.rating) || 5)),
        comment: String(row.comment || ''),
        createdAt: row.created_at
          ? new Date(String(row.created_at)).toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'Asia/Kolkata',
            })
          : '',
      }))
    : [];

  const ownerRow = ownerRes.data as {
    full_name?: string | null;
    name?: string | null;
  } | null;
  const driverRow = driverRes.data as {
    full_name?: string | null;
    phone?: string | null;
  } | null;
  const vTypeRow = vTypeRes.data as {
    name?: string | null;
    slug?: string | null;
  } | null;

  const catRow = catRes.data as {
    display_name?: string | null;
    name?: string | null;
  } | null;
  const subcatRow = subcatRes.data as {
    display_name?: string | null;
    name?: string | null;
  } | null;

  const standRow = standRes.data as {
    id?: string;
    name?: string | null;
    address?: string | null;
    lat?: number | null;
    lng?: number | null;
  } | null;
  const counterRow = counterRes.data as {
    id?: string;
    title?: string | null;
    locality?: string | null;
  } | null;

  const cleanedOwner =
    cleanOperatorName(ownerRow?.full_name || ownerRow?.name) ||
    'Verified Lamka Operator';
  const cleanedDriver = driverRow?.full_name
    ? cleanOperatorName(driverRow.full_name) || null
    : null;

  const meta: VehicleDetailOwnerMeta = {
    ownerName: cleanedOwner,
    driverName: cleanedDriver,
    phone:
      driverRow?.phone ||
      (rawVehicle as { contact_phone?: string | null }).contact_phone ||
      (rawVehicle as { operator_phone?: string | null }).operator_phone ||
      null,
    vehicleTypeName: vTypeRow?.name || 'Charter Vehicle',
    vehicleTypeSlug: vTypeRow?.slug || null,
    categoryName: catRow?.display_name || catRow?.name || null,
    subcategoryName: subcatRow?.display_name || subcatRow?.name || null,
    standName: standRow?.name || null,
    standAddress: standRow?.address || null,
    standLat: standRow?.lat != null ? Number(standRow.lat) : null,
    standLng: standRow?.lng != null ? Number(standRow.lng) : null,
    counterListingId: counterRow?.id || null,
    counterListingTitle: counterRow?.title || null,
  };

  return (
    <VehicleDetailClient
      vehicle={vehicle}
      meta={meta}
      initialBlocks={
        (blocksRes.data || []) as VehicleAvailabilityBlockRecord[]
      }
      initialBookedWindows={
        (bookingsRes.data || []) as VehicleBookedWindow[]
      }
      initialBusRoutes={initialBusRoutes}
      initialBusSchedules={initialBusSchedules}
      initialReviews={initialReviews}
    />
  );
}
