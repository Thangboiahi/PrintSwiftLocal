/**
 * v42c — Pure TypeScript Live Navigation & Geometry Utilities.
 * Zero external API calls; handles Haversine distance, bearing/heading,
 * off-route polyline projection, maneuver progression, ETA calculation,
 * angular interpolation (60fps rAF), voice turn guidance, and canonical
 * live-tracking URL builders.
 */

import type { LatLngPoint } from '@/lib/types';

export type NavigationTravelMode = 'DRIVING' | 'WALKING';

export type ManeuverKind =
  | 'depart'
  | 'straight'
  | 'turn_left'
  | 'turn_right'
  | 'slight_left'
  | 'slight_right'
  | 'sharp_left'
  | 'sharp_right'
  | 'u_turn'
  | 'roundabout'
  | 'arrive';

export interface NavigationStep {
  id: string;
  instruction: string;
  maneuver: ManeuverKind;
  distanceMeters: number;
  startLocation: LatLngPoint;
  endLocation: LatLngPoint;
  pathIndexStart: number;
  pathIndexEnd: number;
}

export interface ActiveNavigationSession {
  origin: LatLngPoint;
  destination: LatLngPoint;
  originLabel: string;
  destinationTitle: string;
  travelMode: NavigationTravelMode;
  path: LatLngPoint[];
  steps: NavigationStep[];
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  /** Optional Pick N Drop order ID when launched from Driver Desk */
  pndOrderId?: string | null;
  pndStage?: 'to_pickup' | 'to_dropoff' | 'returning' | null;
}

export type LiveTrackingEntityShort = 'pnd' | 'bus' | 'vehicle';
export type LiveTrackingEntityType =
  | 'pnd_delivery'
  | 'bus_schedule'
  | 'vehicle_booking'
  | 'driver_shift';

export const LIVE_NAV_CONSTANTS = {
  /** Advance to the next turn step when within 35 m of step endpoint */
  STEP_ADVANCE_RADIUS_M: 35,
  /** Declare arrival when within 30 m of final destination */
  ARRIVAL_RADIUS_M: 30,
  /** Trigger off-route reroute when farther than 60 m from active polyline */
  OFF_ROUTE_THRESHOLD_M: 60,
  /** Minimum cooldown between auto-reroutes (25 s) */
  REROUTE_COOLDOWN_MS: 25_000,
  /** Telemetry throttle: minimum interval when moving (5 s) */
  GPS_PING_MIN_INTERVAL_MS: 5_000,
  /** Telemetry throttle: minimum movement distance (15 m) */
  GPS_PING_MIN_MOVE_M: 15,
  /** Telemetry heartbeat interval when stationary (30 s) */
  GPS_PING_HEARTBEAT_MS: 30_000,
  /** Show patchy hill-network banner when last ping is older than 90 s */
  STALE_SIGNAL_SECONDS: 90,
} as const;

const EARTH_RADIUS_M = 6_371_000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineDistanceMeters(a: LatLngPoint, b: LatLngPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function haversineDistanceKm(a: LatLngPoint, b: LatLngPoint): number {
  return haversineDistanceMeters(a, b) / 1000;
}

/** Compass bearing from `a` to `b` in degrees [0, 360). */
export function computeBearingDegrees(a: LatLngPoint, b: LatLngPoint): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((toDeg(Math.atan2(y, x)) % 360) + 360) % 360;
}

export function normalizeHeading(deg: number | null | undefined): number {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

export function lerpNumber(from: number, to: number, t: number): number {
  return from + (to - from) * Math.max(0, Math.min(1, t));
}

/** Shortest-arc angular interpolation for smooth compass heading motion. */
export function lerpHeadingDegrees(
  fromDeg: number,
  toDeg: number,
  t: number
): number {
  const start = normalizeHeading(fromDeg);
  const end = normalizeHeading(toDeg);
  let delta = end - start;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return normalizeHeading(start + delta * Math.max(0, Math.min(1, t)));
}

export function lerpLatLng(
  from: LatLngPoint,
  to: LatLngPoint,
  t: number
): LatLngPoint {
  return {
    lat: lerpNumber(from.lat, to.lat, t),
    lng: lerpNumber(from.lng, to.lng, t),
  };
}

/**
 * Forward bearing (0–360°) along the nearest active route polyline segment
 * from `point` (falls back to bearing toward `destination`).
 */
export function computeRouteForwardBearing(
  point: LatLngPoint,
  path: LatLngPoint[],
  destination?: LatLngPoint | null
): number {
  if (path.length >= 2) {
    const proj = projectPointOntoPolyline(point, path);
    const segIdx = Math.min(proj.segmentIndex, path.length - 2);
    const a = path[segIdx];
    const b = path[segIdx + 1];
    if (haversineDistanceMeters(a, b) >= 1) {
      return computeBearingDegrees(a, b);
    }
    for (let i = segIdx + 1; i < path.length - 1; i += 1) {
      if (haversineDistanceMeters(path[i], path[i + 1]) >= 1) {
        return computeBearingDegrees(path[i], path[i + 1]);
      }
    }
  }
  if (destination && haversineDistanceMeters(point, destination) >= 1) {
    return computeBearingDegrees(point, destination);
  }
  return 0;
}

/**
 * Shifts a map center point ahead of `userPos` along `headingDeg` so the
 * user puck appears in the lower third (~66% down the viewport).
 */
export function computeOffsetForwardCenter(
  userPos: LatLngPoint,
  headingDeg: number,
  zoom: number,
  viewportHeightPx = 760,
  lookAheadFraction = 0.16
): LatLngPoint {
  const safeZoom = Math.max(4, Math.min(22, zoom));
  const metersPerPixel =
    (156_543.03392 * Math.cos(toRad(userPos.lat))) / Math.pow(2, safeZoom);
  const offsetMeters = Math.max(0, viewportHeightPx * lookAheadFraction) * metersPerPixel;
  const brng = toRad(normalizeHeading(headingDeg));
  const lat1 = toRad(userPos.lat);
  const lng1 = toRad(userPos.lng);
  const angDist = offsetMeters / EARTH_RADIUS_M;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angDist) +
      Math.cos(lat1) * Math.sin(angDist) * Math.cos(brng)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2)
    );
  return { lat: toDeg(lat2), lng: toDeg(lng2) };
}

/** Signed turn angle from segment (p0 -> p1) to (p1 -> p2) in [-180, 180]. */
function signedTurnAngle(a: LatLngPoint, b: LatLngPoint, c: LatLngPoint): number {
  const b1 = computeBearingDegrees(a, b);
  const b2 = computeBearingDegrees(b, c);
  let diff = b2 - b1;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return diff;
}

function classifyTurn(angleDeg: number): { maneuver: ManeuverKind; verb: string } {
  const abs = Math.abs(angleDeg);
  if (abs >= 145) return { maneuver: 'u_turn', verb: 'Make a U-turn' };
  if (abs >= 115) {
    return angleDeg > 0
      ? { maneuver: 'sharp_right', verb: 'Sharp right' }
      : { maneuver: 'sharp_left', verb: 'Sharp left' };
  }
  if (abs >= 42) {
    return angleDeg > 0
      ? { maneuver: 'turn_right', verb: 'Turn right' }
      : { maneuver: 'turn_left', verb: 'Turn left' };
  }
  if (abs >= 18) {
    return angleDeg > 0
      ? { maneuver: 'slight_right', verb: 'Keep right' }
      : { maneuver: 'slight_left', verb: 'Keep left' };
  }
  return { maneuver: 'straight', verb: 'Continue straight' };
}

/**
 * Generates clean human-readable turn-by-turn steps from any polyline path
 * (works identically for Google Routes API polylines and offline Lamka road fallback).
 */
export function buildStepsFromPath(
  path: LatLngPoint[],
  destinationTitle: string
): NavigationStep[] {
  if (path.length < 2) {
    const pt = path[0] || { lat: 24.3335, lng: 93.6978 };
    return [
      {
        id: 'step-arrive',
        instruction: `Arrive at ${destinationTitle}`,
        maneuver: 'arrive',
        distanceMeters: 0,
        startLocation: pt,
        endLocation: pt,
        pathIndexStart: 0,
        pathIndexEnd: 0,
      },
    ];
  }

  const steps: NavigationStep[] = [];
  let legStartIdx = 0;
  let legDist = 0;
  let currentManeuver: ManeuverKind = 'depart';
  let currentInstruction = `Head toward ${destinationTitle}`;

  for (let i = 1; i < path.length; i += 1) {
    const segDist = haversineDistanceMeters(path[i - 1], path[i]);
    legDist += segDist;

    if (i < path.length - 1) {
      const turnAngle = signedTurnAngle(path[i - 1], path[i], path[i + 1]);
      if (Math.abs(turnAngle) >= 22 && legDist >= 40) {
        steps.push({
          id: `step-${steps.length}`,
          instruction: currentInstruction,
          maneuver: currentManeuver,
          distanceMeters: Math.round(legDist),
          startLocation: path[legStartIdx],
          endLocation: path[i],
          pathIndexStart: legStartIdx,
          pathIndexEnd: i,
        });
        const nextTurn = classifyTurn(turnAngle);
        currentManeuver = nextTurn.maneuver;
        currentInstruction = `${nextTurn.verb} and continue`;
        legStartIdx = i;
        legDist = 0;
      }
    }
  }

  steps.push({
    id: `step-${steps.length}`,
    instruction:
      steps.length === 0
        ? `Continue toward ${destinationTitle}`
        : currentInstruction,
    maneuver: currentManeuver,
    distanceMeters: Math.max(0, Math.round(legDist)),
    startLocation: path[legStartIdx],
    endLocation: path[path.length - 1],
    pathIndexStart: legStartIdx,
    pathIndexEnd: path.length - 1,
  });

  steps.push({
    id: `step-arrive`,
    instruction: `Arrive at ${destinationTitle}`,
    maneuver: 'arrive',
    distanceMeters: 0,
    startLocation: path[path.length - 1],
    endLocation: path[path.length - 1],
    pathIndexStart: path.length - 1,
    pathIndexEnd: path.length - 1,
  });

  return steps;
}

/**
 * Closest point distance (in meters) from `point` to segment `a -> b`
 * using local equirectangular projection (accurate within <0.2% over city corridors).
 */
function pointToSegmentProjection(
  point: LatLngPoint,
  a: LatLngPoint,
  b: LatLngPoint
): { distanceMeters: number; t: number; projected: LatLngPoint } {
  const refLat = toRad((a.lat + b.lat) / 2);
  const cosLat = Math.cos(refLat);
  const mPerDegLat = 111_132;
  const mPerDegLng = 111_320 * cosLat;

  const ax = (a.lng - point.lng) * mPerDegLng;
  const ay = (a.lat - point.lat) * mPerDegLat;
  const bx = (b.lng - point.lng) * mPerDegLng;
  const by = (b.lat - point.lat) * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;

  const px = ax + dx * t;
  const py = ay + dy * t;
  return {
    distanceMeters: Math.hypot(px, py),
    t,
    projected: {
      lat: a.lat + (b.lat - a.lat) * t,
      lng: a.lng + (b.lng - a.lng) * t,
    },
  };
}

export interface PolylineProjection {
  distanceMeters: number;
  segmentIndex: number;
  projected: LatLngPoint;
  remainingMeters: number;
}

export function projectPointOntoPolyline(
  point: LatLngPoint,
  path: LatLngPoint[]
): PolylineProjection {
  if (path.length === 0) {
    return { distanceMeters: 0, segmentIndex: 0, projected: point, remainingMeters: 0 };
  }
  if (path.length === 1) {
    const d = haversineDistanceMeters(point, path[0]);
    return { distanceMeters: d, segmentIndex: 0, projected: path[0], remainingMeters: d };
  }

  let bestDist = Infinity;
  let bestSeg = 0;
  let bestProj: LatLngPoint = path[0];

  for (let i = 0; i < path.length - 1; i += 1) {
    const proj = pointToSegmentProjection(point, path[i], path[i + 1]);
    if (proj.distanceMeters < bestDist) {
      bestDist = proj.distanceMeters;
      bestSeg = i;
      bestProj = proj.projected;
    }
  }

  let remaining = haversineDistanceMeters(bestProj, path[bestSeg + 1]);
  for (let i = bestSeg + 1; i < path.length - 1; i += 1) {
    remaining += haversineDistanceMeters(path[i], path[i + 1]);
  }

  return {
    distanceMeters: bestDist,
    segmentIndex: bestSeg,
    projected: bestProj,
    remainingMeters: remaining,
  };
}

export function estimateEtaSeconds(
  remainingMeters: number,
  travelMode: NavigationTravelMode,
  liveSpeedKmh?: number | null
): number {
  const safeDist = Math.max(0, remainingMeters);
  if (safeDist <= LIVE_NAV_CONSTANTS.ARRIVAL_RADIUS_M) return 0;

  let speedMps: number;
  if (travelMode === 'WALKING') {
    speedMps =
      typeof liveSpeedKmh === 'number' && liveSpeedKmh >= 2 && liveSpeedKmh <= 8
        ? liveSpeedKmh / 3.6
        : 1.35; // ~4.8 km/h
  } else {
    speedMps =
      typeof liveSpeedKmh === 'number' && liveSpeedKmh >= 8 && liveSpeedKmh <= 85
        ? (liveSpeedKmh * 0.7 + 25 * 0.3) / 3.6
        : 6.94; // ~25 km/h hill-town average
  }
  return Math.max(30, Math.round(safeDist / speedMps));
}

export function formatDistanceShort(meters: number): string {
  const m = Math.max(0, Math.round(meters));
  if (m >= 10_000) return `${(m / 1000).toFixed(0)} km`;
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  if (m >= 100) return `${Math.round(m / 10) * 10} m`;
  return `${m} m`;
}

export function formatDurationShort(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `${h} hr ${rem} min` : `${h} hr`;
  }
  return `${mins} min`;
}

export function formatArrivalClock(remainingSeconds: number): string {
  const arrival = new Date(Date.now() + Math.max(0, remainingSeconds) * 1000);
  return arrival.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatStaleAge(staleSeconds: number | null | undefined): string {
  if (typeof staleSeconds !== 'number' || staleSeconds < 0) return 'Live';
  if (staleSeconds < 20) return 'Just now';
  if (staleSeconds < 60) return `${Math.floor(staleSeconds)}s ago`;
  const mins = Math.floor(staleSeconds / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

/** Graceful no-op speech turn announcer when Web Speech API is unavailable. */
export function speakNavigationCue(text: string, muted: boolean): void {
  if (muted || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    utter.pitch = 1.0;
    synth.speak(utter);
  } catch {
    // Gracefully ignore in unsupported webviews
  }
}

export function buildLiveTrackingUrl(
  type: LiveTrackingEntityShort,
  id: string
): string {
  return `/explore?track=${encodeURIComponent(`${type}:${id}`)}`;
}

export function buildDriverNavigationUrl(opts: {
  lat: number;
  lng: number;
  label: string;
  pndOrderId?: string | null;
  pndStage?: 'to_pickup' | 'to_dropoff' | 'returning' | null;
  travelMode?: NavigationTravelMode;
}): string {
  const params = new URLSearchParams();
  params.set('routeTo', `${opts.lat.toFixed(6)},${opts.lng.toFixed(6)}`);
  params.set('routeName', opts.label.slice(0, 96));
  params.set('nav', '1');
  if (opts.travelMode) params.set('travelMode', opts.travelMode.toLowerCase());
  if (opts.pndOrderId) params.set('pndOrder', opts.pndOrderId);
  if (opts.pndStage) params.set('pndStage', opts.pndStage);
  return `/explore?${params.toString()}`;
}

export function parseTrackQueryParam(raw: string | null | undefined): {
  shortType: LiveTrackingEntityShort;
  entityType: LiveTrackingEntityType;
  entityId: string;
} | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0) return null;
  const prefix = trimmed.slice(0, colonIdx).toLowerCase();
  const id = trimmed.slice(colonIdx + 1).trim();
  if (!id || id.length < 8) return null;
  if (prefix === 'pnd' || prefix === 'pnd_delivery') {
    return { shortType: 'pnd', entityType: 'pnd_delivery', entityId: id };
  }
  if (prefix === 'bus' || prefix === 'bus_schedule') {
    return { shortType: 'bus', entityType: 'bus_schedule', entityId: id };
  }
  if (prefix === 'vehicle' || prefix === 'vehicle_booking') {
    return { shortType: 'vehicle', entityType: 'vehicle_booking', entityId: id };
  }
  return null;
}

export function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
