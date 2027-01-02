import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Bus, CalendarDays, Clock, ExternalLink, MapPin, Navigation, ShieldCheck } from 'lucide-react';
import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';
import { formatClockTime12h } from '@/lib/bookings/bus-types';

export const dynamic = 'force-dynamic';

interface StandRow {
  id: string;
  slug: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  hub_id: string;
  is_active: boolean;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const db = createServerSupabaseReadClient();
  if (!db) return { title: 'Transport Stand | DD oodle' };
  const { data } = await db
    .from('transport_stands')
    .select('name, address')
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle();
  const stand = data as { name?: string; address?: string | null } | null;
  return {
    title: stand?.name ? `${stand.name} — Departures | DD oodle` : 'Transport Stand | DD oodle',
    description: stand?.address
      ? `Live shared taxis, sumos, and bus departures from ${stand.name} (${stand.address}).`
      : 'View shared vehicles, routes, and upcoming departures from this public transport stand.',
  };
}

export default async function PublicStandPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const db = createServerSupabaseReadClient();
  if (!db) notFound();

  const { data: standData } = await db
    .from('transport_stands')
    .select('id, slug, name, address, lat, lng, hub_id, is_active')
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle();

  const stand = standData as StandRow | null;
  if (!stand) notFound();

  const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const [vehRes, routeRes] = await Promise.all([
    db
      .from('vehicle_listings')
      .select('id, title, vehicle_category, total_seats, rate_daily_inr, booking_mode, vehicle_reg_no')
      .eq('transport_stand_id', stand.id)
      .eq('is_active', true)
      .order('title', { ascending: true })
      .limit(40),
    db
      .from('bus_routes')
      .select('id, route_name, origin_city, destination_city, base_fare_inr, total_seats, vehicle_listing_id')
      .eq('origin_stand_id', stand.id)
      .eq('is_active', true)
      .order('route_name', { ascending: true })
      .limit(40),
  ]);

  const vehicles = (vehRes.data || []) as Array<{
    id: string;
    title: string;
    vehicle_category?: string | null;
    total_seats?: number | null;
    rate_daily_inr?: number | null;
    booking_mode?: string | null;
    vehicle_reg_no?: string | null;
  }>;

  const overrideRoutes = (routeRes.data || []) as Array<{
    id: string;
    route_name: string;
    origin_city: string;
    destination_city: string;
    base_fare_inr: number;
    total_seats: number;
    vehicle_listing_id?: string | null;
  }>;

  // Upcoming departures for vehicles at this stand or routes overriding to this stand
  const vehicleIds = Array.from(
    new Set([
      ...vehicles.map((v) => v.id),
      ...overrideRoutes.map((r) => r.vehicle_listing_id).filter((id): id is string => Boolean(id)),
    ])
  );

  let upcoming: Array<{
    id: string;
    travel_date: string;
    departure_time: string;
    fare_inr: number;
    status: string;
    route_name: string;
    vehicle_listing_id: string | null;
  }> = [];

  if (vehicleIds.length > 0) {
    const { data: schData } = await db
      .from('bus_schedules')
      .select('id, travel_date, departure_time, fare_inr, status, vehicle_listing_id, bus_routes(route_name)')
      .in('vehicle_listing_id', vehicleIds)
      .in('status', ['scheduled', 'boarding'])
      .gte('travel_date', todayYmd)
      .order('travel_date', { ascending: true })
      .order('departure_time', { ascending: true })
      .limit(12);

    upcoming = ((schData || []) as Array<Record<string, unknown>>).map((row) => {
      const rt = row.bus_routes as { route_name?: string } | null;
      return {
        id: String(row.id),
        travel_date: String(row.travel_date || ''),
        departure_time: String(row.departure_time || ''),
        fare_inr: Number(row.fare_inr || 0),
        status: String(row.status || 'scheduled'),
        route_name: rt?.route_name || 'Scheduled Departure',
        vehicle_listing_id: row.vehicle_listing_id ? String(row.vehicle_listing_id) : null,
      };
    });
  }

  const directionsHref = `/explore?routeTo=${encodeURIComponent(
    `${stand.lat},${stand.lng}`
  )}&routeName=${encodeURIComponent(stand.name)}`;

  return (
    <main
      data-testid="public-stand-page"
      className="min-h-[100dvh] bg-[var(--ps-bg)] text-[var(--ps-text)] px-3 sm:px-6 py-5 pb-24"
    >
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/explore"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 text-xs font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Explore</span>
          </Link>
          <span className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 py-1 text-[11px] font-bold text-[var(--ps-text-muted)]">
            Public Transport Stand
          </span>
        </div>

        {/* Hero Card */}
        <header className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="inline-flex items-center gap-2 text-xs font-bold text-[var(--ps-accent)]">
                <Bus className="h-4 w-4 shrink-0" />
                <span>Shared Taxi, Sumo &amp; Bus Hub</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-[var(--ps-text)]">
                {stand.name}
              </h1>
              <p className="flex items-start gap-1.5 text-xs sm:text-sm text-[var(--ps-text-muted)]">
                <MapPin className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ps-accent)]" />
                <span>{stand.address || 'Verified public boarding point'}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                href={directionsHref}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg,var(--ps-accent))] px-4 text-xs font-extrabold text-[var(--btn-primary-fg,var(--ps-accent-fg))]"
              >
                <Navigation className="h-4 w-4" />
                <span>Directions</span>
              </Link>
              <Link
                href="/bookings?tab=bus"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-4 text-xs font-bold text-[var(--ps-text)]"
              >
                <span>All Routes</span>
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ps-border)] text-xs font-bold">
            <div className="flex flex-wrap gap-2">
              <span className="rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] px-3 py-1.5">
                {vehicles.length} {vehicles.length === 1 ? 'Vehicle' : 'Vehicles'} Here
              </span>
              <span className="rounded-lg bg-[var(--ps-bg)] border border-[var(--ps-border)] px-3 py-1.5">
                {upcoming.length} Upcoming {upcoming.length === 1 ? 'Departure' : 'Departures'}
              </span>
            </div>
            <div
              data-testid="public-stand-attribution"
              className="flex flex-wrap items-center gap-2 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-1 text-[11px] font-semibold text-[var(--ps-text-muted)]"
            >
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                <span>Curated &amp; verified by DD oodle Hub</span>
              </span>
              <span aria-hidden="true">·</span>
              <Link
                href="/workspace/owner?tab=vehicles"
                className="font-bold text-[var(--ps-accent)] hover:underline whitespace-nowrap"
              >
                Suggest a missing stand
              </Link>
            </div>
          </div>
        </header>

        {/* Upcoming Departures */}
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3">
          <h2 className="flex items-center gap-2 text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
            <CalendarDays className="h-4 w-4 text-[var(--ps-accent)]" />
            <span>Upcoming Departures</span>
          </h2>
          {upcoming.length === 0 ? (
            <p className="text-xs text-[var(--ps-text-muted)] py-3">
              No scheduled departures posted yet for today or upcoming dates. Tap any vehicle below for charter inquiries.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {upcoming.map((sc) => (
                <Link
                  key={sc.id}
                  href={
                    sc.vehicle_listing_id
                      ? `/vehicles/${encodeURIComponent(sc.vehicle_listing_id)}`
                      : '/bookings?tab=bus'
                  }
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 hover:border-[var(--ps-accent)] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {sc.route_name}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--ps-text-muted)]">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {sc.travel_date} · {formatClockTime12h(sc.departure_time)}
                      </span>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-black text-[var(--ps-text)]">
                      ₹{sc.fare_inr.toLocaleString('en-IN')}
                    </p>
                    <p className="text-[10px] font-bold uppercase text-[var(--ps-accent)]">
                      {sc.status}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Vehicles Operating Here */}
        <section className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-4 sm:p-5 space-y-3">
          <h2 className="flex items-center gap-2 text-sm sm:text-base font-extrabold text-[var(--ps-text)]">
            <Bus className="h-4 w-4 text-[var(--ps-accent)]" />
            <span>Vehicles &amp; Operators at This Stand</span>
          </h2>
          {vehicles.length === 0 && overrideRoutes.length === 0 ? (
            <p className="text-xs text-[var(--ps-text-muted)] py-3">
              No active vehicles are currently assigned to this stand.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {vehicles.map((v) => (
                <Link
                  key={v.id}
                  href={`/vehicles/${encodeURIComponent(v.id)}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 hover:border-[var(--ps-accent)] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {v.title}
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                      {(v.vehicle_category || 'vehicle')
                        .replace(/_/g, ' ')
                        .replace(/\b\w/g, (ch) => ch.toUpperCase())}
                      {v.vehicle_reg_no ? ` · ${v.vehicle_reg_no}` : ''}
                      {v.total_seats ? ` · ${v.total_seats} seats` : ''}
                      {v.rate_daily_inr
                        ? ` · ₹${Number(v.rate_daily_inr).toLocaleString('en-IN')}/day`
                        : ''}
                    </p>
                  </div>
                  <ExternalLink className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                </Link>
              ))}
              {overrideRoutes.map((rt) => (
                <Link
                  key={`rt-${rt.id}`}
                  href={
                    rt.vehicle_listing_id
                      ? `/vehicles/${encodeURIComponent(rt.vehicle_listing_id)}`
                      : '/bookings?tab=bus'
                  }
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3.5 hover:border-[var(--ps-accent)] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {rt.route_name}
                    </p>
                    <p className="text-[11px] text-[var(--ps-text-muted)] truncate">
                      Route Leg · {rt.total_seats} seats · From ₹
                      {Number(rt.base_fare_inr).toLocaleString('en-IN')}
                    </p>
                  </div>
                  <ExternalLink className="h-4 w-4 shrink-0 text-[var(--ps-text-muted)]" />
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
