'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMap } from '@vis.gl/react-google-maps';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import { normalizeBusRouteWaypoints, type BusRouteWaypoint } from '@/lib/bookings/bus-types';
import { decodePolyline, type LatLngPoint } from '@/lib/vehicles/seat-pricing';

export interface RoutePreviewMapData {
  id: string;
  route_name: string;
  origin_city: string;
  destination_city: string;
  origin_lat: number | null;
  origin_lng: number | null;
  destination_lat: number | null;
  destination_lng: number | null;
  route_polyline: string | null;
  waypoints: BusRouteWaypoint[];
  custom_pickup_enabled: boolean;
  custom_pickup_radius_km: number | null;
  custom_dropoff_enabled: boolean;
  custom_dropoff_radius_km: number | null;
}

export const EXPLORE_ROUTE_STOP_EVENT = 'dd-explore-route-select-stop';

export function ExploreRouteMapLayer() {
  const map = useMap();
  const searchParams = useSearchParams();
  const routeId = searchParams.get('showRoute');
  const [route, setRoute] = useState<RoutePreviewMapData | null>(null);
  const overlaysRef = useRef<{
    polylines: google.maps.Polyline[];
    markers: google.maps.Marker[];
    circles: google.maps.Circle[];
  }>({ polylines: [], markers: [], circles: [] });
  const fittedRouteIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!routeId || !isSupabaseConfigured()) {
      setRoute(null);
      return;
    }
    let cancelled = false;
    supabase
      .from('bus_routes')
      .select(
        'id, route_name, origin_city, destination_city, origin_lat, origin_lng, destination_lat, destination_lng, route_polyline, waypoints, custom_pickup_enabled, custom_pickup_radius_km, custom_dropoff_enabled, custom_dropoff_radius_km'
      )
      .eq('id', routeId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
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
          waypoints: normalizeBusRouteWaypoints(r.waypoints),
          custom_pickup_enabled: Boolean(r.custom_pickup_enabled),
          custom_pickup_radius_km:
            r.custom_pickup_radius_km != null ? Number(r.custom_pickup_radius_km) : null,
          custom_dropoff_enabled: Boolean(r.custom_dropoff_enabled),
          custom_dropoff_radius_km:
            r.custom_dropoff_radius_km != null ? Number(r.custom_dropoff_radius_km) : null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [routeId]);

  const stopNodes = useMemo(() => {
    if (!route) return [];
    const nodes: Array<{
      id: string;
      badge: string;
      label: string;
      kind: 'origin' | 'waypoint' | 'destination';
      pt: LatLngPoint;
    }> = [];
    if (route.origin_lat != null && route.origin_lng != null) {
      nodes.push({
        id: 'origin',
        badge: 'A',
        label: route.origin_city || 'Origin',
        kind: 'origin',
        pt: { lat: route.origin_lat, lng: route.origin_lng },
      });
    }
    route.waypoints.forEach((wp, idx) => {
      if (wp.lat != null && wp.lng != null) {
        nodes.push({
          id: `wp-${idx}`,
          badge: String(idx + 1),
          label: wp.stop_name || `Stop ${idx + 1}`,
          kind: 'waypoint',
          pt: { lat: wp.lat, lng: wp.lng },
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
      });
    }
    return nodes;
  }, [route]);

  const pathPoints = useMemo<LatLngPoint[]>(() => {
    if (!route) return [];
    const decoded = decodePolyline(route.route_polyline);
    if (decoded.length >= 2) return decoded;
    return stopNodes.map((n) => n.pt);
  }, [route, stopNodes]);

  useEffect(() => {
    const bag = overlaysRef.current;
    const clearAll = () => {
      bag.polylines.forEach((p) => p.setMap(null));
      bag.markers.forEach((m) => m.setMap(null));
      bag.circles.forEach((c) => c.setMap(null));
      bag.polylines = [];
      bag.markers = [];
      bag.circles = [];
    };

    if (!map || !route || typeof window === 'undefined' || !window.google?.maps) {
      clearAll();
      return clearAll;
    }

    clearAll();

    const gmaps = window.google.maps;
    const isDark = document.documentElement.classList.contains('dark');
    const computedStyle = window.getComputedStyle(document.documentElement);
    const accent = isDark
      ? '#0ea5e9'
      : computedStyle.getPropertyValue('--ps-accent').trim() || '#2563eb';
    const surface = '#ffffff';
    const accentFg = isDark
      ? '#ffffff'
      : computedStyle.getPropertyValue('--ps-accent-fg').trim() || '#ffffff';

    if (pathPoints.length >= 2) {
      const casing = new gmaps.Polyline({
        map,
        path: pathPoints,
        geodesic: true,
        strokeColor: surface,
        strokeOpacity: 0.95,
        strokeWeight: 9,
        zIndex: 20,
      });
      const active = new gmaps.Polyline({
        map,
        path: pathPoints,
        geodesic: true,
        strokeColor: accent,
        strokeOpacity: 1,
        strokeWeight: 4.5,
        zIndex: 21,
      });
      bag.polylines.push(casing, active);
    }

    if (
      route.custom_pickup_enabled &&
      route.custom_pickup_radius_km &&
      route.custom_pickup_radius_km > 0 &&
      route.origin_lat != null &&
      route.origin_lng != null
    ) {
      bag.circles.push(
        new gmaps.Circle({
          map,
          center: { lat: route.origin_lat, lng: route.origin_lng },
          radius: route.custom_pickup_radius_km * 1000,
          fillColor: accent,
          fillOpacity: 0.1,
          strokeColor: accent,
          strokeOpacity: 0.55,
          strokeWeight: 1.5,
          clickable: false,
          zIndex: 10,
        })
      );
    }

    if (
      route.custom_dropoff_enabled &&
      route.custom_dropoff_radius_km &&
      route.custom_dropoff_radius_km > 0 &&
      route.destination_lat != null &&
      route.destination_lng != null
    ) {
      bag.circles.push(
        new gmaps.Circle({
          map,
          center: { lat: route.destination_lat, lng: route.destination_lng },
          radius: route.custom_dropoff_radius_km * 1000,
          fillColor: accent,
          fillOpacity: 0.08,
          strokeColor: accent,
          strokeOpacity: 0.55,
          strokeWeight: 1.5,
          clickable: false,
          zIndex: 10,
        })
      );
    }

    for (const node of stopNodes) {
      const isTerm = node.kind === 'origin' || node.kind === 'destination';
      const marker = new gmaps.Marker({
        map,
        position: node.pt,
        title: node.label,
        label: {
          text: node.badge,
          color: isTerm ? accentFg : accent,
          fontSize: isTerm ? '11px' : '10px',
          fontWeight: '800',
        },
        icon: {
          path: gmaps.SymbolPath.CIRCLE,
          scale: isTerm ? 13 : 10,
          fillColor: isTerm ? accent : surface,
          fillOpacity: 1,
          strokeColor: isTerm ? surface : accent,
          strokeWeight: isTerm ? 2.5 : 2.2,
        },
        zIndex: isTerm ? 35 : 30,
      });
      marker.addListener('click', () => {
        window.dispatchEvent(
          new CustomEvent(EXPLORE_ROUTE_STOP_EVENT, { detail: { stopId: node.id } })
        );
      });
      bag.markers.push(marker);
    }

    if (fittedRouteIdRef.current !== route.id && (pathPoints.length > 0 || stopNodes.length > 0)) {
      const bounds = new gmaps.LatLngBounds();
      for (const p of pathPoints) bounds.extend(p);
      for (const n of stopNodes) bounds.extend(n.pt);
      map.fitBounds(bounds, { top: 110, right: 56, bottom: 200, left: 56 });
      fittedRouteIdRef.current = route.id;
    }

    return clearAll;
  }, [map, route, pathPoints, stopNodes]);

  return null;
}
