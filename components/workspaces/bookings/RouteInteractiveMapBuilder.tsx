'use client';

import React, { useMemo, useState } from 'react';
import {
  Clock,
  Compass,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Route as RouteIcon,
  Sparkles,
} from 'lucide-react';
import type { BusRouteWaypoint } from '@/lib/bookings/bus-types';
import {
  decodePolyline,
  encodePolyline,
  estimateHillDriveMinsFromStraightLine,
  haversineKm,
  type LatLngPoint,
} from '@/lib/vehicles/seat-pricing';

export interface RouteInteractiveMapBuilderProps {
  originCity: string;
  destinationCity: string;
  originLat: number | null;
  originLng: number | null;
  destinationLat: number | null;
  destinationLng: number | null;
  waypoints: BusRouteWaypoint[];
  routePolyline: string | null;
  routeDistanceKm: number | null;
  customPickupEnabled?: boolean;
  customPickupRadiusKm?: number | null;
  customDropoffEnabled?: boolean;
  customDropoffRadiusKm?: number | null;
  onOriginChange: (lat: number, lng: number) => void;
  onDestinationChange: (lat: number, lng: number) => void;
  onWaypointPinChange: (index: number, lat: number, lng: number) => void;
  onWaypointOffsetApply?: (index: number, mins: number) => void;
  onPolylineChange: (polyline: string, distanceKm: number, suggestedDurationMins?: number) => void;
}

type PinTarget =
  | { kind: 'origin' }
  | { kind: 'destination' }
  | { kind: 'waypoint'; index: number };

const DEFAULT_CORRIDOR_CENTER: LatLngPoint = { lat: 24.3335, lng: 93.6978 };

export function RouteInteractiveMapBuilder({
  originCity,
  destinationCity,
  originLat,
  originLng,
  destinationLat,
  destinationLng,
  waypoints,
  routePolyline,
  routeDistanceKm,
  customPickupEnabled = false,
  customPickupRadiusKm = null,
  customDropoffEnabled = false,
  customDropoffRadiusKm = null,
  onOriginChange,
  onDestinationChange,
  onWaypointPinChange,
  onWaypointOffsetApply,
  onPolylineChange,
}: RouteInteractiveMapBuilderProps) {
  const [pinTarget, setPinTarget] = useState<PinTarget | null>(null);
  const [fetchingPath, setFetchingPath] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const originPt = useMemo<LatLngPoint | null>(
    () =>
      originLat !== null && originLng !== null && Number.isFinite(originLat) && Number.isFinite(originLng)
        ? { lat: originLat, lng: originLng }
        : null,
    [originLat, originLng]
  );

  const destPt = useMemo<LatLngPoint | null>(
    () =>
      destinationLat !== null &&
      destinationLng !== null &&
      Number.isFinite(destinationLat) &&
      Number.isFinite(destinationLng)
        ? { lat: destinationLat, lng: destinationLng }
        : null,
    [destinationLat, destinationLng]
  );

  const stopPoints = useMemo(() => {
    const out: Array<{ label: string; kind: 'origin' | 'waypoint' | 'destination'; pt: LatLngPoint; index?: number }> = [];
    if (originPt) out.push({ label: originCity || 'Origin', kind: 'origin', pt: originPt });
    waypoints.forEach((wp, index) => {
      if (wp.lat != null && wp.lng != null && Number.isFinite(wp.lat) && Number.isFinite(wp.lng)) {
        out.push({ label: wp.stop_name || `Stop ${index + 1}`, kind: 'waypoint', pt: { lat: wp.lat, lng: wp.lng }, index });
      }
    });
    if (destPt) out.push({ label: destinationCity || 'Destination', kind: 'destination', pt: destPt });
    return out;
  }, [originPt, originCity, waypoints, destPt, destinationCity]);

  const pathCoords = useMemo<LatLngPoint[]>(() => {
    const decoded = decodePolyline(routePolyline);
    if (decoded.length >= 2) return decoded;
    return stopPoints.map((s) => s.pt);
  }, [routePolyline, stopPoints]);

  const computedDistanceKm = useMemo(() => {
    if (routeDistanceKm && routeDistanceKm > 0) return routeDistanceKm;
    if (pathCoords.length < 2) return 0;
    let sum = 0;
    for (let i = 1; i < pathCoords.length; i += 1) {
      sum += haversineKm(pathCoords[i - 1], pathCoords[i]);
    }
    return Math.round(sum * 100) / 100;
  }, [routeDistanceKm, pathCoords]);

  // SVG bounding projection for lightweight zero-billing vector corridor canvas
  const projection = useMemo(() => {
    const allPts = [...pathCoords, ...stopPoints.map((s) => s.pt)];
    if (allPts.length === 0) {
      allPts.push(DEFAULT_CORRIDOR_CENTER);
    }
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of allPts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    const padLat = Math.max(0.08, (maxLat - minLat) * 0.22);
    const padLng = Math.max(0.1, (maxLng - minLng) * 0.18);
    minLat -= padLat;
    maxLat += padLat;
    minLng -= padLng;
    maxLng += padLng;
    const width = 640;
    const height = 260;
    const project = (pt: LatLngPoint) => ({
      x: ((pt.lng - minLng) / Math.max(0.0001, maxLng - minLng)) * width,
      y: height - ((pt.lat - minLat) / Math.max(0.0001, maxLat - minLat)) * height,
    });
    const unproject = (x: number, y: number): LatLngPoint => ({
      lng: Math.round((minLng + (x / width) * (maxLng - minLng)) * 10000) / 10000,
      lat: Math.round((minLat + ((height - y) / height) * (maxLat - minLat)) * 10000) / 10000,
    });
    const kmToPx = (km: number) => {
      const degLat = km / 111.32;
      return Math.max(8, Math.min(72, (degLat / Math.max(0.0001, maxLat - minLat)) * height));
    };
    return { width, height, project, unproject, kmToPx };
  }, [pathCoords, stopPoints]);

  const handleCanvasClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!pinTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const sx = ((e.clientX - rect.left) / rect.width) * projection.width;
    const sy = ((e.clientY - rect.top) / rect.height) * projection.height;
    const pt = projection.unproject(sx, sy);
    if (pinTarget.kind === 'origin') {
      onOriginChange(pt.lat, pt.lng);
      setStatusNote(`Pinned ${originCity || 'Origin'} at ${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}.`);
    } else if (pinTarget.kind === 'destination') {
      onDestinationChange(pt.lat, pt.lng);
      setStatusNote(`Pinned ${destinationCity || 'Destination'} at ${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}.`);
    } else {
      onWaypointPinChange(pinTarget.index, pt.lat, pt.lng);
      setStatusNote(`Pinned stop #${pinTarget.index + 1} at ${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}.`);
    }
    setPinTarget(null);
  };

  /**
   * Explicit user-triggered road path fetch (zero automatic background Directions billing).
   * Uses Google DirectionsService when the Maps JS API is loaded in the browser;
   * otherwise encodes the ordered waypoint corridor polyline cleanly.
   */
  const handleFetchRoadPath = async () => {
    if (!originPt || !destPt) {
      setStatusNote('Pin both Origin and Destination first to calculate the corridor path.');
      return;
    }
    setFetchingPath(true);
    setStatusNote(null);
    try {
      const g = (typeof window !== 'undefined' ? (window as unknown as { google?: { maps?: { DirectionsService?: new () => { route: (req: unknown) => Promise<{ routes?: Array<{ overview_polyline?: string; legs?: Array<{ distance?: { value?: number }; duration?: { value?: number } }> }> }> } } } }).google : undefined);
      if (g?.maps?.DirectionsService) {
        const svc = new g.maps.DirectionsService();
        const pinnedWps = waypoints
          .filter((wp) => wp.lat != null && wp.lng != null)
          .map((wp) => ({ location: { lat: wp.lat as number, lng: wp.lng as number }, stopover: true }));
        const res = await svc.route({
          origin: originPt,
          destination: destPt,
          waypoints: pinnedWps,
          travelMode: 'DRIVING',
        });
        const first = res.routes?.[0];
        if (first?.overview_polyline) {
          const totalMeters = (first.legs || []).reduce((acc, l) => acc + (l.distance?.value || 0), 0);
          const totalSecs = (first.legs || []).reduce((acc, l) => acc + (l.duration?.value || 0), 0);
          const km = Math.round((totalMeters / 1000) * 100) / 100;
          const mins = totalSecs > 0 ? Math.round(totalSecs / 60 / 5) * 5 : undefined;
          onPolylineChange(first.overview_polyline, km, mins);
          setStatusNote(`Cached road path (${km.toFixed(1)} km${mins ? ` · ~${mins} min` : ''}) — 0 future billing on public maps.`);
          return;
        }
      }
      // Clean deterministic fallback when Directions JS SDK is not loaded in this session
      const ordered = stopPoints.map((s) => s.pt);
      const encoded = encodePolyline(ordered);
      let km = 0;
      for (let i = 1; i < ordered.length; i += 1) {
        km += haversineKm(ordered[i - 1], ordered[i]) * 1.32;
      }
      const roundedKm = Math.round(km * 100) / 100;
      const mins = Math.max(15, Math.round((roundedKm / 32) * 60 / 5) * 5);
      onPolylineChange(encoded, roundedKm, mins);
      setStatusNote(`Saved corridor path (${roundedKm.toFixed(1)} km est. · ~${mins} min).`);
    } catch {
      const ordered = stopPoints.map((s) => s.pt);
      const encoded = encodePolyline(ordered);
      let km = 0;
      for (let i = 1; i < ordered.length; i += 1) {
        km += haversineKm(ordered[i - 1], ordered[i]) * 1.32;
      }
      onPolylineChange(encoded, Math.round(km * 100) / 100);
      setStatusNote('Saved corridor line from pinned stops (Google Directions unavailable right now).');
    } finally {
      setFetchingPath(false);
    }
  };

  const polylineSvgPoints = pathCoords
    .map((p) => {
      const pr = projection.project(p);
      return `${pr.x.toFixed(1)},${pr.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div
      data-testid="route-interactive-map-builder"
      className="rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-bg)] p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-[var(--ps-text)] flex items-center gap-1.5">
            <RouteIcon className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
            <span>Route Corridor Map</span>
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)]">
            {computedDistanceKm > 0
              ? `${computedDistanceKm.toFixed(1)} km cached path · ${stopPoints.length} pinned stop${stopPoints.length === 1 ? '' : 's'}`
              : 'Pin Origin, Stops & Destination, then cache the road path.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="route-fetch-road-path-btn"
            disabled={fetchingPath || !originPt || !destPt}
            onClick={handleFetchRoadPath}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3 text-[11px] font-bold text-[var(--btn-primary-fg)] cursor-pointer disabled:opacity-45"
          >
            {fetchingPath ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>Fetch Road Path</span>
          </button>
          {originPt && destPt && (
            <a
              href={`https://www.google.com/maps/dir/?api=1&origin=${originPt.lat},${originPt.lng}&destination=${destPt.lat},${destPt.lng}&travelmode=driving`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Maps</span>
            </a>
          )}
        </div>
      </div>

      {/* Pin Target Selector Chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="pin-origin-btn"
          onClick={() =>
            setPinTarget(pinTarget?.kind === 'origin' ? null : { kind: 'origin' })
          }
          className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
            pinTarget?.kind === 'origin'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
          }`}
        >
          <Crosshair className="h-3 w-3" />
          <span>{originPt ? 'Re-pin Origin' : 'Pin Origin'}</span>
        </button>

        {waypoints.map((wp, idx) => (
          <button
            key={`${wp.stop_name}-${idx}`}
            type="button"
            data-testid={`pin-waypoint-btn-${idx}`}
            onClick={() =>
              setPinTarget(
                pinTarget?.kind === 'waypoint' && pinTarget.index === idx
                  ? null
                  : { kind: 'waypoint', index: idx }
              )
            }
            className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
              pinTarget?.kind === 'waypoint' && pinTarget.index === idx
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
            }`}
          >
            <MapPin className="h-3 w-3" />
            <span className="max-w-[110px] truncate">{wp.stop_name || `Stop ${idx + 1}`}</span>
          </button>
        ))}

        <button
          type="button"
          data-testid="pin-destination-btn"
          onClick={() =>
            setPinTarget(
              pinTarget?.kind === 'destination' ? null : { kind: 'destination' }
            )
          }
          className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
            pinTarget?.kind === 'destination'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
          }`}
        >
          <Navigation className="h-3 w-3" />
          <span>{destPt ? 'Re-pin Dest.' : 'Pin Dest.'}</span>
        </button>
      </div>

      {/* Zero-Billing Vector Corridor Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]">
        <svg
          viewBox={`0 0 ${projection.width} ${projection.height}`}
          onClick={handleCanvasClick}
          className={`block w-full h-[210px] sm:h-[240px] select-none ${
            pinTarget ? 'cursor-crosshair' : 'cursor-default'
          }`}
          role="img"
          aria-label="Route corridor preview map"
        >
          {/* Subtle topographic grid */}
          <defs>
            <pattern id="dd-route-grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path
                d="M 40 0 L 0 0 0 40"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.07"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width={projection.width} height={projection.height} fill="url(#dd-route-grid)" />

          {/* Optional Home Pickup / Drop-Off coverage circles */}
          {customPickupEnabled && customPickupRadiusKm && customPickupRadiusKm > 0 && originPt && (() => {
            const p = projection.project(originPt);
            return (
              <circle
                cx={p.x}
                cy={p.y}
                r={projection.kmToPx(customPickupRadiusKm)}
                fill="var(--ps-accent)"
                fillOpacity="0.10"
                stroke="var(--ps-accent)"
                strokeDasharray="5 4"
                strokeWidth="1.5"
              />
            );
          })()}

          {customDropoffEnabled && customDropoffRadiusKm && customDropoffRadiusKm > 0 && destPt && (() => {
            const p = projection.project(destPt);
            return (
              <circle
                cx={p.x}
                cy={p.y}
                r={projection.kmToPx(customDropoffRadiusKm)}
                fill="var(--ps-accent)"
                fillOpacity="0.08"
                stroke="var(--ps-accent)"
                strokeDasharray="5 4"
                strokeWidth="1.5"
              />
            );
          })()}

          {/* Route Polyline Casing + Active Line */}
          {pathCoords.length >= 2 && (
            <>
              <polyline
                points={polylineSvgPoints}
                fill="none"
                stroke="var(--ps-bg)"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <polyline
                points={polylineSvgPoints}
                fill="none"
                stroke="var(--ps-accent)"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Ordered Stop Markers with Halo & Overlap Avoidance */}
          {(() => {
            const placedLabels: Array<{ x: number; y: number }> = [];
            return stopPoints.map((s, idx) => {
              const p = projection.project(s.pt);
              const isTerminal = s.kind === 'origin' || s.kind === 'destination';
              let labelY = p.y - (isTerminal ? 15 : 13);
              let anchor: 'middle' | 'start' | 'end' = 'middle';
              let labelX = p.x;
              if (p.x < 75) {
                anchor = 'start';
                labelX = Math.max(8, p.x - 4);
              } else if (p.x > projection.width - 75) {
                anchor = 'end';
                labelX = Math.min(projection.width - 8, p.x + 4);
              }
              for (const prev of placedLabels) {
                if (Math.abs(prev.x - labelX) < 120 && Math.abs(prev.y - labelY) < 14) {
                  labelY = prev.y < p.y ? p.y + (isTerminal ? 24 : 21) : prev.y - 14;
                }
              }
              labelY = Math.max(14, Math.min(projection.height - 8, labelY));
              placedLabels.push({ x: labelX, y: labelY });
              return (
                <g key={`${s.kind}-${s.label}-${idx}`}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isTerminal ? 10 : 7}
                    fill={isTerminal ? 'var(--ps-accent)' : 'var(--ps-surface)'}
                    stroke={isTerminal ? 'var(--ps-bg)' : 'var(--ps-accent)'}
                    strokeWidth={isTerminal ? 3 : 2.5}
                  />
                  {isTerminal && (
                    <text
                      x={p.x}
                      y={p.y + 3.5}
                      textAnchor="middle"
                      fill="var(--ps-accent-fg)"
                      fontSize="9"
                      fontWeight="800"
                    >
                      {s.kind === 'origin' ? 'A' : 'B'}
                    </text>
                  )}
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor={anchor}
                    fill="var(--ps-text)"
                    stroke="var(--ps-surface)"
                    strokeWidth="4"
                    strokeLinejoin="round"
                    style={{ paintOrder: 'stroke' }}
                    fontSize="10"
                    fontWeight="700"
                  >
                    {s.label.length > 20 ? `${s.label.slice(0, 19)}…` : s.label}
                  </text>
                </g>
              );
            });
          })()}
        </svg>

        {pinTarget && (
          <div className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--ps-accent)]/50 bg-[var(--ps-bg)]/95 px-2.5 py-1 text-[10px] font-bold text-[var(--ps-text)] shadow-sm backdrop-blur">
            <Compass className="h-3 w-3 text-[var(--ps-accent)]" />
            <span>
              Tap map to drop{' '}
              {pinTarget.kind === 'origin'
                ? 'Origin'
                : pinTarget.kind === 'destination'
                  ? 'Destination'
                  : `Stop #${pinTarget.index + 1}`}{' '}
              pin
            </span>
          </div>
        )}
      </div>

      {/* Suggested +Mins Chips for Pinned Waypoints */}
      {originPt && waypoints.some((wp) => wp.lat != null && wp.lng != null) && onWaypointOffsetApply && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--ps-text-muted)]">
            <Clock className="h-3 w-3" />
            <span>Suggested +Mins:</span>
          </span>
          {waypoints.map((wp, idx) => {
            if (wp.lat == null || wp.lng == null) return null;
            const est = estimateHillDriveMinsFromStraightLine(originPt, {
              lat: wp.lat,
              lng: wp.lng,
            });
            return (
              <button
                key={`eta-chip-${idx}`}
                type="button"
                data-testid={`suggest-eta-chip-${idx}`}
                onClick={() => onWaypointOffsetApply(idx, est.mins)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[10px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer tabular-nums"
              >
                <span className="max-w-[90px] truncate">{wp.stop_name || `Stop ${idx + 1}`}</span>
                <span className="text-[var(--ps-accent)]">+{est.mins}m</span>
              </button>
            );
          })}
        </div>
      )}

      {statusNote && (
        <p className="text-[11px] font-medium text-[var(--ps-text-muted)]">
          {statusNote}
        </p>
      )}
    </div>
  );
}
