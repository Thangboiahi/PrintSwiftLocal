import { NextRequest, NextResponse } from 'next/server';
import { authenticateBookingRequest } from '@/lib/bookings/server-helpers';
import {
  computeRoadRoute,
  normalizePoint,
  reverseGeocodeStopName,
} from '@/lib/maps/road-route';

const PRIVILEGED_ROLES = new Set([
  'super_admin',
  'hub_manager',
  'shop_owner',
  'owner',
  'vendor',
  'mediator',
  'staff',
  'driver',
]);

async function canUseRoadRouteApi(actor: NonNullable<Awaited<ReturnType<typeof authenticateBookingRequest>>>): Promise<boolean> {
  if (PRIVILEGED_ROLES.has(actor.actualRole)) return true;

  const [{ count: vehicleCount }, { count: routeCount }, { count: staffCount }] = await Promise.all([
    actor.supabaseAdmin
      .from('vehicle_listings')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', actor.userId),
    actor.supabaseAdmin
      .from('bus_routes')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', actor.userId),
    actor.supabaseAdmin
      .from('staff_delegations')
      .select('id', { count: 'exact', head: true })
      .eq('staff_id', actor.userId)
      .eq('status', 'active'),
  ]);

  return Boolean((vehicleCount ?? 0) > 0 || (routeCount ?? 0) > 0 || (staffCount ?? 0) > 0);
}

/**
 * POST /api/maps/road-route
 * Authenticated Owner / Staff / Hub Manager / Admin only.
 * Computes a real highway-snapped polyline + per-leg distance_km/duration_mins
 * using Google Routes API v2 (Priority 1) with automatic OSRM driving fallback (Priority 2).
 * Results are cached onto `public.bus_routes` on save so public Explore & Vehicle pages
 * make ZERO Directions/Routes API calls.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await authenticateBookingRequest(req);
    if (!actor) {
      return NextResponse.json(
        { ok: false, error: 'Authentication required.' },
        { status: 401 }
      );
    }

    const allowed = await canUseRoadRouteApi(actor);
    if (!allowed) {
      return NextResponse.json(
        { ok: false, error: 'Only vehicle owners, assigned staff, hub managers, or admins may compute route paths.' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { ok: false, error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const origin = normalizePoint(body.origin);
    const destination = normalizePoint(body.destination);
    if (!origin || !destination) {
      return NextResponse.json(
        { ok: false, error: 'Valid origin and destination { lat, lng } coordinates are required.' },
        { status: 400 }
      );
    }

    const rawWaypoints = Array.isArray(body.waypoints) ? body.waypoints : [];
    const waypoints = rawWaypoints
      .map((w) => normalizePoint(w))
      .filter((p): p is { lat: number; lng: number } => p !== null);

    const result = await computeRoadRoute(origin, destination, waypoints);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        isRealRoad: false,
        error: err instanceof Error ? err.message : 'Failed to calculate road route.',
      },
      { status: 500 }
    );
  }
}

/**
 * GET /api/maps/road-route?lat=...&lng=...
 * Authenticated reverse-geocoding helper for "+ Pick Stop on Map" in Route Editor.
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await authenticateBookingRequest(req);
    if (!actor) {
      return NextResponse.json({ ok: false, error: 'Authentication required.' }, { status: 401 });
    }
    const allowed = await canUseRoadRouteApi(actor);
    if (!allowed) {
      return NextResponse.json({ ok: false, error: 'Forbidden.' }, { status: 403 });
    }

    const lat = Number(req.nextUrl.searchParams.get('lat'));
    const lng = Number(req.nextUrl.searchParams.get('lng'));
    const pt = normalizePoint({ lat, lng });
    if (!pt) {
      return NextResponse.json({ ok: false, error: 'Valid lat and lng query parameters are required.' }, { status: 400 });
    }

    const stopName = await reverseGeocodeStopName(pt);
    return NextResponse.json({ ok: true, stopName, lat: pt.lat, lng: pt.lng });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Reverse geocode failed.' },
      { status: 500 }
    );
  }
}
