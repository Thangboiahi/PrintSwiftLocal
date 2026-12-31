'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Clock, MapPin, Navigation, Route as RouteIcon, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { normalizeBusRouteWaypoints, type BusRouteWaypoint } from '@/lib/bookings/bus-types';
import { decodePolyline, type LatLngPoint } from '@/lib/vehicles/seat-pricing';

interface PublicRoutePreview {
  id: string;
  route_name: string;
  origin_city: string;
  destination_city: string;
  origin_lat: number | null;
  origin_lng: number | null;
  destination_lat: number | null;
  destination_lng: number | null;
  route_polyline: string | null;
  route_distance_km: number | null;
  waypoints: BusRouteWaypoint[];
  base_fare_inr: number;
  estimated_duration_mins: number | null;
  custom_pickup_enabled: boolean;
  custom_pickup_radius_km: number | null;
  custom_pickup_fee_inr: number;
  custom_dropoff_enabled: boolean;
  custom_dropoff_radius_km: number | null;
  custom_dropoff_fee_inr: number;
  vehicle_listing_id: string | null;
}

interface StopNode {
  id: string;
  label: string;
  kind: 'origin' | 'waypoint' | 'destination';
  pt: LatLngPoint;
  offsetMins: number;
  segmentFare: number | null;
}

export function RoutePreviewOverlay() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeId = searchParams.get('showRoute');
  const vehicleIdParam = searchParams.get('vehicle');

  const [route, setRoute] = useState<PublicRoutePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedStop, setSelectedStop] = useState<StopNode | null>(null);

  const handleClose = () => {
    setSelectedStop(null);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('showRoute');
    params.delete('vehicle');
    const qs = params.toString();
    router.replace(qs ? `/explore?${qs}` : '/explore', { scroll: false });
  };

  useEffect(() => {
    if (!routeId || !isSupabaseConfigured) {
      setRoute(null);
      setSelectedStop(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    supabase
      .from('bus_routes')
      .select(
        'id, route_name, origin_city, destination_city, origin_lat, origin_lng, destination_lat, destination_lng, route_polyline, route_distance_km, waypoints, base_fare_inr, estimated_duration_mins, custom_pickup_enabled, custom_pickup_radius_km, custom_pickup_fee_inr, custom_dropoff_enabled, custom_dropoff_radius_km, custom_dropoff_fee_inr, vehicle_listing_id'
      )
      .eq('id', routeId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        setLoading(false);
        if (error || !data) {
          setRoute(null);
          return;
        }
        const r = data as Record<string, unknown>;
        setRoute({
          id: String(r.id),
          route_name: String(r.route_name || 'Scheduled Route'),
          origin_city: String(r.origin_city || ''),
          destination_city: String(r.destination_city || ''),
          origin_lat: r.origin_lat != null ? Number(r.origin_lat) : null,
          origin_lng: r.origin_lng != null ? Number(r.origin_lng) : null,
          destination_lat: r.destination_lat != null ? Number(r.destination_lat) : null,
          destination_lng: r.destination_lng != null ? Number(r.destination_lng) : null,
          route_polyline: r.route_polyline ? String(r.route_polyline) : null,
          route_distance_km: r.route_distance_km != null ? Number(r.route_distance_km) : null,
          waypoints: normalizeBusRouteWaypoints(r.waypoints),
          base_fare_inr: Number(r.base_fare_inr || 0),
          estimated_duration_mins: r.estimated_duration_mins ? Number(r.estimated_duration_mins) : null,
          custom_pickup_enabled: Boolean(r.custom_pickup_enabled),
          custom_pickup_radius_km: r.custom_pickup_radius_km != null ? Number(r.custom_pickup_radius_km) : null,
          custom_pickup_fee_inr: Number(r.custom_pickup_fee_inr || 0),
          custom_dropoff_enabled: Boolean(r.custom_dropoff_enabled),
          custom_dropoff_radius_km: r.custom_dropoff_radius_km != null ? Number(r.custom_dropoff_radius_km) : null,
          custom_dropoff_fee_inr: Number(r.custom_dropoff_fee_inr || 0),
          vehicle_listing_id: r.vehicle_listing_id ? String(r.vehicle_listing_id) : null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [routeId]);

  useEffect(() => {
    if (!routeId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const stopNodes = useMemo<StopNode[]>(() => {
    if (!route) return [];
    const nodes: StopNode[] = [];
    if (route.origin_lat != null && route.origin_lng != null) {
      nodes.push({
        id: 'origin',
        label: route.origin_city || 'Origin',
        kind: 'origin',
        pt: { lat: route.origin_lat, lng: route.origin_lng },
        offsetMins: 0,
        segmentFare: 0,
      });
    }
    route.waypoints.forEach((wp, idx) => {
      if (wp.lat != null && wp.lng != null) {
        nodes.push({
          id: `wp-${idx}`,
          label: wp.stop_name,
          kind: 'waypoint',
          pt: { lat: wp.lat, lng: wp.lng },
          offsetMins: wp.offset_mins,
          segmentFare: wp.segment_fare_from_origin_inr ?? null,
        });
      }
    });
    if (route.destination_lat != null && route.destination_lng != null) {
      nodes.push({
        id: 'destination',
        label: route.destination_city || 'Destination',
        kind: 'destination',
        pt: { lat: route.destination_lat, lng: route.destination_lng },
        offsetMins: route.estimated_duration_mins || 0,
        segmentFare: route.base_fare_inr,
      });
    }
    return nodes;
  }, [route]);

  // Strictly cached polyline rendering — ZERO Google Directions API calls!
  const pathPoints = useMemo<LatLngPoint[]>(() => {
    if (!route) return [];
    const decoded = decodePolyline(route.route_polyline);
    if (decoded.length >= 2) return decoded;
    return stopNodes.map((n) => n.pt);
  }, [route, stopNodes]);

  const proj = useMemo(() => {
    const all = [...pathPoints, ...stopNodes.map((s) => s.pt)];
    if (all.length === 0) all.push({ lat: 24.3335, lng: 93.6978 });
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of all) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    const padLat = Math.max(0.08, (maxLat - minLat) * 0.25);
    const padLng = Math.max(0.1, (maxLng - minLng) * 0.2);
    minLat -= padLat;
    maxLat += padLat;
    minLng -= padLng;
    maxLng += padLng;
    const width = 560;
    const height = 240;
    return {
      width,
      height,
      project: (pt: LatLngPoint) => ({
        x: ((pt.lng - minLng) / Math.max(0.0001, maxLng - minLng)) * width,
        y: height - ((pt.lat - minLat) / Math.max(0.0001, maxLat - minLat)) * height,
      }),
      kmToPx: (km: number) =>
        Math.max(10, Math.min(60, ((km / 111.32) / Math.max(0.0001, maxLat - minLat)) * height)),
    };
  }, [pathPoints, stopNodes]);

  if (!routeId) return null;

  const targetVehicleId = vehicleIdParam || route?.vehicle_listing_id || null;
  const polylinePts = pathPoints
    .map((p) => {
      const xy = proj.project(p);
      return `${xy.x.toFixed(1)},${xy.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <AnimatePresence>
      <motion.div
        key="route-preview-overlay"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -10 }}
        data-testid="explore-route-preview-overlay"
        className="pointer-events-none fixed inset-x-0 top-[7.1rem] sm:top-[6.6rem] z-[82] flex flex-col items-center gap-2.5 px-3"
      >
        {/* Top-Center Floating Route Pill with Clear */}
        <div className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 pl-3.5 pr-1.5 py-1 shadow-xl backdrop-blur-md">
          <RouteIcon className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
          <span className="truncate text-xs font-extrabold text-[var(--ps-text)]">
            {loading ? 'Loading route...' : route?.route_name || 'Route Preview'}
          </span>
          {route?.route_distance_km != null && route.route_distance_km > 0 && (
            <span className="hidden sm:inline shrink-0 rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
              {route.route_distance_km.toFixed(0)} km
            </span>
          )}
          <button
            type="button"
            onClick={handleClose}
            data-testid="explore-route-clear-btn"
            aria-label="Clear route preview"
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] border border-[var(--ps-border)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>
        </div>

        {/* Sleek Cached Corridor Card */}
        {route && (
          <div className="pointer-events-auto w-full max-w-xl rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 p-3 shadow-2xl backdrop-blur-md space-y-2.5">
            <div className="relative overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
              <svg
                viewBox={`0 0 ${proj.width} ${proj.height}`}
                className="block w-full h-[185px] sm:h-[210px]"
                role="img"
                aria-label={`${route.route_name} cached corridor map`}
              >
                <defs>
                  <pattern id="dd-pub-route-grid" width="36" height="36" patternUnits="userSpaceOnUse">
                    <path
                      d="M 36 0 L 0 0 0 36"
                      fill="none"
                      stroke="currentColor"
                      strokeOpacity="0.06"
                      strokeWidth="1"
                    />
                  </pattern>
                </defs>
                <rect width={proj.width} height={proj.height} fill="url(#dd-pub-route-grid)" />

                {route.custom_pickup_enabled && route.custom_pickup_radius_km && route.origin_lat != null && route.origin_lng != null && (() => {
                  const xy = proj.project({ lat: route.origin_lat, lng: route.origin_lng });
                  return (
                    <circle
                      cx={xy.x}
                      cy={xy.y}
                      r={proj.kmToPx(route.custom_pickup_radius_km)}
                      fill="var(--ps-accent)"
                      fillOpacity="0.1"
                      stroke="var(--ps-accent)"
                      strokeDasharray="4 4"
                      strokeWidth="1.5"
                    />
                  );
                })()}

                {route.custom_dropoff_enabled && route.custom_dropoff_radius_km && route.destination_lat != null && route.destination_lng != null && (() => {
                  const xy = proj.project({ lat: route.destination_lat, lng: route.destination_lng });
                  return (
                    <circle
                      cx={xy.x}
                      cy={xy.y}
                      r={proj.kmToPx(route.custom_dropoff_radius_km)}
                      fill="var(--ps-accent)"
                      fillOpacity="0.08"
                      stroke="var(--ps-accent)"
                      strokeDasharray="4 4"
                      strokeWidth="1.5"
                    />
                  );
                })()}

                {pathPoints.length >= 2 && (
                  <>
                    <polyline
                      points={polylinePts}
                      fill="none"
                      stroke="var(--ps-surface)"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <polyline
                      points={polylinePts}
                      fill="none"
                      stroke="var(--ps-accent)"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {(() => {
                  const placed: Array<{ x: number; y: number }> = [];
                  return stopNodes.map((node) => {
                    const xy = proj.project(node.pt);
                    const isTerm = node.kind === 'origin' || node.kind === 'destination';
                    const isSel = selectedStop?.id === node.id;
                    let labelY = xy.y - (isTerm ? 15 : 13);
                    let anchor: 'middle' | 'start' | 'end' = 'middle';
                    let labelX = xy.x;
                    if (xy.x < 75) {
                      anchor = 'start';
                      labelX = Math.max(8, xy.x - 4);
                    } else if (xy.x > proj.width - 75) {
                      anchor = 'end';
                      labelX = Math.min(proj.width - 8, xy.x + 4);
                    }
                    for (const prev of placed) {
                      if (Math.abs(prev.x - labelX) < 115 && Math.abs(prev.y - labelY) < 14) {
                        labelY = prev.y < xy.y ? xy.y + (isTerm ? 24 : 21) : prev.y - 14;
                      }
                    }
                    labelY = Math.max(14, Math.min(proj.height - 8, labelY));
                    placed.push({ x: labelX, y: labelY });
                    return (
                      <g
                        key={node.id}
                        onClick={() => setSelectedStop(node)}
                        className="cursor-pointer"
                        role="button"
                        tabIndex={0}
                        aria-label={`Inspect stop ${node.label}`}
                      >
                        <circle
                          cx={xy.x}
                          cy={xy.y}
                          r={isSel ? 13 : isTerm ? 10 : 7.5}
                          fill={isTerm || isSel ? 'var(--ps-accent)' : 'var(--ps-surface)'}
                          stroke={isTerm || isSel ? 'var(--ps-bg)' : 'var(--ps-accent)'}
                          strokeWidth={isTerm || isSel ? 3 : 2.5}
                        />
                        {isTerm && (
                          <text
                            x={xy.x}
                            y={xy.y + 3.5}
                            textAnchor="middle"
                            fill="var(--ps-accent-fg)"
                            fontSize="9"
                            fontWeight="800"
                          >
                            {node.kind === 'origin' ? 'A' : 'B'}
                          </text>
                        )}
                        <text
                          x={labelX}
                          y={labelY}
                          textAnchor={anchor}
                          fill="var(--ps-text)"
                          stroke="var(--ps-bg)"
                          strokeWidth="4"
                          strokeLinejoin="round"
                          style={{ paintOrder: 'stroke' }}
                          fontSize="10"
                          fontWeight="700"
                        >
                          {node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label}
                        </text>
                      </g>
                    );
                  });
                })()}
              </svg>
            </div>

            {/* Stop Chips + Selected Stop Info Pill */}
            <div className="flex flex-wrap items-center gap-1.5">
              {stopNodes.map((node) => (
                <button
                  key={`chip-${node.id}`}
                  type="button"
                  data-testid={`explore-route-stop-${node.id}`}
                  onClick={() => setSelectedStop(node)}
                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold cursor-pointer ${
                    selectedStop?.id === node.id
                      ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                      : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                  }`}
                >
                  <MapPin className="h-3 w-3 shrink-0" />
                  <span>{node.label}</span>
                  {node.segmentFare != null && node.segmentFare > 0 && (
                    <span className="opacity-80 tabular-nums">₹{node.segmentFare}</span>
                  )}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2.5">
              <div className="min-w-0 text-[11px] text-[var(--ps-text-muted)]">
                {selectedStop ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    <strong className="text-[var(--ps-text)]">{selectedStop.label}</strong>
                    <span className="inline-flex items-center gap-0.5 tabular-nums">
                      <Clock className="h-3 w-3" />+{selectedStop.offsetMins}m
                    </span>
                    {selectedStop.segmentFare != null && selectedStop.segmentFare > 0 && (
                      <span className="font-mono font-bold text-[var(--ps-text)]">
                        ₹{selectedStop.segmentFare}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <Navigation className="h-3 w-3 text-[var(--ps-accent)]" />
                    <span>
                      From <strong className="font-mono text-[var(--ps-text)]">₹{route.base_fare_inr}</strong> · Tap any stop for ETA &amp; fare
                    </span>
                  </span>
                )}
              </div>

              {targetVehicleId && (
                <Link
                  href={`/vehicles/${targetVehicleId}`}
                  data-testid="explore-route-select-seats-cta"
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 text-xs font-extrabold text-[var(--btn-primary-fg)]"
                >
                  <span>Select Seats</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
