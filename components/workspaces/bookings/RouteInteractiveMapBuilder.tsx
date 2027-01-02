'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { APIProvider, Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import {
  Check,
  Clock,
  Compass,
  ExternalLink,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Plus,
  Route as RouteIcon,
  Sparkles,
  X,
} from 'lucide-react';
import { useHydrated } from '@/hooks/useHydrated';
import { useModalLock } from '@/hooks/useModalLock';
import { toast } from '@/components/ui/ToastProvider';
import type { BusRouteWaypoint } from '@/lib/bookings/bus-types';
import {
  decodePolyline,
  encodePolyline,
  estimateHillDriveMinsFromStraightLine,
  haversineKm,
  type LatLngPoint,
} from '@/lib/vehicles/seat-pricing';

export interface RoadLegUpdate {
  waypointIndex: number;
  distanceKm: number;
  durationMins: number;
}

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
  onAddWaypointFromMap?: (lat: number, lng: number, suggestedName: string, insertIndex: number) => void;
  onRoadLegsComputed?: (updates: RoadLegUpdate[]) => void;
  onWaypointOffsetApply?: (index: number, mins: number) => void;
  onPolylineChange: (polyline: string, distanceKm: number, suggestedDurationMins?: number) => void;
}

type PinTarget =
  | { kind: 'origin' }
  | { kind: 'destination' }
  | { kind: 'waypoint'; index: number }
  | { kind: 'add_waypoint' };

type MapTypeId = 'roadmap' | 'satellite' | 'hybrid';

const DEFAULT_CORRIDOR_CENTER: LatLngPoint = { lat: 24.3335, lng: 93.6978 };
const MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '';

interface StopEntry {
  key: string;
  badge: string;
  label: string;
  kind: 'origin' | 'waypoint' | 'destination';
  pt: LatLngPoint;
  index?: number;
  distanceKm?: number | null;
}

function projectPointRatio(pt: LatLngPoint, a: LatLngPoint, b: LatLngPoint): number {
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0000001) return 0;
  return ((pt.lng - a.lng) * dx + (pt.lat - a.lat) * dy) / lenSq;
}

function GoogleRouteEditorOverlays({
  stopPoints,
  pathCoords,
  pinTarget,
  mapTypeId,
  customPickupEnabled,
  customPickupRadiusKm,
  customDropoffEnabled,
  customDropoffRadiusKm,
  originPt,
  destPt,
  onMapClickPin,
  onMarkerDragEnd,
}: {
  stopPoints: StopEntry[];
  pathCoords: LatLngPoint[];
  pinTarget: PinTarget | null;
  mapTypeId: MapTypeId;
  customPickupEnabled: boolean;
  customPickupRadiusKm: number | null;
  customDropoffEnabled: boolean;
  customDropoffRadiusKm: number | null;
  originPt: LatLngPoint | null;
  destPt: LatLngPoint | null;
  onMapClickPin: (pt: LatLngPoint) => void;
  onMarkerDragEnd: (s: StopEntry, pt: LatLngPoint) => void;
}) {
  const map = useMap();
  const fittedRef = useRef(false);
  const overlaysRef = useRef<{
    markers: google.maps.Marker[];
    polylines: google.maps.Polyline[];
    circles: google.maps.Circle[];
  }>({ markers: [], polylines: [], circles: [] });
  const clickCbRef = useRef(onMapClickPin);
  clickCbRef.current = onMapClickPin;
  const dragCbRef = useRef(onMarkerDragEnd);
  dragCbRef.current = onMarkerDragEnd;

  useEffect(() => {
    if (!map) return;
    map.setMapTypeId(mapTypeId);
  }, [map, mapTypeId]);

  useEffect(() => {
    if (!map || !pinTarget) return;
    const listener = map.addListener('click', (e: google.maps.MapMouseEvent) => {
      if (!e.latLng) return;
      clickCbRef.current({
        lat: Math.round(e.latLng.lat() * 100000) / 100000,
        lng: Math.round(e.latLng.lng() * 100000) / 100000,
      });
    });
    return () => listener.remove();
  }, [map, pinTarget]);

  useEffect(() => {
    const bag = overlaysRef.current;
    const clearAll = () => {
      bag.markers.forEach((m) => m.setMap(null));
      bag.polylines.forEach((p) => p.setMap(null));
      bag.circles.forEach((c) => c.setMap(null));
      bag.markers = [];
      bag.polylines = [];
      bag.circles = [];
    };

    if (!map || typeof window === 'undefined' || !window.google?.maps) {
      clearAll();
      return clearAll;
    }
    clearAll();

    const gmaps = window.google.maps;
    const style = window.getComputedStyle(document.documentElement);
    const accent = style.getPropertyValue('--ps-accent').trim() || '#2563eb';
    const surface = style.getPropertyValue('--ps-surface').trim() || '#ffffff';
    const accentFg = style.getPropertyValue('--ps-accent-fg').trim() || '#ffffff';

    if (pathCoords.length >= 2) {
      bag.polylines.push(
        new gmaps.Polyline({
          map,
          path: pathCoords,
          geodesic: true,
          strokeColor: surface,
          strokeOpacity: 0.92,
          strokeWeight: 7,
          zIndex: 10,
        }),
        new gmaps.Polyline({
          map,
          path: pathCoords,
          geodesic: true,
          strokeColor: accent,
          strokeOpacity: 1,
          strokeWeight: 4,
          zIndex: 11,
        })
      );
    }

    if (customPickupEnabled && customPickupRadiusKm && customPickupRadiusKm > 0 && originPt) {
      bag.circles.push(
        new gmaps.Circle({
          map,
          center: originPt,
          radius: customPickupRadiusKm * 1000,
          fillColor: accent,
          fillOpacity: 0.1,
          strokeColor: accent,
          strokeOpacity: 0.55,
          strokeWeight: 1.5,
          clickable: false,
          zIndex: 5,
        })
      );
    }
    if (customDropoffEnabled && customDropoffRadiusKm && customDropoffRadiusKm > 0 && destPt) {
      bag.circles.push(
        new gmaps.Circle({
          map,
          center: destPt,
          radius: customDropoffRadiusKm * 1000,
          fillColor: accent,
          fillOpacity: 0.08,
          strokeColor: accent,
          strokeOpacity: 0.55,
          strokeWeight: 1.5,
          clickable: false,
          zIndex: 5,
        })
      );
    }

    for (const s of stopPoints) {
      const isTerm = s.kind === 'origin' || s.kind === 'destination';
      const marker = new gmaps.Marker({
        map,
        position: s.pt,
        draggable: true,
        title: `${s.badge}: ${s.label}${s.distanceKm ? ` (${s.distanceKm.toFixed(1)} km)` : ''} (drag to adjust)`,
        label: {
          text: s.badge,
          color: isTerm ? accentFg : '#0f172a',
          fontSize: isTerm ? '11px' : '11px',
          fontWeight: '800',
        },
        icon: {
          path: gmaps.SymbolPath.CIRCLE,
          scale: isTerm ? 14 : 11,
          fillColor: isTerm ? accent : '#ffffff',
          fillOpacity: 1,
          strokeColor: isTerm ? '#ffffff' : accent,
          strokeWeight: isTerm ? 2.5 : 2.8,
        },
        zIndex: isTerm ? 30 : 22 + (s.index ?? 0),
      });
      marker.addListener('dragend', (e: google.maps.MapMouseEvent) => {
        if (!e.latLng) return;
        dragCbRef.current(s, {
          lat: Math.round(e.latLng.lat() * 100000) / 100000,
          lng: Math.round(e.latLng.lng() * 100000) / 100000,
        });
      });
      bag.markers.push(marker);
    }

    if (!fittedRef.current && (pathCoords.length > 0 || stopPoints.length > 0)) {
      const bounds = new gmaps.LatLngBounds();
      for (const p of pathCoords) bounds.extend(p);
      for (const s of stopPoints) bounds.extend(s.pt);
      map.fitBounds(bounds, 48);
      fittedRef.current = true;
    }

    return clearAll;
  }, [
    map,
    stopPoints,
    pathCoords,
    customPickupEnabled,
    customPickupRadiusKm,
    customDropoffEnabled,
    customDropoffRadiusKm,
    originPt,
    destPt,
  ]);

  return null;
}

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
  onAddWaypointFromMap,
  onRoadLegsComputed,
  onWaypointOffsetApply,
  onPolylineChange,
}: RouteInteractiveMapBuilderProps) {
  const isHydrated = useHydrated();
  const [pinTarget, setPinTarget] = useState<PinTarget | null>(null);
  const [fetchingPath, setFetchingPath] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [providerBadge, setProviderBadge] = useState<'google_routes_v2' | 'osrm' | 'fallback' | null>(null);
  const [mapTypeId, setMapTypeId] = useState<MapTypeId>('roadmap');
  const [isExpanded, setIsExpanded] = useState(false);
  const autoRouteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCoordsRef = useRef<{
    origin?: LatLngPoint | null;
    dest?: LatLngPoint | null;
    waypoints?: BusRouteWaypoint[];
  }>({});

  useModalLock(isExpanded, () => setIsExpanded(false));

  useEffect(() => {
    if (!isExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isExpanded]);

  useEffect(() => {
    return () => {
      if (autoRouteTimerRef.current) clearTimeout(autoRouteTimerRef.current);
    };
  }, []);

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

  const stopPoints = useMemo<StopEntry[]>(() => {
    const out: StopEntry[] = [];
    if (originPt) {
      out.push({
        key: 'origin',
        badge: 'A',
        label: originCity || 'Origin',
        kind: 'origin',
        pt: originPt,
        distanceKm: 0,
      });
    }
    waypoints.forEach((wp, index) => {
      if (wp.lat != null && wp.lng != null && Number.isFinite(wp.lat) && Number.isFinite(wp.lng)) {
        out.push({
          key: `wp-${index}`,
          badge: String(index + 1),
          label: wp.stop_name || `Stop ${index + 1}`,
          kind: 'waypoint',
          pt: { lat: wp.lat, lng: wp.lng },
          index,
          distanceKm: wp.distance_km ?? null,
        });
      }
    });
    if (destPt) {
      out.push({
        key: 'destination',
        badge: 'B',
        label: destinationCity || 'Destination',
        kind: 'destination',
        pt: destPt,
        distanceKm: routeDistanceKm ?? null,
      });
    }
    return out;
  }, [originPt, originCity, waypoints, destPt, destinationCity, routeDistanceKm]);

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

  const suggestedEtas = useMemo(() => {
    if (!originPt) return [];
    return waypoints
      .map((wp, idx) => {
        if (wp.lat == null || wp.lng == null) return null;
        if (wp.distance_km && wp.distance_km > 0 && wp.offset_mins > 0) {
          return {
            idx,
            name: wp.stop_name || `Stop ${idx + 1}`,
            mins: wp.offset_mins,
            km: wp.distance_km,
          };
        }
        const est = estimateHillDriveMinsFromStraightLine(originPt, { lat: wp.lat, lng: wp.lng });
        return {
          idx,
          name: wp.stop_name || `Stop ${idx + 1}`,
          mins: est.mins,
          km: wp.distance_km ?? est.distanceKm,
        };
      })
      .filter((x): x is { idx: number; name: string; mins: number; km: number } => Boolean(x));
  }, [originPt, waypoints]);

  /** Server-backed Real Road Routing (Google Routes API v2 → OSRM free driving fallback). */
  const runRoadRouteFetch = useCallback(
    async (
      oPt: LatLngPoint | null,
      dPt: LatLngPoint | null,
      wps: BusRouteWaypoint[],
      silentIfMissing = false
    ) => {
      if (!oPt || !dPt) {
        if (!silentIfMissing) {
          setStatusNote('Pin both Origin and Destination first to calculate the real road path.');
        }
        return;
      }
      setFetchingPath(true);
      setStatusNote(null);
      try {
        const pinnedEntries = wps
          .map((wp, idx) => ({ wp, idx }))
          .filter((x) => x.wp.lat != null && x.wp.lng != null && Number.isFinite(x.wp.lat) && Number.isFinite(x.wp.lng));

        const res = await fetch('/api/maps/road-route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: oPt,
            destination: dPt,
            waypoints: pinnedEntries.map((x) => ({
              lat: x.wp.lat as number,
              lng: x.wp.lng as number,
              name: x.wp.stop_name,
            })),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          provider?: 'google_routes_v2' | 'google_directions' | 'osrm' | 'fallback';
          polyline?: string;
          totalDistanceKm?: number;
          totalDurationMins?: number;
          isRealRoad?: boolean;
          warning?: string;
          error?: string;
          legs?: Array<{
            distanceKm: number;
            durationMins: number;
            cumulativeDistanceKm: number;
            cumulativeDurationMins: number;
          }>;
        };

        if (!res.ok || !data.polyline) {
          throw new Error(data.error || 'Unable to reach road routing service.');
        }

        const km = Number(data.totalDistanceKm || 0);
        const mins = data.totalDurationMins ? Number(data.totalDurationMins) : undefined;
        onPolylineChange(data.polyline, km, mins);

        if (data.provider === 'google_routes_v2' || data.provider === 'google_directions') {
          setProviderBadge('google_routes_v2');
        } else if (data.provider === 'osrm') {
          setProviderBadge('osrm');
        } else {
          setProviderBadge('fallback');
        }

        if (onRoadLegsComputed && Array.isArray(data.legs) && data.legs.length >= pinnedEntries.length) {
          const updates: RoadLegUpdate[] = pinnedEntries.map((entry, i) => ({
            waypointIndex: entry.idx,
            distanceKm: Math.round(Number(data.legs![i].cumulativeDistanceKm || 0) * 10) / 10,
            durationMins: Math.max(
              5,
              Math.round(Number(data.legs![i].cumulativeDurationMins || 0) / 5) * 5
            ),
          }));
          onRoadLegsComputed(updates);
        }

        if (data.isRealRoad) {
          const srcLabel = data.provider === 'osrm' ? 'OSRM Highway' : 'Google Routes';
          setStatusNote(
            `Snapped to real road via ${srcLabel} · ${km.toFixed(1)} km${mins ? ` · ~${Math.floor(mins / 60)}h ${mins % 60}m` : ''} (cached — 0 public API calls).`
          );
        } else {
          const msg =
            data.warning ||
            'Road routing unavailable offline — showing approximate corridor line.';
          setStatusNote(msg);
          toast.info(msg);
        }
      } catch (err) {
        const ordered = [
          oPt,
          ...wps
            .filter((w) => w.lat != null && w.lng != null)
            .map((w) => ({ lat: w.lat as number, lng: w.lng as number })),
          dPt,
        ];
        const encoded = encodePolyline(ordered);
        let km = 0;
        for (let i = 1; i < ordered.length; i += 1) {
          km += haversineKm(ordered[i - 1], ordered[i]) * 1.32;
        }
        onPolylineChange(encoded, Math.round(km * 100) / 100);
        setProviderBadge('fallback');
        const msg =
          err instanceof Error
            ? `${err.message} Using approximate line until online.`
            : 'Road routing unavailable — using approximate line.';
        setStatusNote(msg);
        toast.info(msg);
      } finally {
        setFetchingPath(false);
      }
    },
    [onPolylineChange, onRoadLegsComputed]
  );

  const scheduleAutoRoadRoute = useCallback(
    (nextOrigin?: LatLngPoint | null, nextDest?: LatLngPoint | null, nextWps?: BusRouteWaypoint[]) => {
      pendingCoordsRef.current = {
        origin: nextOrigin ?? originPt,
        dest: nextDest ?? destPt,
        waypoints: nextWps ?? waypoints,
      };
      if (autoRouteTimerRef.current) clearTimeout(autoRouteTimerRef.current);
      autoRouteTimerRef.current = setTimeout(() => {
        const p = pendingCoordsRef.current;
        if (p.origin && p.dest) {
          void runRoadRouteFetch(p.origin, p.dest, p.waypoints || [], true);
        }
      }, 420);
    },
    [originPt, destPt, waypoints, runRoadRouteFetch]
  );

  const applyPinnedPoint = async (pt: LatLngPoint) => {
    if (!pinTarget) return;
    if (pinTarget.kind === 'origin') {
      onOriginChange(pt.lat, pt.lng);
      setStatusNote(`Pinned ${originCity || 'Origin'} — updating real road path…`);
      setPinTarget(null);
      scheduleAutoRoadRoute(pt, destPt, waypoints);
      return;
    }
    if (pinTarget.kind === 'destination') {
      onDestinationChange(pt.lat, pt.lng);
      setStatusNote(`Pinned ${destinationCity || 'Destination'} — updating real road path…`);
      setPinTarget(null);
      scheduleAutoRoadRoute(originPt, pt, waypoints);
      return;
    }
    if (pinTarget.kind === 'waypoint') {
      onWaypointPinChange(pinTarget.index, pt.lat, pt.lng);
      const nextWps = waypoints.map((w, i) =>
        i === pinTarget.index ? { ...w, lat: pt.lat, lng: pt.lng } : w
      );
      setStatusNote(`Pinned stop #${pinTarget.index + 1} — updating real road path…`);
      setPinTarget(null);
      scheduleAutoRoadRoute(originPt, destPt, nextWps);
      return;
    }

    // add_waypoint mode: reverse-geocode a clean stop name & insert in corridor order
    setPinTarget(null);
    let suggestedName = `Stop ${waypoints.length + 1}`;
    try {
      const res = await fetch(`/api/maps/road-route?lat=${pt.lat}&lng=${pt.lng}`);
      if (res.ok) {
        const d = (await res.json()) as { stopName?: string | null };
        if (d.stopName && d.stopName.trim()) {
          suggestedName = d.stopName.trim();
        }
      }
    } catch {
      // Keep fallback stop label
    }

    let insertIndex = waypoints.length;
    if (originPt && destPt) {
      const newRatio = projectPointRatio(pt, originPt, destPt);
      for (let i = 0; i < waypoints.length; i += 1) {
        const w = waypoints[i];
        if (w.lat != null && w.lng != null) {
          const wRatio = projectPointRatio({ lat: w.lat, lng: w.lng }, originPt, destPt);
          if (newRatio < wRatio) {
            insertIndex = i;
            break;
          }
        }
      }
    }

    if (onAddWaypointFromMap) {
      onAddWaypointFromMap(pt.lat, pt.lng, suggestedName, insertIndex);
      const synthetic: BusRouteWaypoint = {
        stop_name: suggestedName,
        offset_mins: 0,
        boarding_allowed: true,
        dropping_allowed: true,
        fare_mode: 'relative_delta',
        fare_delta_inr: 0,
        lat: pt.lat,
        lng: pt.lng,
      };
      const nextWps = [...waypoints];
      nextWps.splice(insertIndex, 0, synthetic);
      setStatusNote(`Added "${suggestedName}" on map — calculating road distance…`);
      scheduleAutoRoadRoute(originPt, destPt, nextWps);
    }
  };

  const handleMarkerDragEnd = (s: StopEntry, pt: LatLngPoint) => {
    if (s.kind === 'origin') {
      onOriginChange(pt.lat, pt.lng);
      setStatusNote(`Moved ${s.label} — snapping road path…`);
      scheduleAutoRoadRoute(pt, destPt, waypoints);
    } else if (s.kind === 'destination') {
      onDestinationChange(pt.lat, pt.lng);
      setStatusNote(`Moved ${s.label} — snapping road path…`);
      scheduleAutoRoadRoute(originPt, pt, waypoints);
    } else if (typeof s.index === 'number') {
      onWaypointPinChange(s.index, pt.lat, pt.lng);
      const nextWps = waypoints.map((w, i) =>
        i === s.index ? { ...w, lat: pt.lat, lng: pt.lng } : w
      );
      setStatusNote(`Moved ${s.label} — snapping road path…`);
      scheduleAutoRoadRoute(originPt, destPt, nextWps);
    }
  };

  // Fallback SVG projection ONLY when NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is absent
  const projection = useMemo(() => {
    const allPts = [...pathCoords, ...stopPoints.map((s) => s.pt)];
    if (allPts.length === 0) allPts.push(DEFAULT_CORRIDOR_CENTER);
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
    const kmToPx = (km: number) =>
      Math.max(8, Math.min(72, ((km / 111.32) / Math.max(0.0001, maxLat - minLat)) * height));
    return { width, height, project, unproject, kmToPx };
  }, [pathCoords, stopPoints]);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!pinTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const sx = ((e.clientX - rect.left) / rect.width) * projection.width;
    const sy = ((e.clientY - rect.top) / rect.height) * projection.height;
    void applyPinnedPoint(projection.unproject(sx, sy));
  };

  const handleApplyAllSuggested = () => {
    if (!onWaypointOffsetApply || suggestedEtas.length === 0) return;
    for (const s of suggestedEtas) {
      onWaypointOffsetApply(s.idx, s.mins);
    }
    setStatusNote(`Applied road +Mins to ${suggestedEtas.length} stop${suggestedEtas.length === 1 ? '' : 's'}.`);
  };

  const polylineSvgPoints = pathCoords
    .map((p) => {
      const pr = projection.project(p);
      return `${pr.x.toFixed(1)},${pr.y.toFixed(1)}`;
    })
    .join(' ');

  const activePinLabel = pinTarget
    ? pinTarget.kind === 'add_waypoint'
      ? 'new stop along route'
      : pinTarget.kind === 'origin'
        ? originCity || 'Origin'
        : pinTarget.kind === 'destination'
          ? destinationCity || 'Destination'
          : waypoints[pinTarget.index]?.stop_name || `Stop #${pinTarget.index + 1}`
    : '';

  const renderMapSurface = (heightClass: string) => (
    <div
      className={`relative overflow-hidden rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] ${heightClass}`}
    >
      {MAPS_API_KEY ? (
        <APIProvider apiKey={MAPS_API_KEY}>
          <GoogleMap
            defaultCenter={originPt || DEFAULT_CORRIDOR_CENTER}
            defaultZoom={9}
            gestureHandling="greedy"
            disableDefaultUI
            clickableIcons={false}
            style={{ width: '100%', height: '100%' }}
          >
            <GoogleRouteEditorOverlays
              stopPoints={stopPoints}
              pathCoords={pathCoords}
              pinTarget={pinTarget}
              mapTypeId={mapTypeId}
              customPickupEnabled={customPickupEnabled}
              customPickupRadiusKm={customPickupRadiusKm}
              customDropoffEnabled={customDropoffEnabled}
              customDropoffRadiusKm={customDropoffRadiusKm}
              originPt={originPt}
              destPt={destPt}
              onMapClickPin={(pt) => void applyPinnedPoint(pt)}
              onMarkerDragEnd={handleMarkerDragEnd}
            />
          </GoogleMap>
        </APIProvider>
      ) : (
        <svg
          viewBox={`0 0 ${projection.width} ${projection.height}`}
          onClick={handleSvgClick}
          className={`block w-full h-full select-none ${
            pinTarget ? 'cursor-crosshair' : 'cursor-default'
          }`}
          role="img"
          aria-label="Route corridor preview map"
        >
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
          {stopPoints.map((s) => {
            const p = projection.project(s.pt);
            const isTerminal = s.kind === 'origin' || s.kind === 'destination';
            return (
              <g key={s.key}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isTerminal ? 11 : 9}
                  fill={isTerminal ? 'var(--ps-accent)' : '#ffffff'}
                  stroke={isTerminal ? '#ffffff' : 'var(--ps-accent)'}
                  strokeWidth={isTerminal ? 2.5 : 2.5}
                />
                <text
                  x={p.x}
                  y={p.y + 3.5}
                  textAnchor="middle"
                  fill={isTerminal ? 'var(--ps-accent-fg)' : '#0f172a'}
                  fontSize="9"
                  fontWeight="800"
                >
                  {s.badge}
                </text>
              </g>
            );
          })}
        </svg>
      )}

      {/* Top-Right Controls: Map / Sat / Hybrid + Expand (always 100% unobstructed) */}
      <div className="absolute top-2 right-2 z-10 flex items-center gap-1.5">
        {MAPS_API_KEY && (
          <div className="inline-flex rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 p-0.5 shadow-sm backdrop-blur">
            {(['roadmap', 'satellite', 'hybrid'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setMapTypeId(t)}
                className={`min-h-[30px] rounded-md px-2 text-[10px] font-bold capitalize cursor-pointer ${
                  mapTypeId === t
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                    : 'text-[var(--ps-text-muted)]'
                }`}
              >
                {t === 'roadmap' ? 'Map' : t === 'satellite' ? 'Sat' : 'Hybrid'}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          data-testid="route-map-expand-btn"
          onClick={() => setIsExpanded((v) => !v)}
          aria-label={isExpanded ? 'Collapse map' : 'Expand map fullscreen'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)] shadow-sm backdrop-blur cursor-pointer hover:border-[var(--ps-accent)]"
        >
          {isExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Bottom-Center Active-Pin Banner (above Google watermark, zero overlap with top-right controls) */}
      {pinTarget && (
        <div
          data-testid="route-map-pin-banner"
          className="absolute bottom-7 left-1/2 -translate-x-1/2 z-10 inline-flex max-w-[calc(100%-24px)] items-center gap-1.5 rounded-full border border-[var(--ps-accent)]/60 bg-[var(--ps-surface)]/95 pl-3 pr-1.5 py-1.5 text-[11px] font-bold text-[var(--ps-text)] shadow-md backdrop-blur whitespace-nowrap"
        >
          <Compass className="h-3.5 w-3.5 text-[var(--ps-accent)] shrink-0" />
          <span className="truncate">Tap map to pin {activePinLabel}</span>
          <button
            type="button"
            onClick={() => setPinTarget(null)}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--ps-bg)] text-[var(--ps-text-muted)] cursor-pointer hover:text-[var(--ps-text)]"
            aria-label="Cancel pinning"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );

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
            {providerBadge === 'osrm' && (
              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300">
                Real Road
              </span>
            )}
          </p>
          <p className="text-[11px] text-[var(--ps-text-muted)] tabular-nums">
            {computedDistanceKm > 0
              ? `${computedDistanceKm.toFixed(1)} km road path · ${stopPoints.length} pinned · drag markers to snap`
              : 'Pin Origin, Stops & Destination to calculate real highway path.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onAddWaypointFromMap && (
            <button
              type="button"
              data-testid="route-add-stop-on-map-btn"
              onClick={() =>
                setPinTarget(pinTarget?.kind === 'add_waypoint' ? null : { kind: 'add_waypoint' })
              }
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-[11px] font-bold cursor-pointer transition-colors ${
                pinTarget?.kind === 'add_waypoint'
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{pinTarget?.kind === 'add_waypoint' ? 'Tap Map…' : 'Pick Stop on Map'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="route-fetch-road-path-btn"
            disabled={fetchingPath || !originPt || !destPt}
            onClick={() => void runRoadRouteFetch(originPt, destPt, waypoints)}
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

      {!isExpanded && renderMapSurface('h-[300px] sm:h-[360px]')}

      {/* Compact Per-Stop Pin List with Cumulative Road km */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        <button
          type="button"
          data-testid="pin-origin-btn"
          onClick={() =>
            setPinTarget(pinTarget?.kind === 'origin' ? null : { kind: 'origin' })
          }
          className={`flex min-h-[40px] items-center justify-between gap-2 rounded-xl border px-2.5 text-[11px] font-bold cursor-pointer transition-colors ${
            pinTarget?.kind === 'origin'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[10px] font-black text-[var(--ps-accent-fg)]">
              A
            </span>
            <span className="truncate">{originCity || 'Origin'}</span>
          </span>
          <span className="inline-flex items-center gap-1 shrink-0 text-[10px] opacity-85 tabular-nums">
            <span>0 km</span>
            <MapPin className="h-3 w-3" />
          </span>
        </button>

        {waypoints.map((wp, idx) => {
          const active = pinTarget?.kind === 'waypoint' && pinTarget.index === idx;
          const pinned = wp.lat != null && wp.lng != null;
          return (
            <button
              key={`${wp.stop_name}-${idx}`}
              type="button"
              data-testid={`pin-waypoint-btn-${idx}`}
              onClick={() =>
                setPinTarget(active ? null : { kind: 'waypoint', index: idx })
              }
              className={`flex min-h-[40px] items-center justify-between gap-2 rounded-xl border px-2.5 text-[11px] font-bold cursor-pointer transition-colors ${
                active
                  ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                  : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
              }`}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--ps-accent)] bg-[var(--ps-bg)] text-[10px] font-black text-[var(--ps-text)]">
                  {idx + 1}
                </span>
                <span className="truncate">{wp.stop_name || `Stop ${idx + 1}`}</span>
              </span>
              <span className="inline-flex items-center gap-1 shrink-0 text-[10px] opacity-85 tabular-nums">
                {wp.distance_km != null && wp.distance_km > 0 && (
                  <span>{wp.distance_km.toFixed(0)} km</span>
                )}
                <MapPin className="h-3 w-3" />
                {!pinned && <span>Set</span>}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          data-testid="pin-destination-btn"
          onClick={() =>
            setPinTarget(pinTarget?.kind === 'destination' ? null : { kind: 'destination' })
          }
          className={`flex min-h-[40px] items-center justify-between gap-2 rounded-xl border px-2.5 text-[11px] font-bold cursor-pointer transition-colors ${
            pinTarget?.kind === 'destination'
              ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
              : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--ps-accent)] text-[10px] font-black text-[var(--ps-accent-fg)]">
              B
            </span>
            <span className="truncate">{destinationCity || 'Destination'}</span>
          </span>
          <span className="inline-flex items-center gap-1 shrink-0 text-[10px] opacity-85 tabular-nums">
            {computedDistanceKm > 0 && <span>{computedDistanceKm.toFixed(0)} km</span>}
            <Navigation className="h-3 w-3" />
          </span>
        </button>
      </div>

      {/* Non-Truncated Suggested +Mins Chips + Apply All */}
      {suggestedEtas.length > 0 && onWaypointOffsetApply && (
        <div className="space-y-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--ps-text-muted)]">
              <Clock className="h-3 w-3 text-[var(--ps-accent)]" />
              <span>Road ETA &amp; distance from Origin</span>
            </span>
            <button
              type="button"
              data-testid="apply-all-suggested-etas-btn"
              onClick={handleApplyAllSuggested}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[var(--ps-accent)] px-2.5 text-[10.5px] font-extrabold text-[var(--ps-accent-fg)] cursor-pointer"
            >
              <Check className="h-3 w-3" />
              <span>Apply All Suggested +Mins</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {suggestedEtas.map((s) => (
              <button
                key={`eta-chip-${s.idx}`}
                type="button"
                data-testid={`suggest-eta-chip-${s.idx}`}
                onClick={() => onWaypointOffsetApply(s.idx, s.mins)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer tabular-nums"
              >
                <span>{s.name}</span>
                {s.km > 0 && (
                  <span className="text-[var(--ps-text-muted)] font-semibold">{s.km.toFixed(0)} km</span>
                )}
                <span className="text-[var(--ps-accent)]">+{s.mins}m</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {statusNote && (
        <p className="text-[11px] font-medium text-[var(--ps-text-muted)]">{statusNote}</p>
      )}

      {/* Fullscreen Expanded Map Modal (z-[116]) */}
      {isHydrated &&
        createPortal(
          <AnimatePresence>
            {isExpanded && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                role="dialog"
                aria-modal="true"
                aria-label="Expanded Route Corridor Map"
                className="fixed inset-0 z-[116] flex flex-col bg-[var(--ps-surface)] p-3 sm:p-4 gap-3 overscroll-none"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-[var(--ps-text)] truncate">
                      {originCity || 'Origin'} → {destinationCity || 'Destination'}
                    </h3>
                    <p className="text-[11px] text-[var(--ps-text-muted)]">
                      Drag pins or tap map to place stops
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onAddWaypointFromMap && (
                      <button
                        type="button"
                        aria-label="Pick stop on map"
                        data-testid="route-fullscreen-pick-stop-btn"
                        onClick={() =>
                          setPinTarget(
                            pinTarget?.kind === 'add_waypoint' ? null : { kind: 'add_waypoint' }
                          )
                        }
                        className={`inline-flex min-h-[44px] items-center gap-1 rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                          pinTarget?.kind === 'add_waypoint'
                            ? 'border-[var(--ps-accent)] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)]'
                            : 'border-[var(--ps-border)] bg-[var(--ps-bg)] text-[var(--ps-text)]'
                        }`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Pick Stop</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsExpanded(false)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3.5 text-xs font-bold text-[var(--ps-text)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                      <span>Done</span>
                    </button>
                  </div>
                </div>
                <div className="flex-1 min-h-0">{renderMapSurface('h-full')}</div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
