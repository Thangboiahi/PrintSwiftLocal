// =============================================================================
// v43a: Seat Tiers, Route/Assignment Fare Resolution & Polyline Geometry Utils
// =============================================================================

export type SeatTier = 'standard' | 'front' | 'window' | 'sleeper' | 'vip';

export const SEAT_TIER_ORDER: ReadonlyArray<SeatTier> = [
  'standard',
  'front',
  'window',
  'sleeper',
  'vip',
];

export const SEAT_TIER_META: Record<
  SeatTier,
  {
    label: string;
    shortLabel: string;
    badgeClass: string;
    cellClass: string;
    dotClass: string;
    description: string;
  }
> = {
  standard: {
    label: 'Standard',
    shortLabel: 'Std',
    badgeClass:
      'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)]',
    cellClass:
      'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]',
    dotClass: 'bg-[var(--ps-text-muted)]',
    description: 'Regular cabin seat priced at the route base fare.',
  },
  front: {
    label: 'Front Row',
    shortLabel: 'Front',
    badgeClass:
      'border-[var(--ps-accent)]/50 bg-[var(--ps-accent)]/12 text-[var(--ps-text)]',
    cellClass:
      'border-[var(--ps-accent)]/60 bg-[var(--ps-accent)]/10 text-[var(--ps-text)] hover:border-[var(--ps-accent)]',
    dotClass: 'bg-[var(--ps-accent)]',
    description: 'Front cabin row with extra view and legroom.',
  },
  window: {
    label: 'Window',
    shortLabel: 'Win',
    badgeClass:
      'border-sky-500/45 bg-sky-500/10 text-sky-900 dark:text-sky-200',
    cellClass:
      'border-sky-500/45 bg-sky-500/10 text-[var(--ps-text)] hover:border-sky-500',
    dotClass: 'bg-sky-500',
    description: 'Scenic hill-route window seat.',
  },
  sleeper: {
    label: 'Sleeper',
    shortLabel: 'Slp',
    badgeClass:
      'border-indigo-500/45 bg-indigo-500/10 text-indigo-900 dark:text-indigo-200',
    cellClass:
      'border-indigo-500/45 bg-indigo-500/10 text-[var(--ps-text)] hover:border-indigo-500',
    dotClass: 'bg-indigo-500',
    description: 'Reclining berth or sleeper cabin seat.',
  },
  vip: {
    label: 'VIP',
    shortLabel: 'VIP',
    badgeClass:
      'border-amber-500/50 bg-amber-500/14 text-amber-900 dark:text-amber-200',
    cellClass:
      'border-amber-500/55 bg-amber-500/12 text-[var(--ps-text)] hover:border-amber-500',
    dotClass: 'bg-amber-500',
    description: 'Priority executive seat with maximum comfort.',
  },
};

export type TierFaresMap = Partial<Record<SeatTier, number>>;

export interface SeatMatrixCellLike {
  row: number;
  col: number;
  cell_type: 'seat' | 'pathway' | 'driver';
  seat_label: string;
  price_inr: number;
  tier?: SeatTier | null;
}

export function normalizeSeatTier(raw: unknown, rowIndex?: number): SeatTier {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().toLowerCase();
    if (
      cleaned === 'standard' ||
      cleaned === 'front' ||
      cleaned === 'window' ||
      cleaned === 'sleeper' ||
      cleaned === 'vip'
    ) {
      return cleaned;
    }
  }
  if (rowIndex === 0) return 'front';
  return 'standard';
}

export function getActiveTiersFromCells(
  cells: ReadonlyArray<Pick<SeatMatrixCellLike, 'cell_type' | 'tier' | 'row'>>
): SeatTier[] {
  const present = new Set<SeatTier>();
  for (const c of cells) {
    if (c.cell_type !== 'seat') continue;
    present.add(normalizeSeatTier(c.tier));
  }
  if (present.size === 0) return ['standard'];
  return SEAT_TIER_ORDER.filter((t) => present.has(t));
}

export type ResolvedFareSource =
  | 'seat_override'
  | 'assignment_tier'
  | 'route_tier'
  | 'base';

export interface ResolveFareContext {
  baseFareInr: number;
  fareOverrideInr?: number | null;
  routeTierFares?: Record<string, number | null | undefined> | null;
  assignmentTierFares?: Record<string, number | null | undefined> | null;
  seatPriceOverrides?: Record<string, number | null | undefined> | null;
}

function parsePositiveOrZero(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

/**
 * Matches SQL public._v43a_merge_vehicle_route_matrix priority:
 *   1. Per-seat override (assignment.seat_price_overrides_json[label])
 *   2. Assignment tier override (assignment.tier_fares_override_json[tier])
 *   3. Route tier fare (route.tier_fares_json[tier])
 *   4. Assignment base override / route base fare
 */
export function resolveSeatFare(
  cell: Pick<SeatMatrixCellLike, 'seat_label' | 'tier'>,
  ctx: ResolveFareContext
): { priceInr: number; tier: SeatTier; source: ResolvedFareSource } {
  const tier = normalizeSeatTier(cell.tier);
  const label = (cell.seat_label || '').trim();
  const baseFallback =
    parsePositiveOrZero(ctx.fareOverrideInr) ??
    parsePositiveOrZero(ctx.baseFareInr) ??
    0;

  if (label && ctx.seatPriceOverrides) {
    const ov = parsePositiveOrZero(ctx.seatPriceOverrides[label]);
    if (ov !== null) return { priceInr: ov, tier, source: 'seat_override' };
  }

  if (ctx.assignmentTierFares) {
    const ov = parsePositiveOrZero(ctx.assignmentTierFares[tier]);
    if (ov !== null) return { priceInr: ov, tier, source: 'assignment_tier' };
  }

  if (ctx.routeTierFares) {
    const rf = parsePositiveOrZero(ctx.routeTierFares[tier]);
    if (rf !== null) return { priceInr: rf, tier, source: 'route_tier' };
  }

  return { priceInr: baseFallback, tier, source: 'base' };
}

export function resolveVehicleRouteSeatMatrix<T extends SeatMatrixCellLike>(
  vehicleCells: ReadonlyArray<T> | null | undefined,
  routeCells: ReadonlyArray<T> | null | undefined,
  ctx: ResolveFareContext
): Array<T & { tier?: SeatTier | null; price_inr: number }> {
  const source =
    vehicleCells && vehicleCells.length > 0
      ? vehicleCells
      : routeCells && routeCells.length > 0
        ? routeCells
        : [];
  return source.map((cell) => {
    if (cell.cell_type !== 'seat') {
      return { ...cell, price_inr: 0 };
    }
    const resolved = resolveSeatFare(cell, ctx);
    return {
      ...cell,
      tier: resolved.tier,
      price_inr: resolved.priceInr,
    };
  });
}

export function summarizeSeatPriceRange(
  cells: ReadonlyArray<Pick<SeatMatrixCellLike, 'cell_type' | 'price_inr'>>,
  fallbackBaseFare = 0
): { min: number; max: number; seatCount: number } {
  const prices = cells
    .filter((c) => c.cell_type === 'seat')
    .map((c) => Math.max(0, Math.round(Number(c.price_inr) || 0)));
  if (prices.length === 0) {
    const base = Math.max(0, Math.round(Number(fallbackBaseFare) || 0));
    return { min: base, max: base, seatCount: 0 };
  }
  return {
    min: Math.min(...prices),
    max: Math.max(...prices),
    seatCount: prices.length,
  };
}

// -----------------------------------------------------------------------------
// Zero-dependency Google Encoded Polyline + Haversine Distance Utilities
// -----------------------------------------------------------------------------
export interface LatLngPoint {
  lat: number;
  lng: number;
}

export function decodePolyline(encoded: string | null | undefined): LatLngPoint[] {
  if (!encoded || typeof encoded !== 'string') return [];
  const points: LatLngPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const len = encoded.length;

  while (index < len) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (index >= len) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;
    do {
      if (index >= len) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function encodeSignedCoord(val: number): string {
  let num = Math.round(val * 1e5);
  num = num < 0 ? ~(num << 1) : num << 1;
  let out = '';
  while (num >= 0x20) {
    out += String.fromCharCode((0x20 | (num & 0x1f)) + 63);
    num >>= 5;
  }
  out += String.fromCharCode(num + 63);
  return out;
}

export function encodePolyline(points: ReadonlyArray<LatLngPoint>): string {
  let prevLat = 0;
  let prevLng = 0;
  let out = '';
  for (const p of points) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    out += encodeSignedCoord(p.lat - prevLat);
    out += encodeSignedCoord(p.lng - prevLng);
    prevLat = p.lat;
    prevLng = p.lng;
  }
  return out;
}

export function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

/** Hill-road ETA estimate (~32 km/h winding NH average with 1.32x curvature factor). */
export function estimateHillDriveMinsFromStraightLine(
  from: LatLngPoint,
  to: LatLngPoint
): { distanceKm: number; mins: number } {
  const straightKm = haversineKm(from, to);
  const roadKm = Math.round(straightKm * 1.32 * 10) / 10;
  const mins = Math.max(10, Math.round((roadKm / 32) * 60 / 5) * 5);
  return { distanceKm: roadKm, mins };
}
