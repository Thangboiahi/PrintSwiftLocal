import {
  decodePolyline,
  encodePolyline,
  haversineKm,
  type LatLngPoint,
} from '@/lib/vehicles/seat-pricing';

export interface RoadRouteLeg {
  distanceKm: number;
  durationMins: number;
  cumulativeDistanceKm: number;
  cumulativeDurationMins: number;
}

export interface RoadRouteResult {
  ok: boolean;
  provider: 'google_routes_v2' | 'google_directions' | 'osrm' | 'fallback';
  polyline: string;
  totalDistanceKm: number;
  totalDurationMins: number;
  isRealRoad: boolean;
  legs: RoadRouteLeg[];
  warning?: string;
}

function isValidPoint(p: unknown): p is LatLngPoint {
  if (!p || typeof p !== 'object') return false;
  const o = p as Record<string, unknown>;
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function normalizePoint(p: unknown): LatLngPoint | null {
  if (!isValidPoint(p)) return null;
  return {
    lat: Math.round(Number(p.lat) * 100000) / 100000,
    lng: Math.round(Number(p.lng) * 100000) / 100000,
  };
}

/** Perpendicular squared distance in degrees (fast for local simplification). */
function pointToSegmentDistSq(p: LatLngPoint, a: LatLngPoint, b: LatLngPoint): number {
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  if (dx === 0 && dy === 0) {
    const ex = p.lng - a.lng;
    const ey = p.lat - a.lat;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((p.lng - a.lng) * dx + (p.lat - a.lat) * dy) / (dx * dx + dy * dy)));
  const px = a.lng + t * dx;
  const py = a.lat + t * dy;
  const ex = p.lng - px;
  const ey = p.lat - py;
  return ex * ex + ey * ey;
}

/** Iterative Douglas-Peucker simplification (keeps memory flat on 10k+ point routes). */
export function simplifyPolylinePoints(points: LatLngPoint[], epsilonDeg: number): LatLngPoint[] {
  if (points.length <= 2 || epsilonDeg <= 0) return points;
  const epsSq = epsilonDeg * epsilonDeg;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDistSq = -1;
    let index = -1;
    const a = points[start];
    const b = points[end];
    for (let i = start + 1; i < end; i += 1) {
      const d = pointToSegmentDistSq(points[i], a, b);
      if (d > maxDistSq) {
        maxDistSq = d;
        index = i;
      }
    }
    if (maxDistSq > epsSq && index > start && index < end) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }

  const out: LatLngPoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

/** Compacts overly dense highway polylines (>1,800 chars) while preserving road curves. */
export function compactEncodedPolyline(encoded: string, totalDistanceKm: number): string {
  const pts = decodePolyline(encoded);
  if (pts.length <= 250) return encoded;
  // ~45m for <120km corridors, ~75m for long hill routes up to 500km
  const epsilonDeg = totalDistanceKm > 200 ? 0.0007 : totalDistanceKm > 80 ? 0.0005 : 0.0003;
  const simplified = simplifyPolylinePoints(pts, epsilonDeg);
  return simplified.length >= 2 ? encodePolyline(simplified) : encoded;
}

function parseGoogleDurationSeconds(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const m = raw.trim().match(/^(\d+(?:\.\d+)?)s$/i);
    if (m) return Number(m[1]);
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function buildLegs(rawLegs: Array<{ distanceMeters: number; durationSeconds: number }>): {
  legs: RoadRouteLeg[];
  totalDistanceKm: number;
  totalDurationMins: number;
} {
  let cumKm = 0;
  let cumMins = 0;
  const legs: RoadRouteLeg[] = rawLegs.map((l) => {
    const dKm = Math.round((Math.max(0, l.distanceMeters) / 1000) * 100) / 100;
    const dMin = Math.max(0, Math.round(Math.max(0, l.durationSeconds) / 60));
    cumKm = Math.round((cumKm + dKm) * 100) / 100;
    cumMins = cumMins + dMin;
    return {
      distanceKm: dKm,
      durationMins: dMin,
      cumulativeDistanceKm: Math.round(cumKm * 10) / 10,
      cumulativeDurationMins: cumMins,
    };
  });
  return {
    legs,
    totalDistanceKm: Math.round(cumKm * 100) / 100,
    totalDurationMins: Math.max(10, Math.round(cumMins / 5) * 5),
  };
}

export function getGoogleMapsServerKey(): string {
  return (
    process.env.GOOGLE_MAPS_SERVER_API_KEY ||
    process.env.GOOGLE_MAPS_SERVER_KEY ||
    process.env.GOOGLE_MAPS_PLATFORM_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
}

export async function computeRoadRoute(
  origin: LatLngPoint,
  destination: LatLngPoint,
  waypoints: LatLngPoint[] = []
): Promise<RoadRouteResult> {
  const apiKey = getGoogleMapsServerKey();

  // Priority 1: Google Routes API v2 (traffic-unaware, real highway geometry)
  if (apiKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9000);
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask':
            'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.duration',
        },
        body: JSON.stringify({
          origin: {
            location: { latLng: { latitude: origin.lat, longitude: origin.lng } },
          },
          destination: {
            location: { latLng: { latitude: destination.lat, longitude: destination.lng } },
          },
          intermediates: waypoints.slice(0, 20).map((wp) => ({
            location: { latLng: { latitude: wp.lat, longitude: wp.lng } },
          })),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_UNAWARE',
          polylineQuality: 'OVERVIEW',
        }),
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timeout);

      if (res.ok) {
        const data = (await res.json()) as {
          routes?: Array<{
            distanceMeters?: number;
            duration?: string;
            polyline?: { encodedPolyline?: string };
            legs?: Array<{ distanceMeters?: number; duration?: string }>;
          }>;
        };
        const route = data.routes?.[0];
        const rawPoly = route?.polyline?.encodedPolyline || '';
        if (rawPoly && Array.isArray(route?.legs) && route.legs.length > 0) {
          const { legs, totalDistanceKm, totalDurationMins } = buildLegs(
            route.legs.map((l) => ({
              distanceMeters: Number(l.distanceMeters) || 0,
              durationSeconds: parseGoogleDurationSeconds(l.duration),
            }))
          );
          const routeKm =
            route.distanceMeters && route.distanceMeters > 0
              ? Math.round((route.distanceMeters / 1000) * 100) / 100
              : totalDistanceKm;
          const routeSecs = parseGoogleDurationSeconds(route.duration);
          const routeMins =
            routeSecs > 0 ? Math.max(10, Math.round(routeSecs / 60 / 5) * 5) : totalDurationMins;
          const compactPoly = compactEncodedPolyline(rawPoly, routeKm);
          return {
            ok: true,
            provider: 'google_routes_v2',
            polyline: compactPoly,
            totalDistanceKm: routeKm,
            totalDurationMins: routeMins,
            isRealRoad: true,
            legs,
          };
        }
      }
    } catch {
      // Fall through to Directions REST / OSRM
    }

    // Priority 1b: Google Directions REST API (if Routes v2 unavailable on a key)
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const wpParam =
        waypoints.length > 0
          ? `&waypoints=${encodeURIComponent(waypoints.map((w) => `${w.lat},${w.lng}`).join('|'))}`
          : '';
      const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}${wpParam}&mode=driving&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as {
          status?: string;
          routes?: Array<{
            overview_polyline?: { points?: string };
            legs?: Array<{
              distance?: { value?: number };
              duration?: { value?: number };
            }>;
          }>;
        };
        const route = data.status === 'OK' ? data.routes?.[0] : undefined;
        const rawPoly = route?.overview_polyline?.points || '';
        if (rawPoly && Array.isArray(route?.legs) && route.legs.length > 0) {
          const { legs, totalDistanceKm, totalDurationMins } = buildLegs(
            route.legs.map((l) => ({
              distanceMeters: Number(l.distance?.value) || 0,
              durationSeconds: Number(l.duration?.value) || 0,
            }))
          );
          const compactPoly = compactEncodedPolyline(rawPoly, totalDistanceKm);
          return {
            ok: true,
            provider: 'google_directions',
            polyline: compactPoly,
            totalDistanceKm,
            totalDurationMins,
            isRealRoad: true,
            legs,
          };
        }
      }
    } catch {
      // Fall through to free real-road OSRM
    }
  }

  // Priority 2: Free real-road OSRM driving route fallback (follows NH-2 / NH-102B / NH-6!)
  try {
    const ordered = [origin, ...waypoints.slice(0, 20), destination];
    const coords = ordered.map((p) => `${p.lng},${p.lat}`).join(';');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=polyline&steps=false`,
      {
        headers: { 'User-Agent': 'DD-oodle-RouteBuilder/1.0' },
        signal: controller.signal,
        cache: 'no-store',
      }
    );
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: string;
          legs?: Array<{ distance?: number; duration?: number }>;
        }>;
      };
      const route = data.code === 'Ok' ? data.routes?.[0] : undefined;
      const rawPoly = route?.geometry || '';
      if (rawPoly && Array.isArray(route?.legs) && route.legs.length > 0) {
        const { legs, totalDistanceKm, totalDurationMins } = buildLegs(
          route.legs.map((l) => ({
            distanceMeters: Number(l.distance) || 0,
            durationSeconds: Number(l.duration) || 0,
          }))
        );
        const compactPoly = compactEncodedPolyline(rawPoly, totalDistanceKm);
        return {
          ok: true,
          provider: 'osrm',
          polyline: compactPoly,
          totalDistanceKm,
          totalDurationMins,
          isRealRoad: true,
          legs,
        };
      }
    }
  } catch {
    // Fall through to offline estimate with explicit isRealRoad=false warning
  }

  // Last resort: offline straight-line estimate (explicitly flagged isRealRoad: false)
  const ordered = [origin, ...waypoints, destination];
  const rawLegs: Array<{ distanceMeters: number; durationSeconds: number }> = [];
  for (let i = 1; i < ordered.length; i += 1) {
    const km = haversineKm(ordered[i - 1], ordered[i]) * 1.32;
    const mins = Math.max(10, (km / 32) * 60);
    rawLegs.push({ distanceMeters: km * 1000, durationSeconds: mins * 60 });
  }
  const { legs, totalDistanceKm, totalDurationMins } = buildLegs(rawLegs);
  return {
    ok: false,
    provider: 'fallback',
    polyline: encodePolyline(ordered),
    totalDistanceKm,
    totalDurationMins,
    isRealRoad: false,
    legs,
    warning:
      'Road routing services are currently unreachable. Showing an approximate straight-line estimate — please retry when online.',
  };
}

/** Reverse-geocode a tapped map pin into a clean town/landmark label. */
export async function reverseGeocodeStopName(pt: LatLngPoint): Promise<string | null> {
  const apiKey = getGoogleMapsServerKey();
  if (apiKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${pt.lat},${pt.lng}&result_type=sublocality|locality|point_of_interest|administrative_area_level_3&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as {
          status?: string;
          results?: Array<{
            formatted_address?: string;
            address_components?: Array<{ long_name: string; types: string[] }>;
          }>;
        };
        const first = data.status === 'OK' ? data.results?.[0] : undefined;
        if (first?.address_components) {
          const preferred =
            first.address_components.find((c) => c.types.includes('point_of_interest')) ||
            first.address_components.find((c) => c.types.includes('sublocality_level_1')) ||
            first.address_components.find((c) => c.types.includes('sublocality')) ||
            first.address_components.find((c) => c.types.includes('locality')) ||
            first.address_components.find((c) => c.types.includes('administrative_area_level_3'));
          if (preferred?.long_name) return preferred.long_name.trim();
        }
        if (first?.formatted_address) {
          return first.formatted_address.split(',')[0].trim() || null;
        }
      }
    } catch {
      // Fall through to Nominatim
    }
  }

  // Free Nominatim fallback
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${pt.lat}&lon=${pt.lng}&zoom=14`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'DD-oodle-RouteBuilder/1.0' },
      signal: controller.signal,
      cache: 'no-store',
    });
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as {
        name?: string;
        address?: Record<string, string | undefined>;
      };
      const label =
        data.name ||
        data.address?.village ||
        data.address?.town ||
        data.address?.suburb ||
        data.address?.city ||
        data.address?.county;
      if (label && label.trim()) return label.trim();
    }
  } catch {
    // Ignore reverse geocode failure
  }
  return null;
}
