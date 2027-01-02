// =============================================================================
// Sprint v43f: Shared Waypoint-to-Waypoint Segment Pricing & Corridor Matching
// Mirrors SQL public._v43f_resolve_segment_fare identically (zero drift).
// =============================================================================

import {
  normalizeBusRoutePoints,
  normalizeBusRouteWaypoints,
  resolveWaypointFareInr,
  type BusRouteRecord,
  type BusRouteWaypoint,
  type SeatMatrixCell,
  type WaypointFareMode,
} from '@/lib/bookings/bus-types';
import {
  resolveSeatFare,
  type ResolveFareContext,
  type SeatTier,
} from '@/lib/vehicles/seat-pricing';

export interface CanonicalRouteStop {
  index: number;
  name: string;
  locality: string | null;
  kind: 'origin' | 'waypoint' | 'destination';
  offsetMins: number;
  distanceKm: number | null;
  allowBoarding: boolean;
  allowDropping: boolean;
  isMajorEndpoint: boolean;
  fareMode?: WaypointFareMode;
  fareDeltaInr?: number | null;
  segmentFareFromOriginInr: number | null;
  lat: number | null;
  lng: number | null;
}

export type SegmentRouteLike = Pick<
  BusRouteRecord,
  'origin_city' | 'destination_city' | 'waypoints' | 'base_fare_inr'
> & {
  estimated_duration_mins?: number | null;
  route_distance_km?: number | null;
  min_segment_fare_inr?: number | null;
  stop_pair_fares_json?: Record<string, number> | null;
  allow_segment_seat_reuse?: boolean | null;
  boarding_points?: BusRouteRecord['boarding_points'];
  dropping_points?: BusRouteRecord['dropping_points'];
  corridor_stops?: string[];
  origin_lat?: number | null;
  origin_lng?: number | null;
  destination_lat?: number | null;
  destination_lng?: number | null;
  tier_fares_json?: Record<string, number | null | undefined> | null;
};

/**
 * Builds canonical ordered stops: [Origin (0), ...Waypoints (1..N), Destination (N+1)].
 */
export function buildCanonicalRouteStops(
  route: SegmentRouteLike | null | undefined,
  effectiveBaseFareOverride?: number | null
): CanonicalRouteStop[] {
  if (!route) return [];
  const effBase = Math.max(
    0,
    Math.round(Number(effectiveBaseFareOverride ?? route.base_fare_inr ?? 0) || 0)
  );
  const wps = normalizeBusRouteWaypoints(route.waypoints);
  const lastWpOffset = wps.length > 0 ? wps[wps.length - 1].offset_mins : 0;
  const totalDuration =
    route.estimated_duration_mins && Number(route.estimated_duration_mins) > lastWpOffset
      ? Math.round(Number(route.estimated_duration_mins))
      : lastWpOffset;
  const totalDist =
    route.route_distance_km != null && Number.isFinite(Number(route.route_distance_km)) && Number(route.route_distance_km) > 0
      ? Math.round(Number(route.route_distance_km) * 100) / 100
      : null;

  const stops: CanonicalRouteStop[] = [
    {
      index: 0,
      name: route.origin_city,
      locality: null,
      kind: 'origin',
      offsetMins: 0,
      distanceKm: 0,
      allowBoarding: true,
      allowDropping: false,
      isMajorEndpoint: true,
      fareMode: 'fixed',
      fareDeltaInr: null,
      segmentFareFromOriginInr: 0,
      lat: route.origin_lat ?? null,
      lng: route.origin_lng ?? null,
    },
  ];

  wps.forEach((wp: BusRouteWaypoint) => {
    stops.push({
      index: stops.length,
      name: wp.stop_name,
      locality: wp.locality ?? null,
      kind: 'waypoint',
      offsetMins: Math.max(0, Math.round(Number(wp.offset_mins) || 0)),
      distanceKm:
        wp.distance_km != null && Number.isFinite(Number(wp.distance_km)) && Number(wp.distance_km) >= 0
          ? Math.round(Number(wp.distance_km) * 10) / 10
          : null,
      allowBoarding: wp.boarding_allowed !== false,
      allowDropping: wp.dropping_allowed !== false,
      isMajorEndpoint: Boolean((wp as BusRouteWaypoint & { is_major_endpoint?: boolean }).is_major_endpoint),
      fareMode: wp.fare_mode,
      fareDeltaInr: wp.fare_delta_inr ?? null,
      segmentFareFromOriginInr: resolveWaypointFareInr(wp, effBase),
      lat: wp.lat ?? null,
      lng: wp.lng ?? null,
    });
  });

  stops.push({
    index: stops.length,
    name: route.destination_city,
    locality: null,
    kind: 'destination',
    offsetMins: totalDuration,
    distanceKm: totalDist,
    allowBoarding: false,
    allowDropping: true,
    isMajorEndpoint: true,
    fareMode: 'fixed',
    fareDeltaInr: null,
    segmentFareFromOriginInr: effBase,
    lat: route.destination_lat ?? null,
    lng: route.destination_lng ?? null,
  });

  return stops;
}

export type SegmentFareSource =
  | 'override'
  | 'full_route'
  | 'fare_diff'
  | 'distance_ratio'
  | 'stop_ratio';

function roundNearest10(val: number): number {
  return Math.round(val / 10) * 10;
}

/**
 * Matches SQL public._v43f_resolve_segment_fare(route_id, board_idx, drop_idx, effective_base_fare).
 */
export function resolveSegmentBaseFare(
  route: SegmentRouteLike | null | undefined,
  boardIdx: number,
  dropIdx: number,
  effectiveBaseFare?: number | null
): { fareInr: number; source: SegmentFareSource; isOverride: boolean } {
  const effBase = Math.max(
    0,
    Math.round(Number(effectiveBaseFare ?? route?.base_fare_inr ?? 0) || 0)
  );
  if (!route) return { fareInr: effBase, source: 'full_route', isOverride: false };
  const stops = buildCanonicalRouteStops(route, effBase);
  const lastIdx = stops.length - 1;
  if (lastIdx <= 0 || boardIdx < 0 || dropIdx <= boardIdx || dropIdx > lastIdx) {
    return { fareInr: effBase, source: 'full_route', isOverride: false };
  }

  const minFare = Math.max(
    0,
    Math.round(Number(route.min_segment_fare_inr ?? 100) || 0)
  );

  // Priority 1: Explicit stop-pair override
  const pairKey = `${boardIdx}:${dropIdx}`;
  const overrides = route.stop_pair_fares_json;
  if (overrides && typeof overrides === 'object' && pairKey in overrides) {
    const rawOv = overrides[pairKey];
    if (rawOv !== null && rawOv !== undefined && String(rawOv).trim() !== '') {
      const ov = Number(rawOv);
      if (Number.isFinite(ov) && ov >= 0) {
        return { fareInr: Math.round(ov), source: 'override', isOverride: true };
      }
    }
  }

  // Priority 2: Full corridor returns effective base fare directly
  if (boardIdx === 0 && dropIdx === lastIdx) {
    return { fareInr: effBase, source: 'full_route', isOverride: false };
  }

  const bStop = stops[boardIdx];
  const dStop = stops[dropIdx];

  // Priority 3a: Difference between resolved fare_from_origin values
  const bFare = boardIdx === 0 ? 0 : bStop.segmentFareFromOriginInr;
  const dFare = dropIdx === lastIdx ? effBase : dStop.segmentFareFromOriginInr;
  if (bFare !== null && dFare !== null) {
    const diff = dFare - bFare;
    if (diff > 0 && (boardIdx === 0 || bFare > 0)) {
      return {
        fareInr: Math.max(minFare, roundNearest10(diff)),
        source: 'fare_diff',
        isOverride: false,
      };
    }
  }

  // Priority 3b: Cumulative highway distance_km ratio
  const totalDist =
    route.route_distance_km != null && Number(route.route_distance_km) > 0
      ? Number(route.route_distance_km)
      : stops[lastIdx].distanceKm;
  if (
    totalDist != null &&
    totalDist > 0 &&
    bStop.distanceKm != null &&
    dStop.distanceKm != null &&
    dStop.distanceKm > bStop.distanceKm
  ) {
    const ratio = ((dStop.distanceKm - bStop.distanceKm) / totalDist) * effBase;
    return {
      fareInr: Math.max(minFare, roundNearest10(ratio)),
      source: 'distance_ratio',
      isOverride: false,
    };
  }

  // Priority 3c: Stop-index proportional fallback
  const stopRatio = ((dropIdx - boardIdx) / Math.max(1, lastIdx)) * effBase;
  return {
    fareInr: Math.max(minFare, roundNearest10(stopRatio)),
    source: 'stop_ratio',
    isOverride: false,
  };
}

/**
 * Resolves a single seat cell's fare for a chosen segment (boardIdx -> dropIdx),
 * preserving Front / Window / Sleeper / VIP seat tier premiums cleanly.
 */
export function resolveSeatFareForSegment(
  seatCell: Pick<SeatMatrixCell, 'seat_label' | 'tier' | 'price_inr'>,
  route: SegmentRouteLike | null | undefined,
  assignment: Pick<ResolveFareContext, 'fareOverrideInr' | 'assignmentTierFares' | 'seatPriceOverrides'> | null | undefined,
  boardIdx: number,
  dropIdx: number,
  effectiveBaseFare?: number | null
): { priceInr: number; segmentBaseFareInr: number; tierDeltaInr: number; tier: SeatTier } {
  const effBase = Math.max(
    0,
    Math.round(Number(effectiveBaseFare ?? assignment?.fareOverrideInr ?? route?.base_fare_inr ?? 0) || 0)
  );
  const stops = buildCanonicalRouteStops(route, effBase);
  const lastIdx = stops.length - 1;
  const isFullRoute = boardIdx === 0 && (dropIdx === lastIdx || lastIdx <= 0);
  const seg = resolveSegmentBaseFare(route, boardIdx, dropIdx, effBase);

  const cellResolved = resolveSeatFare(seatCell, {
    baseFareInr: effBase,
    fareOverrideInr: assignment?.fareOverrideInr,
    routeTierFares: route?.tier_fares_json ?? null,
    assignmentTierFares: assignment?.assignmentTierFares ?? null,
    seatPriceOverrides: assignment?.seatPriceOverrides ?? null,
  });

  const rawCellPrice =
    Number.isFinite(Number(seatCell.price_inr)) && Number(seatCell.price_inr) >= 0
      ? Math.round(Number(seatCell.price_inr))
      : cellResolved.priceInr;

  if (isFullRoute && seg.fareInr === effBase) {
    return {
      priceInr: rawCellPrice,
      segmentBaseFareInr: seg.fareInr,
      tierDeltaInr: Math.max(0, rawCellPrice - effBase),
      tier: cellResolved.tier,
    };
  }

  const routeStandardTier =
    route?.tier_fares_json && Number(route.tier_fares_json.standard) > 0
      ? Math.round(Number(route.tier_fares_json.standard))
      : effBase;
  const tierDelta = Math.max(0, rawCellPrice - routeStandardTier);
  return {
    priceInr: Math.round(seg.fareInr + tierDelta),
    segmentBaseFareInr: seg.fareInr,
    tierDeltaInr: tierDelta,
    tier: cellResolved.tier,
  };
}

function stopTextMatches(text: string, queryNorm: string): boolean {
  if (!queryNorm) return true;
  const s = text.trim().toLowerCase();
  if (!s) return false;
  return s === queryNorm || s.includes(queryNorm) || queryNorm.includes(s);
}

/**
 * Checks ALL valid ordered (boardIdx < dropIdx) stop pairs on a route and returns
 * the best matching pair (plus ETA & segment fare) for multi-endpoint searches.
 */
export function matchRouteCorridorSegment(
  route: SegmentRouteLike | null | undefined,
  originQuery: string,
  destQuery: string,
  effectiveBaseFare?: number | null
): {
  matched: boolean;
  boardIdx: number;
  dropIdx: number;
  boardName: string;
  dropName: string;
  segmentFareInr: number;
  segmentDurationMins: number;
  isSegment: boolean;
} | null {
  if (!route) return null;
  const stops = buildCanonicalRouteStops(route, effectiveBaseFare);
  if (stops.length < 2) return null;
  const lastIdx = stops.length - 1;
  const oq = originQuery.trim().toLowerCase();
  const dq = destQuery.trim().toLowerCase();
  const oAny = !oq || oq === 'all';
  const dAny = !dq || dq === 'all';

  if (oAny && dAny) {
    const seg = resolveSegmentBaseFare(route, 0, lastIdx, effectiveBaseFare);
    return {
      matched: true,
      boardIdx: 0,
      dropIdx: lastIdx,
      boardName: stops[0].name,
      dropName: stops[lastIdx].name,
      segmentFareInr: seg.fareInr,
      segmentDurationMins: Math.max(0, stops[lastIdx].offsetMins - stops[0].offsetMins),
      isSegment: false,
    };
  }

  for (let i = 0; i < stops.length - 1; i += 1) {
    const b = stops[i];
    if (!b.allowBoarding) continue;
    const bText = `${b.name} ${b.locality || ''}`.trim();
    if (!oAny && !stopTextMatches(bText, oq)) continue;
    for (let j = i + 1; j < stops.length; j += 1) {
      const d = stops[j];
      if (!d.allowDropping) continue;
      const dText = `${d.name} ${d.locality || ''}`.trim();
      if (!dAny && !stopTextMatches(dText, dq)) continue;
      const seg = resolveSegmentBaseFare(route, i, j, effectiveBaseFare);
      return {
        matched: true,
        boardIdx: i,
        dropIdx: j,
        boardName: b.name,
        dropName: d.name,
        segmentFareInr: seg.fareInr,
        segmentDurationMins: Math.max(0, d.offsetMins - b.offsetMins),
        isSegment: !(i === 0 && j === lastIdx),
      };
    }
  }

  // Fallback against boarding/dropping extras on full corridor
  const bExtras = normalizeBusRoutePoints(route.boarding_points).map((p) => p.name);
  const dExtras = normalizeBusRoutePoints(route.dropping_points).map((p) => p.name);
  const hitB = oAny || bExtras.some((n) => stopTextMatches(n, oq)) || stopTextMatches(route.origin_city, oq);
  const hitD = dAny || dExtras.some((n) => stopTextMatches(n, dq)) || stopTextMatches(route.destination_city, dq);
  if (hitB && hitD) {
    const seg = resolveSegmentBaseFare(route, 0, lastIdx, effectiveBaseFare);
    return {
      matched: true,
      boardIdx: 0,
      dropIdx: lastIdx,
      boardName: stops[0].name,
      dropName: stops[lastIdx].name,
      segmentFareInr: seg.fareInr,
      segmentDurationMins: Math.max(0, stops[lastIdx].offsetMins - stops[0].offsetMins),
      isSegment: false,
    };
  }

  return null;
}

export function routeMatchesCorridorQuery(
  route: SegmentRouteLike | null | undefined,
  originQuery: string,
  destQuery: string
): boolean {
  return Boolean(matchRouteCorridorSegment(route, originQuery, destQuery));
}
