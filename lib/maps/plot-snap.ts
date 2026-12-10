import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import type { LatLngPoint } from '@/lib/types';

/**
 * v40r: Snap-to-Neighbor & overlap clipping helpers for the precision plot editor.
 * Pure Turf utilities — no Google Maps types — so they stay unit-testable and
 * tree-shake into the owner editor chunk only.
 */

export const PLOT_SNAP_TOLERANCE_M = 5;

export interface NeighborPlot {
  listingId: string;
  title: string;
  polygon: LatLngPoint[];
}

/** Accepts GeoJSON Polygon / Feature<Polygon> / LatLng[] and returns an open ring. */
export function parsePlotRing(raw: unknown): LatLngPoint[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .filter(
        (pt): pt is LatLngPoint =>
          Boolean(pt) &&
          typeof (pt as LatLngPoint).lat === 'number' &&
          typeof (pt as LatLngPoint).lng === 'number'
      )
      .map((pt) => ({ lat: pt.lat, lng: pt.lng }));
  }
  if (typeof raw !== 'object') return [];
  const obj = raw as { type?: string; geometry?: unknown; coordinates?: unknown };
  if (obj.type === 'Feature' && obj.geometry) return parsePlotRing(obj.geometry);
  if (!Array.isArray(obj.coordinates)) return [];
  const outer = (obj.coordinates as unknown[])[0];
  if (!Array.isArray(outer)) return [];
  const pts = outer
    .filter((pt): pt is number[] => Array.isArray(pt) && pt.length >= 2)
    .map((pt) => ({ lat: Number(pt[1]), lng: Number(pt[0]) }))
    .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lng));
  if (
    pts.length >= 4 &&
    pts[0].lat === pts[pts.length - 1].lat &&
    pts[0].lng === pts[pts.length - 1].lng
  ) {
    return pts.slice(0, -1);
  }
  return pts;
}

export function ringToPositions(ring: LatLngPoint[]): Position[] {
  const coords: Position[] = ring.map((p) => [p.lng, p.lat]);
  if (coords.length > 0) coords.push([...coords[0]]);
  return coords;
}

export function ringToTurfPolygon(ring: LatLngPoint[]): Feature<Polygon> | null {
  if (ring.length < 3) return null;
  try {
    return turf.polygon([ringToPositions(ring)]);
  } catch {
    return null;
  }
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Distance between two points in meters. */
export function distanceMeters(a: LatLngPoint, b: LatLngPoint): number {
  return turf.distance([a.lng, a.lat], [b.lng, b.lat], { units: 'meters' });
}

/**
 * Magnetically snaps a vertex to the nearest neighbour vertex (preferred) or
 * neighbour edge within `toleranceM`. Returns the original point when nothing is close.
 */
export function snapPointToNeighbors(
  pt: LatLngPoint,
  neighbors: NeighborPlot[],
  toleranceM: number = PLOT_SNAP_TOLERANCE_M
): { point: LatLngPoint; snapped: 'vertex' | 'edge' | null } {
  let best: { point: LatLngPoint; d: number; kind: 'vertex' | 'edge' } | null = null;
  for (const n of neighbors) {
    for (const v of n.polygon) {
      const d = distanceMeters(pt, v);
      if (d <= toleranceM && (!best || best.kind !== 'vertex' || d < best.d)) {
        best = { point: { lat: v.lat, lng: v.lng }, d, kind: 'vertex' };
      }
    }
  }
  if (best) return { point: best.point, snapped: 'vertex' };

  const target = turf.point([pt.lng, pt.lat]);
  for (const n of neighbors) {
    if (n.polygon.length < 2) continue;
    const line = turf.lineString(ringToPositions(n.polygon));
    const near = turf.nearestPointOnLine(line, target, { units: 'meters' });
    const d = Number(near.properties.dist ?? Infinity);
    if (d <= toleranceM && (!best || d < best.d)) {
      const [lng, lat] = near.geometry.coordinates;
      best = { point: { lat: round6(lat), lng: round6(lng) }, d, kind: 'edge' };
    }
  }
  return best ? { point: best.point, snapped: 'edge' } : { point: pt, snapped: null };
}

/**
 * Auto-clips accidental overlaps against adjacent plots with `turf.difference`.
 * Keeps the largest remaining ring; returns the input untouched if nothing
 * overlaps or the clip would destroy the plot.
 */
export function clipPolygonAgainstNeighbors(
  ring: LatLngPoint[],
  neighbors: NeighborPlot[]
): { polygon: LatLngPoint[]; clipped: boolean; clippedSqm: number } {
  let current = ringToTurfPolygon(ring);
  if (!current) return { polygon: ring, clipped: false, clippedSqm: 0 };
  const originalArea = turf.area(current);
  let clipped = false;

  for (const n of neighbors) {
    const other = ringToTurfPolygon(n.polygon);
    if (!other || !current) continue;
    let overlaps = false;
    try {
      overlaps = turf.booleanIntersects(current, other) && Boolean(turf.intersect(turf.featureCollection([current, other])));
    } catch {
      overlaps = false;
    }
    if (!overlaps) continue;
    let diff: Feature<Polygon | MultiPolygon> | null = null;
    try {
      diff = turf.difference(turf.featureCollection([current, other]));
    } catch {
      diff = null;
    }
    if (!diff) continue;
    const largest = largestPolygon(diff);
    if (!largest) continue;
    // Ignore sub-centimetre slivers produced by exactly shared (snapped) edges.
    if (originalArea - turf.area(largest) < 0.05) continue;
    current = largest;
    clipped = true;
  }

  if (!clipped || !current) return { polygon: ring, clipped: false, clippedSqm: 0 };
  const nextArea = turf.area(current);
  if (nextArea < originalArea * 0.2) {
    return { polygon: ring, clipped: false, clippedSqm: 0 };
  }
  const out = current.geometry.coordinates[0]
    .slice(0, -1)
    .map(([lng, lat]) => ({ lat: round6(lat), lng: round6(lng) }));
  return { polygon: out, clipped: true, clippedSqm: Math.max(0, originalArea - nextArea) };
}

function largestPolygon(f: Feature<Polygon | MultiPolygon>): Feature<Polygon> | null {
  if (f.geometry.type === 'Polygon') return f as Feature<Polygon>;
  let best: Feature<Polygon> | null = null;
  let bestArea = -1;
  for (const coords of f.geometry.coordinates) {
    const p = turf.polygon(coords);
    const a = turf.area(p);
    if (a > bestArea) {
      bestArea = a;
      best = p;
    }
  }
  return best;
}

/** Per-edge lengths (meters) with midpoints — used for map edge-dimension labels. */
export function polygonEdgeLengths(
  ring: LatLngPoint[]
): Array<{ midpoint: LatLngPoint; meters: number; index: number }> {
  if (ring.length < 2) return [];
  const out: Array<{ midpoint: LatLngPoint; meters: number; index: number }> = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (ring.length === 2 && i === 1) break;
    out.push({
      index: i,
      meters: distanceMeters(a, b),
      midpoint: { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 },
    });
  }
  return out;
}

export function formatEdgeLength(meters: number): string {
  const ft = meters * 3.28084;
  return `${Math.round(ft)} ft`;
}

/** Pole of inaccessibility (visual centre) — falls back to centroid on failure. */
export function polygonVisualCenter(ring: LatLngPoint[]): LatLngPoint | null {
  const poly = ringToTurfPolygon(ring);
  if (!poly) return ring[0] ?? null;
  try {
    // Grid search for the interior point furthest from the boundary (cheap polylabel).
    const bbox = turf.bbox(poly);
    const boundary = turf.polygonToLine(poly);
    let best: { pt: LatLngPoint; d: number } | null = null;
    const steps = 12;
    for (let i = 1; i < steps; i += 1) {
      for (let j = 1; j < steps; j += 1) {
        const lng = bbox[0] + ((bbox[2] - bbox[0]) * i) / steps;
        const lat = bbox[1] + ((bbox[3] - bbox[1]) * j) / steps;
        const p = turf.point([lng, lat]);
        if (!turf.booleanPointInPolygon(p, poly)) continue;
        const d = turf.pointToLineDistance(
          p,
          boundary as Feature<import('geojson').LineString>,
          { units: 'meters' }
        );
        if (!best || d > best.d) best = { pt: { lat, lng }, d };
      }
    }
    if (best) return best.pt;
    const c = turf.centroid(poly).geometry.coordinates;
    return { lat: c[1], lng: c[0] };
  } catch {
    return ring[0] ?? null;
  }
}
