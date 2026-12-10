'use client';

import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import { createPortal } from 'react-dom';
import {
  Map as GoogleMap,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  MousePointerClick,
  Navigation,
  PenTool,
  RotateCcw,
  Ruler,
  Trash2,
  X,
} from 'lucide-react';
import { InteractiveVectorMap } from '@/components/shared/InteractiveVectorMap';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { LocalityTreeSelect } from '@/components/ui/LocalityTreeSelect';
import { useModalLock } from '@/hooks/useModalLock';
import {
  formatLocalityBreadcrumb,
  resolveLocalityCoordinates,
  type LocalityNode,
} from '@/lib/geography/localityTree';
import {
  CHURACHANDPUR_FALLBACK_CENTER,
  HIGH_ACCURACY_GPS_OPTIONS,
  computePolygonGeometry,
  copyTextToClipboard,
  formatCoordinates,
  normalizeLatLng,
  roundCoord,
  validateLatLngStrings,
} from '@/lib/maps/coordinates';
import {
  DEFAULT_FALLBACK_MAP_ID,
  resolveCloudMapConfiguration,
  sanitizeMapId,
} from '@/lib/map-cloud-styles';
import { useMapsAvailability } from '@/lib/maps-context';
import {
  formatArea,
  formatLinearDistance,
  shouldShowPlotAndBoundary,
} from '@/lib/rules';
import { useAppStore } from '@/lib/store';
import { getSupabaseClient } from '@/lib/supabase/client';
import {
  PLOT_SNAP_TOLERANCE_M,
  clipPolygonAgainstNeighbors,
  distanceMeters,
  parsePlotRing,
  snapPointToNeighbors,
  type NeighborPlot,
} from '@/lib/maps/plot-snap';
import type { DrawnShape, LatLngPoint, PropertyType } from '@/lib/types';
import type { ListingVertical } from '@/lib/verticals/types';

export type MapCoordinatePickerMode = 'point' | 'polygon';

export interface QuickLocalityOption {
  id: string;
  label: string;
  lat: number;
  lng: number;
  zoom?: number;
}

export interface MapCoordinatePickerProps {
  mode?: MapCoordinatePickerMode;
  coordinates: LatLngPoint;
  onChangeCoordinates: (next: LatLngPoint) => void;
  zoom?: number;
  onChangeZoom?: (nextZoom: number) => void;
  showZoomControl?: boolean;
  quickLocalities?: QuickLocalityOption[];
  hubCenter?: LatLngPoint | null;
  hubLabel?: string;
  localityCenter?: LatLngPoint | null;
  localityLabel?: string;
  listingVertical?: ListingVertical;
  propertyType?: PropertyType;
  hasAssociatedPlot?: boolean;
  boundaryPolygon?: LatLngPoint[];
  onChangeBoundaryPolygon?: (
    polygon: LatLngPoint[],
    computedAreaSqm: number,
    computedAreaSqft: number
  ) => void;
  showExactPin?: boolean;
  onChangeShowExactPin?: (next: boolean) => void;
  submitAttempted?: boolean;
  allowExpand?: boolean;
  /**
   * v31a: When true, renders a lightweight Location & Plot Summary Card inline
   * (pin coords, locality breadcrumb, live Plot Area in sq.ft/m²/Sangam/Acres,
   * perimeter, Exact Pin Privacy switch, and "Open Precision Map & Boundary Editor" CTA)
   * so scrolling Step 1 on mobile never traps touch gestures inside Google Maps.
   */
  summaryOnly?: boolean;
  label?: string;
  helperText?: string;
  className?: string;
  /**
   * v40r: Real-estate polygon editor — the listing to exclude when loading
   * neighbour plots for ghost outlines / 5 m snap / overlap auto-clip.
   * Passing the prop (even `null` for a new listing) enables neighbour snapping.
   */
  snapExcludeListingId?: string | null;
  /** v40r: Enables the "Measure to Main Road" 2-point ruler; receives whole meters. */
  onMeasureMainRoad?: (meters: number) => void;
}

function arePolygonsEqual(a: LatLngPoint[], b: LatLngPoint[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      Math.abs(a[i].lat - b[i].lat) > 1e-6 ||
      Math.abs(a[i].lng - b[i].lng) > 1e-6
    ) {
      return false;
    }
  }
  return true;
}

type PickerMapTypeId = 'satellite' | 'hybrid' | 'roadmap';

interface MapInstanceControllerProps {
  mapInstanceId: string;
  mapTypeId: PickerMapTypeId;
  panRequest: { center: LatLngPoint; zoom?: number; seq: number } | null;
  polygonEnabled: boolean;
  polygonTool: 'draw' | 'select';
  boundaryPolygon: LatLngPoint[];
  onPolygonChangeFromDraw: (nextPolygon: LatLngPoint[], fromFinish?: boolean) => void;
  onMapIdleCenter: (center: LatLngPoint, zoom: number) => void;
  onMapReady?: (map: google.maps.Map | null) => void;
  neighbors?: NeighborPlot[];
  rulerActive?: boolean;
  rulerPoints?: LatLngPoint[];
  onRulerPoint?: (pt: LatLngPoint) => void;
}

const EMPTY_NEIGHBORS: NeighborPlot[] = [];
const EMPTY_POINTS: LatLngPoint[] = [];

function readPolygonPathPoints(polygon: google.maps.Polygon): LatLngPoint[] {
  const path = polygon.getPath();
  if (!path) return [];
  const pts: LatLngPoint[] = [];
  const len = path.getLength();
  for (let i = 0; i < len; i += 1) {
    const ll = path.getAt(i);
    if (!ll) continue;
    const lat = roundCoord(ll.lat(), 6);
    const lng = roundCoord(ll.lng(), 6);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      pts.push({ lat, lng });
    }
  }
  return pts;
}

function MapInstanceController({
  mapInstanceId,
  mapTypeId,
  panRequest,
  polygonEnabled,
  polygonTool,
  boundaryPolygon,
  onPolygonChangeFromDraw,
  onMapIdleCenter,
  onMapReady,
  neighbors = EMPTY_NEIGHBORS,
  rulerActive = false,
  rulerPoints = EMPTY_POINTS,
  onRulerPoint,
}: MapInstanceControllerProps) {
  const neighborsRef = useRef<NeighborPlot[]>(neighbors);
  const rulerActiveRef = useRef(rulerActive);
  const onRulerPointRef = useRef(onRulerPoint);
  useEffect(() => {
    neighborsRef.current = neighbors;
    rulerActiveRef.current = rulerActive;
    onRulerPointRef.current = onRulerPoint;
  }, [neighbors, rulerActive, onRulerPoint]);
  const map = useMap(mapInstanceId);
  const lastSeqRef = useRef<number>(0);
  const polygonRef = useRef<google.maps.Polygon | null>(null);
  const pathListenersRef = useRef<google.maps.MapsEventListener[]>([]);
  const draftPolylineRef = useRef<google.maps.Polyline | null>(null);
  const draftMarkersRef = useRef<google.maps.Marker[]>([]);
  const internalSyncRef = useRef<boolean>(false);
  const onPolygonChangeRef = useRef(onPolygonChangeFromDraw);
  const onMapIdleRef = useRef(onMapIdleCenter);
  const boundaryRef = useRef<LatLngPoint[]>(boundaryPolygon);

  useEffect(() => {
    onPolygonChangeRef.current = onPolygonChangeFromDraw;
  }, [onPolygonChangeFromDraw]);

  useEffect(() => {
    onMapIdleRef.current = onMapIdleCenter;
  }, [onMapIdleCenter]);

  useEffect(() => {
    boundaryRef.current = boundaryPolygon;
  }, [boundaryPolygon]);

  useEffect(() => {
    onMapReady?.(map ?? null);
    return () => {
      onMapReady?.(null);
    };
  }, [map, onMapReady]);

  // Sync mapTypeId imperatively without remounting the map instance
  useEffect(() => {
    if (!map) return;
    try {
      map.setMapTypeId(mapTypeId);
    } catch {
      // Ignore if map is still initializing
    }
  }, [map, mapTypeId]);

  // Programmatic pan/zoom sync
  useEffect(() => {
    if (!map || !panRequest || panRequest.seq === lastSeqRef.current) return;
    lastSeqRef.current = panRequest.seq;
    map.panTo(panRequest.center);
    if (typeof panRequest.zoom === 'number' && Number.isFinite(panRequest.zoom)) {
      map.setZoom(Math.min(20, Math.max(3, Math.round(panRequest.zoom))));
    }
  }, [map, panRequest]);

  // Commit exact center coordinates strictly on idle
  useEffect(() => {
    if (!map) return;
    const listener = map.addListener('idle', () => {
      const center = map.getCenter();
      const zoom = map.getZoom();
      if (!center) return;
      onMapIdleRef.current(
        {
          lat: roundCoord(center.lat(), 6),
          lng: roundCoord(center.lng(), 6),
        },
        typeof zoom === 'number' ? Math.min(20, Math.max(3, Math.round(zoom))) : 16
      );
    });
    return () => {
      listener.remove();
    };
  }, [map]);

  // Helper to attach path vertex edit listeners to the persistent Polygon instance
  const bindPolygonListeners = useCallback((poly: google.maps.Polygon) => {
    pathListenersRef.current.forEach((l) => l.remove());
    pathListenersRef.current = [];

    const syncFromGooglePolygon = () => {
      if (internalSyncRef.current) return;
      const raw = readPolygonPathPoints(poly);
      const next =
        neighborsRef.current.length > 0
          ? raw.map((pt) => snapPointToNeighbors(pt, neighborsRef.current).point)
          : raw;
      if (next.length >= 3 && !arePolygonsEqual(next, boundaryRef.current)) {
        boundaryRef.current = next;
        onPolygonChangeRef.current(next, false);
      }
    };

    const path = poly.getPath();
    if (path) {
      pathListenersRef.current.push(
        path.addListener('set_at', syncFromGooglePolygon),
        path.addListener('insert_at', syncFromGooglePolygon),
        path.addListener('remove_at', syncFromGooglePolygon)
      );
    }
    pathListenersRef.current.push(
      poly.addListener('dragend', syncFromGooglePolygon)
    );
  }, []);

  // v35a: Single persistent google.maps.Polygon ref attached to map — NEVER unmounted on Draw <-> Edit switch
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const poly = new google.maps.Polygon({
      paths: boundaryRef.current.length >= 3 ? boundaryRef.current : [],
      strokeColor: '#059669',
      strokeOpacity: 0.95,
      strokeWeight: 2.5,
      fillColor: '#10b981',
      fillOpacity: 0.24,
      editable: false,
      draggable: false,
      clickable: false,
      zIndex: 20,
      map: boundaryRef.current.length >= 3 ? map : null,
    });

    polygonRef.current = poly;
    bindPolygonListeners(poly);

    return () => {
      pathListenersRef.current.forEach((l) => l.remove());
      pathListenersRef.current = [];
      poly.setMap(null);
      if (polygonRef.current === poly) {
        polygonRef.current = null;
      }
    };
  }, [map, bindPolygonListeners]);

  // Sync vertices & in-place editable/draggable state without clearing or unmounting the polygon
  useEffect(() => {
    const poly = polygonRef.current;
    if (!map || !poly || typeof google === 'undefined' || !google.maps) return;

    const isEditableNow =
      polygonEnabled && polygonTool === 'select' && boundaryPolygon.length >= 3;

    if (boundaryPolygon.length >= 3) {
      const currentGooglePts = readPolygonPathPoints(poly);
      if (!arePolygonsEqual(currentGooglePts, boundaryPolygon)) {
        internalSyncRef.current = true;
        try {
          poly.setPath(boundaryPolygon);
          bindPolygonListeners(poly);
        } finally {
          internalSyncRef.current = false;
        }
      }
      if (poly.getMap() !== map) {
        poly.setMap(map);
      }
      poly.setEditable(isEditableNow);
      poly.setDraggable(isEditableNow);
      poly.setOptions({
        clickable: isEditableNow,
        strokeColor: isEditableNow ? '#047857' : '#059669',
        strokeWeight: isEditableNow ? 3 : 2.5,
        fillOpacity: isEditableNow ? 0.28 : polygonEnabled ? 0.22 : 0.16,
      });
    } else {
      poly.setEditable(false);
      poly.setDraggable(false);
      poly.setMap(null);
    }
  }, [map, boundaryPolygon, polygonEnabled, polygonTool, bindPolygonListeners]);

  // Render crisp corner markers + connecting line while tracing the first 1-2 corners in Draw mode
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    draftMarkersRef.current.forEach((m) => m.setMap(null));
    draftMarkersRef.current = [];
    if (draftPolylineRef.current) {
      draftPolylineRef.current.setMap(null);
      draftPolylineRef.current = null;
    }

    if (!polygonEnabled || boundaryPolygon.length === 0 || boundaryPolygon.length >= 3) {
      return;
    }

    if (boundaryPolygon.length === 2) {
      draftPolylineRef.current = new google.maps.Polyline({
        path: boundaryPolygon,
        strokeColor: '#059669',
        strokeOpacity: 0.95,
        strokeWeight: 2.5,
        clickable: false,
        map,
      });
    }

    draftMarkersRef.current = boundaryPolygon.map(
      (pt) =>
        new google.maps.Marker({
          position: pt,
          map,
          clickable: false,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 6,
            fillColor: '#059669',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 2,
          },
        })
    );

    return () => {
      draftMarkersRef.current.forEach((m) => m.setMap(null));
      draftMarkersRef.current = [];
      if (draftPolylineRef.current) {
        draftPolylineRef.current.setMap(null);
        draftPolylineRef.current = null;
      }
    };
  }, [map, polygonEnabled, boundaryPolygon]);

  // v40r: Faint ghost outlines of neighbouring plots (non-clickable) for snap guidance
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    if (!polygonEnabled || neighbors.length === 0) return;
    const ghosts = neighbors
      .filter((n) => n.polygon.length >= 3)
      .map(
        (n) =>
          new google.maps.Polygon({
            paths: n.polygon,
            strokeColor: '#FFFFFF',
            strokeOpacity: 0.75,
            strokeWeight: 1.5,
            fillColor: '#FFFFFF',
            fillOpacity: 0.07,
            clickable: false,
            zIndex: 5,
            map,
          })
      );
    return () => {
      ghosts.forEach((g) => g.setMap(null));
    };
  }, [map, polygonEnabled, neighbors]);

  // v40r: Road ruler overlay (2 points + dashed line)
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    if (!rulerActive || rulerPoints.length === 0) return;
    const markers = rulerPoints.map(
      (pt) =>
        new google.maps.Marker({
          position: pt,
          map,
          clickable: false,
          zIndex: 40,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 6,
            fillColor: '#f59e0b',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 2,
          },
        })
    );
    const line =
      rulerPoints.length >= 2
        ? new google.maps.Polyline({
            path: rulerPoints,
            strokeOpacity: 0,
            clickable: false,
            zIndex: 39,
            icons: [
              {
                icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: '#f59e0b', scale: 3 },
                offset: '0',
                repeat: '12px',
              },
            ],
            map,
          })
        : null;
    return () => {
      markers.forEach((m) => m.setMap(null));
      line?.setMap(null);
    };
  }, [map, rulerActive, rulerPoints]);

  // v40r: Ruler click capture (takes precedence over draw / pin taps)
  useEffect(() => {
    if (!map || !rulerActive) return;
    const listener = map.addListener('click', (ev: google.maps.MapMouseEvent) => {
      const latLng = ev.latLng;
      if (!latLng) return;
      onRulerPointRef.current?.({
        lat: roundCoord(latLng.lat(), 6),
        lng: roundCoord(latLng.lng(), 6),
      });
    });
    return () => {
      listener.remove();
    };
  }, [map, rulerActive]);

  // Map click handler in Draw mode appends vertices smoothly without wiping existing vertices
  useEffect(() => {
    if (!map || !polygonEnabled || polygonTool !== 'draw') return;
    const listener = map.addListener('click', (ev: google.maps.MapMouseEvent) => {
      if (rulerActiveRef.current) return;
      const latLng = ev.latLng;
      if (!latLng) return;
      const rawPt: LatLngPoint = {
        lat: roundCoord(latLng.lat(), 6),
        lng: roundCoord(latLng.lng(), 6),
      };
      const nextPt =
        neighborsRef.current.length > 0
          ? snapPointToNeighbors(rawPt, neighborsRef.current).point
          : rawPt;
      const nextPoly = [...boundaryRef.current, nextPt];
      boundaryRef.current = nextPoly;
      onPolygonChangeRef.current(nextPoly, false);
    });
    return () => {
      listener.remove();
    };
  }, [map, polygonEnabled, polygonTool]);

  return null;
}

export function MapCoordinatePicker({
  mode = 'point',
  coordinates,
  onChangeCoordinates,
  zoom,
  onChangeZoom,
  showZoomControl = false,
  hubCenter,
  hubLabel,
  localityCenter,
  localityLabel,
  listingVertical = 'general',
  propertyType = 'plot_land',
  hasAssociatedPlot = true,
  boundaryPolygon = [],
  onChangeBoundaryPolygon,
  showExactPin = true,
  onChangeShowExactPin,
  submitAttempted = false,
  allowExpand = true,
  summaryOnly = false,
  label,
  helperText,
  className = '',
  snapExcludeListingId,
  onMeasureMainRoad,
}: MapCoordinatePickerProps) {
  const reactId = useId().replace(/:/g, '');
  const compactMapId = `dd-coord-picker-compact-${reactId}`;
  const expandedMapId = `dd-coord-picker-expanded-${reactId}`;

  const mounted = useHydrated();

  const {
    mapStyle,
    mapAppearance,
    configuredMapId,
    configuredLightMapId,
    configuredDarkMapId,
    useVectorStylePreview,
  } = useAppStore();
  const { apiKeyAvailable } = useMapsAvailability();
  const { activeHub, hubLocalities, localities: configLocalities } = useAppConfig();

  const isRealEstate = listingVertical === 'real_estate';
  const supportsPolygon =
    Boolean(onChangeBoundaryPolygon) &&
    (mode === 'polygon' ||
      (isRealEstate && shouldShowPlotAndBoundary(propertyType, hasAssociatedPlot)));

  const safeCoords = useMemo<LatLngPoint>(
    () => normalizeLatLng(coordinates, CHURACHANDPUR_FALLBACK_CENTER),
    [coordinates]
  );

  const initialPickerMode: MapCoordinatePickerMode =
    mode === 'polygon' && supportsPolygon ? 'polygon' : 'point';
  const [activeMode, setActiveMode] =
    useState<MapCoordinatePickerMode>(initialPickerMode);
  // v35a: Dedicated Map Type Switcher (auto-switches to hybrid in Land Boundary mode, roadmap in Center Pin mode)
  const [pickerMapType, setPickerMapType] = useState<PickerMapTypeId>(
    initialPickerMode === 'polygon' ? 'hybrid' : 'roadmap'
  );
  // Strict polygon tool state machine: if boundaryPolygon.length < 3, force 'draw'
  const [polygonTool, setPolygonTool] = useState<'draw' | 'select'>(
    boundaryPolygon.length >= 3 ? 'select' : 'draw'
  );
  const effectivePolygonTool: 'draw' | 'select' =
    boundaryPolygon.length >= 3 ? polygonTool : 'draw';

  const [liveCenter, setLiveCenter] = useState<LatLngPoint>(safeCoords);
  const [isPanning, setIsPanning] = useState(false);
  const [cameraZoom, setCameraZoom] = useState<number>(
    typeof zoom === 'number' && Number.isFinite(zoom)
      ? Math.min(20, Math.max(3, Math.round(zoom)))
      : 16
  );
  const [panRequest, setPanRequest] = useState<{
    center: LatLngPoint;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [showManualInputs, setShowManualInputs] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [selectedJumpLocality, setSelectedJumpLocality] = useState<string>(
    localityLabel || ''
  );

  // Snapshot when opening the full-screen modal so "Cancel" can revert uncommitted edits cleanly
  const modalSnapshotRef = useRef<{
    coords: LatLngPoint;
    polygon: LatLngPoint[];
    zoom: number;
  } | null>(null);

  useModalLock(isExpanded, () => setIsExpanded(false));

  // Polygon undo history
  const [polygonHistory, setPolygonHistory] = useState<LatLngPoint[][]>([]);

  // v40r: Neighbour plots (ghost outlines + 5 m snap + overlap auto-clip)
  const neighborSnapEnabled = snapExcludeListingId !== undefined;
  const [neighbors, setNeighbors] = useState<NeighborPlot[]>([]);
  const [clipNotice, setClipNotice] = useState<string | null>(null);
  const [rulerActive, setRulerActive] = useState(false);
  const [rulerPoints, setRulerPoints] = useState<LatLngPoint[]>([]);
  const rulerMeters =
    rulerPoints.length >= 2 ? Math.round(distanceMeters(rulerPoints[0], rulerPoints[1])) : null;

  const neighborAnchorLat = Math.round(safeCoords.lat * 200) / 200;
  const neighborAnchorLng = Math.round(safeCoords.lng * 200) / 200;
  useEffect(() => {
    if (!neighborSnapEnabled || !isExpanded || activeMode !== 'polygon') return;
    let cancelled = false;
    const anchor = { lat: neighborAnchorLat, lng: neighborAnchorLng };
    (async () => {
      try {
        const { data, error } = await getSupabaseClient()
          .from('listing_real_estate_profiles')
          .select('listing_id, boundary_geojson')
          .not('boundary_geojson', 'is', null)
          .limit(400);
        if (cancelled || error || !Array.isArray(data)) return;
        const next: NeighborPlot[] = [];
        for (const row of data as Array<{ listing_id: string; boundary_geojson: unknown }>) {
          if (snapExcludeListingId && row.listing_id === snapExcludeListingId) continue;
          const ring = parsePlotRing(row.boundary_geojson);
          if (ring.length < 3) continue;
          if (distanceMeters(ring[0], anchor) > 1500) continue;
          next.push({ listingId: row.listing_id, title: '', polygon: ring });
        }
        setNeighbors(next);
      } catch {
        // Ghost outlines are an enhancement; ignore network/RLS failures.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    neighborSnapEnabled,
    isExpanded,
    activeMode,
    snapExcludeListingId,
    neighborAnchorLat,
    neighborAnchorLng,
  ]);

  useEffect(() => {
    if (!clipNotice) return;
    const t = window.setTimeout(() => setClipNotice(null), 4500);
    return () => window.clearTimeout(t);
  }, [clipNotice]);

  const handleRulerPoint = useCallback(
    (pt: LatLngPoint) => {
      setRulerPoints((prev) => {
        const next = prev.length >= 2 ? [pt] : [...prev, pt];
        if (next.length === 2) {
          const meters = Math.round(distanceMeters(next[0], next[1]));
          onMeasureMainRoad?.(meters);
        }
        return next;
      });
    },
    [onMeasureMainRoad]
  );

  // Controlled text inputs for manual editing (validated strictly on touch/blur/submit)
  const [latDraft, setLatDraft] = useState<string>(safeCoords.lat.toFixed(6));
  const [lngDraft, setLngDraft] = useState<string>(safeCoords.lng.toFixed(6));
  const [zoomDraft, setZoomDraft] = useState<string>(String(cameraZoom));
  const [touchedFields, setTouchedFields] = useState<{
    lat: boolean;
    lng: boolean;
    zoom: boolean;
  }>({ lat: false, lng: false, zoom: false });

  // Sync external coordinates changes
  const lastCommittedCoordsRef = useRef<LatLngPoint>(safeCoords);
  useEffect(() => {
    const prev = lastCommittedCoordsRef.current;
    if (
      Math.abs(prev.lat - safeCoords.lat) > 1e-6 ||
      Math.abs(prev.lng - safeCoords.lng) > 1e-6
    ) {
      lastCommittedCoordsRef.current = safeCoords;
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        setLiveCenter(safeCoords);
        setLatDraft(safeCoords.lat.toFixed(6));
        setLngDraft(safeCoords.lng.toFixed(6));
      });
      return () => {
        cancelled = true;
      };
    }
  }, [safeCoords]);

  useEffect(() => {
    if (typeof zoom === 'number' && Number.isFinite(zoom)) {
      const clamped = Math.min(20, Math.max(3, Math.round(zoom)));
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        setCameraZoom(clamped);
        setZoomDraft(String(clamped));
      });
      return () => {
        cancelled = true;
      };
    }
  }, [zoom]);

  const resolvedCloudConfig = useMemo(
    () =>
      resolveCloudMapConfiguration({
        mapStyle,
        mapAppearance,
        configuredMapId,
        configuredLightMapId,
        configuredDarkMapId,
      }),
    [
      mapStyle,
      mapAppearance,
      configuredMapId,
      configuredLightMapId,
      configuredDarkMapId,
    ]
  );

  const allLocalitiesList = useMemo(
    () =>
      Array.isArray(hubLocalities) && hubLocalities.length > 0
        ? hubLocalities
        : configLocalities || [],
    [hubLocalities, configLocalities]
  );

  const localityBreadcrumbText = useMemo(() => {
    if (!localityLabel) return hubLabel || activeHub?.name || 'Churachandpur';
    const formatted = formatLocalityBreadcrumb(localityLabel, allLocalitiesList, {
      includeHubName: hubLabel || activeHub?.name || null,
    });
    return formatted || localityLabel;
  }, [localityLabel, allLocalitiesList, hubLabel, activeHub?.name]);

  const polygonMetrics = useMemo(
    () => computePolygonGeometry(boundaryPolygon, safeCoords),
    [boundaryPolygon, safeCoords]
  );

  const validation = useMemo(
    () =>
      validateLatLngStrings(
        latDraft,
        lngDraft,
        showZoomControl ? zoomDraft : undefined
      ),
    [latDraft, lngDraft, zoomDraft, showZoomControl]
  );

  const showLatError =
    (touchedFields.lat || submitAttempted) && Boolean(validation.latError);
  const showLngError =
    (touchedFields.lng || submitAttempted) && Boolean(validation.lngError);
  const showZoomError =
    showZoomControl &&
    (touchedFields.zoom || submitAttempted) &&
    Boolean(validation.zoomError);

  const panMapTo = useCallback(
    (target: LatLngPoint, nextZoom?: number) => {
      const clean = normalizeLatLng(target, CHURACHANDPUR_FALLBACK_CENTER);
      setLiveCenter(clean);
      if (typeof nextZoom === 'number' && Number.isFinite(nextZoom)) {
        const clamped = Math.min(20, Math.max(3, Math.round(nextZoom)));
        setCameraZoom(clamped);
        setZoomDraft(String(clamped));
        onChangeZoom?.(clamped);
      }
      setPanRequest({
        center: clean,
        zoom: nextZoom,
        seq: Date.now() + Math.random(),
      });
    },
    [onChangeZoom]
  );

  const commitCoordinates = useCallback(
    (next: LatLngPoint) => {
      const clean = normalizeLatLng(next, CHURACHANDPUR_FALLBACK_CENTER);
      lastCommittedCoordsRef.current = clean;
      setLiveCenter(clean);
      setLatDraft(clean.lat.toFixed(6));
      setLngDraft(clean.lng.toFixed(6));
      onChangeCoordinates(clean);
    },
    [onChangeCoordinates]
  );

  const emitPolygonUpdate = useCallback(
    (rawPoly: LatLngPoint[], pushUndo = true, autoSwitchSelect = false, clip = false) => {
      if (!onChangeBoundaryPolygon) return;
      let nextPoly = rawPoly;
      if ((clip || autoSwitchSelect) && rawPoly.length >= 3 && neighbors.length > 0) {
        const res = clipPolygonAgainstNeighbors(rawPoly, neighbors);
        if (res.clipped) {
          nextPoly = res.polygon;
          setClipNotice(
            `Trimmed ${Math.round(res.clippedSqm)} m² that overlapped a neighbouring plot.`
          );
        }
      }
      if (pushUndo && !arePolygonsEqual(boundaryPolygon, nextPoly)) {
        setPolygonHistory((prev) => [...prev.slice(-19), boundaryPolygon]);
      }
      if (nextPoly.length >= 3) {
        const metrics = computePolygonGeometry(nextPoly, safeCoords);
        commitCoordinates(metrics.centroid);
        onChangeBoundaryPolygon(nextPoly, metrics.areaSqm, metrics.areaSqft);
        if (autoSwitchSelect) {
          setPolygonTool('select');
        }
      } else {
        onChangeBoundaryPolygon(nextPoly, 0, 0);
        setPolygonTool('draw');
      }
    },
    [boundaryPolygon, commitCoordinates, onChangeBoundaryPolygon, safeCoords, neighbors]
  );

  const handleOpenExpandedModal = (initialTabMode?: MapCoordinatePickerMode) => {
    modalSnapshotRef.current = {
      coords: { ...safeCoords },
      polygon: boundaryPolygon.map((pt) => ({ ...pt })),
      zoom: cameraZoom,
    };
    const nextMode = initialTabMode ?? activeMode;
    setActiveMode(nextMode);
    setPickerMapType(nextMode === 'polygon' ? 'hybrid' : 'roadmap');
    if (nextMode === 'polygon') {
      setPolygonTool(boundaryPolygon.length >= 3 ? 'select' : 'draw');
    }
    setIsExpanded(true);
  };

  const handleCancelExpandedModal = () => {
    const snap = modalSnapshotRef.current;
    if (snap) {
      commitCoordinates(snap.coords);
      if (onChangeBoundaryPolygon) {
        if (snap.polygon.length >= 3) {
          const m = computePolygonGeometry(snap.polygon, snap.coords);
          onChangeBoundaryPolygon(snap.polygon, m.areaSqm, m.areaSqft);
          setPolygonTool('select');
        } else {
          onChangeBoundaryPolygon([], 0, 0);
          setPolygonTool('draw');
        }
      }
      if (onChangeZoom) {
        onChangeZoom(snap.zoom);
      }
    }
    setIsExpanded(false);
  };

  const handleMapIdleCenter = useCallback(
    (idleCenter: LatLngPoint, idleZoom: number) => {
      setIsPanning(false);
      setCameraZoom(idleZoom);
      setZoomDraft(String(idleZoom));
      onChangeZoom?.(idleZoom);

      if (activeMode === 'point') {
        setLiveCenter(idleCenter);
        if (
          Math.abs(idleCenter.lat - lastCommittedCoordsRef.current.lat) > 1e-6 ||
          Math.abs(idleCenter.lng - lastCommittedCoordsRef.current.lng) > 1e-6
        ) {
          commitCoordinates(idleCenter);
        }
      }
    },
    [activeMode, commitCoordinates, onChangeZoom]
  );

  const handleUseCurrentGps = () => {
    setGeoNotice(null);
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      commitCoordinates(CHURACHANDPUR_FALLBACK_CENTER);
      panMapTo(CHURACHANDPUR_FALLBACK_CENTER, 15);
      setGeoNotice({
        type: 'err',
        text: 'GPS is unavailable in this browser. Centered on Churachandpur so you can pan to the exact spot.',
      });
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next: LatLngPoint = {
          lat: roundCoord(pos.coords.latitude, 6),
          lng: roundCoord(pos.coords.longitude, 6),
        };
        commitCoordinates(next);
        panMapTo(next, 17);
        setIsLocating(false);
        setGeoNotice({
          type: 'ok',
          text: `High-accuracy GPS locked at ${formatCoordinates(next.lat, next.lng, 6)} (±${Math.round(pos.coords.accuracy || 0)}m).`,
        });
      },
      (err) => {
        setIsLocating(false);
        const fallback = localityCenter || hubCenter || CHURACHANDPUR_FALLBACK_CENTER;
        panMapTo(fallback, 15);
        setGeoNotice({
          type: 'err',
          text:
            err.code === 1
              ? 'Location permission denied. Centered on Churachandpur — pan under the crosshair to place your pin.'
              : 'GPS timed out. Centered on Churachandpur — pan under the crosshair or enter coordinates manually.',
        });
      },
      HIGH_ACCURACY_GPS_OPTIONS
    );
  };

  const handleLocalityTreeJump = (nextValue: string, node: LocalityNode | null) => {
    setSelectedJumpLocality(nextValue);
    const resolved = resolveLocalityCoordinates(
      node || nextValue,
      allLocalitiesList,
      activeHub || {
        center_lat: hubCenter?.lat ?? CHURACHANDPUR_FALLBACK_CENTER.lat,
        center_lng: hubCenter?.lng ?? CHURACHANDPUR_FALLBACK_CENTER.lng,
        default_zoom: 14,
      }
    );
    const nextPt = {
      lat: roundCoord(resolved.lat, 6),
      lng: roundCoord(resolved.lng, 6),
    };
    const nextZ = Math.round(resolved.zoom || 16);
    commitCoordinates(nextPt);
    panMapTo(nextPt, nextZ);
    const labelStr = node?.breadcrumb || nextValue || activeHub?.name || 'Hub Center';
    setGeoNotice({
      type: 'ok',
      text: `Jumped to ${labelStr}. Pan map under the crosshair to fine-tune.`,
    });
  };

  const handleCopyCoordinates = async () => {
    const formatted = formatCoordinates(liveCenter.lat, liveCenter.lng, 6);
    const ok = await copyTextToClipboard(formatted);
    if (ok) {
      setCopiedCoords(true);
      window.setTimeout(() => setCopiedCoords(false), 2000);
    }
  };

  const handleCreateStarterPlotBox = () => {
    const dLat = 0.00018;
    const dLng = 0.0002;
    const center = liveCenter;
    const starter: LatLngPoint[] = [
      { lat: roundCoord(center.lat + dLat, 6), lng: roundCoord(center.lng - dLng, 6) },
      { lat: roundCoord(center.lat + dLat, 6), lng: roundCoord(center.lng + dLng, 6) },
      { lat: roundCoord(center.lat - dLat, 6), lng: roundCoord(center.lng + dLng, 6) },
      { lat: roundCoord(center.lat - dLat, 6), lng: roundCoord(center.lng - dLng, 6) },
    ];
    setActiveMode('polygon');
    setPickerMapType('hybrid');
    setPolygonTool('select');
    emitPolygonUpdate(starter, true, true);
    panMapTo(center, 18);
  };

  const handleUndoPolygon = () => {
    if (polygonHistory.length > 0) {
      const previous = polygonHistory[polygonHistory.length - 1];
      setPolygonHistory((prev) => prev.slice(0, -1));
      emitPolygonUpdate(previous, false, previous.length >= 3);
    } else if (boundaryPolygon.length > 0) {
      const sliced = boundaryPolygon.slice(0, -1);
      emitPolygonUpdate(sliced, false, sliced.length >= 3);
    }
  };

  const handleManualDraftCommit = (
    nextLatStr: string,
    nextLngStr: string,
    nextZoomStr?: string
  ) => {
    const res = validateLatLngStrings(
      nextLatStr,
      nextLngStr,
      showZoomControl ? nextZoomStr : undefined
    );
    if (res.isValid && res.parsed) {
      const pt = { lat: res.parsed.lat, lng: res.parsed.lng };
      commitCoordinates(pt);
      panMapTo(pt, res.parsed.zoom ?? cameraZoom);
    }
  };

  const vectorShapes = useMemo<DrawnShape[]>(() => {
    const shapes: DrawnShape[] = [];
    if (supportsPolygon && boundaryPolygon.length >= 3) {
      shapes.push({
        id: 'editor-plot-poly',
        type: 'polygon',
        label: 'Land Boundary',
        coordinates: boundaryPolygon,
        areaSqm: polygonMetrics.areaSqm,
        perimeterMeters: polygonMetrics.perimeterMeters,
        createdAt: '',
      });
    }
    return shapes;
  }, [
    supportsPolygon,
    boundaryPolygon,
    polygonMetrics.areaSqm,
    polygonMetrics.perimeterMeters,
  ]);

  const renderMapCanvas = (
    mapInstanceId: string,
    canvasHeightClass: string,
    showFloatingPolygonPill = false
  ) => (
    <div
      className={`relative w-full touch-none select-none overflow-hidden ${canvasHeightClass}`}
      style={{ backgroundColor: resolvedCloudConfig.backgroundColor }}
    >
      {apiKeyAvailable && !useVectorStylePreview ? (
        (() => {
          const sanitizedMapId = sanitizeMapId(resolvedCloudConfig.mapId);
          const activeMapId =
            resolvedCloudConfig.useClientStyles ||
            !sanitizedMapId ||
            sanitizedMapId === DEFAULT_FALLBACK_MAP_ID
              ? undefined
              : sanitizedMapId;
          return (
        <GoogleMap
          key={`${mapInstanceId}-${activeMapId || 'dd-styled'}-${resolvedCloudConfig.variant}`}
          id={mapInstanceId}
          mapId={activeMapId}
          styles={activeMapId ? undefined : resolvedCloudConfig.clientStyles}
          defaultCenter={safeCoords}
          defaultZoom={cameraZoom}
          mapTypeId={pickerMapType}
          colorScheme={activeMapId ? resolvedCloudConfig.colorScheme : undefined}
          backgroundColor={resolvedCloudConfig.backgroundColor}
          gestureHandling="greedy"
          disableDefaultUI={true}
          zoomControl={true}
          clickableIcons={false}
          keyboardShortcuts={true}
          controlSize={32}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          onClick={(ev) => {
            if (activeMode !== 'point' || rulerActive) return;
            const latLng = ev.detail?.latLng;
            if (latLng) {
              const tapped = {
                lat: roundCoord(latLng.lat, 6),
                lng: roundCoord(latLng.lng, 6),
              };
              commitCoordinates(tapped);
              panMapTo(tapped);
            }
          }}
          onCameraChanged={(ev) => {
            if (ev.detail.center) {
              setIsPanning(true);
              setLiveCenter({
                lat: roundCoord(ev.detail.center.lat, 6),
                lng: roundCoord(ev.detail.center.lng, 6),
              });
            }
            if (typeof ev.detail.zoom === 'number') {
              const clamped = Math.min(20, Math.max(3, Math.round(ev.detail.zoom)));
              setCameraZoom(clamped);
            }
          }}
          className="w-full h-full"
        >
          <MapInstanceController
            mapInstanceId={mapInstanceId}
            mapTypeId={pickerMapType}
            panRequest={panRequest}
            polygonEnabled={activeMode === 'polygon' && supportsPolygon}
            polygonTool={effectivePolygonTool}
            boundaryPolygon={boundaryPolygon}
            onPolygonChangeFromDraw={(nextPoly, fromFinish) =>
              emitPolygonUpdate(nextPoly, true, Boolean(fromFinish && nextPoly.length >= 3))
            }
            onMapIdleCenter={handleMapIdleCenter}
            neighbors={neighborSnapEnabled ? neighbors : undefined}
            rulerActive={rulerActive}
            rulerPoints={rulerPoints}
            onRulerPoint={handleRulerPoint}
          />
        </GoogleMap>
          );
        })()
      ) : (
        <InteractiveVectorMap
          listings={[]}
          selectedListing={null}
          onSelectListing={() => {}}
          mapStyle={mapStyle}
          mapAppearance={resolvedCloudConfig.variant}
          center={liveCenter}
          zoom={cameraZoom}
          defaultCenter={safeCoords}
          drawnShapes={vectorShapes}
          inProgressPoints={
            activeMode === 'polygon' && supportsPolygon ? boundaryPolygon : []
          }
          onMapClickLatLng={(pt) => {
            const clean = { lat: roundCoord(pt.lat, 6), lng: roundCoord(pt.lng, 6) };
            if (activeMode === 'polygon' && supportsPolygon) {
              const nextPoly = [...boundaryPolygon, clean];
              emitPolygonUpdate(nextPoly, true, nextPoly.length >= 4);
            } else {
              commitCoordinates(clean);
              panMapTo(clean);
            }
          }}
          onCameraChange={(nextCenter, nextZoom) => {
            const clean = {
              lat: roundCoord(nextCenter.lat, 6),
              lng: roundCoord(nextCenter.lng, 6),
            };
            const clamped = Math.min(20, Math.max(3, Math.round(nextZoom)));
            setLiveCenter(clean);
            setCameraZoom(clamped);
            setZoomDraft(String(clamped));
            onChangeZoom?.(clamped);
            if (activeMode === 'point') {
              commitCoordinates(clean);
            }
          }}
        />
      )}

      {/* Fixed Exact-Center Crosshair Pin (tip anchored directly on target lat/lng center) */}
      {activeMode === 'point' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20"
        >
          <div className="absolute left-1/2 top-1/2 h-0 w-0">
            <span className="block h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 ring-2 ring-white shadow-md" />
            <span
              className={`pointer-events-none absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2 h-8 w-8 rounded-full border border-rose-500/45 transition-transform duration-150 ${
                isPanning ? 'scale-115 opacity-90' : 'scale-100 opacity-50'
              }`}
            />
            <div
              className={`absolute bottom-0 left-0 -translate-x-1/2 flex flex-col items-center transition-transform duration-150 ${
                isPanning ? '-translate-y-2' : 'translate-y-0'
              }`}
            >
              <div className="mb-1 rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 px-2.5 py-0.5 text-[10px] font-mono font-bold text-[var(--ps-text)] shadow-sm backdrop-blur-sm whitespace-nowrap">
                {formatCoordinates(liveCenter.lat, liveCenter.lng, 6)}
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-lg">
                <Crosshair className="h-4 w-4" />
              </div>
              <div className="h-3 w-0.5 bg-[var(--ps-accent)]" />
            </div>
          </div>
        </div>
      )}

      {/* Top-Right Compact Zoom/Expand Badge */}
      <div className="pointer-events-none absolute right-2.5 top-2.5 z-20 flex items-center gap-1.5">
        <span className="rounded-lg border border-[var(--ps-border)] bg-[var(--ps-surface)]/90 px-2 py-1 text-[10px] font-mono font-semibold text-[var(--ps-text)] backdrop-blur-xs">
          Z{cameraZoom}
        </span>
        {allowExpand && !isExpanded && (
          <button
            type="button"
            onClick={() => handleOpenExpandedModal()}
            aria-label="Expand map canvas"
            title="Expand map canvas"
            className="pointer-events-auto inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 text-[var(--ps-text)] shadow-sm backdrop-blur-xs transition-colors hover:border-[var(--ps-accent)] cursor-pointer"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {showFloatingPolygonPill && (rulerActive || clipNotice || (neighborSnapEnabled && activeMode === 'polygon' && neighbors.length > 0)) && (
        <div
          data-testid="map-snap-ruler-status"
          className="pointer-events-none absolute left-3 right-14 top-3 z-30 flex flex-col items-center gap-1.5"
        >
          {rulerActive ? (
            <div className="rounded-full border border-amber-400/50 bg-[var(--ps-surface)]/95 px-3 py-1.5 text-[11px] font-bold text-[var(--ps-text)] shadow-lg backdrop-blur-md">
              {rulerPoints.length === 0
                ? 'Tap your gate / plot edge'
                : rulerPoints.length === 1
                  ? 'Now tap the nearest point on the main road'
                  : `Main road: ${rulerMeters} m · saved to Road & Access`}
            </div>
          ) : clipNotice ? (
            <div className="rounded-full border border-sky-400/50 bg-[var(--ps-surface)]/95 px-3 py-1.5 text-[11px] font-bold text-[var(--ps-text)] shadow-lg backdrop-blur-md">
              {clipNotice}
            </div>
          ) : (
            <div className="rounded-full border border-[var(--ps-border)] bg-[var(--ps-surface)]/90 px-3 py-1.5 text-[11px] font-semibold text-[var(--ps-text-muted)] shadow backdrop-blur-md">
              {neighbors.length} neighbour plot{neighbors.length === 1 ? '' : 's'} · corners snap within {PLOT_SNAP_TOLERANCE_M} m
            </div>
          )}
        </div>
      )}

      {showFloatingPolygonPill && onMeasureMainRoad && activeMode === 'point' && (
        <div className="pointer-events-auto absolute bottom-3 left-3 z-30">
          <button
            type="button"
            data-testid="measure-main-road-btn-point"
            aria-pressed={rulerActive}
            onClick={() => {
              setRulerActive((v) => !v);
              setRulerPoints([]);
            }}
            className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-3 text-xs font-bold shadow-lg cursor-pointer ${
              rulerActive
                ? 'bg-amber-500 text-white'
                : 'border border-amber-500/40 bg-[var(--ps-surface)]/95 text-amber-700 dark:text-amber-300'
            }`}
          >
            <Ruler className="h-3.5 w-3.5" />
            <span>{rulerActive ? 'Done measuring' : 'Measure to Main Road'}</span>
          </button>
        </div>
      )}

      {/* Floating Bottom Action Pill inside Expanded Map (right-14 clearance keeps Google + / - zoom controls unobstructed) */}
      {showFloatingPolygonPill && activeMode === 'polygon' && supportsPolygon && (
        <div
          data-testid="map-floating-polygon-action-pill"
          data-polygon-vertices={boundaryPolygon.length}
          data-polygon-tool={effectivePolygonTool}
          className="pointer-events-auto absolute bottom-3 left-3 right-14 z-30 flex justify-center"
        >
          <div className="max-w-full overflow-x-auto no-scrollbar rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)]/95 p-1.5 shadow-xl backdrop-blur-md flex items-center gap-1.5">
          <button
            type="button"
            data-testid="polygon-tool-draw"
            onClick={() => setPolygonTool('draw')}
            className={`min-h-[44px] shrink-0 inline-flex items-center gap-1 rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
              effectivePolygonTool === 'draw'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            <span>Draw</span>
          </button>

          <button
            type="button"
            data-testid="polygon-tool-edit"
            onClick={() => {
              if (boundaryPolygon.length >= 3) {
                setPolygonTool('select');
                emitPolygonUpdate(boundaryPolygon, true, false, true);
              }
            }}
            disabled={boundaryPolygon.length < 3}
            className={`min-h-[44px] shrink-0 inline-flex items-center gap-1 rounded-xl px-3 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
              effectivePolygonTool === 'select'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)]'
            }`}
          >
            <MousePointerClick className="h-3.5 w-3.5" />
            <span>Edit Vertices</span>
          </button>

          <button
            type="button"
            data-testid="polygon-starter-box-btn"
            onClick={handleCreateStarterPlotBox}
            className="min-h-[44px] shrink-0 inline-flex items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
          >
            <span>+ Starter Box</span>
          </button>

          {onMeasureMainRoad && (
            <button
              type="button"
              data-testid="measure-main-road-btn"
              aria-pressed={rulerActive}
              onClick={() => {
                setRulerActive((v) => !v);
                setRulerPoints([]);
              }}
              className={`min-h-[44px] shrink-0 inline-flex items-center gap-1 rounded-xl px-3 text-xs font-bold transition-colors cursor-pointer ${
                rulerActive
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              <Ruler className="h-3.5 w-3.5" />
              <span>{rulerActive ? 'Done' : 'Measure to Main Road'}</span>
            </button>
          )}

          {(boundaryPolygon.length > 0 || polygonHistory.length > 0) && (
            <button
              type="button"
              onClick={handleUndoPolygon}
              className="min-h-[44px] shrink-0 inline-flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2.5 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Undo</span>
            </button>
          )}

          {boundaryPolygon.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="min-h-[44px] shrink-0 inline-flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
          </div>
        </div>
      )}
    </div>
  );

  const renderToolbar = (compactForExpanded = false) => (
    <div className="border-b border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 py-2 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveMode('point');
              setPickerMapType('roadmap');
            }}
            className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
              activeMode === 'point'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>Center Pin</span>
          </button>

          {supportsPolygon && (
            <button
              type="button"
              onClick={() => {
                setActiveMode('polygon');
                setPickerMapType('hybrid');
                setPolygonTool(boundaryPolygon.length >= 3 ? 'select' : 'draw');
              }}
              className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                activeMode === 'polygon'
                  ? 'bg-emerald-600 text-white'
                  : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-emerald-700 dark:text-emerald-400 hover:border-emerald-500/50'
              }`}
            >
              <PenTool className="h-3.5 w-3.5" />
              <span>
                Land Boundary
                {boundaryPolygon.length > 0 ? ` (${boundaryPolygon.length})` : ''}
              </span>
            </button>
          )}

          {/* v35a: Crisp Satellite · Hybrid · Map Type Switcher Pill */}
          <div
            role="group"
            aria-label="Map layer type"
            data-testid="precision-map-type-switcher"
            className="inline-flex items-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] p-0.5"
          >
            <span className="hidden sm:inline-flex items-center pl-2 pr-1 text-[var(--ps-text-muted)]">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            {(
              [
                { id: 'satellite', label: 'Satellite' },
                { id: 'hybrid', label: 'Hybrid' },
                { id: 'roadmap', label: 'Map' },
              ] as Array<{ id: PickerMapTypeId; label: string }>
            ).map((opt) => {
              const active = pickerMapType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPickerMapType(opt.id)}
                  className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] shadow-2xs'
                      : 'text-[var(--ps-text-muted)] hover:text-[var(--ps-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUseCurrentGps}
            disabled={isLocating}
            data-testid="map-picker-gps-btn"
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] transition-colors hover:border-[var(--ps-accent)] disabled:opacity-60 cursor-pointer"
          >
            {isLocating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ps-accent)]" />
            ) : (
              <Navigation className="h-3.5 w-3.5 text-sky-500" />
            )}
            <span>{isLocating ? 'Locating…' : 'Use GPS'}</span>
          </button>

          <div className="w-44 sm:w-52">
            <LocalityTreeSelect
              value={selectedJumpLocality}
              onChange={handleLocalityTreeJump}
              valueMode="display_name"
              placeholder="Jump to locality…"
              hideLabel
              showSuggestCta={false}
              triggerClassName="!min-h-[40px] !py-1.5 !px-2.5 !text-xs !bg-[var(--ps-surface)]"
            />
          </div>
        </div>
      </div>

      {!compactForExpanded && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ps-text-muted)]">
          <span>
            {activeMode === 'point'
              ? helperText ||
                'Pan or tap the map to align the center crosshair tip. Exact coordinates lock automatically on idle.'
              : effectivePolygonTool === 'draw'
                ? 'Tap corners around the plot boundary, then tap the first corner (or + Starter Box) to close the parcel.'
                : 'Drag any corner vertex, midpoint, or the parcel body to refine the boundary.'}
          </span>

          {activeMode === 'polygon' && supportsPolygon && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPolygonTool('draw')}
                className={`min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold cursor-pointer ${
                  effectivePolygonTool === 'draw'
                    ? 'bg-emerald-600 text-white'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                }`}
              >
                <PenTool className="h-3 w-3" />
                Draw
              </button>
              <button
                type="button"
                onClick={() => {
                  if (boundaryPolygon.length >= 3) {
                    setPolygonTool('select');
                  }
                }}
                disabled={boundaryPolygon.length < 3}
                className={`min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                  effectivePolygonTool === 'select'
                    ? 'bg-emerald-600 text-white'
                    : 'border border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text)]'
                }`}
              >
                <MousePointerClick className="h-3 w-3" />
                Edit Vertices
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const renderFooterControls = () => (
    <div className="divide-y divide-[var(--ps-border)] bg-[var(--ps-bg)]">
      {/* Polygon Metrics & Actions */}
      {supportsPolygon && (
        <div className="space-y-2 bg-[var(--ps-surface-alt)] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 text-xs text-[var(--ps-text)]">
              <span className="font-semibold">Plot Area: </span>
              {polygonMetrics.isValid ? (
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {polygonMetrics.areaSqft.toLocaleString('en-IN')} sq.ft ·{' '}
                  {formatArea(polygonMetrics.areaSqm, 'sqm')} ·{' '}
                  {polygonMetrics.areaSangam.toFixed(2)} Sangam ·{' '}
                  {polygonMetrics.areaAcres.toFixed(3)} Acres ·{' '}
                  {formatLinearDistance(polygonMetrics.perimeterMeters, 'm')} perimeter
                </span>
              ) : (
                <span className="text-[var(--ps-text-muted)]">
                  {boundaryPolygon.length === 0
                    ? 'No land boundary traced yet. Tap corners in Draw mode or tap "+ Starter Box".'
                    : `${boundaryPolygon.length}/3 corners placed (need ${3 - boundaryPolygon.length} more).`}
                </span>
              )}
            </div>

            {!isExpanded && (
              <div className="flex flex-wrap items-center gap-1.5">
                {boundaryPolygon.length === 0 && (
                  <button
                    type="button"
                    data-testid="compact-polygon-starter-box-btn"
                    onClick={handleCreateStarterPlotBox}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-emerald-500 cursor-pointer"
                  >
                    + Starter 4-Corner Box
                  </button>
                )}
                {(boundaryPolygon.length > 0 || polygonHistory.length > 0) && (
                  <button
                    type="button"
                    onClick={handleUndoPolygon}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Undo
                  </button>
                )}
                {boundaryPolygon.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearOpen(true)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear Boundary
                  </button>
                )}
              </div>
            )}
          </div>

          {polygonMetrics.isValid && (
            <div
              data-testid="plot-centroid-sync-pill"
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span>
                Centroid {formatCoordinates(polygonMetrics.centroid.lat, polygonMetrics.centroid.lng, 6)} ·{' '}
                {polygonMetrics.areaSqft.toLocaleString('en-IN')} sq.ft
              </span>
            </div>
          )}

          {isRealEstate && onChangeShowExactPin && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 pt-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--ps-text)]">
                  Exact Property Pin Privacy
                </p>
                <p className="text-[11px] text-[var(--ps-text-muted)]">
                  {showExactPin
                    ? 'Exact coordinates & plot outline are visible on Explore map.'
                    : 'Shown as an approximate ±150m locality pin publicly until enquiry.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onChangeShowExactPin(!showExactPin)}
                className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  showExactPin
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                }`}
              >
                {showExactPin ? (
                  <>
                    <Eye className="h-3.5 w-3.5" /> Exact Pin Public
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3.5 w-3.5" /> Approx Locality Only
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Exact Coordinates Readout + 1-Click Copy + Collapsible Manual Edit */}
      <div className="space-y-2 px-3.5 py-2.5">
        {geoNotice && (
          <div
            role="status"
            className={`rounded-xl border px-3 py-1.5 text-xs ${
              geoNotice.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
          >
            {geoNotice.text}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-[var(--ps-accent)]" />
            <span
              data-testid="map-picker-coords-readout"
              className="truncate font-mono text-xs font-semibold text-[var(--ps-text)]"
            >
              {formatCoordinates(liveCenter.lat, liveCenter.lng, 6)}
            </span>
            <button
              type="button"
              onClick={handleCopyCoordinates}
              data-testid="map-picker-copy-btn"
              className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-2.5 text-[11px] font-semibold text-[var(--ps-text)] transition-colors hover:border-[var(--ps-accent)] cursor-pointer"
            >
              {copiedCoords ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowManualInputs((prev) => !prev)}
            className="min-h-[38px] inline-flex items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-[var(--ps-text-muted)] hover:bg-[var(--ps-surface)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <span>Manual Lat/Lng{showZoomControl ? ' & Zoom' : ''}</span>
            {showManualInputs ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
        </div>

        {(showManualInputs || showLatError || showLngError || showZoomError) && (
          <div
            className={`grid grid-cols-1 gap-2.5 pt-1 ${
              showZoomControl ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
            }`}
          >
            <div>
              <label
                htmlFor={`${reactId}-lat`}
                className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]"
              >
                Latitude (-90 to 90)
              </label>
              <input
                id={`${reactId}-lat`}
                type="text"
                inputMode="decimal"
                value={latDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setLatDraft(next);
                  const res = validateLatLngStrings(
                    next,
                    lngDraft,
                    showZoomControl ? zoomDraft : undefined
                  );
                  if (res.isValid && res.parsed) {
                    const pt = { lat: res.parsed.lat, lng: res.parsed.lng };
                    commitCoordinates(pt);
                    panMapTo(pt, res.parsed.zoom ?? cameraZoom);
                  }
                }}
                onBlur={() => {
                  setTouchedFields((prev) => ({ ...prev, lat: true }));
                  handleManualDraftCommit(latDraft, lngDraft, zoomDraft);
                }}
                aria-invalid={showLatError}
                className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-surface)] px-3 text-xs font-mono text-[var(--ps-text)] focus:outline-none focus:ring-2 ${
                  showLatError
                    ? 'border-rose-500 focus:ring-rose-500/40'
                    : 'border-[var(--ps-border)] focus:ring-[var(--ps-accent)]'
                }`}
              />
              {showLatError && (
                <p className="mt-1 text-[11px] font-medium text-rose-500">
                  {validation.latError}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor={`${reactId}-lng`}
                className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]"
              >
                Longitude (-180 to 180)
              </label>
              <input
                id={`${reactId}-lng`}
                type="text"
                inputMode="decimal"
                value={lngDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setLngDraft(next);
                  const res = validateLatLngStrings(
                    latDraft,
                    next,
                    showZoomControl ? zoomDraft : undefined
                  );
                  if (res.isValid && res.parsed) {
                    const pt = { lat: res.parsed.lat, lng: res.parsed.lng };
                    commitCoordinates(pt);
                    panMapTo(pt, res.parsed.zoom ?? cameraZoom);
                  }
                }}
                onBlur={() => {
                  setTouchedFields((prev) => ({ ...prev, lng: true }));
                  handleManualDraftCommit(latDraft, lngDraft, zoomDraft);
                }}
                aria-invalid={showLngError}
                className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-surface)] px-3 text-xs font-mono text-[var(--ps-text)] focus:outline-none focus:ring-2 ${
                  showLngError
                    ? 'border-rose-500 focus:ring-rose-500/40'
                    : 'border-[var(--ps-border)] focus:ring-[var(--ps-accent)]'
                }`}
              />
              {showLngError && (
                <p className="mt-1 text-[11px] font-medium text-rose-500">
                  {validation.lngError}
                </p>
              )}
            </div>

            {showZoomControl && (
              <div>
                <label
                  htmlFor={`${reactId}-zoom`}
                  className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]"
                >
                  Default Zoom (3–20)
                </label>
                <input
                  id={`${reactId}-zoom`}
                  type="number"
                  min={3}
                  max={20}
                  step={1}
                  value={zoomDraft}
                  onChange={(e) => {
                    const next = e.target.value;
                    setZoomDraft(next);
                    const zNum = Number.parseInt(next, 10);
                    if (Number.isFinite(zNum) && zNum >= 3 && zNum <= 20) {
                      setCameraZoom(zNum);
                      onChangeZoom?.(zNum);
                      panMapTo(liveCenter, zNum);
                    }
                  }}
                  onBlur={() => {
                    setTouchedFields((prev) => ({ ...prev, zoom: true }));
                    handleManualDraftCommit(latDraft, lngDraft, zoomDraft);
                  }}
                  aria-invalid={showZoomError}
                  className={`min-h-[44px] w-full rounded-xl border bg-[var(--ps-surface)] px-3 text-xs font-mono text-[var(--ps-text)] focus:outline-none focus:ring-2 ${
                    showZoomError
                      ? 'border-rose-500 focus:ring-rose-500/40'
                      : 'border-[var(--ps-border)] focus:ring-[var(--ps-accent)]'
                  }`}
                />
                {showZoomError && (
                  <p className="mt-1 text-[11px] font-medium text-rose-500">
                    {validation.zoomError}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  // Lightweight Location & Plot Summary Card (Decouples heavy map gesture capture from modal scrolling)
  const renderSummaryCard = () => (
    <div
      data-testid="map-coordinate-summary-card"
      className="divide-y divide-[var(--ps-border)] bg-[var(--ps-surface)]"
    >
      <div className="p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--ps-accent)]/12 px-2.5 py-1 text-xs font-bold text-[var(--ps-accent)]">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span>{localityBreadcrumbText}</span>
              </span>
              <span
                data-testid="map-picker-coords-readout"
                className="font-mono text-xs font-semibold text-[var(--ps-text)]"
              >
                {formatCoordinates(liveCenter.lat, liveCenter.lng, 6)}
              </span>
              <button
                type="button"
                onClick={handleCopyCoordinates}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--ps-border)] bg-[var(--ps-bg)] px-2 text-[11px] font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
              >
                {copiedCoords ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-500" />
                    <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] text-[var(--ps-text-muted)]">
              {helperText ||
                'Tap "Open Precision Map & Boundary Editor" to fine-tune pin coordinates or trace land boundaries on full-screen satellite view.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleUseCurrentGps}
              disabled={isLocating}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:border-[var(--ps-accent)] disabled:opacity-60 cursor-pointer"
            >
              {isLocating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ps-accent)]" />
              ) : (
                <Navigation className="h-3.5 w-3.5 text-sky-500" />
              )}
              <span>{isLocating ? 'Locating…' : 'Use GPS'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                handleOpenExpandedModal(supportsPolygon ? activeMode : 'point')
              }
              data-testid="open-precision-map-editor-btn"
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-bold text-[var(--btn-primary-fg)] shadow-xs hover:opacity-95 cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>
                {supportsPolygon
                  ? 'Open Precision Map & Boundary Editor'
                  : 'Open Precision Map Picker'}
              </span>
            </button>
          </div>
        </div>

        {/* Live Plot Area Summary Strip when Real Estate Polygon is supported */}
        {supportsPolygon && (
          <div className="rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[var(--ps-text)]">
                <span className="font-bold">Plot Area: </span>
                {polygonMetrics.isValid ? (
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {polygonMetrics.areaSqft.toLocaleString('en-IN')} sq.ft ·{' '}
                    {formatArea(polygonMetrics.areaSqm, 'sqm')} ·{' '}
                    {polygonMetrics.areaSangam.toFixed(2)} Sangam ·{' '}
                    {polygonMetrics.areaAcres.toFixed(3)} Acres ·{' '}
                    {formatLinearDistance(polygonMetrics.perimeterMeters, 'm')} perimeter
                  </span>
                ) : (
                  <span className="text-[var(--ps-text-muted)]">
                    No land boundary traced yet ({boundaryPolygon.length} corners).
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleOpenExpandedModal('polygon')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <PenTool className="h-3.5 w-3.5" />
                  <span>
                    {polygonMetrics.isValid
                      ? `Edit Boundary (${boundaryPolygon.length} pts)`
                      : 'Trace Land Boundary'}
                  </span>
                </button>
                {boundaryPolygon.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      handleCreateStarterPlotBox();
                      handleOpenExpandedModal('polygon');
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                  >
                    <span>+ Starter 4-Corner Box</span>
                  </button>
                )}
              </div>
            </div>

            {isRealEstate && onChangeShowExactPin && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ps-border)]/70 pt-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--ps-text)]">
                    Exact Property Pin Privacy
                  </p>
                  <p className="text-[11px] text-[var(--ps-text-muted)]">
                    {showExactPin
                      ? 'Exact coordinates & plot outline are visible on Explore map.'
                      : 'Shown as an approximate ±150m locality pin publicly until enquiry.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onChangeShowExactPin(!showExactPin)}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                    showExactPin
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border-[var(--ps-border)] bg-[var(--ps-surface)] text-[var(--ps-text-muted)]'
                  }`}
                >
                  {showExactPin ? (
                    <>
                      <Eye className="h-3.5 w-3.5" /> Exact Pin Public
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3.5 w-3.5" /> Approx Locality Only
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Manual Lat/Lng accordion inside summary card */}
      <div className="px-3.5 py-2 bg-[var(--ps-bg)]">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setShowManualInputs((prev) => !prev)}
            className="min-h-[36px] inline-flex items-center gap-1 text-xs font-semibold text-[var(--ps-text-muted)] hover:text-[var(--ps-text)] cursor-pointer"
          >
            <span>Manual Lat/Lng Coordinates</span>
            {showManualInputs ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        {(showManualInputs || showLatError || showLngError) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 pb-1">
            <div>
              <label
                htmlFor={`${reactId}-sum-lat`}
                className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]"
              >
                Latitude (-90 to 90)
              </label>
              <input
                id={`${reactId}-sum-lat`}
                type="text"
                inputMode="decimal"
                value={latDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setLatDraft(next);
                  const res = validateLatLngStrings(next, lngDraft);
                  if (res.isValid && res.parsed) {
                    commitCoordinates({ lat: res.parsed.lat, lng: res.parsed.lng });
                  }
                }}
                onBlur={() => {
                  setTouchedFields((prev) => ({ ...prev, lat: true }));
                  handleManualDraftCommit(latDraft, lngDraft, zoomDraft);
                }}
                className="min-h-[42px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-mono text-[var(--ps-text)]"
              />
            </div>
            <div>
              <label
                htmlFor={`${reactId}-sum-lng`}
                className="mb-1 block text-[11px] font-semibold text-[var(--ps-text-muted)]"
              >
                Longitude (-180 to 180)
              </label>
              <input
                id={`${reactId}-sum-lng`}
                type="text"
                inputMode="decimal"
                value={lngDraft}
                onChange={(e) => {
                  const next = e.target.value;
                  setLngDraft(next);
                  const res = validateLatLngStrings(latDraft, next);
                  if (res.isValid && res.parsed) {
                    commitCoordinates({ lat: res.parsed.lat, lng: res.parsed.lng });
                  }
                }}
                onBlur={() => {
                  setTouchedFields((prev) => ({ ...prev, lng: true }));
                  handleManualDraftCommit(latDraft, lngDraft, zoomDraft);
                }}
                className="min-h-[42px] w-full rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 text-xs font-mono text-[var(--ps-text)]"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      data-testid="unified-map-coordinate-picker"
      className={`overflow-hidden rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface)] ${className}`}
    >
      {label && (
        <div className="border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-[var(--ps-text)]">{label}</p>
          {summaryOnly && (
            <span className="text-[11px] font-medium text-[var(--ps-text-muted)]">
              Scroll-safe summary
            </span>
          )}
        </div>
      )}

      {!isExpanded &&
        (summaryOnly ? (
          renderSummaryCard()
        ) : (
          <>
            {renderToolbar(false)}
            {renderMapCanvas(compactMapId, 'h-[240px] sm:h-[290px]', false)}
            {renderFooterControls()}
          </>
        ))}

      {isExpanded && (
        <div className="flex items-center justify-between gap-2 bg-[var(--ps-bg)] px-4 py-4 text-xs text-[var(--ps-text-muted)]">
          <span>
            Precision Map Editor is open ({formatCoordinates(liveCenter.lat, liveCenter.lng, 6)}).
          </span>
          <button
            type="button"
            onClick={() => setIsExpanded(false)}
            className="min-h-[44px] rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 font-semibold text-[var(--ps-text)] cursor-pointer"
          >
            Return Inline
          </button>
        </div>
      )}

      {/* Full-Screen 100dvh Precision Map & Boundary Editor Modal */}
      {mounted &&
        isExpanded &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={label || 'Precision Map Coordinate Picker'}
            data-testid="precision-map-fullscreen-modal"
            className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/75 p-0 sm:p-3 backdrop-blur-xs"
          >
            <div className="flex h-[100dvh] sm:h-[94dvh] w-full max-w-6xl flex-col overflow-hidden sm:rounded-2xl border-0 sm:border border-[var(--ps-border)] bg-[var(--ps-surface)] shadow-2xl">
              {/* Crisp Header: Cancel on Left, Title Center, Green/White ✓ Done on Right */}
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ps-border)] bg-[var(--ps-surface)] px-3 sm:px-4 py-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCancelExpandedModal}
                  data-testid="precision-map-cancel-btn"
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--ps-border)] bg-[var(--ps-bg)] px-3 text-xs font-semibold text-[var(--ps-text)] hover:bg-[var(--ps-surface-alt)] cursor-pointer"
                >
                  <X className="h-4 w-4 text-[var(--ps-text-muted)]" />
                  <span>Cancel</span>
                </button>

                <div className="min-w-0 text-center flex-1 px-2">
                  <h3 className="truncate text-xs sm:text-sm font-bold text-[var(--ps-text)]">
                    {label || 'Precision Map & Land Boundary Editor'}
                  </h3>
                  <p className="hidden sm:block truncate text-[11px] text-[var(--ps-text-muted)]">
                    {activeMode === 'polygon'
                      ? effectivePolygonTool === 'draw'
                        ? 'Tap parcel corners on the map or tap "+ Starter Box" below.'
                        : 'Drag any vertex handle to refine plot area & Sangam.'
                      : 'Pan the map until the center crosshair tip rests on the exact property spot.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setIsExpanded(false)}
                  data-testid="precision-map-done-btn"
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 cursor-pointer"
                >
                  <Check className="h-4 w-4" />
                  <span>Done</span>
                </button>
              </div>

              {/* Compact Top Controls Bar */}
              {renderToolbar(true)}

              {/* Main Body: Map Canvas gets >= 62% vertical height on mobile */}
              <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                <div className="relative min-h-[60dvh] sm:min-h-[380px] flex-1">
                  {renderMapCanvas(expandedMapId, 'h-full min-h-[60dvh] sm:min-h-[380px]', true)}
                </div>
                <div className="w-full max-h-[26dvh] lg:max-h-none shrink-0 overflow-y-auto border-t border-[var(--ps-border)] lg:w-[360px] lg:border-l lg:border-t-0">
                  {renderFooterControls()}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Confirm Clear Land Boundary (ZERO native window.confirm) */}
      <ConfirmDialog
        isOpen={confirmClearOpen}
        variant="warning"
        title="Clear traced land boundary?"
        description="This removes all vertices from the current parcel outline. You can still use Undo immediately after."
        confirmLabel="Clear Boundary"
        cancelLabel="Keep Boundary"
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={() => {
          setConfirmClearOpen(false);
          emitPolygonUpdate([], true, false);
          setPolygonTool('draw');
        }}
      />
    </div>
  );
}

export default MapCoordinatePicker;
