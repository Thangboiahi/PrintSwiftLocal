/**
 * v42h — Pure Zero-Dependency Polygon Visual-Center Utilities.
 *
 * Implements a fast Pole of Inaccessibility solver (coarse grid + iterative
 * subdivision maximizing signed interior distance) so even concave, L-shaped,
 * or irregular land parcels always produce a visual center strictly INSIDE
 * the polygon boundary.
 */

import type { LatLngPoint } from '@/lib/types';

function cleanRing(ring: LatLngPoint[] | null | undefined): LatLngPoint[] {
  if (!Array.isArray(ring) || ring.length < 3) return [];
  const valid = ring.filter(
    (p) => p && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng)
  );
  if (valid.length < 3) return [];
  const first = valid[0];
  const last = valid[valid.length - 1];
  if (
    valid.length > 3 &&
    Math.abs(first.lat - last.lat) < 1e-9 &&
    Math.abs(first.lng - last.lng) < 1e-9
  ) {
    return valid.slice(0, -1);
  }
  return valid;
}

/** Ray-casting point-in-polygon check (works for concave & arbitrary simple rings). */
export function isPointInPolygon(
  pt: LatLngPoint,
  ringInput: LatLngPoint[] | null | undefined
): boolean {
  const ring = cleanRing(ringInput);
  if (ring.length < 3) return false;
  let inside = false;
  const x = pt.lng;
  const y = pt.lat;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lng;
    const yi = ring[i].lat;
    const xj = ring[j].lng;
    const yj = ring[j].lat;
    const intersects =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-18) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  let x = ax;
  let y = ay;
  let dx = bx - x;
  let dy = by - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = bx;
      y = by;
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = px - x;
  dy = py - y;
  return dx * dx + dy * dy;
}

/**
 * Signed distance from `(px, py)` to polygon ring boundary in local scaled degrees
 * (positive strictly INSIDE, negative outside, zero on edge).
 */
function signedDistanceToRing(
  px: number,
  py: number,
  ring: Array<{ x: number; y: number }>
): number {
  let minDistSq = Infinity;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y || 1e-18) + a.x) {
      inside = !inside;
    }
    const dSq = pointToSegmentDistSq(px, py, a.x, a.y, b.x, b.y);
    if (dSq < minDistSq) minDistSq = dSq;
  }
  return (inside ? 1 : -1) * Math.sqrt(minDistSq);
}

/** Area-weighted shoelace centroid in local planar coords (fallback seed). */
function planarAreaCentroid(ring: Array<{ x: number; y: number }>): { x: number; y: number } {
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j];
    const b = ring[i];
    const f = a.x * b.y - b.x * a.y;
    twiceArea += f;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
  }
  if (Math.abs(twiceArea) < 1e-18) {
    const n = ring.length;
    return {
      x: ring.reduce((s, p) => s + p.x, 0) / n,
      y: ring.reduce((s, p) => s + p.y, 0) / n,
    };
  }
  return { x: cx / (3 * twiceArea), y: cy / (3 * twiceArea) };
}

/**
 * Computes the guaranteed-interior visual center (Pole of Inaccessibility)
 * of any simple polygon ring using coarse grid search + iterative subdivision.
 */
export function getPolygonVisualCenter(
  ringInput: LatLngPoint[] | null | undefined,
  fallback?: LatLngPoint | null
): LatLngPoint {
  const ring = cleanRing(ringInput);
  if (ring.length < 3) {
    return fallback ?? { lat: 0, lng: 0 };
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const pt of ring) {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lng < minLng) minLng = pt.lng;
    if (pt.lng > maxLng) maxLng = pt.lng;
  }

  const refLat = (minLat + maxLat) / 2;
  const cosLat = Math.max(0.1, Math.cos((refLat * Math.PI) / 180));

  const toXY = (pt: LatLngPoint) => ({
    x: (pt.lng - minLng) * cosLat,
    y: pt.lat - minLat,
  });
  const toLatLng = (x: number, y: number): LatLngPoint => ({
    lat: Number((minLat + y).toFixed(7)),
    lng: Number((minLng + x / cosLat).toFixed(7)),
  });

  const xyRing = ring.map(toXY);
  const width = (maxLng - minLng) * cosLat;
  const height = maxLat - minLat;
  const cellSize = Math.min(width, height);

  if (cellSize <= 1e-12) {
    return toLatLng(width / 2, height / 2);
  }

  const precision = Math.max(cellSize / 128, 1e-8);
  const sqrt2 = Math.SQRT2;

  type Cell = { x: number; y: number; h: number; d: number; max: number };
  const makeCell = (x: number, y: number, h: number): Cell => {
    const d = signedDistanceToRing(x, y, xyRing);
    return { x, y, h, d, max: d + h * sqrt2 };
  };

  // Seed with area centroid & bbox center
  const areaC = planarAreaCentroid(xyRing);
  let best = makeCell(areaC.x, areaC.y, 0);
  const bboxC = makeCell(width / 2, height / 2, 0);
  if (bboxC.d > best.d) best = bboxC;

  // Coarse grid (at least 8×8 over the parcel bbox)
  const h0 = Math.max(width, height) / 8;
  const queue: Cell[] = [];
  for (let x = 0; x <= width; x += h0) {
    for (let y = 0; y <= height; y += h0) {
      queue.push(makeCell(x + h0 / 2, y + h0 / 2, h0 / 2));
    }
  }

  let iterations = 0;
  while (queue.length > 0 && iterations < 1200) {
    iterations += 1;
    // Pop cell with highest upper bound `max`
    let maxIdx = 0;
    for (let i = 1; i < queue.length; i += 1) {
      if (queue[i].max > queue[maxIdx].max) maxIdx = i;
    }
    const cell = queue.splice(maxIdx, 1)[0];

    if (cell.d > best.d) {
      best = cell;
    }
    if (cell.max - best.d <= precision) continue;

    const h = cell.h / 2;
    queue.push(makeCell(cell.x - h, cell.y - h, h));
    queue.push(makeCell(cell.x + h, cell.y - h, h));
    queue.push(makeCell(cell.x - h, cell.y + h, h));
    queue.push(makeCell(cell.x + h, cell.y + h, h));
  }

  return toLatLng(best.x, best.y);
}

/**
 * Guarantees a pin lies inside `ringInput`; returns `pt` unchanged if already
 * strictly interior, otherwise returns `getPolygonVisualCenter(ringInput)`.
 */
export function ensurePinInsidePolygon(
  pt: LatLngPoint | null | undefined,
  ringInput: LatLngPoint[] | null | undefined
): LatLngPoint {
  const ring = cleanRing(ringInput);
  if (ring.length < 3) {
    return pt ?? { lat: 0, lng: 0 };
  }
  if (pt && isPointInPolygon(pt, ring)) {
    return pt;
  }
  return getPolygonVisualCenter(ring, pt);
}
