'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Clock, MapPin, Navigation, Route as RouteIcon, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import {
  normalizeBusRouteWaypoints,
  resolveWaypointFareInr,
  type BusRouteWaypoint,
} from '@/lib/bookings/bus-types';
import { decodePolyline, type LatLngPoint } from '@/lib/vehicles/seat-pricing';
import { EXPLORE_ROUTE_STOP_EVENT } from './ExploreRouteMapLayer';

interface PublicRoutePreview {
  id: string;
  route_name: string;
  origin_city: string;
  destination_city: string;
  return_route_id: string | null;
  origin_lat: number | null;
  origin_lng: number | null;
  destination_lat: number | null;
  destination_lng: number | null;
  route_polyline: string | null;
  route_distance_km: number | null;
  waypoints: BusRouteWaypoint[];
  base_fare_inr: number;
  total_seats: number;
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
  badge: string;
  label: string;
  kind: 'origin' | 'waypoint' | 'destination';
  pt: LatLngPoint;
  offsetMins: number;
  segmentFare: number | null;
}

const HAS_GOOGLE_MAPS_KEY = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY);

export function RoutePreviewOverlay() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeId = searchParams.get('showRoute');
  const vehicleIdParam = searchParams.get('vehicle');

  const [route, setRoute] = useState<PublicRoutePreview | null>(null);
  const [vehicleSeats, setVehicleSeats] = useState<number | null>(null);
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

  const handleSwitchLeg = (nextRouteId: string) => {
    setSelectedStop(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('showRoute', nextRouteId);
    router.replace(`/explore?${params.toString()}`, { scroll: false });
  };

  useEffect(() => {
    if (!routeId || !isSupabaseConfigured()) {
      setRoute(null);
      setVehicleSeats(null);
      setSelectedStop(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    supabase
      .from('bus_routes')
      .select(
        'id, route_name, origin_city, destination_city, return_route_id, origin_lat, origin_lng, destination_lat, destination_lng, route_polyline, route_distance_km, waypoints, base_fare_inr, total_seats, estimated_duration_mins, custom_pickup_enabled, custom_pickup_radius_km, custom_pickup_fee_inr, custom_dropoff_enabled, custom_dropoff_radius_km, custom_dropoff_fee_inr, vehicle_listing_id'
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
        const nextRoute: PublicRoutePreview = {
          id: String(r.id),
          route_name: String(r.route_name || 'Scheduled Route'),
          origin_city: String(r.origin_city || ''),
          destination_city: String(r.destination_city || ''),
          return_route_id: r.return_route_id ? String(r.return_route_id) : null,
          origin_lat: r.origin_lat != null ? Number(r.origin_lat) : null,
          origin_lng: r.origin_lng != null ? Number(r.origin_lng) : null,
          destination_lat: r.destination_lat != null ? Number(r.destination_lat) : null,
          destination_lng: r.destination_lng != null ? Number(r.destination_lng) : null,
          route_polyline: r.route_polyline ? String(r.route_polyline) : null,
          route_distance_km: r.route_distance_km != null ? Number(r.route_distance_km) : null,
          waypoints: normalizeBusRouteWaypoints(r.waypoints),
          base_fare_inr: Number(r.base_fare_inr || 0),
          total_seats: Number(r.total_seats || 0),
          estimated_duration_mins: r.estimated_duration_mins ? Number(r.estimated_duration_mins) : null,
          custom_pickup_enabled: Boolean(r.custom_pickup_enabled),
          custom_pickup_radius_km:
            r.custom_pickup_radius_km != null ? Number(r.custom_pickup_radius_km) : null,
          custom_pickup_fee_inr: Number(r.custom_pickup_fee_inr || 0),
          custom_dropoff_enabled: Boolean(r.custom_dropoff_enabled),
          custom_dropoff_radius_km:
            r.custom_dropoff_radius_km != null ? Number(r.custom_dropoff_radius_km) : null,
          custom_dropoff_fee_inr: Number(r.custom_dropoff_fee_inr || 0),
          vehicle_listing_id: r.vehicle_listing_id ? String(r.vehicle_listing_id) : null,
        };
        setRoute(nextRoute);

        const vehId = vehicleIdParam || nextRoute.vehicle_listing_id;
        if (vehId) {
          supabase
            .from('vehicle_listings')
            .select('total_seats')
            .eq('id', vehId)
            .maybeSingle()
            .then(({ data: vData }) => {
              if (!cancelled && vData?.total_seats) {
                setVehicleSeats(Number(vData.total_seats));
              }
            });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [routeId, vehicleIdParam]);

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
        badge: 'A',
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
          badge: String(idx + 1),
          label: wp.stop_name,
          kind: 'waypoint',
          pt: { lat: wp.lat, lng: wp.lng },
          offsetMins: wp.offset_mins,
          segmentFare: resolveWaypointFareInr(wp, route.base_fare_inr),
        });
      }
    });
    if (route.destination_lat != null && route.destination_lng != null) {
      nodes.push({
        id: 'destination',
        badge: 'B',
        label: route.destination_city || 'Destination',
        kind: 'destination',
        pt: { lat: route.destination_lat, lng: route.destination_lng },
        offsetMins: route.estimated_duration_mins || 0,
        segmentFare: route.base_fare_inr,
      });
    }
    return nodes;
  }, [route]);

  useEffect(() => {
    const onStopEvt = (ev: Event) => {
      const stopId = (ev as CustomEvent<{ stopId?: string }>).detail?.stopId;
      if (!stopId) return;
      const found = stopNodes.find((n) => n.id === stopId);
      if (found) setSelectedStop(found);
    };
    window.addEventListener(EXPLORE_ROUTE_STOP_EVENT, onStopEvt);
    return () => window.removeEventListener(EXPLORE_ROUTE_STOP_EVENT, onStopEvt);
  }, [stopNodes]);

  // Fallback corridor SVG projection ONLY when Google Maps API key is absent
  const pathPoints = useMemo<LatLngPoint[]>(() => {
    if (!route || HAS_GOOGLE_MAPS_KEY) return [];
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
    const height = 210;
    return {
      width,
      height,
      project: (pt: LatLngPoint) => ({
        x: ((pt.lng - minLng) / Math.max(0.0001, maxLng - minLng)) * width,
        y: height - ((pt.lat - minLat) / Math.max(0.0001, maxLat - minLat)) * height,
      }),
      kmToPx: (km: number) =>
        Math.max(10, Math.min(54, ((km / 111.32) / Math.max(0.0001, maxLat - minLat)) * height)),
    };
  }, [pathPoints, stopNodes]);

  if (!routeId) return null;

  const targetVehicleId = vehicleIdParam || route?.vehicle_listing_id || null;
  const seatCount = vehicleSeats || route?.total_seats || 0;
  const isReturnLeg = Boolean(route && /\(return\)/i.test(route.route_name));
  const polylinePts = pathPoints
    .map((p) => {
      const xy = proj.project(p);
      return `${xy.x.toFixed(1)},${xy.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <AnimatePresence>
      <div
        key="route-preview-overlay"
        data-testid="explore-route-preview-overlay"
        className="pointer-events-none fixed inset-0 z-[82] flex flex-col justify-between px-3 pt-[8.6rem] sm:pt-[7.8rem] pb-[5.2rem] sm:pb-5"
      >
        {/* Slim Floating Top Route Pill (Outbound | Return + × Clear) */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          className="flex justify-center"
        >
          <div className="pointer-events-auto inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 pl-3.5 pr-1.5 py-1 shadow-xl backdrop-blur-md">
            <RouteIcon className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
            <span className="truncate max-w-[190px] sm:max-w-[300px] text-xs font-extrabold text-[var(--ps-text)]">
              {loading ? 'Loading route...' : route?.route_name || 'Route Preview'}
            </span>
            {route?.route_distance_km != null && route.route_distance_km > 0 && (
              <span className="hidden sm:inline shrink-0 rounded-full bg-[var(--ps-surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--ps-text-muted)] tabular-nums">
                {route.route_distance_km.toFixed(0)} km
              </span>
            )}
            {route?.return_route_id && (
              <button
                type="button"
                data-testid="explore-route-switch-leg-btn"
                onClick={() => handleSwitchLeg(route.return_route_id as string)}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[10px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
              >
                <span>{isReturnLeg ? 'Outbound' : 'Return'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              data-testid="explore-route-clear-btn"
              aria-label="Clear route preview"
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </motion.div>

        {/* Bottom Docked Horizontal Stop-Chip Sheet (+ light fallback SVG ONLY when Google Maps key is missing) */}
        {route && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="flex justify-center"
          >
            <div className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 p-3 shadow-2xl backdrop-blur-md space-y-2.5">
              {!HAS_GOOGLE_MAPS_KEY && (
                <div className="relative overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)]">
                  <svg
                    viewBox={`0 0 ${proj.width} ${proj.height}`}
                    className="block w-full h-[155px] sm:h-[185px]"
                    role="img"
                    aria-label={`${route.route_name} corridor preview`}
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

                    {route.custom_pickup_enabled &&
                      route.custom_pickup_radius_km &&
                      route.origin_lat != null &&
                      route.origin_lng != null && (() => {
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

                    {route.custom_dropoff_enabled &&
                      route.custom_dropoff_radius_km &&
                      route.destination_lat != null &&
                      route.destination_lng != null && (() => {
                        const xy = proj.project({
                          lat: route.destination_lat,
                          lng: route.destination_lng,
                        });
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

                    {stopNodes.map((node) => {
                      const xy = proj.project(node.pt);
                      const isTerm = node.kind === 'origin' || node.kind === 'destination';
                      const isSel = selectedStop?.id === node.id;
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
                            r={isSel ? 12 : isTerm ? 10 : 8}
                            fill={isTerm || isSel ? 'var(--ps-accent)' : 'var(--ps-surface)'}
                            stroke={isTerm || isSel ? 'var(--ps-bg)' : 'var(--ps-accent)'}
                            strokeWidth={isTerm || isSel ? 2.5 : 2}
                          />
                          <text
                            x={xy.x}
                            y={xy.y + 3.5}
                            textAnchor="middle"
                            fill={isTerm || isSel ? 'var(--ps-accent-fg)' : 'var(--ps-text)'}
                            fontSize="8.5"
                            fontWeight="800"
                          >
                            {node.badge}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}

              {/* Horizontal Scrollable Stop Chips */}
              {stopNodes.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 overscroll-x-contain">
                  {stopNodes.map((node) => (
                    <button
                      key={`chip-${node.id}`}
                      type="button"
                      data-testid={`explore-route-stop-${node.id}`}
                      onClick={() => setSelectedStop(node)}
                      className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                        selectedStop?.id === node.id
                          ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                          : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
                      }`}
                    >
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--ps-surface-alt)] text-[9px] font-black text-[var(--ps-text)]">
                        {node.badge}
                      </span>
                      <span>{node.label}</span>
                      {node.segmentFare != null && node.segmentFare > 0 && (
                        <span className="opacity-80 tabular-nums">₹{node.segmentFare}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {/* Compact Summary & Select Seats CTA */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)] pt-2">
                <div className="min-w-0 text-[11px] text-[var(--ps-text-muted)]">
                  {selectedStop ? (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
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
                      <Navigation className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
                      <span>
                        From{' '}
                        <strong className="font-mono text-[var(--ps-text)]">
                          ₹{route.base_fare_inr.toLocaleString('en-IN')}
                        </strong>
                        {seatCount > 0 ? ` · ${seatCount} seats` : ''}
                      </span>
                    </span>
                  )}
                </div>

                {targetVehicleId && (
                  <Link
                    href={`/vehicles/${targetVehicleId}`}
                    data-testid="explore-route-select-seats-cta"
                    className="inline-flex min-h-[44px] sm:min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-extrabold text-[var(--btn-primary-fg)]"
                  >
                    <span>Select Seats</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </div>
    </AnimatePresence>
  );
}
