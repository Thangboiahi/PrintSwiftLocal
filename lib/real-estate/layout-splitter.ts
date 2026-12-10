import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { SQFT_PER_SANGAM } from '@/lib/real-estate/helpers';
import type { LatLngPoint } from '@/lib/types';

/**
 * v40s: Master Layout / Consecutive Plot Splitter.
 *
 * Splits one outer Patta boundary into a Rows × Columns grid of consecutive plots,
 * optionally carving internal access lanes between rows/columns and rotating the
 * grid to the street angle. Every grid line is computed once and shared by both
 * neighbouring cells, then rounded to 6 decimals, so adjacent plots are snapped
 * (identical shared vertices, no slivers / overlaps) before clipping to the outer
 * boundary.
 *
 * Pure Turf + math — no Google Maps types — so it stays unit-testable and only
 * ships in the owner splitter chunk.
 */

export const SPLITTER_MIN_ROWS = 1;
export const SPLITTER_MAX_ROWS = 3;
export const SPLITTER_MIN_COLS = 2;
export const SPLITTER_MAX_COLS = 10;
export const SPLITTER_MAX_LANE_FT = 40;
export const SQFT_PER_SQM = 10.7639104;
/** Same canonical Manipur Sangam factor as `lib/real-estate/helpers.ts` (`27,225 sq.ft`). */
export const SQFT_PER_SANGAM_LAYOUT = SQFT_PER_SANGAM;
const FT_PER_M = 3.28084;
const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LNG_EQ = 111320;

export interface SplitterGridOptions {
  rows: number;
  cols: number;
  /** Internal access lane width between rows/columns, in feet (0 = none). */
  laneWidthFt: number;
  /** Grid rotation in degrees, −90…+90 (aligns plots with the street). */
  rotationDeg: number;
  /** Cell keys (`r-c`) the owner toggled to Skip (irregular hill tracts). */
  skippedCells?: ReadonlySet<string> | string[];
}

export interface SplitCell {
  key: string;
  row: number;
  col: number;
  included: boolean;
  /** Consecutive plot number (1-based) among included cells; null when skipped / empty. */
  plotNumber: number | null;
  ring: LatLngPoint[];
  center: LatLngPoint;
  areaSqm: number;
  areaSqft: number;
  areaSangam: number;
  frontageFt: number;
  /** Cell sits on the outer left/right edge of its row (suggested corner plot). */
  isEdgeCell: boolean;
  /** Cell lost >60% of its nominal grid area to the outer boundary clip. */
  isIrregular: boolean;
}

export interface SplitResult {
  cells: SplitCell[];
  includedCount: number;
  totalAreaSqft: number;
  outerAreaSqft: number;
  laneAreaSqft: number;
}

export function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function cellKey(row: number, col: number): string {
  return `${row}-${col}`;
}

/** Local equirectangular frame (meters) around an origin — accurate at plot scale. */
function makeFrame(origin: LatLngPoint, rotationDeg: number) {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const mPerDegLng = M_PER_DEG_LNG_EQ * cosLat;
  const theta = (rotationDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  return {
    /** lat/lng → rotated local (u along street, v across) */
    toLocal(p: LatLngPoint): { u: number; v: number } {
      const x = (p.lng - origin.lng) * mPerDegLng;
      const y = (p.lat - origin.lat) * M_PER_DEG_LAT;
      return { u: x * cosT + y * sinT, v: -x * sinT + y * cosT };
    },
    toLatLng(u: number, v: number): LatLngPoint {
      const x = u * cosT - v * sinT;
      const y = u * sinT + v * cosT;
      return {
        lat: round6(origin.lat + y / M_PER_DEG_LAT),
        lng: round6(origin.lng + x / mPerDegLng),
      };
    },
  };
}

function openRing(ring: LatLngPoint[]): LatLngPoint[] {
  if (ring.length > 1) {
    const a = ring[0];
    const b = ring[ring.length - 1];
    if (Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lng - b.lng) < 1e-9) return ring.slice(0, -1);
  }
  return ring;
}

function toTurfPolygon(ring: LatLngPoint[]): Feature<Polygon> | null {
  const open = openRing(ring);
  if (open.length < 3) return null;
  const coords = open.map((p) => [p.lng, p.lat]);
  coords.push([...coords[0]]);
  try {
    return turf.polygon([coords]);
  } catch {
    return null;
  }
}

function largestRing(feat: Feature<Polygon | MultiPolygon> | null): LatLngPoint[] {
  if (!feat) return [];
  const g = feat.geometry;
  let best: number[][] = [];
  let bestArea = -1;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const poly of polys) {
    const outer = poly[0];
    if (!outer || outer.length < 4) continue;
    const a = turf.area(turf.polygon([outer]));
    if (a > bestArea) {
      bestArea = a;
      best = outer;
    }
  }
  const ring = best.map(([lng, lat]) => ({ lat: round6(lat), lng: round6(lng) }));
  return openRing(ring);
}

/** Total area of the outer boundary in sq.ft. */
export function ringAreaSqft(ring: LatLngPoint[]): number {
  const poly = toTurfPolygon(ring);
  return poly ? Math.round(turf.area(poly) * SQFT_PER_SQM) : 0;
}

export function sqftToSangam(sqft: number): number {
  return Number((sqft / SQFT_PER_SANGAM_LAYOUT).toFixed(2));
}

/**
 * Split an outer boundary into a rotated Rows × Columns grid of consecutive plots.
 * Plot numbers run row-major (left→right, near row first) over included cells only.
 */
export function splitLayoutIntoPlots(outerRing: LatLngPoint[], opts: SplitterGridOptions): SplitResult {
  const rows = clampInt(opts.rows, SPLITTER_MIN_ROWS, SPLITTER_MAX_ROWS);
  const cols = clampInt(opts.cols, SPLITTER_MIN_COLS, SPLITTER_MAX_COLS);
  const rotation = Math.max(-90, Math.min(90, Number(opts.rotationDeg) || 0));
  const laneM = Math.max(0, Math.min(SPLITTER_MAX_LANE_FT, Number(opts.laneWidthFt) || 0)) / FT_PER_M;
  const skipped =
    opts.skippedCells instanceof Set ? opts.skippedCells : new Set(opts.skippedCells ?? []);

  const outer = toTurfPolygon(outerRing);
  const empty: SplitResult = { cells: [], includedCount: 0, totalAreaSqft: 0, outerAreaSqft: 0, laneAreaSqft: 0 };
  if (!outer) return empty;
  const outerAreaSqft = Math.round(turf.area(outer) * SQFT_PER_SQM);

  const [cLng, cLat] = turf.centroid(outer).geometry.coordinates;
  const frame = makeFrame({ lat: cLat, lng: cLng }, rotation);
  const local = openRing(outerRing).map((p) => frame.toLocal(p));
  const minU = Math.min(...local.map((p) => p.u));
  const maxU = Math.max(...local.map((p) => p.u));
  const minV = Math.min(...local.map((p) => p.v));
  const maxV = Math.max(...local.map((p) => p.v));
  const spanU = maxU - minU;
  const spanV = maxV - minV;
  if (spanU <= 0 || spanV <= 0) return { ...empty, outerAreaSqft };

  // Lanes may not consume more than 40% of either span.
  const laneU = Math.min(laneM, (spanU * 0.4) / Math.max(1, cols - 1));
  const laneV = Math.min(laneM, (spanV * 0.4) / Math.max(1, rows - 1));
  const cellW = (spanU - laneU * (cols - 1)) / cols;
  const cellH = (spanV - laneV * (rows - 1)) / rows;

  // Shared grid lines (computed once → adjacent cells share exact coordinates).
  const uStart: number[] = [];
  const uEnd: number[] = [];
  for (let c = 0; c < cols; c += 1) {
    uStart.push(minU + c * (cellW + laneU));
    uEnd.push(c === cols - 1 ? maxU : minU + c * (cellW + laneU) + cellW);
  }
  if (laneU === 0) for (let c = 1; c < cols; c += 1) uStart[c] = uEnd[c - 1];
  // Row 0 = the street-facing row (top of the rotated frame).
  const vTop: number[] = [];
  const vBottom: number[] = [];
  for (let r = 0; r < rows; r += 1) {
    vTop.push(r === 0 ? maxV : maxV - r * (cellH + laneV));
    vBottom.push(r === rows - 1 ? minV : maxV - r * (cellH + laneV) - cellH);
  }
  if (laneV === 0) for (let r = 1; r < rows; r += 1) vTop[r] = vBottom[r - 1];

  const nominalCellSqm = cellW * cellH;
  const cells: SplitCell[] = [];
  let plotNo = 0;
  let totalSqft = 0;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const key = cellKey(r, c);
      const corners = [
        frame.toLatLng(uStart[c], vTop[r]),
        frame.toLatLng(uEnd[c], vTop[r]),
        frame.toLatLng(uEnd[c], vBottom[r]),
        frame.toLatLng(uStart[c], vBottom[r]),
      ];
      const rect = toTurfPolygon(corners);
      let clipped: Feature<Polygon | MultiPolygon> | null = null;
      if (rect) {
        try {
          clipped = turf.intersect(turf.featureCollection([rect, outer])) as Feature<Polygon | MultiPolygon> | null;
        } catch {
          clipped = null;
        }
      }
      const ring = largestRing(clipped);
      const poly = toTurfPolygon(ring);
      const areaSqm = poly ? turf.area(poly) : 0;
      const areaSqft = Math.round(areaSqm * SQFT_PER_SQM);
      const hasArea = areaSqft >= 50; // ignore slivers under ~5 m²
      const included = hasArea && !skipped.has(key);
      if (included) {
        plotNo += 1;
        totalSqft += areaSqft;
      }
      const ringLocal = ring.map((p) => frame.toLocal(p));
      const frontageM = ringLocal.length
        ? Math.max(...ringLocal.map((p) => p.u)) - Math.min(...ringLocal.map((p) => p.u))
        : 0;
      const centerPt = poly ? turf.centerOfMass(poly).geometry.coordinates : null;
      cells.push({
        key,
        row: r,
        col: c,
        included,
        plotNumber: included ? plotNo : null,
        ring,
        center: centerPt
          ? { lat: round6(centerPt[1]), lng: round6(centerPt[0]) }
          : frame.toLatLng((uStart[c] + uEnd[c]) / 2, (vTop[r] + vBottom[r]) / 2),
        areaSqm: Math.round(areaSqm * 100) / 100,
        areaSqft,
        areaSangam: sqftToSangam(areaSqft),
        frontageFt: Math.round(frontageM * FT_PER_M * 10) / 10,
        isEdgeCell: c === 0 || c === cols - 1,
        isIrregular: hasArea && nominalCellSqm > 0 && areaSqm < nominalCellSqm * 0.4,
      });
    }
  }

  const laneAreaSqft =
    laneU > 0 || laneV > 0
      ? Math.max(0, outerAreaSqft - cells.reduce((s, c) => s + (c.areaSqft >= 50 ? c.areaSqft : 0), 0))
      : 0;

  return { cells, includedCount: plotNo, totalAreaSqft: totalSqft, outerAreaSqft, laneAreaSqft };
}

/** Closed GeoJSON Polygon (lng/lat, 6 dp) for `boundary_geojson`. */
export function ringToGeoJsonPolygon(ring: LatLngPoint[]): { type: 'Polygon'; coordinates: number[][][] } {
  const open = openRing(ring);
  const coords = open.map((p) => [round6(p.lng), round6(p.lat)]);
  if (coords.length) coords.push([...coords[0]]);
  return { type: 'Polygon', coordinates: [coords] };
}

/** Convert rotation slider value to a short label ("+12°", "−5°", "0°"). */
export function formatRotation(deg: number): string {
  const d = Math.round(deg);
  if (d === 0) return '0°';
  return `${d > 0 ? '+' : '−'}${Math.abs(d)}°`;
}
