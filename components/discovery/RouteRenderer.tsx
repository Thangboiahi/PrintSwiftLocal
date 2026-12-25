'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { APIProviderContext, useMap, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  ArrowLeft,
  ArrowUpDown,
  Car,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Footprints,
  List,
  LocateFixed,
  MapPin,
  Navigation,
  Play,
  Share2,
  Truck,
  X,
} from 'lucide-react';
import { calculateDistanceMeters } from '@/lib/rules';
import { CHURACHANDPUR_SAMPLE_CENTER } from '@/lib/seed-data';
import { buildGoogleMapsDirectionsUrl, buildInAppDirectionsUrl } from '@/lib/map/directions';
import {
  buildStepsFromPath,
  estimateEtaSeconds,
  formatArrivalClock,
  formatDistanceShort,
  type ActiveNavigationSession,
  type NavigationTravelMode,
} from '@/lib/map/live-navigation';
import { ActionMenuDropdown } from '@/components/ui/ActionMenuDropdown';
import type { LatLngPoint } from '@/lib/types';

export interface RouteEstimateSummary {
  distanceText: string;
  durationText: string;
  destinationTitle: string;
}

export interface RouteRendererProps {
  origin: LatLngPoint | null;
  destination: LatLngPoint | null;
  destinationTitle?: string;
  mapCenter?: LatLngPoint;
  isSettingOrigin?: boolean;
  onSetOriginHere?: (originCoords: LatLngPoint) => void;
  onCancelSetOrigin?: () => void;
  onClearRoute?: () => void;
  onRouteCalculated?: (summary: RouteEstimateSummary | null) => void;
  onBookPickNDropForRoute?: (
    origin: { lat: number; lng: number; label: string },
    destination: { lat: number; lng: number; label: string }
  ) => void;
  onStartNavigation?: (session: ActiveNavigationSession) => void;
  enableLiveNavigation?: boolean;
}

/**
 * Churachandpur (Lamka) arterial road network nodes along Tedim Road (NH-2),
 * Tipaimukh Road, IB Road, Rengkai Road, and Tuibong corridors.
 * Used to synthesize realistic road-following multi-segment polylines whenever
 * the cloud Routes API is unavailable or restricted.
 */
const LAMKA_ARTERIAL_SPINE: LatLngPoint[] = [
  { lat: 24.3535, lng: 93.7042 }, // Mata / North Tedim Road
  { lat: 24.3472, lng: 93.7018 }, // Tuibong Secretariat Junction
  { lat: 24.3422, lng: 93.6998 }, // Tuibong Market Spine
  { lat: 24.3378, lng: 93.6987 }, // Police Station / Tipaimukh Junction
  { lat: 24.3335, lng: 93.6978 }, // New Bazar / Central Lamka Junction
  { lat: 24.3292, lng: 93.6966 }, // Zenhang Lamka / IB Road Junction
  { lat: 24.3248, lng: 93.6952 }, // Rengkai / Pearsonmun Junction
  { lat: 24.3195, lng: 93.6938 }, // Lanva / South Tedim Road
];

/**
 * Builds a multi-segment road-following path between origin and destination
 * aligned with Lamka's arterial grid and connector streets so routes follow
 * realistic road geometry instead of straight point-to-point lines.
 */
export function buildLamkaRoadRoutePath(
  origin: LatLngPoint,
  destination: LatLngPoint
): LatLngPoint[] {
  const dLat = destination.lat - origin.lat;
  const dLng = destination.lng - origin.lng;
  const straightDist = calculateDistanceMeters(origin, destination);

  if (straightDist < 45) {
    return [origin, destination];
  }

  // Project origin and destination onto the nearest arterial spine nodes
  let nearestOriginIdx = 0;
  let nearestOriginDist = Infinity;
  let nearestDestIdx = 0;
  let nearestDestDist = Infinity;

  LAMKA_ARTERIAL_SPINE.forEach((node, idx) => {
    const oDist = calculateDistanceMeters(origin, node);
    if (oDist < nearestOriginDist) {
      nearestOriginDist = oDist;
      nearestOriginIdx = idx;
    }
    const dDist = calculateDistanceMeters(destination, node);
    if (dDist < nearestDestDist) {
      nearestDestDist = dDist;
      nearestDestIdx = idx;
    }
  });

  const path: LatLngPoint[] = [origin];

  // Feeder connector from origin toward arterial corridor (street-grid dogleg)
  const originSpineNode = LAMKA_ARTERIAL_SPINE[nearestOriginIdx];
  const destSpineNode = LAMKA_ARTERIAL_SPINE[nearestDestIdx];

  if (nearestOriginIdx !== nearestDestIdx && straightDist > 220) {
    const entryConnector: LatLngPoint = {
      lat: Number((origin.lat * 0.35 + originSpineNode.lat * 0.65).toFixed(6)),
      lng: Number((origin.lng * 0.2 + originSpineNode.lng * 0.8).toFixed(6)),
    };
    path.push(entryConnector);

    const step = nearestOriginIdx < nearestDestIdx ? 1 : -1;
    for (
      let i = nearestOriginIdx;
      step > 0 ? i <= nearestDestIdx : i >= nearestDestIdx;
      i += step
    ) {
      path.push(LAMKA_ARTERIAL_SPINE[i]);
    }

    const exitConnector: LatLngPoint = {
      lat: Number(
        (destSpineNode.lat * 0.65 + destination.lat * 0.35).toFixed(6)
      ),
      lng: Number(
        (destSpineNode.lng * 0.8 + destination.lng * 0.2).toFixed(6)
      ),
    };
    path.push(exitConnector);
  } else {
    // Local collector road multi-turn path for shorter cross-neighborhood hops
    const turn1: LatLngPoint = {
      lat: Number((origin.lat + dLat * 0.28).toFixed(6)),
      lng: Number((origin.lng + dLng * 0.08).toFixed(6)),
    };
    const turn2: LatLngPoint = {
      lat: Number((origin.lat + dLat * 0.56).toFixed(6)),
      lng: Number((origin.lng + dLng * 0.52).toFixed(6)),
    };
    const turn3: LatLngPoint = {
      lat: Number((origin.lat + dLat * 0.84).toFixed(6)),
      lng: Number((origin.lng + dLng * 0.92).toFixed(6)),
    };
    path.push(turn1, turn2, turn3);
  }

  path.push(destination);
  return path;
}

function calculatePathDistanceMeters(path: LatLngPoint[]): number {
  if (path.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += calculateDistanceMeters(path[i - 1], path[i]);
  }
  return Math.max(50, Math.round(total));
}

function formatRouteSummaryFromMetrics(
  distanceMeters: number,
  durationSeconds: number,
  destinationTitle: string
): RouteEstimateSummary {
  const safeDistance = Math.max(50, Math.round(distanceMeters));
  const distanceText =
    safeDistance >= 1000
      ? `${(safeDistance / 1000).toFixed(1)} km`
      : `${safeDistance} m`;
  const minutes = Math.max(1, Math.round(durationSeconds / 60));
  const durationText =
    minutes >= 60
      ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min`
      : `${minutes} min`;

  return {
    distanceText,
    durationText,
    destinationTitle,
  };
}

function computeRoadPathEstimate(
  path: LatLngPoint[],
  destinationTitle: string
): RouteEstimateSummary {
  const roadMeters = calculatePathDistanceMeters(path);
  // Average urban speed in Lamka ~25 km/h (~6.94 m/s)
  const durationSeconds = Math.max(60, Math.round(roadMeters / 6.94));
  return formatRouteSummaryFromMetrics(
    roadMeters,
    durationSeconds,
    destinationTitle
  );
}

interface ModernRoutesComputeResult {
  routes?: Array<{
    path?: Array<google.maps.LatLng | google.maps.LatLngLiteral>;
    distanceMeters?: number;
    durationMillis?: number;
    viewport?: google.maps.LatLngBounds;
    createPolylines?: () => google.maps.Polyline[];
  }>;
}

interface ModernRoutesLibrary {
  Route?: {
    computeRoutes?: (request: {
      origin: google.maps.LatLngLiteral;
      destination: google.maps.LatLngLiteral;
      travelMode: string;
      fields: string[];
    }) => Promise<ModernRoutesComputeResult>;
  };
}

interface OriginPlaceSuggestion {
  id: string;
  label: string;
  sublabel: string;
  coords?: LatLngPoint;
  placeId?: string;
}

const LAMKA_ORIGIN_LANDMARKS: OriginPlaceSuggestion[] = [
  {
    id: 'lamka-new-bazar',
    label: 'Central Lamka (New Bazar)',
    sublabel: 'New Bazar Bus Parking, Tedim Road',
    coords: { lat: 24.3335, lng: 93.6978 },
  },
  {
    id: 'lamka-tuibong',
    label: 'Tuibong Stand',
    sublabel: 'Tuibong Mini Secretariat, NH-2 North Corridor',
    coords: { lat: 24.3472, lng: 93.7018 },
  },
  {
    id: 'lamka-rengkai',
    label: 'Rengkai Bridge Junction',
    sublabel: 'Rengkai Road, East Lamka',
    coords: { lat: 24.3248, lng: 93.6952 },
  },
  {
    id: 'lamka-zenhang',
    label: 'Zenhang Lamka Market',
    sublabel: 'IB Road / Tipaimukh Junction',
    coords: { lat: 24.3292, lng: 93.6966 },
  },
  {
    id: 'lamka-hospital',
    label: 'District Hospital Churachandpur',
    sublabel: 'IB Road, Hiangtam Lamka',
    coords: { lat: 24.3318, lng: 93.6934 },
  },
  {
    id: 'lamka-pearsonmun',
    label: 'Pearsonmun Village Gate',
    sublabel: 'West Lamka Foothills',
    coords: { lat: 24.3215, lng: 93.6885 },
  },
];

function GoogleMapsRouteBridge({
  onBridgeReady,
}: {
  onBridgeReady: (ctx: {
    map: google.maps.Map | null;
    routesLibrary: ReturnType<typeof useMapsLibrary>;
    placesLibrary: ReturnType<typeof useMapsLibrary>;
  }) => void;
}) {
  const map = useMap();
  const routesLibrary = useMapsLibrary('routes');
  const placesLibrary = useMapsLibrary('places');

  useEffect(() => {
    onBridgeReady({ map, routesLibrary, placesLibrary });
  }, [map, routesLibrary, placesLibrary, onBridgeReady]);

  return null;
}

export function RouteRenderer({
  origin,
  destination,
  destinationTitle = 'Selected Listing',
  mapCenter,
  isSettingOrigin = false,
  onSetOriginHere,
  onCancelSetOrigin,
  onClearRoute,
  onRouteCalculated,
  onBookPickNDropForRoute,
  onStartNavigation,
  enableLiveNavigation = true,
}: RouteRendererProps) {
  const hasApiProvider = Boolean(React.useContext(APIProviderContext));
  const [gmBridge, setGmBridge] = useState<{
    map: google.maps.Map | null;
    routesLibrary: ReturnType<typeof useMapsLibrary>;
    placesLibrary: ReturnType<typeof useMapsLibrary>;
  }>({ map: null, routesLibrary: null, placesLibrary: null });
  const map = hasApiProvider ? gmBridge.map : null;
  const routesLibrary = hasApiProvider ? gmBridge.routesLibrary : null;
  const placesLibrary = hasApiProvider ? gmBridge.placesLibrary : null;
  const activePolylinesRef = useRef<google.maps.Polyline[]>([]);
  const [travelMode, setTravelMode] = useState<NavigationTravelMode>('DRIVING');
  const computedRouteRef = useRef<{
    path: LatLngPoint[];
    distanceMeters: number;
    durationSeconds: number;
  } | null>(null);
  const [routeSummary, setRouteSummary] =
    useState<RouteEstimateSummary | null>(null);
  const [internalManualOrigin, setInternalManualOrigin] =
    useState<LatLngPoint | null>(null);
  const [internalManualDestination, setInternalManualDestination] =
    useState<LatLngPoint | null>(null);
  const [originLabel, setOriginLabel] = useState<string>(
    origin ? 'Your Location' : ''
  );
  const [originSource, setOriginSource] = useState<
    'gps' | 'manual' | 'fallback_pending'
  >(origin ? 'gps' : 'fallback_pending');
  const originSourceRef = useRef<'gps' | 'manual' | 'fallback_pending'>(
    origin ? 'gps' : 'fallback_pending'
  );
  useEffect(() => {
    originSourceRef.current = originSource;
  }, [originSource]);
  const [originStatus, setOriginStatus] = useState<
    'locating' | 'ready' | 'needs_origin'
  >(origin ? 'ready' : 'locating');
  const [customDestinationLabel, setCustomDestinationLabel] =
    useState<string>('');
  const [liveMapCenter, setLiveMapCenter] = useState<LatLngPoint | null>(null);
  const [isEditingOrigin, setIsEditingOrigin] = useState(false);
  const [showStepsPreview, setShowStepsPreview] = useState(false);
  const [routeShared, setRouteShared] = useState(false);
  const [isDropPinMode, setIsDropPinMode] = useState(false);
  const [originQuery, setOriginQuery] = useState('');
  const [destinationQuery, setDestinationQuery] = useState('');
  const [activeInputField, setActiveInputField] = useState<
    'origin' | 'destination'
  >('origin');
  const [placeSuggestions, setPlaceSuggestions] = useState<
    OriginPlaceSuggestion[]
  >(LAMKA_ORIGIN_LANDMARKS.slice(0, 4));

  const requestGpsOrigin = React.useCallback(
    (forceOverrideManual = false) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.geolocation ||
        typeof navigator.geolocation.getCurrentPosition !== 'function'
      ) {
        setOriginStatus('needs_origin');
        setOriginSource('fallback_pending');
        setIsEditingOrigin(true);
        return;
      }
      if (!forceOverrideManual && originSourceRef.current === 'manual') return;
      setOriginStatus('locating');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!forceOverrideManual && originSourceRef.current === 'manual') {
            return;
          }
          const pt: LatLngPoint = {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
          };
          originSourceRef.current = 'gps';
          setOriginSource('gps');
          setOriginStatus('ready');
          setInternalManualOrigin(pt);
          setOriginLabel('Your Location');
          setIsEditingOrigin(false);
          onSetOriginHere?.(pt);
        },
        () => {
          if (!forceOverrideManual && originSourceRef.current === 'manual') {
            return;
          }
          setOriginStatus('needs_origin');
          setOriginSource('fallback_pending');
          setIsEditingOrigin(true);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    },
    [onSetOriginHere]
  );

  // Sync parent GPS location or auto-locate once on open (NEVER overwrite manual selection)
  const hasAutoLocatedRef = useRef(false);
  useEffect(() => {
    if (origin && originSourceRef.current !== 'manual') {
      originSourceRef.current = 'gps';
      setOriginSource('gps');
      setOriginStatus('ready');
      setOriginLabel((prev) => prev || 'Your Location');
      return;
    }
    if (!origin && !internalManualOrigin && !hasAutoLocatedRef.current) {
      hasAutoLocatedRef.current = true;
      requestGpsOrigin(false);
    }
  }, [origin, internalManualOrigin, requestGpsOrigin]);

  // Capture-phase Escape closes the origin picker sheet cleanly
  useEffect(() => {
    if (!isEditingOrigin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setIsEditingOrigin(false);
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [isEditingOrigin]);

  // Strict v42h: NEVER silently substitute New Bazar as user's GPS route origin
  const effectiveOrigin =
    isSettingOrigin || isDropPinMode
      ? null
      : internalManualOrigin || origin || null;

  const effectiveDestination = internalManualDestination || destination;
  const effectiveDestinationTitle =
    customDestinationLabel || destinationTitle || 'Selected Listing';

  const showManualOriginPicker =
    Boolean(effectiveDestination) && (isSettingOrigin || isDropPinMode);

  const onRouteCalculatedRef = useRef(onRouteCalculated);
  useEffect(() => {
    onRouteCalculatedRef.current = onRouteCalculated;
  }, [onRouteCalculated]);

  useEffect(() => {
    if (!map || !showManualOriginPicker) return;
    const syncCenter = () => {
      const c = map.getCenter();
      if (c) {
        setLiveMapCenter({
          lat: Number(c.lat().toFixed(6)),
          lng: Number(c.lng().toFixed(6)),
        });
      }
    };
    const centerListener = map.addListener('center_changed', syncCenter);
    const idleListener = map.addListener('idle', syncCenter);
    return () => {
      centerListener.remove();
      idleListener.remove();
    };
  }, [map, showManualOriginPicker]);

  // Allow clicking directly on the map to drop a new origin pin when in drop-pin mode
  useEffect(() => {
    if (!map || !effectiveDestination || !showManualOriginPicker) {
      return;
    }
    const clickListener = map.addListener(
      'click',
      (ev: google.maps.MapMouseEvent) => {
        if (!ev.latLng) return;
        const droppedCoords: LatLngPoint = {
          lat: Number(ev.latLng.lat().toFixed(6)),
          lng: Number(ev.latLng.lng().toFixed(6)),
        };
        setInternalManualOrigin(droppedCoords);
        setOriginLabel(
          `Dropped Pin (${droppedCoords.lat.toFixed(4)}°, ${droppedCoords.lng.toFixed(4)}°)`
        );
        setIsDropPinMode(false);
        onSetOriginHere?.(droppedCoords);
      }
    );
    return () => {
      clickListener.remove();
    };
  }, [map, effectiveDestination, showManualOriginPicker, onSetOriginHere]);

  // Query Google Maps Places Autocomplete + local Lamka landmarks when user types an origin or destination
  const activeSearchText =
    activeInputField === 'destination' ? destinationQuery : originQuery;

  useEffect(() => {
    const trimmed = activeSearchText.trim();
    const localMatches = trimmed
      ? LAMKA_ORIGIN_LANDMARKS.filter(
          (item) =>
            item.label.toLowerCase().includes(trimmed.toLowerCase()) ||
            item.sublabel.toLowerCase().includes(trimmed.toLowerCase())
        )
      : LAMKA_ORIGIN_LANDMARKS.slice(0, 4);

    if (!trimmed || !placesLibrary || typeof google === 'undefined') {
      queueMicrotask(() => {
        setPlaceSuggestions(localMatches);
      });
      return;
    }

    let cancelled = false;

    const runAutocomplete = async () => {
      try {
        if (
          typeof google.maps?.places?.AutocompleteService === 'function'
        ) {
          const service = new google.maps.places.AutocompleteService();
          service.getPlacePredictions(
            {
              input: trimmed,
              locationBias: new google.maps.Circle({
                center: CHURACHANDPUR_SAMPLE_CENTER,
                radius: 15000,
              }),
            },
            (predictions, status) => {
              if (cancelled) return;
              if (
                status === google.maps.places.PlacesServiceStatus.OK &&
                Array.isArray(predictions) &&
                predictions.length > 0
              ) {
                const remoteItems: OriginPlaceSuggestion[] = predictions
                  .slice(0, 4)
                  .map((p) => ({
                    id: p.place_id,
                    placeId: p.place_id,
                    label:
                      p.structured_formatting?.main_text || p.description,
                    sublabel:
                      p.structured_formatting?.secondary_text ||
                      'Google Places',
                  }));
                setPlaceSuggestions(
                  [...localMatches, ...remoteItems].slice(0, 5)
                );
              } else {
                setPlaceSuggestions(localMatches);
              }
            }
          );
          return;
        }
      } catch {
        // Fallback to local landmark matches
      }

      if (!cancelled) {
        setPlaceSuggestions(localMatches);
      }
    };

    void runAutocomplete();

    return () => {
      cancelled = true;
    };
  }, [activeSearchText, placesLibrary]);

  useEffect(() => {
    const clearPolylines = () => {
      activePolylinesRef.current.forEach((poly) => poly.setMap(null));
      activePolylinesRef.current = [];
    };

    if (!effectiveOrigin || !effectiveDestination) {
      clearPolylines();
      return;
    }

    const roadNetworkPath = buildLamkaRoadRoutePath(
      effectiveOrigin,
      effectiveDestination
    );

    if (!map || typeof google === 'undefined' || !google.maps) {
      const roadMeters = calculatePathDistanceMeters(roadNetworkPath);
      const durationSecs = estimateEtaSeconds(roadMeters, travelMode);
      computedRouteRef.current = {
        path: roadNetworkPath,
        distanceMeters: roadMeters,
        durationSeconds: durationSecs,
      };
      const est = formatRouteSummaryFromMetrics(
        roadMeters,
        durationSecs,
        effectiveDestinationTitle
      );
      queueMicrotask(() => {
        setRouteSummary(est);
        onRouteCalculatedRef.current?.(est);
      });
      return;
    }

    let cancelled = false;

    const renderPathOnMap = (
      pathPoints: Array<google.maps.LatLng | google.maps.LatLngLiteral>,
      viewport?: google.maps.LatLngBounds
    ) => {
      if (cancelled || !map || typeof google === 'undefined' || !google.maps) {
        return;
      }
      clearPolylines();

      // Outer casing for crisp road visibility across all map styles
      const casingPolyline = new google.maps.Polyline({
        path: pathPoints,
        geodesic: false,
        strokeColor: '#0c4a6e',
        strokeOpacity: 0.85,
        strokeWeight: 8,
        zIndex: 910,
        map,
      });

      // Inner primary route polyline
      const primaryPolyline = new google.maps.Polyline({
        path: pathPoints,
        geodesic: false,
        strokeColor: '#0284c7',
        strokeOpacity: 0.98,
        strokeWeight: 5,
        zIndex: 920,
        map,
      });

      activePolylinesRef.current = [casingPolyline, primaryPolyline];

      const routeBoundsPadding = { top: 118, right: 44, bottom: 196, left: 44 };
      if (viewport) {
        map.fitBounds(viewport, routeBoundsPadding);
      } else {
        const bounds = new google.maps.LatLngBounds();
        pathPoints.forEach((pt) => bounds.extend(pt));
        map.fitBounds(bounds, routeBoundsPadding);
      }
    };

    const drawRoadNetworkFallback = () => {
      if (cancelled) return;
      renderPathOnMap(roadNetworkPath);
      const roadMeters = calculatePathDistanceMeters(roadNetworkPath);
      const durationSecs = estimateEtaSeconds(roadMeters, travelMode);
      computedRouteRef.current = {
        path: roadNetworkPath,
        distanceMeters: roadMeters,
        durationSeconds: durationSecs,
      };
      const est = formatRouteSummaryFromMetrics(
        roadMeters,
        durationSecs,
        effectiveDestinationTitle
      );
      setRouteSummary(est);
      onRouteCalculatedRef.current?.(est);
    };

    const computeModernRoute = async () => {
      const modernRoutesLib = routesLibrary as unknown as
        | ModernRoutesLibrary
        | null;
      const routeClass = modernRoutesLib?.Route;

      if (routeClass && typeof routeClass.computeRoutes === 'function') {
        try {
          const response = await routeClass.computeRoutes({
            origin: {
              lat: effectiveOrigin.lat,
              lng: effectiveOrigin.lng,
            },
            destination: {
              lat: effectiveDestination.lat,
              lng: effectiveDestination.lng,
            },
            travelMode,
            fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
          });

          if (cancelled) return;

          const primaryRoute = response?.routes?.[0];
          if (primaryRoute?.path && primaryRoute.path.length >= 2) {
            renderPathOnMap(primaryRoute.path, primaryRoute.viewport);
            const normalizedPath: LatLngPoint[] = primaryRoute.path.map((pt) => {
              const gPt = pt as google.maps.LatLng;
              return typeof gPt.lat === 'function'
                ? { lat: gPt.lat(), lng: gPt.lng() }
                : (pt as google.maps.LatLngLiteral);
            });
            const distanceMeters =
              typeof primaryRoute.distanceMeters === 'number' &&
              primaryRoute.distanceMeters > 0
                ? primaryRoute.distanceMeters
                : calculatePathDistanceMeters(roadNetworkPath);
            const durationSeconds =
              typeof primaryRoute.durationMillis === 'number' &&
              primaryRoute.durationMillis > 0
                ? Math.round(primaryRoute.durationMillis / 1000)
                : estimateEtaSeconds(distanceMeters, travelMode);

            computedRouteRef.current = {
              path: normalizedPath,
              distanceMeters,
              durationSeconds,
            };

            const summary = formatRouteSummaryFromMetrics(
              distanceMeters,
              durationSeconds,
              effectiveDestinationTitle
            );
            setRouteSummary(summary);
            onRouteCalculatedRef.current?.(summary);
            return;
          }
        } catch {
          // Gracefully fall back to multi-segment road network path without legacy DirectionsService errors
        }
      }

      drawRoadNetworkFallback();
    };

    void computeModernRoute();

    return () => {
      cancelled = true;
      clearPolylines();
    };
  }, [
    map,
    routesLibrary,
    effectiveOrigin,
    effectiveDestination,
    effectiveDestinationTitle,
    travelMode,
  ]);

  const applyNewOrigin = (coords: LatLngPoint, labelText: string) => {
    setInternalManualOrigin(coords);
    originSourceRef.current = 'manual';
    setOriginSource('manual');
    setOriginStatus('ready');
    setOriginLabel(labelText);
    setOriginQuery(labelText);
    setIsDropPinMode(false);
    setIsEditingOrigin(false);
    onSetOriginHere?.(coords);
  };

  const applyNewDestination = (coords: LatLngPoint, labelText: string) => {
    setInternalManualDestination(coords);
    setCustomDestinationLabel(labelText);
    setDestinationQuery(labelText);
  };

  const resolveTextToLocation = (
    rawQuery: string,
    targetField: 'origin' | 'destination'
  ) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;

    const applyFn =
      targetField === 'destination' ? applyNewDestination : applyNewOrigin;

    // 1. Parse direct "lat, lng" coordinate input if entered
    const coordMatch = trimmed.match(
      /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/
    );
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        applyFn(
          { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) },
          `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`
        );
        return;
      }
    }

    // 2. Check local Lamka landmarks
    const matchedLandmark = LAMKA_ORIGIN_LANDMARKS.find(
      (item) =>
        item.label.toLowerCase().includes(trimmed.toLowerCase()) ||
        item.sublabel.toLowerCase().includes(trimmed.toLowerCase())
    );
    if (matchedLandmark?.coords) {
      applyFn(matchedLandmark.coords, matchedLandmark.label);
      return;
    }

    // 3. Geocode with Google Maps Geocoder if available
    if (typeof google !== 'undefined' && google.maps?.Geocoder) {
      const geocoder = new google.maps.Geocoder();
      geocoder.geocode(
        { address: `${trimmed}, Churachandpur, Manipur` },
        (results, status) => {
          const loc = results?.[0]?.geometry?.location;
          if (status === 'OK' && loc) {
            applyFn(
              {
                lat: Number(loc.lat().toFixed(6)),
                lng: Number(loc.lng().toFixed(6)),
              },
              trimmed
            );
          } else {
            applyFn(CHURACHANDPUR_SAMPLE_CENTER, trimmed);
          }
        }
      );
      return;
    }

    applyFn(CHURACHANDPUR_SAMPLE_CENTER, trimmed);
  };

  const handleSelectPlaceSuggestion = (suggestion: OriginPlaceSuggestion) => {
    const applyFn =
      activeInputField === 'destination' ? applyNewDestination : applyNewOrigin;

    if (suggestion.coords) {
      applyFn(suggestion.coords, suggestion.label);
      return;
    }

    if (
      suggestion.placeId &&
      typeof google !== 'undefined' &&
      google.maps?.Geocoder
    ) {
      const geocoder = new google.maps.Geocoder();
      geocoder.geocode({ placeId: suggestion.placeId }, (results, status) => {
        const loc = results?.[0]?.geometry?.location;
        if (status === 'OK' && loc) {
          applyFn(
            {
              lat: Number(loc.lat().toFixed(6)),
              lng: Number(loc.lng().toFixed(6)),
            },
            suggestion.label
          );
        } else {
          applyFn(CHURACHANDPUR_SAMPLE_CENTER, suggestion.label);
        }
      });
      return;
    }

    applyFn(CHURACHANDPUR_SAMPLE_CENTER, suggestion.label);
  };

  const handleRouteFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (originQuery.trim()) {
      resolveTextToLocation(originQuery, 'origin');
    }
    if (destinationQuery.trim()) {
      resolveTextToLocation(destinationQuery, 'destination');
    }
  };

  const handleConfirmCentralOrigin = () => {
    let resolvedCenter =
      mapCenter || liveMapCenter || CHURACHANDPUR_SAMPLE_CENTER;
    if (map) {
      const c = map.getCenter();
      if (c) {
        resolvedCenter = {
          lat: Number(c.lat().toFixed(6)),
          lng: Number(c.lng().toFixed(6)),
        };
      }
    }
    applyNewOrigin(
      resolvedCenter,
      `Map Pin (${resolvedCenter.lat.toFixed(4)}°, ${resolvedCenter.lng.toFixed(4)}°)`
    );
  };

  const formattedOriginDisplay =
    originStatus === 'locating' && !effectiveOrigin
      ? 'Locating your position…'
      : originStatus === 'needs_origin' && !effectiveOrigin
        ? 'Choose starting point (GPS off)'
        : originLabel ||
          (originSource === 'gps' && effectiveOrigin
            ? 'Your Location'
            : effectiveOrigin
              ? `${effectiveOrigin.lat.toFixed(4)}°, ${effectiveOrigin.lng.toFixed(4)}°`
              : 'Choose starting point');

  // Drop-Pin Mode UI: Fixed center crosshair/pin + "Set Origin Here"
  if (showManualOriginPicker && effectiveDestination) {
    const activeCoords =
      mapCenter || liveMapCenter || CHURACHANDPUR_SAMPLE_CENTER;
    return (
      <>
        <div
          data-testid="manual-origin-center-pin"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
        >
          <div className="relative flex flex-col items-center">
            <div className="mb-1.5 rounded-full border border-sky-400/50 bg-slate-950/95 px-2.5 py-0.5 text-[10px] font-bold text-white shadow-lg backdrop-blur-md whitespace-nowrap">
              Starting Point ({activeCoords.lat.toFixed(4)}°,{' '}
              {activeCoords.lng.toFixed(4)}°)
            </div>
            <div className="relative flex items-center justify-center">
              <span className="absolute h-10 w-10 rounded-full border border-sky-400/50 bg-sky-500/10 animate-pulse" />
              <Crosshair className="h-7 w-7 text-sky-400 drop-shadow-[0_2px_6px_rgba(2,132,199,0.85)]" />
              <div className="absolute -top-5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-sky-600 text-white shadow-lg">
                <MapPin className="h-3.5 w-3.5" />
              </div>
              <span className="h-2 w-2 rounded-full bg-amber-400 ring-2 ring-slate-950" />
            </div>
          </div>
        </div>

        <motion.div
          drag
          dragMomentum={false}
          whileDrag={{ scale: 1.02 }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          data-testid="set-starting-point-banner"
          role="region"
          aria-label="Set Starting Point for Directions"
          className="pointer-events-auto absolute top-[120px] left-1/2 z-20 flex -translate-x-1/2 flex-col gap-2.5 rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-4 py-3 text-xs text-[var(--ps-text)] shadow-2xl backdrop-blur-md w-[min(92vw,440px)] cursor-grab active:cursor-grabbing"
        >
          <div className="w-10 h-1.5 bg-[var(--ps-border)] rounded-full mx-auto mb-2" />
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]">
              <Crosshair className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-bold text-[var(--ps-text)] leading-tight">
                Set Starting Point
              </div>
              <div className="text-[10px] text-[var(--ps-text-muted)] truncate">
                Pan map, click to drop pin, or type custom route to{' '}
                {effectiveDestinationTitle}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleConfirmCentralOrigin}
                data-testid="set-origin-here-btn"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-theme-primary px-3 py-1.5 text-[11px] font-bold text-[hsl(var(--color-primary-foreground))] shadow-sm transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-ring)] whitespace-nowrap"
              >
                <Navigation className="h-3 w-3" />
                <span>Set Origin Here</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDropPinMode(false);
                  if (onCancelSetOrigin) {
                    onCancelSetOrigin();
                  } else {
                    onClearRoute?.();
                  }
                }}
                aria-label="Cancel setting starting point"
                title="Cancel"
                data-testid="cancel-starting-point-btn"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface-alt)] hover:text-[var(--ps-text)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      </>
    );
  }

  const hasPendingOrigin = !effectiveOrigin && Boolean(effectiveDestination);

  if (!effectiveDestination || (!hasPendingOrigin && (!effectiveOrigin || !routeSummary))) {
    return hasApiProvider ? (
      <GoogleMapsRouteBridge onBridgeReady={setGmBridge} />
    ) : null;
  }

  const handleSwapRouteEndpoints = () => {
    if (!effectiveOrigin || !effectiveDestination) return;
    const prevOrigin = effectiveOrigin;
    const prevDest = effectiveDestination;
    const prevOriginLabel = formattedOriginDisplay;
    const prevDestLabel = effectiveDestinationTitle;
    originSourceRef.current = 'manual';
    setOriginSource('manual');
    setOriginStatus('ready');
    setInternalManualOrigin(prevDest);
    setOriginLabel(prevDestLabel);
    setOriginQuery(prevDestLabel);
    setInternalManualDestination(prevOrigin);
    setCustomDestinationLabel(prevOriginLabel);
    setDestinationQuery(prevOriginLabel);
    onSetOriginHere?.(prevDest);
  };

  const handleClearAllRoute = () => {
    setIsEditingOrigin(false);
    setShowStepsPreview(false);
    setIsDropPinMode(false);
    setInternalManualOrigin(null);
    setInternalManualDestination(null);
    setOriginLabel('');
    setCustomDestinationLabel('');
    originSourceRef.current = 'fallback_pending';
    setOriginSource('fallback_pending');
    setOriginStatus('locating');
    hasAutoLocatedRef.current = false;
    setRouteSummary(null);
    onRouteCalculatedRef.current?.(null);
    onClearRoute?.();
  };

  const handleShareRoute = async () => {
    if (!effectiveDestination) return;
    const url =
      typeof window !== 'undefined'
        ? `${window.location.origin}${buildInAppDirectionsUrl({
            lat: effectiveDestination.lat,
            lng: effectiveDestination.lng,
            label: effectiveDestinationTitle,
          })}`
        : '';
    if (!url) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setRouteShared(true);
        window.setTimeout(() => setRouteShared(false), 2200);
      }
    } catch {
      // Ignore clipboard failures gracefully
    }
  };

  const previewSteps = !effectiveOrigin
    ? []
    : computedRouteRef.current && computedRouteRef.current.path.length >= 2
      ? buildStepsFromPath(computedRouteRef.current.path, effectiveDestinationTitle)
      : buildStepsFromPath(
          buildLamkaRoadRoutePath(effectiveOrigin, effectiveDestination),
          effectiveDestinationTitle
        );
  const previewDurationSecs = !effectiveOrigin
    ? 0
    : computedRouteRef.current?.durationSeconds ??
      estimateEtaSeconds(
        computedRouteRef.current?.distanceMeters ??
          calculatePathDistanceMeters(
            buildLamkaRoadRoutePath(effectiveOrigin, effectiveDestination)
          ),
        travelMode
      );
  const gmapsExternalUrl = buildGoogleMapsDirectionsUrl({
    lat: effectiveDestination.lat,
    lng: effectiveDestination.lng,
    label: effectiveDestinationTitle,
  });

  return (
    <>
      {hasApiProvider && <GoogleMapsRouteBridge onBridgeReady={setGmBridge} />}

      {/* 1. Sleek Top Route Header Bar (replaces Explore search bar) */}
      <motion.div
        initial={{ y: -18, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.2 }}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        data-testid="route-top-header-bar"
        className="pointer-events-auto fixed top-0 inset-x-0 z-[52] border-b border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)] shadow-sm backdrop-blur-md px-2.5 sm:px-4 py-2"
      >
        <div className="mx-auto w-full max-w-4xl flex items-center gap-2">
          <button
            type="button"
            onClick={handleClearAllRoute}
            aria-label="Exit directions back to Explore"
            data-testid="clear-route-btn"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          {/* Compact From -> To Pill */}
          <button
            type="button"
            onClick={() => setIsEditingOrigin((prev) => !prev)}
            data-testid="edit-route-origin-btn"
            aria-expanded={isEditingOrigin}
            className={`flex-1 min-w-0 min-h-[44px] rounded-xl border px-3 py-1.5 text-left transition-colors cursor-pointer ${
              hasPendingOrigin && originStatus === 'needs_origin'
                ? 'border-[var(--ps-accent)] bg-[var(--ps-accent-soft)]'
                : 'border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)]/45'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ps-text)] truncate">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  originStatus === 'locating' && hasPendingOrigin
                    ? 'bg-[var(--ps-accent)] animate-pulse'
                    : originSource === 'gps' && effectiveOrigin
                      ? 'bg-emerald-500'
                      : 'bg-theme-primary'
                }`}
                aria-hidden="true"
              />
              <span data-testid="route-origin-label" className="truncate">
                {formattedOriginDisplay}
              </span>
              <span className="text-[var(--ps-text-muted)] shrink-0">→</span>
              <span className="truncate">{effectiveDestinationTitle}</span>
            </div>
            <div className="text-[10px] text-[var(--ps-text-muted)] truncate mt-0.5">
              {originStatus === 'locating' && hasPendingOrigin
                ? 'Checking device GPS — or tap to choose a start point'
                : originStatus === 'needs_origin' && hasPendingOrigin
                  ? 'GPS off — pick a starting point below'
                  : isEditingOrigin
                    ? 'Tap to hide route inputs'
                    : 'Tap to edit starting point or destination'}
            </div>
          </button>

          <button
            type="button"
            onClick={handleSwapRouteEndpoints}
            disabled={hasPendingOrigin}
            aria-label="Swap starting point and destination"
            title="Swap endpoints"
            data-testid="route-swap-btn"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-[var(--ps-text)] hover:border-[var(--ps-accent)]/50 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <ArrowUpDown className="h-4 w-4" />
          </button>

          {/* Compact Travel Mode Toggle */}
          <div className="hidden sm:inline-flex rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setTravelMode('DRIVING')}
              data-testid="route-mode-drive-btn"
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                travelMode === 'DRIVING'
                  ? 'bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-xs border border-[var(--ps-border)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Car className="w-3.5 h-3.5 shrink-0" />
              <span>Drive</span>
            </button>
            <button
              type="button"
              onClick={() => setTravelMode('WALKING')}
              data-testid="route-mode-walk-btn"
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                travelMode === 'WALKING'
                  ? 'bg-[var(--ps-surface)] text-[var(--ps-text)] shadow-xs border border-[var(--ps-border)]'
                  : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
              }`}
            >
              <Footprints className="w-3.5 h-3.5 shrink-0" />
              <span>Walk</span>
            </button>
          </div>
        </div>

        {/* Expandable Inline Search / Pin Customizer */}
        {(isEditingOrigin || (hasPendingOrigin && originStatus === 'needs_origin')) && (
          <div
            data-testid="route-origin-editor"
            className="mx-auto w-full max-w-4xl mt-2 pt-2 border-t border-[var(--ps-border)] space-y-2 max-h-[55dvh] overflow-y-auto overscroll-contain"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => requestGpsOrigin(true)}
                data-testid="route-use-gps-btn"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-theme-primary/12 border border-[var(--ps-accent)]/35 px-3 text-[11px] font-bold text-[var(--ps-accent)] hover:bg-theme-primary/20 transition-colors cursor-pointer"
              >
                <LocateFixed className="h-3.5 w-3.5 shrink-0" />
                <span>Use My GPS Location</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEditingOrigin(false);
                  setIsDropPinMode(true);
                }}
                data-testid="route-origin-drop-pin-btn"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-3 text-[11px] font-semibold text-[var(--ps-text)] whitespace-nowrap transition-colors cursor-pointer"
              >
                <Crosshair className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span>Pick on Map</span>
              </button>
            </div>

            <form onSubmit={handleRouteFormSubmit} className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="relative flex items-center">
                  <MapPin className="w-3.5 h-3.5 text-[var(--ps-accent)] absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    value={originQuery}
                    onFocus={() => setActiveInputField('origin')}
                    onChange={(e) => {
                      setActiveInputField('origin');
                      setOriginQuery(e.target.value);
                    }}
                    placeholder={`From: ${formattedOriginDisplay}`}
                    aria-label="Custom origin address or landmark"
                    data-testid="route-origin-autocomplete-input"
                    className="w-full min-h-[42px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-theme-primary focus:outline-none"
                  />
                </div>
                <div className="relative flex items-center">
                  <Navigation className="w-3.5 h-3.5 text-[var(--ps-accent)] absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    value={destinationQuery}
                    onFocus={() => setActiveInputField('destination')}
                    onChange={(e) => {
                      setActiveInputField('destination');
                      setDestinationQuery(e.target.value);
                    }}
                    placeholder={`To: ${effectiveDestinationTitle}`}
                    aria-label="Custom destination address or landmark"
                    data-testid="route-destination-autocomplete-input"
                    className="w-full min-h-[42px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] pl-9 pr-3 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-theme-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                {!hasPendingOrigin && (
                  <button
                    type="button"
                    onClick={() => setIsEditingOrigin(false)}
                    className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--ps-border)] px-3 text-[11px] font-semibold text-[var(--ps-text-muted)] cursor-pointer"
                  >
                    Done
                  </button>
                )}
                <button
                  type="submit"
                  data-testid="apply-origin-query-btn"
                  className="inline-flex min-h-[38px] items-center rounded-xl bg-theme-primary hover:opacity-90 px-3.5 text-[11px] font-bold text-[hsl(var(--color-primary-foreground))] whitespace-nowrap shadow-xs transition-opacity cursor-pointer"
                >
                  Update Route
                </button>
              </div>
            </form>

            {placeSuggestions.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ps-text-muted)]">
                  Stand &amp; Hub Shortcuts
                </div>
                <div
                  data-testid="route-origin-suggestions"
                  className="flex flex-wrap gap-1.5 pt-0.5"
                >
                  {placeSuggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectPlaceSuggestion(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:border-theme-primary/40 px-2.5 py-1.5 text-left text-[11px] font-semibold text-[var(--ps-text)] transition-colors cursor-pointer"
                    >
                      <MapPin className="h-3 w-3 text-[var(--ps-accent)] shrink-0" />
                      <span className="truncate max-w-[160px]">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </motion.div>

      {/* 2. Bottom-Docked Compact Route Summary Card (Unobstructed Center Map) */}
      {!hasPendingOrigin && routeSummary && effectiveOrigin && (
      <motion.div
        initial={{ y: 24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.22 }}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        data-testid="active-route-summary-banner"
        className="pointer-events-auto fixed z-[48] inset-x-0 bottom-[60px] px-2.5 pb-1.5 sm:px-4 lg:inset-x-auto lg:bottom-5 lg:left-5 lg:w-[410px] lg:p-0"
      >
        <div className="mx-auto w-full max-w-[520px] rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/96 text-[var(--ps-text)] shadow-2xl backdrop-blur-md p-3 sm:p-3.5 space-y-2.5">
          {/* Mobile-only compact Drive / Walk pills inside top of card if narrow */}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-xl font-black tracking-tight text-theme-primary tabular-nums leading-none">
                  {routeSummary.durationText}
                </span>
                <span className="text-xs font-semibold text-[var(--ps-text-muted)] tabular-nums">
                  {routeSummary.distanceText} · Arrive {formatArrivalClock(previewDurationSecs)}
                </span>
              </div>
              {routeShared && (
                <p className="mt-0.5 text-[11px] font-bold text-theme-primary">
                  Route link copied!
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowStepsPreview((prev) => !prev)}
              data-testid="route-preview-steps-toggle"
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] px-2.5 text-[11px] font-bold text-[var(--ps-text)] hover:border-[var(--ps-accent)]/45 transition-colors cursor-pointer"
            >
              <List className="h-3.5 w-3.5" />
              <span>Steps</span>
              {showStepsPreview ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronUp className="h-3 w-3" />
              )}
            </button>
          </div>

          {/* Mobile mode pill switcher (since desktop shows in top header bar) */}
          <div className="flex sm:hidden items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTravelMode('DRIVING')}
              className={`flex-1 min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
                travelMode === 'DRIVING'
                  ? 'bg-[var(--ps-accent-soft)] border-[var(--ps-border)] text-[var(--ps-accent)]'
                  : 'bg-[var(--ps-surface-alt)] border-[var(--ps-border)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Car className="w-3.5 h-3.5" />
              <span>Drive / 2W</span>
            </button>
            <button
              type="button"
              onClick={() => setTravelMode('WALKING')}
              className={`flex-1 min-h-[36px] inline-flex items-center justify-center gap-1 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
                travelMode === 'WALKING'
                  ? 'bg-[var(--ps-accent-soft)] border-[var(--ps-border)] text-[var(--ps-accent)]'
                  : 'bg-[var(--ps-surface-alt)] border-[var(--ps-border)] text-[var(--ps-text-muted)]'
              }`}
            >
              <Footprints className="w-3.5 h-3.5" />
              <span>Walk</span>
            </button>
          </div>

          {/* Optional expandable preview steps */}
          {showStepsPreview && (
            <div className="max-h-40 overflow-y-auto overscroll-contain rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] divide-y divide-[var(--ps-border)] px-3 py-1">
              {previewSteps.map((st, idx) => (
                <div key={st.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                  <span className="font-semibold text-[var(--ps-text)] leading-snug">
                    {idx + 1}. {st.instruction}
                  </span>
                  <span className="text-[11px] text-[var(--ps-text-muted)] tabular-nums shrink-0">
                    {st.maneuver === 'arrive' ? 'End' : formatDistanceShort(st.distanceMeters)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Row 2: Single Balanced Action Row (Start | Pick N Drop | More Menu) */}
          <div className="flex items-center gap-2">
            {enableLiveNavigation && onStartNavigation && (
              <button
                type="button"
                data-testid="start-live-navigation-btn"
                onClick={() => {
                  const cached = computedRouteRef.current;
                  const fallbackPath = buildLamkaRoadRoutePath(
                    effectiveOrigin,
                    effectiveDestination
                  );
                  const path =
                    cached && cached.path.length >= 2 ? cached.path : fallbackPath;
                  const distanceMeters =
                    cached?.distanceMeters ?? calculatePathDistanceMeters(path);
                  const durationSeconds =
                    cached?.durationSeconds ?? estimateEtaSeconds(distanceMeters, travelMode);
                  onStartNavigation({
                    origin: effectiveOrigin,
                    destination: effectiveDestination,
                    originLabel: formattedOriginDisplay,
                    destinationTitle: effectiveDestinationTitle,
                    travelMode,
                    path,
                    steps: buildStepsFromPath(path, effectiveDestinationTitle),
                    totalDistanceMeters: distanceMeters,
                    totalDurationSeconds: durationSeconds,
                  });
                }}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-theme-primary hover:opacity-90 text-[hsl(var(--color-primary-foreground))] text-xs font-extrabold shadow-sm transition-opacity inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true" />
                <span>Start</span>
              </button>
            )}

            {onBookPickNDropForRoute && (
              <button
                type="button"
                data-testid="route-book-pick-n-drop-btn"
                onClick={() =>
                  onBookPickNDropForRoute(
                    {
                      lat: effectiveOrigin.lat,
                      lng: effectiveOrigin.lng,
                      label: formattedOriginDisplay,
                    },
                    {
                      lat: effectiveDestination.lat,
                      lng: effectiveDestination.lng,
                      label: effectiveDestinationTitle,
                    }
                  )
                }
                className="min-h-[44px] px-3.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] hover:border-[var(--ps-accent)]/45 text-[var(--ps-text)] text-xs font-bold transition-colors inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Truck className="w-3.5 h-3.5 text-[var(--ps-accent)] shrink-0" aria-hidden="true" />
                <span>Pick N Drop</span>
              </button>
            )}

            <ActionMenuDropdown
              showDotsOnly
              align="right"
              testId="route-more-actions-menu"
              items={[
                {
                  id: 'gmaps',
                  label: 'Google Maps',
                  description: 'Open route in Google Maps app',
                  icon: <ExternalLink className="h-4 w-4" />,
                  href: gmapsExternalUrl,
                  external: true,
                },
                {
                  id: 'share',
                  label: 'Share Route',
                  description: 'Copy in-app directions link',
                  icon: <Share2 className="h-4 w-4" />,
                  onClick: () => void handleShareRoute(),
                },
              ]}
            />
          </div>
        </div>
      </motion.div>
      )}
    </>
  );
}

export default RouteRenderer;
