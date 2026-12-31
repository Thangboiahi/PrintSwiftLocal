'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHydrated } from '@/hooks/useHydrated';
import {
  BedDouble,
  Bus,
  CalendarDays,
  HeartPulse,
  Home,
  Minus,
  PenTool,
  Plus,
  Printer,
  ShieldCheck,
  ShoppingBag,
  UtensilsCrossed,
} from 'lucide-react';
import {
  resolveListingBadgeIcon,
  type CategoriesLookupSource,
} from '@/lib/map/category-pin-icons';
import type { PrintProfileBadgeSummary } from '@/lib/print-orders/client-helpers';
import {
  formatIndianPropertyPrice,
  getApproximatePinCoords,
} from '@/lib/real-estate/helpers';
import { normalizeListingCoordinates } from '@/lib/supabase/listings';
import {
  extractCloudStylePalette,
  PRINTSWIFT_MIDNIGHT_DISCOVERY_STYLE,
  PRINTSWIFT_NEUTRAL_DISCOVERY_STYLE,
} from '@/lib/map-cloud-styles';
import {
  AreaUnit,
  DrawnShape,
  LatLngPoint,
  Listing,
  ListingCategory,
  MapAppearanceVariant,
  MapStyleOption,
  MapViewportBounds,
} from '@/lib/types';
import {
  computeClusterExpansionCamera,
  formatArea,
  getListingPriceLabel,
  shouldShowPlotAndBoundary,
} from '@/lib/rules';
import { CHURACHANDPUR_SAMPLE_CENTER } from '@/lib/seed-data';
import {
  formatListingPrice,
  PRICE_ON_REQUEST_LABEL,
} from '@/lib/verticals/listing-vertical-config';
import { buildLamkaRoadRoutePath } from '@/components/discovery/RouteRenderer';
import {
  computePlotPolygonAreaSqMeters,
  extractExactRealEstatePolygon,
  SHOW_POLYGON_ZOOM,
} from '@/components/discovery/RealEstateZoomPolygonsLayer';
import { DEEP_LINK_ZOOM_MAX, DEEP_LINK_ZOOM_MIN } from '@/lib/maps/deep-link-zoom';
import { getPolygonVisualCenter } from '@/lib/map/polygon-center';

const CATEGORY_COLORS: Record<
  ListingCategory,
  { bg: string; border: string; label: string; shortCode: string }
> = {
  business: { bg: '#0284c7', border: '#075985', label: 'Business', shortCode: 'B' },
  service: { bg: '#7c3aed', border: '#4c1d95', label: 'Service', shortCode: 'S' },
  real_estate: { bg: '#059669', border: '#064e3b', label: 'Real Estate', shortCode: 'RE' },
  sports: { bg: '#ea580c', border: '#9a3412', label: 'Sports', shortCode: 'SP' },
  public_place: { bg: '#2563eb', border: '#1e3a8a', label: 'Public Place', shortCode: 'P' },
};

const DEFAULT_CATEGORY_COLOR = {
  bg: '#3b82f6',
  border: '#1d4ed8',
  label: 'Listing',
  shortCode: 'L',
};

const LOCALITY_LABELS: Array<{
  name: string;
  lat: number;
  lng: number;
  isCity?: boolean;
}> = [
  { name: 'CHURACHANDPUR (LAMKA)', lat: 24.3335, lng: 93.6978, isCity: true },
  { name: 'NEW LAMKA', lat: 24.3265, lng: 93.6945 },
  { name: 'TUIBONG', lat: 24.3465, lng: 93.7015 },
  { name: 'RENGKAI', lat: 24.3295, lng: 93.7115 },
  { name: 'HIANGTAM LAMKA', lat: 24.3375, lng: 93.6965 },
  { name: 'BUNGMUAL', lat: 24.3315, lng: 93.6835 },
  { name: 'PEARSONMUN', lat: 24.3225, lng: 93.6865 },
  { name: 'LANVA', lat: 24.3165, lng: 93.6985 },
  { name: 'ZENHANG LAMKA', lat: 24.3355, lng: 93.7045 },
];

export interface ClusterNode {
  id: string;
  center: LatLngPoint;
  items: Listing[];
}

interface InteractiveVectorMapProps {
  listings: Listing[];
  clusters?: ClusterNode[];
  selectedListing: Listing | null;
  hoveredListingId?: string | null;
  onSelectListing: (listingId: string) => void;
  onHoverListing?: (listingId: string | null) => void;
  onClusterClick?: (items: Listing[]) => void;
  onHoverCluster?: (cluster: ClusterNode | null) => void;
  mapStyle: MapStyleOption;
  mapAppearance?: MapAppearanceVariant;
  center?: LatLngPoint;
  zoom?: number;
  onCameraChange?: (center: LatLngPoint, zoom: number, bounds: MapViewportBounds) => void;
  onViewportChange?: (bounds: MapViewportBounds) => void;
  onMapIdle?: (center: LatLngPoint, zoom: number, bounds: MapViewportBounds) => void;
  drawnShapes?: DrawnShape[];
  inProgressPoints?: LatLngPoint[];
  selectedShapeId?: string | null;
  onSelectShape?: (shapeId: string) => void;
  onMapClickLatLng?: (pt: LatLngPoint) => void;
  recenterTrigger?: number;
  highlightPolygon?: LatLngPoint[];
  showPolygon?: boolean;
  hideBuiltInControls?: boolean;
  defaultCenter?: LatLngPoint;
  isRealEstateMode?: boolean;
  realEstateListings?: Listing[];
  areaUnit?: AreaUnit;
  hasActivePolygonEdits?: boolean;
  onTogglePolygonEditTools?: () => void;
  routeOrigin?: LatLngPoint | null;
  routeDestination?: LatLngPoint | null;
  printProfilesByListingId?: Record<string, PrintProfileBadgeSummary>;
  categoriesById?: CategoriesLookupSource;
  /** v42g: distraction-free navigation mode (hides unrelated pins, renders route & destination only) */
  isNavigating?: boolean;
  liveNavPath?: LatLngPoint[];
  liveNavPosition?: LatLngPoint | null;
  liveNavDestination?: LatLngPoint | null;
  liveNavHeading?: number;
  liveNavCameraMode?: 'follow_heading' | 'overview' | 'free_camera';
  onUserPanStart?: () => void;
  /** v42h: subtly dim unrelated directory pills during route preview */
  isRoutePreview?: boolean;
}

export function InteractiveVectorMap({
  listings,
  clusters = [],
  selectedListing,
  hoveredListingId = null,
  onSelectListing,
  onHoverListing,
  onClusterClick,
  onHoverCluster,
  mapStyle,
  mapAppearance = 'light',
  center: controlledCenter,
  zoom: controlledZoom,
  onCameraChange,
  onViewportChange,
  onMapIdle,
  drawnShapes = [],
  inProgressPoints = [],
  selectedShapeId = null,
  onSelectShape,
  onMapClickLatLng,
  recenterTrigger = 0,
  highlightPolygon,
  showPolygon = true,
  hideBuiltInControls = false,
  defaultCenter,
  isRealEstateMode = false,
  realEstateListings = [],
  areaUnit = 'sqft',
  hasActivePolygonEdits = false,
  onTogglePolygonEditTools,
  routeOrigin = null,
  routeDestination = null,
  printProfilesByListingId,
  categoriesById,
  isNavigating = false,
  liveNavPath = [],
  liveNavPosition = null,
  liveNavDestination = null,
  liveNavHeading = 0,
  liveNavCameraMode = 'follow_heading',
  onUserPanStart,
  isRoutePreview = false,
}: InteractiveVectorMapProps) {
  const isHydrated = useHydrated();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [internalCenter, setInternalCenter] = useState<LatLngPoint>(
    controlledCenter || CHURACHANDPUR_SAMPLE_CENTER
  );
  const [internalZoom, setInternalZoom] = useState<number>(controlledZoom || 14);
  const [isDragging, setIsDragging] = useState(false);

  const navOverviewCamera = useMemo(() => {
    if (!isNavigating || liveNavCameraMode !== 'overview') return null;
    const pts: LatLngPoint[] = [];
    if (liveNavPosition) pts.push(liveNavPosition);
    if (liveNavDestination) pts.push(liveNavDestination);
    liveNavPath.forEach((pt) => pts.push(pt));
    if (pts.length === 0) return null;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const pt of pts) {
      if (pt.lat < minLat) minLat = pt.lat;
      if (pt.lat > maxLat) maxLat = pt.lat;
      if (pt.lng < minLng) minLng = pt.lng;
      if (pt.lng > maxLng) maxLng = pt.lng;
    }
    const span = Math.max(maxLat - minLat, maxLng - minLng, 0.006);
    const fitZ = Math.max(11.4, Math.min(14.0, 11.4 + Math.log2(0.045 / span)));
    return {
      center: { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 },
      zoom: fitZ,
    };
  }, [isNavigating, liveNavCameraMode, liveNavPosition, liveNavDestination, liveNavPath]);

  const center =
    isNavigating && liveNavCameraMode === 'follow_heading' && liveNavPosition
      ? liveNavPosition
      : navOverviewCamera
        ? navOverviewCamera.center
        : isNavigating && liveNavCameraMode === 'free_camera'
          ? internalCenter
          : controlledCenter || internalCenter;
  // v40s: honour fractional deep-link zoom (`/explore?zoom=17.5`) within the 10–21 range.
  const zoom = Math.max(
    DEEP_LINK_ZOOM_MIN,
    Math.min(
      DEEP_LINK_ZOOM_MAX,
      isNavigating && liveNavCameraMode === 'follow_heading'
        ? 14.8
        : navOverviewCamera
          ? navOverviewCamera.zoom
          : isNavigating && liveNavCameraMode === 'free_camera'
            ? internalZoom
            : controlledZoom || internalZoom
    )
  );

  const dragStartRef = useRef<{
    x: number;
    y: number;
    startLat: number;
    startLng: number;
  } | null>(null);
  const isDraggingRef = useRef(false);

  const effectiveVariant: MapAppearanceVariant =
    mapStyle === 'dark' || mapAppearance === 'dark' ? 'dark' : 'light';

  const activeSpec =
    effectiveVariant === 'dark'
      ? PRINTSWIFT_MIDNIGHT_DISCOVERY_STYLE
      : PRINTSWIFT_NEUTRAL_DISCOVERY_STYLE;

  const cloudPalette = useMemo(
    () => extractCloudStylePalette(activeSpec),
    [activeSpec]
  );

  // Combine cloud style palette with satellite/hybrid/terrain layer overrides
  const theme = useMemo(() => {
    if (mapStyle === 'satellite' || mapStyle === 'hybrid') {
      return {
        ...cloudPalette,
        backgroundColor: '#132219',
        landFill: '#16281E',
        forestFill: '#1B3325',
        parkFill: '#1F3B2B',
        waterFill: '#102C38',
        waterStroke: '#224757',
        buildingFill: '#26382E',
        buildingStroke: '#354C3F',
        commercialBuildingFill: '#2D4236',
        roadLocalStroke:
          mapStyle === 'hybrid' ? cloudPalette.roadLocalStroke : '#2E4035',
        roadArterialStroke:
          mapStyle === 'hybrid' ? cloudPalette.roadArterialStroke : '#4A4637',
        roadHighwayStroke:
          mapStyle === 'hybrid' ? cloudPalette.roadHighwayStroke : '#6E5A3E',
        cityLabelFill: '#F4F6F2',
        cityLabelStroke: '#132219',
        neighborhoodLabelFill: '#D5E0D9',
        neighborhoodLabelStroke: '#132219',
        terrainContourStroke: 'transparent',
      };
    }
    if (mapStyle === 'terrain') {
      return {
        ...cloudPalette,
        terrainContourStroke:
          effectiveVariant === 'dark' ? '#2B3B32' : '#D5E2CF',
      };
    }
    return {
      ...cloudPalette,
      terrainContourStroke: 'transparent',
    };
  }, [cloudPalette, mapStyle, effectiveVariant]);

  // Degrees per pixel based on zoom level (calibrated for Churachandpur district span)
  const degPerPx = useMemo(() => 0.00022 / Math.pow(2, zoom - 12), [zoom]);

  const computeBounds = useCallback(
    (c: LatLngPoint, dpp: number): MapViewportBounds => {
      const width = containerRef.current?.clientWidth || 800;
      const height = containerRef.current?.clientHeight || 600;
      const halfLat = (height / 2) * dpp;
      const halfLng = (width / 2) * dpp * 1.1;
      return {
        north: Number((c.lat + halfLat).toFixed(6)),
        south: Number((c.lat - halfLat).toFixed(6)),
        east: Number((c.lng + halfLng).toFixed(6)),
        west: Number((c.lng - halfLng).toFixed(6)),
      };
    },
    []
  );

  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleMapIdle = useCallback(
    (nextCenter: LatLngPoint, nextZoom: number, nextBounds: MapViewportBounds) => {
      if (!onMapIdle) return;
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = setTimeout(() => {
        idleTimerRef.current = null;
        onMapIdle(nextCenter, nextZoom, nextBounds);
      }, 150);
    },
    [onMapIdle]
  );

  useEffect(() => {
    return () => {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
      }
    };
  }, []);

  const updateCamera = useCallback(
    (nextCenter: LatLngPoint, nextZoom: number) => {
      setInternalCenter(nextCenter);
      setInternalZoom(nextZoom);
      const b = computeBounds(nextCenter, 0.00022 / Math.pow(2, nextZoom - 12));
      onViewportChange?.(b);
      onCameraChange?.(nextCenter, nextZoom, b);
    },
    [computeBounds, onViewportChange, onCameraChange]
  );

  // Emit initial bounds on mount
  useEffect(() => {
    const b = computeBounds(center, degPerPx);
    onViewportChange?.(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pan to newly selected listing only when selectedListing?.id changes
  const prevSelectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    const nextId = selectedListing?.id || null;
    if (nextId && nextId !== prevSelectedIdRef.current && selectedListing) {
      prevSelectedIdRef.current = nextId;
      queueMicrotask(() => {
        updateCamera(
          {
            lat: selectedListing.coordinates.lat,
            lng: selectedListing.coordinates.lng,
          },
          zoom
        );
      });
    } else if (!nextId) {
      prevSelectedIdRef.current = null;
    }
  }, [selectedListing, zoom, updateCamera]);

  // Recenter trigger
  const prevRecenterRef = useRef<number>(recenterTrigger);
  useEffect(() => {
    if (recenterTrigger > 0 && recenterTrigger !== prevRecenterRef.current) {
      prevRecenterRef.current = recenterTrigger;
      queueMicrotask(() => {
        updateCamera(defaultCenter || CHURACHANDPUR_SAMPLE_CENTER, 14);
      });
    }
  }, [recenterTrigger, updateCamera, defaultCenter]);

  // Convert LatLng to SVG viewBox (1000 x 700) coordinates
  const latLngToSvg = useCallback(
    (pt: LatLngPoint) => {
      const spanLat = 700 * degPerPx;
      const spanLng = 1000 * degPerPx * 1.1;
      const x = Number((500 + ((pt.lng - center.lng) / spanLng) * 1000).toFixed(3));
      const y = Number((350 - ((pt.lat - center.lat) / spanLat) * 700).toFixed(3));
      return { x, y };
    },
    [center, degPerPx]
  );

  const clientToLatLng = useCallback(
    (clientX: number, clientY: number): LatLngPoint | null => {
      if (!containerRef.current) return null;
      const rect = containerRef.current.getBoundingClientRect();
      const relX = (clientX - rect.left) / rect.width - 0.5;
      const relY = (clientY - rect.top) / rect.height - 0.5;
      const spanLat = 700 * degPerPx;
      const spanLng = 1000 * degPerPx * 1.1;
      return {
        lat: Number((center.lat - relY * spanLat).toFixed(6)),
        lng: Number((center.lng + relX * spanLng).toFixed(6)),
      };
    },
    [center, degPerPx]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-map-pin="true"]')) return;
    if ((e.target as HTMLElement).closest('[data-map-control="true"]')) return;
    isDraggingRef.current = true;
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startLat: center.lat,
      startLng: center.lng,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current || !dragStartRef.current || !containerRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (isNavigating && Math.hypot(dx, dy) > 3) {
      onUserPanStart?.();
    }
    const rect = containerRef.current.getBoundingClientRect();
    const spanLat = 700 * degPerPx;
    const spanLng = 1000 * degPerPx * 1.1;
    const nextLat = dragStartRef.current.startLat + (dy / rect.height) * spanLat;
    const nextLng = dragStartRef.current.startLng - (dx / rect.width) * spanLng;
    updateCamera(
      {
        lat: Number(nextLat.toFixed(6)),
        lng: Number(nextLng.toFixed(6)),
      },
      zoom
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDraggingRef.current && dragStartRef.current) {
      const moved =
        Math.hypot(
          e.clientX - dragStartRef.current.x,
          e.clientY - dragStartRef.current.y
        ) > 5;
      if (!moved && onMapClickLatLng) {
        const pt = clientToLatLng(e.clientX, e.clientY);
        if (pt) onMapClickLatLng(pt);
      } else if (moved) {
        const b = computeBounds(center, degPerPx);
        scheduleMapIdle(center, zoom, b);
      }
    }
    isDraggingRef.current = false;
    setIsDragging(false);
    dragStartRef.current = null;
  };

  // Sample road, trail, railway & river anchor paths in Churachandpur
  const nh102bPts = useMemo(
    () =>
      [
        { lat: 24.362, lng: 93.708 },
        { lat: 24.348, lng: 93.701 },
        { lat: 24.334, lng: 93.698 },
        { lat: 24.322, lng: 93.693 },
        { lat: 24.308, lng: 93.688 },
      ].map(latLngToSvg),
    [latLngToSvg]
  );

  const khugaRiverPts = useMemo(
    () =>
      [
        { lat: 24.305, lng: 93.704 },
        { lat: 24.321, lng: 93.707 },
        { lat: 24.335, lng: 93.709 },
        { lat: 24.352, lng: 93.714 },
        { lat: 24.365, lng: 93.718 },
      ].map(latLngToSvg),
    [latLngToSvg]
  );

  const tipaimukhArterialPts = useMemo(
    () =>
      [
        { lat: 24.331, lng: 93.672 },
        { lat: 24.3335, lng: 93.6978 },
        { lat: 24.33, lng: 93.719 },
      ].map(latLngToSvg),
    [latLngToSvg]
  );

  const localRoadGridPts = useMemo(
    () => [
      [
        { lat: 24.342, lng: 93.688 },
        { lat: 24.342, lng: 93.709 },
      ].map(latLngToSvg),
      [
        { lat: 24.325, lng: 93.685 },
        { lat: 24.325, lng: 93.711 },
      ].map(latLngToSvg),
      [
        { lat: 24.345, lng: 93.694 },
        { lat: 24.318, lng: 93.694 },
      ].map(latLngToSvg),
    ],
    [latLngToSvg]
  );

  const hillsideTrailPts = useMemo(
    () =>
      [
        { lat: 24.344, lng: 93.681 },
        { lat: 24.338, lng: 93.687 },
        { lat: 24.332, lng: 93.684 },
      ].map(latLngToSvg),
    [latLngToSvg]
  );

  // Active drawn real-estate polygons visible at current zoom / mode (or when selected).
  // Any listing in this list suppresses its duplicate standard point marker so only ONE
  // unified clickable polygon badge (`Price · Area`) renders at the polygon centroid.
  const activeRealEstatePolygons = useMemo(() => {
    const source =
      isRealEstateMode && realEstateListings.length > 0
        ? realEstateListings
        : listings;
    const seen = new Set<string>();
    const entries: Array<{
      item: Listing;
      boundary: LatLngPoint[];
      centroid: LatLngPoint;
      priceText: string | null;
      areaText: string;
    }> = [];

    for (const item of source) {
      if (seen.has(item.id)) continue;
      const isSelected = selectedListing?.id === item.id;
      const shouldShowAtZoom =
        isRealEstateMode || zoom >= SHOW_POLYGON_ZOOM || isSelected;
      if (!shouldShowAtZoom) continue;

      let boundary = extractExactRealEstatePolygon(item);
      if (
        !boundary &&
        item.category === 'real_estate' &&
        item.realEstateDetails &&
        shouldShowPlotAndBoundary(
          item.realEstateDetails.propertyType,
          item.realEstateDetails.hasAssociatedPlot
        ) &&
        Array.isArray(item.realEstateDetails.boundaryPolygon) &&
        item.realEstateDetails.boundaryPolygon.length >= 3
      ) {
        boundary = item.realEstateDetails.boundaryPolygon;
      }
      if (!boundary || boundary.length < 3) continue;

      seen.add(item.id);
      const centroid = getPolygonVisualCenter(boundary, item.coordinates);
      const formattedPrice = formatListingPrice(item, { compact: true });
      const priceText =
        formattedPrice === PRICE_ON_REQUEST_LABEL ? null : formattedPrice;
      const summary = (item.vertical_summary || {}) as Record<string, unknown>;
      const areaSqftVal = Number(summary.area_sqft ?? 0);
      const plotAreaSqmVal = Number(item.realEstateDetails?.plotAreaSqm ?? 0);
      const sqMeters =
        Number.isFinite(areaSqftVal) && areaSqftVal > 0
          ? areaSqftVal / 10.7639
          : Number.isFinite(plotAreaSqmVal) && plotAreaSqmVal > 0
            ? plotAreaSqmVal
            : computePlotPolygonAreaSqMeters(boundary);
      const areaText =
        sqMeters > 0 ? formatArea(sqMeters, areaUnit) : 'Plot Boundary';

      entries.push({ item, boundary, centroid, priceText, areaText });
    }
    return entries;
  }, [isRealEstateMode, realEstateListings, listings, selectedListing?.id, zoom, areaUnit]);

  const activeRealEstatePolygonIds = useMemo(
    () => new Set(activeRealEstatePolygons.map((e) => e.item.id)),
    [activeRealEstatePolygons]
  );

  return (
    <div
      ref={containerRef}
      data-testid="printswift-vector-map"
      data-cloud-style-name={activeSpec.metadata.name}
      data-cloud-style-variant={activeSpec.variant}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      style={{ backgroundColor: theme.backgroundColor }}
      className={`relative isolate z-0 w-full h-full overflow-hidden select-none ${
        isDragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Vector Map SVG Layer faithfully implementing PrintSwift Cloud Style JSON */}
      <svg
        viewBox="0 0 1000 700"
        preserveAspectRatio="xMidYMid slice"
        className="w-full h-full"
      >
        {/* natural.land / natural.base */}
        <rect width="1000" height="700" fill={theme.landFill} />

        {/* natural.land.landCover.forest */}
        <ellipse
          cx={latLngToSvg({ lat: 24.348, lng: 93.682 }).x}
          cy={latLngToSvg({ lat: 24.348, lng: 93.682 }).y}
          rx={190}
          ry={140}
          fill={theme.forestFill}
          opacity="0.85"
        />
        <ellipse
          cx={latLngToSvg({ lat: 24.316, lng: 93.715 }).x}
          cy={latLngToSvg({ lat: 24.316, lng: 93.715 }).y}
          rx={210}
          ry={150}
          fill={theme.forestFill}
          opacity="0.85"
        />

        {/* pointOfInterest.recreation.park */}
        <circle
          cx={latLngToSvg({ lat: 24.3385, lng: 93.7005 }).x}
          cy={latLngToSvg({ lat: 24.3385, lng: 93.7005 }).y}
          r={65}
          fill={theme.parkFill}
        />
        <circle
          cx={latLngToSvg({ lat: 24.3275, lng: 93.6915 }).x}
          cy={latLngToSvg({ lat: 24.3275, lng: 93.6915 }).y}
          r={55}
          fill={theme.parkFill}
        />

        {/* Optional Terrain Contours when mapStyle === 'terrain' */}
        {mapStyle === 'terrain' && (
          <g stroke={theme.terrainContourStroke} strokeWidth="1.2" fill="none" strokeDasharray="6,4">
            <circle
              cx={latLngToSvg({ lat: 24.348, lng: 93.682 }).x}
              cy={latLngToSvg({ lat: 24.348, lng: 93.682 }).y}
              r={110}
            />
            <circle
              cx={latLngToSvg({ lat: 24.348, lng: 93.682 }).x}
              cy={latLngToSvg({ lat: 24.348, lng: 93.682 }).y}
              r={155}
            />
            <circle
              cx={latLngToSvg({ lat: 24.316, lng: 93.715 }).x}
              cy={latLngToSvg({ lat: 24.316, lng: 93.715 }).y}
              r={125}
            />
          </g>
        )}

        {/* infrastructure.building & infrastructure.building.commercial footprints */}
        {[
          { lat: 24.3345, lng: 93.6968, w: 32, h: 22, comm: true },
          { lat: 24.3322, lng: 93.6988, w: 28, h: 18, comm: true },
          { lat: 24.336, lng: 93.6952, w: 24, h: 16, comm: false },
          { lat: 24.3285, lng: 93.6962, w: 30, h: 20, comm: true },
          { lat: 24.3305, lng: 93.7025, w: 22, h: 16, comm: false },
          { lat: 24.3415, lng: 93.6995, w: 26, h: 18, comm: false },
        ].map((b, idx) => {
          const p = latLngToSvg({ lat: b.lat, lng: b.lng });
          return (
            <rect
              key={idx}
              x={p.x - b.w / 2}
              y={p.y - b.h / 2}
              width={b.w}
              height={b.h}
              rx={2}
              fill={b.comm ? theme.commercialBuildingFill : theme.buildingFill}
              stroke={theme.buildingStroke}
              strokeWidth="1"
            />
          );
        })}

        {/* natural.water (Khuga River Waterway) */}
        <polyline
          points={khugaRiverPts.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={theme.waterStroke}
          strokeWidth="22"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <polyline
          points={khugaRiverPts.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={theme.waterFill}
          strokeWidth="18"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* infrastructure.roadNetwork.noTraffic.trail */}
        <polyline
          points={hillsideTrailPts.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={theme.trailStroke}
          strokeWidth="2.5"
          strokeDasharray="5,4"
          strokeLinecap="round"
        />

        {/* infrastructure.roadNetwork.road.local */}
        {localRoadGridPts.map((pts, i) => (
          <polyline
            key={i}
            points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke={theme.roadLocalStroke}
            strokeWidth="4.5"
            strokeLinecap="round"
          />
        ))}

        {/* infrastructure.roadNetwork.road.arterial (Tipaimukh / Rengkai Road) */}
        <polyline
          points={tipaimukhArterialPts.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={theme.roadArterialStroke}
          strokeWidth="8"
          strokeLinecap="round"
        />

        {/* infrastructure.roadNetwork.road.highway: Tedim Road (NH-102B) */}
        <polyline
          points={nh102bPts.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={theme.roadHighwayStroke}
          strokeWidth="11"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* political.city & political.neighborhood Labels */}
        {mapStyle !== 'satellite' &&
          LOCALITY_LABELS.map((loc) => {
            const pos = latLngToSvg(loc);
            return (
              <text
                key={loc.name}
                x={pos.x}
                y={pos.y}
                fill={loc.isCity ? theme.cityLabelFill : theme.neighborhoodLabelFill}
                stroke={
                  loc.isCity ? theme.cityLabelStroke : theme.neighborhoodLabelStroke
                }
                strokeWidth="3"
                paintOrder="stroke"
                fontSize={loc.isCity ? '12.5' : '10.5'}
                fontWeight={loc.isCity ? '800' : '700'}
                letterSpacing="1.1"
                textAnchor="middle"
              >
                {loc.name}
              </text>
            );
          })}

        {/* Real Estate Drawn Polygons (zoom >= threshold, real-estate mode, or selected) OR Highlight Polygon */}
        {activeRealEstatePolygons.length > 0
          ? activeRealEstatePolygons.map(({ item, boundary }) => {
              const isSelected = selectedListing?.id === item.id;
              return (
                <polygon
                  key={`re-poly-${item.id}`}
                  data-testid={`real-estate-polygon-${item.id}`}
                  data-listing-id={item.id}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectListing(item.id);
                  }}
                  points={boundary
                    .map((pt) => {
                      const p = latLngToSvg(pt);
                      return `${p.x},${p.y}`;
                    })
                    .join(' ')}
                  fill={
                    isSelected
                      ? 'rgba(245, 158, 11, 0.36)'
                      : 'rgba(124, 58, 237, 0.22)'
                  }
                  stroke={isSelected ? '#d97706' : '#7c3aed'}
                  strokeWidth={isSelected ? '4' : '2.5'}
                  className="cursor-pointer transition-all"
                />
              );
            })
          : showPolygon &&
            highlightPolygon &&
            highlightPolygon.length >= 3 && (
              <polygon
                points={highlightPolygon
                  .map((pt) => {
                    const p = latLngToSvg(pt);
                    return `${p.x},${p.y}`;
                  })
                  .join(' ')}
                fill="rgba(16, 185, 129, 0.25)"
                stroke="#059669"
                strokeWidth="2.5"
                strokeDasharray="6,4"
              />
            )}

        {/* User Drawn Geospatial Shapes (hidden during live navigation) */}
        {!isNavigating && drawnShapes
          .filter((s) => s.visible !== false)
          .map((shape) => {
            const isSel = shape.id === selectedShapeId;
            const stroke = isSel ? '#f59e0b' : '#0284c7';
            if (
              (shape.type === 'polygon' || shape.type === 'rectangle') &&
              shape.coordinates.length >= 3
            ) {
              return (
                <polygon
                  key={shape.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectShape?.(shape.id);
                  }}
                  points={shape.coordinates
                    .map((pt) => {
                      const p = latLngToSvg(pt);
                      return `${p.x},${p.y}`;
                    })
                    .join(' ')}
                  fill="rgba(2, 132, 199, 0.2)"
                  stroke={stroke}
                  strokeWidth={isSel ? 3 : 2}
                  className="cursor-pointer"
                />
              );
            }
            if (shape.type === 'line' && shape.coordinates.length >= 2) {
              return (
                <polyline
                  key={shape.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectShape?.(shape.id);
                  }}
                  points={shape.coordinates
                    .map((pt) => {
                      const p = latLngToSvg(pt);
                      return `${p.x},${p.y}`;
                    })
                    .join(' ')}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isSel ? 3.5 : 2.5}
                  className="cursor-pointer"
                />
              );
            }
            if (shape.type === 'circle' && shape.center && shape.radiusMeters) {
              const c = latLngToSvg(shape.center);
              const rPx = Math.max(
                14,
                shape.radiusMeters / (degPerPx * 111320)
              );
              return (
                <circle
                  key={shape.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectShape?.(shape.id);
                  }}
                  cx={c.x}
                  cy={c.y}
                  r={rPx}
                  fill="rgba(2, 132, 199, 0.18)"
                  stroke={stroke}
                  strokeWidth={isSel ? 3 : 2}
                  className="cursor-pointer"
                />
              );
            }
            return null;
          })}

        {/* In-progress drawing vertices */}
        {!isNavigating && inProgressPoints.length > 0 && (
          <polyline
            points={inProgressPoints
              .map((pt) => {
                const p = latLngToSvg(pt);
                return `${p.x},${p.y}`;
              })
              .join(' ')}
            fill="none"
            stroke="#f59e0b"
            strokeWidth="2.5"
            strokeDasharray="4,4"
          />
        )}

        {/* Active Live Navigation Route Polyline + Destination Pin (v42g) */}
        {isNavigating &&
          (liveNavPath.length >= 2 || (liveNavPosition && liveNavDestination)) &&
          (() => {
            const pts =
              liveNavPath.length >= 2
                ? liveNavPath
                : [liveNavPosition!, liveNavDestination!];
            const roadPoints = pts
              .map((pt) => {
                const p = latLngToSvg(pt);
                return `${p.x},${p.y}`;
              })
              .join(' ');
            const destPt = liveNavDestination || pts[pts.length - 1];
            const destSvg = latLngToSvg(destPt);
            return (
              <g data-testid="vector-map-live-nav-route">
                <polyline
                  points={roadPoints}
                  fill="none"
                  stroke={effectiveVariant === 'dark' ? '#0f172a' : '#ffffff'}
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.92"
                />
                <polyline
                  points={roadPoints}
                  fill="none"
                  stroke="#0ea5e9"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={destSvg.x}
                  cy={destSvg.y}
                  r="9"
                  fill="#10b981"
                  stroke="#ffffff"
                  strokeWidth="3"
                />
              </g>
            );
          })()}

        {/* Active Directions Road-Network Route Polyline (non-nav preview) */}
        {!isNavigating &&
          routeOrigin &&
          routeDestination &&
          (() => {
            const roadPoints = buildLamkaRoadRoutePath(
              routeOrigin,
              routeDestination
            )
              .map((pt) => {
                const p = latLngToSvg(pt);
                return `${p.x},${p.y}`;
              })
              .join(' ');
            return (
              <g data-testid="vector-map-route-polyline">
                <polyline
                  points={roadPoints}
                  fill="none"
                  stroke="#0c4a6e"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <polyline
                  points={roadPoints}
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })()}

        {/* World-space Navigation Puck ONLY in overview/free_camera (in follow_heading, HUD renders single 0deg screen-locked puck) */}
        {isNavigating &&
          liveNavPosition &&
          liveNavCameraMode !== 'follow_heading' &&
          (() => {
            const p = latLngToSvg(liveNavPosition);
            return (
              <g
                data-testid="live-nav-world-puck"
                transform={`translate(${p.x}, ${p.y})`}
              >
                <circle r="19" fill="#0ea5e9" opacity="0.18" />
                <circle r="12" fill="#ffffff" stroke="#0284c7" strokeWidth="2.8" />
                <g transform={`rotate(${liveNavHeading})`}>
                  <path d="M 0 -7.5 L 5.5 5.5 L 0 2.5 L -5.5 5.5 Z" fill="#0284c7" />
                </g>
              </g>
            );
          })()}
      </svg>

      {/* Interactive Prominent Listing Pin & Cluster Layer (hidden during active live navigation) */}
      {!isNavigating && (
      <div
        className={`absolute inset-0 pointer-events-none transition-opacity duration-200 ${
          isRoutePreview
            ? '[&_[data-selected=false]]:opacity-35 [&_[data-cluster-pin=true]]:opacity-35 [&_[data-zillow-price-bubble=true][data-selected=false]]:opacity-35'
            : ''
        }`}
      >
        {/* Unified Clickable Real Estate Polygon Badges (Price · Area at Centroid) */}
        {activeRealEstatePolygons.map(({ item, centroid, priceText, areaText }) => {
          const pos = latLngToSvg(centroid);
          const leftPct = Number(((pos.x / 1000) * 100).toFixed(3));
          const topPct = Number(((pos.y / 700) * 100).toFixed(3));
          if (leftPct < -5 || leftPct > 105 || topPct < -5 || topPct > 105) {
            return null;
          }
          const isSelected = selectedListing?.id === item.id;
          const isHovered = hoveredListingId === item.id;
          const displayPrice = priceText || PRICE_ON_REQUEST_LABEL;

          return (
            <button
              key={`re-poly-label-${item.id}`}
              type="button"
              data-testid={`real-estate-polygon-label-${item.id}`}
              data-zillow-price-bubble="true"
              data-listing-id={item.id}
              data-selected={isSelected ? 'true' : 'false'}
              data-hovered={isHovered ? 'true' : 'false'}
              onMouseEnter={() => onHoverListing?.(item.id)}
              onMouseLeave={() => onHoverListing?.(null)}
              onFocus={() => onHoverListing?.(item.id)}
              onBlur={() => onHoverListing?.(null)}
              onClick={(e) => {
                e.stopPropagation();
                onSelectListing(item.id);
              }}
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
              }}
              aria-label={`Select property ${item.title}: ${displayPrice} · ${areaText}`}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border-2 shadow-md text-[10px] font-extrabold tracking-tight whitespace-nowrap cursor-pointer transition-all duration-150 ${
                isSelected
                  ? 'z-[999] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-surface)] scale-115 ring-2 ring-[var(--ps-accent)]/60 shadow-xl'
                  : isHovered
                    ? 'z-[500] bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-accent)] scale-110 ring-2 ring-[var(--ps-accent)]/50 shadow-xl'
                    : 'z-[200] bg-violet-700 text-white border-white hover:bg-[var(--ps-surface)] hover:text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:scale-110 hover:z-[500]'
              }`}
            >
              {!priceText && <Home className="w-2.5 h-2.5 shrink-0" />}
              <span>{displayPrice}</span>
              <span className="opacity-70" aria-hidden="true">
                ·
              </span>
              <span className="font-bold opacity-95">{areaText}</span>
            </button>
          );
        })}

        {/* Custom User Drawn Point Pins (Visually distinct diamond/square badge) */}
        {drawnShapes
          .filter((s) => s.type === 'point' && s.visible !== false && s.coordinates[0])
          .map((shape) => {
            const pos = latLngToSvg(shape.coordinates[0]);
            const leftPct = Number(((pos.x / 1000) * 100).toFixed(3));
            const topPct = Number(((pos.y / 700) * 100).toFixed(3));
            if (leftPct < -5 || leftPct > 105 || topPct < -5 || topPct > 105) {
              return null;
            }
            const isSel = shape.id === selectedShapeId;
            return (
              <button
                key={shape.id}
                type="button"
                data-map-pin="true"
                data-testid={`custom-point-marker-${shape.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectShape?.(shape.id);
                }}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                }}
                title={`${shape.label}${shape.description ? ` — ${shape.description}` : ''}`}
                aria-label={`Custom map point: ${shape.label}`}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded-md border-2 shadow-lg flex items-center gap-1 text-[10px] font-bold transition-transform z-[250] ${
                  isSel
                    ? 'bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-surface)] scale-115 ring-4 ring-[var(--ps-accent)]/45'
                    : 'bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-accent)] hover:scale-110'
                }`}
              >
                <span>★</span>
                <span className="max-w-[90px] truncate">{shape.label}</span>
              </button>
            );
          })}

        {/* Cluster Badges */}
        {clusters.map((cluster) => {
          const pos = latLngToSvg(cluster.center);
          const leftPct = Number(((pos.x / 1000) * 100).toFixed(3));
          const topPct = Number(((pos.y / 700) * 100).toFixed(3));
          if (leftPct < -5 || leftPct > 105 || topPct < -5 || topPct > 105) {
            return null;
          }
          return (
            <button
              key={cluster.id}
              type="button"
              data-map-pin="true"
              data-cluster-pin="true"
              onMouseEnter={() => onHoverCluster?.(cluster)}
              onMouseLeave={() => onHoverCluster?.(null)}
              onFocus={() => onHoverCluster?.(cluster)}
              onBlur={() => onHoverCluster?.(null)}
              onClick={(e) => {
                e.stopPropagation();
                if (onClusterClick) {
                  onClusterClick(cluster.items);
                } else {
                  const exp = computeClusterExpansionCamera(cluster.items, zoom);
                  updateCamera(exp.center, exp.zoom);
                }
              }}
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
              }}
              title={`Cluster of ${cluster.items.length} listings`}
              aria-label={`Cluster of ${cluster.items.length} listings`}
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[var(--ps-surface)] text-[var(--ps-text)] border-2 border-[var(--ps-accent)] ring-2 ring-[var(--ps-accent)]/25 shadow-lg flex items-center justify-center text-xs font-bold tabular-nums z-[250] hover:scale-110 active:scale-95 transition-transform cursor-pointer"
            >
              {cluster.items.length}
            </button>
          );
        })}

        {/* Individual Markers (Zillow-style Price Bubbles in Real Estate Mode, Vehicle Route Pills, Category Pins) */}
        {listings.map((item) => {
          // Suppress duplicate standard point marker when an active drawn polygon badge is rendered
          if (activeRealEstatePolygonIds.has(item.id)) return null;
          const extItem = item as Listing & {
            entityKind?: 'listing' | 'vehicle';
            vehicleData?: {
              booking_mode?: string | null;
              rate_daily_inr?: number | null;
              rate_hourly_inr?: number | null;
              rate_per_km_inr?: number | null;
              fixed_routes?: Array<{ origin?: string; destination?: string; fare_inr?: number }> | null;
              liveCorridorLabel?: string | null;
              liveMinFareInr?: number | null;
              is_verified?: boolean;
            };
          };
          const isVehiclePin =
            extItem.entityKind === 'vehicle' ||
            (item.listing_vertical as string) === 'vehicle_fleet';
          const isRealEstatePin =
            !isVehiclePin &&
            !item.is_civic_record &&
            (item.listing_vertical === 'real_estate' ||
              item.category === 'real_estate');
          const reSummary = (item.vertical_summary || {}) as Record<
            string,
            unknown
          >;
          const normalizedCoords = normalizeListingCoordinates(item);
          if (!normalizedCoords) return null;
          const reShowExactPin = Boolean(reSummary.show_exact_pin);
          const effectiveCoords = isRealEstatePin
            ? getApproximatePinCoords(
                item.id,
                normalizedCoords.lat,
                normalizedCoords.lng,
                reShowExactPin
              )
            : normalizedCoords;
          const pos = latLngToSvg(effectiveCoords);
          const leftPct = Number(((pos.x / 1000) * 100).toFixed(3));
          const topPct = Number(((pos.y / 700) * 100).toFixed(3));
          if (leftPct < -5 || leftPct > 105 || topPct < -5 || topPct > 105) {
            return null;
          }
          const isSelected = selectedListing?.id === item.id;
          const isHovered = hoveredListingId === item.id;

          // Theme-safe Vehicle & Shared Stand Pill Pin (NEVER '· Hire' on per_seat, ZERO bright yellow pills)
          if (isVehiclePin) {
            const veh = extItem.vehicleData;
            const cleanTitle = item.title.replace(/^\[SAMPLE\]\s*/i, '').trim();
            const isStandCluster = item.id.startsWith('stand:');
            const bookingMode = String(veh?.booking_mode || item.booking_mode || '').toLowerCase();
            const isPerSeat = bookingMode === 'per_seat';
            const liveFare =
              veh?.liveMinFareInr && Number(veh.liveMinFareInr) > 0
                ? Math.round(Number(veh.liveMinFareInr))
                : Array.isArray(veh?.fixed_routes) &&
                    veh.fixed_routes.length > 0 &&
                    Number(veh.fixed_routes[0]?.fare_inr) > 0
                  ? Math.round(Number(veh.fixed_routes[0].fare_inr))
                  : null;
            const corridorLabel =
              veh?.liveCorridorLabel ||
              (Array.isArray(veh?.fixed_routes) &&
              veh.fixed_routes[0]?.origin &&
              veh.fixed_routes[0]?.destination
                ? `${veh.fixed_routes[0].origin} ↔ ${veh.fixed_routes[0].destination}`
                : null);

            let pinText: string;
            if (isStandCluster) {
              pinText = liveFare
                ? `${cleanTitle.slice(0, 18)} · ₹${liveFare.toLocaleString('en-IN')}`
                : cleanTitle.slice(0, 22);
            } else if (isPerSeat) {
              const lead = (corridorLabel || cleanTitle).slice(0, 18);
              pinText = liveFare
                ? `${lead} · ₹${liveFare.toLocaleString('en-IN')}`
                : `${lead} · Per-Seat`;
            } else {
              const charterRate =
                veh?.rate_daily_inr && Number(veh.rate_daily_inr) > 0
                  ? `₹${Math.round(Number(veh.rate_daily_inr)).toLocaleString('en-IN')}/d`
                  : veh?.rate_hourly_inr && Number(veh.rate_hourly_inr) > 0
                    ? `₹${Math.round(Number(veh.rate_hourly_inr)).toLocaleString('en-IN')}/h`
                    : veh?.rate_per_km_inr && Number(veh.rate_per_km_inr) > 0
                      ? `₹${Math.round(Number(veh.rate_per_km_inr)).toLocaleString('en-IN')}/km`
                      : liveFare
                        ? `₹${liveFare.toLocaleString('en-IN')}`
                        : 'Charter';
              pinText = `${cleanTitle.slice(0, 14)} · ${charterRate}`;
            }

            return (
              <button
                key={item.id}
                type="button"
                data-map-pin="true"
                data-vehicle-pin="true"
                data-listing-id={item.id}
                data-selected={isSelected ? 'true' : 'false'}
                data-hovered={isHovered ? 'true' : 'false'}
                onMouseEnter={() => onHoverListing?.(item.id)}
                onMouseLeave={() => onHoverListing?.(null)}
                onFocus={() => onHoverListing?.(item.id)}
                onBlur={() => onHoverListing?.(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectListing(item.id);
                }}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                }}
                title={`${cleanTitle} — ${item.locality}`}
                aria-label={`Select vehicle marker for ${cleanTitle}`}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-full border-2 px-2.5 py-0.5 text-[10px] font-extrabold tracking-tight whitespace-nowrap shadow-md transition-all duration-150 cursor-pointer ${
                  isSelected
                    ? 'z-[999] bg-theme-primary text-[hsl(var(--color-primary-foreground))] border-[var(--ps-surface)] scale-115 ring-2 ring-[var(--ps-accent)]/55 shadow-xl'
                    : isHovered
                      ? 'z-[500] bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-accent)] scale-110 ring-2 ring-[var(--ps-accent)]/40 shadow-xl'
                      : 'z-[230] bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-border)] hover:border-[var(--ps-accent)] hover:scale-110 hover:z-[500]'
                }`}
              >
                <Bus
                  className={`w-3 h-3 shrink-0 ${
                    isSelected ? 'text-current' : 'text-[var(--ps-accent)]'
                  }`}
                  aria-hidden="true"
                />
                <span>{pinText}</span>
              </button>
            );
          }

          const colors = CATEGORY_COLORS[item.category] ?? DEFAULT_CATEGORY_COLOR;
          const bgColor = colors?.bg || '#3b82f6';
          const rePriceNum = Number(reSummary.price_inr ?? 0);
          const rePricePeriod = (
            typeof reSummary.price_period === 'string'
              ? reSummary.price_period
              : reSummary.deal_type === 'sale'
                ? 'total'
                : 'monthly'
          ) as 'total' | 'monthly' | 'yearly';
          const reBoostExp =
            typeof reSummary.verified_boost_expires_at === 'string'
              ? reSummary.verified_boost_expires_at
              : null;
          const isRealEstateBoosted = Boolean(
            isHydrated &&
              isRealEstatePin &&
              reBoostExp &&
              !Number.isNaN(Date.parse(reBoostExp)) &&
              Date.parse(reBoostExp) > Date.now()
          );
          const priceBubbleText =
            isRealEstatePin && rePriceNum > 0
              ? formatIndianPropertyPrice(rePriceNum, rePricePeriod)
              : isRealEstatePin
                ? formatListingPrice(item, { compact: true })
                : getListingPriceLabel(item) || item.title.slice(0, 10);

          if (isRealEstatePin && !isRealEstateMode) {
            return (
              <button
                key={item.id}
                type="button"
                data-map-pin="true"
                data-real-estate-pin="true"
                data-listing-id={item.id}
                data-selected={isSelected ? 'true' : 'false'}
                data-hovered={isHovered ? 'true' : 'false'}
                onMouseEnter={() => onHoverListing?.(item.id)}
                onMouseLeave={() => onHoverListing?.(null)}
                onFocus={() => onHoverListing?.(item.id)}
                onBlur={() => onHoverListing?.(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectListing(item.id);
                }}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                }}
                title={`${item.title} — ${priceBubbleText} (${item.locality})`}
                aria-label={`Select real estate map marker for ${item.title}`}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md transition-all duration-150 flex items-center justify-center gap-1 font-extrabold text-[10px] tracking-tight whitespace-nowrap px-2 py-0.5 ${
                  isSelected
                    ? 'z-[999] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-surface)] scale-115 ring-4 ring-[var(--ps-accent)]/45 shadow-xl'
                    : isHovered
                      ? 'z-[500] bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-accent)] scale-110 ring-2 ring-[var(--ps-accent)]/50 shadow-xl'
                      : isRealEstateBoosted
                        ? 'z-[250] bg-violet-600 text-white border-[var(--ps-surface)] ring-2 ring-[var(--ps-accent)]/70 hover:bg-violet-700 hover:scale-110 hover:z-[500]'
                        : 'z-[200] bg-violet-600 text-white border-white hover:bg-violet-700 hover:scale-110 hover:z-[500]'
                }`}
              >
                <Home className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums">{priceBubbleText}</span>
              </button>
            );
          }

          if (isRealEstateMode) {
            return (
              <button
                key={item.id}
                type="button"
                data-map-pin="true"
                data-zillow-price-bubble="true"
                data-listing-id={item.id}
                data-selected={isSelected ? 'true' : 'false'}
                data-hovered={isHovered ? 'true' : 'false'}
                onMouseEnter={() => onHoverListing?.(item.id)}
                onMouseLeave={() => onHoverListing?.(null)}
                onFocus={() => onHoverListing?.(item.id)}
                onBlur={() => onHoverListing?.(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectListing(item.id);
                }}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                }}
                title={`${item.title} — ${priceBubbleText} (${item.locality})`}
                aria-label={`Select map marker for ${item.title}`}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 px-2.5 py-0.5 rounded-full border-2 shadow-md transition-all duration-150 flex items-center justify-center font-extrabold text-[10px] tracking-tight whitespace-nowrap ${
                  isSelected
                    ? 'z-[999] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-surface)] scale-115 ring-2 ring-[var(--ps-accent)]/60 shadow-xl'
                    : isHovered
                      ? 'z-[500] bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-accent)] scale-110 ring-2 ring-[var(--ps-accent)]/50 shadow-xl'
                      : 'z-[200] bg-emerald-700 text-white border-white hover:bg-[var(--ps-surface)] hover:text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:scale-110 hover:z-[500]'
                }`}
              >
                <span>{priceBubbleText}</span>
              </button>
            );
          }

          const isCivicPin = Boolean(
            item.is_civic_record || item.listing_vertical === 'public_civic'
          );
          const civicDept = item.vertical_summary?.department_type;
          const civicHasAlert = Boolean(item.vertical_summary?.has_active_alert);
          const isEmergencyCivic = civicDept === 'emergency_medical';

          const isBookingVenuePin =
            !isCivicPin && item.listing_vertical === 'booking_venue';
          const isHotelStayPin =
            !isCivicPin && item.listing_vertical === 'hotel_stay';
          const isShopPin =
            !isCivicPin && item.listing_vertical === 'shop_catalogue';
          const isRestaurantPin =
            !isCivicPin && item.listing_vertical === 'restaurant_food';
          const hotelMinRateRaw = item.vertical_summary?.min_rate_inr;
          const hotelMinRate =
            isHotelStayPin &&
            hotelMinRateRaw !== null &&
            hotelMinRateRaw !== undefined &&
            Number.isFinite(Number(hotelMinRateRaw)) &&
            Number(hotelMinRateRaw) > 0
              ? Math.round(Number(hotelMinRateRaw))
              : null;

          // Distinct Bed / Price-Pill Pin for `hotel_stay`
          if (isHotelStayPin) {
            return (
              <button
                key={item.id}
                type="button"
                data-map-pin="true"
                data-hotel-pin="true"
                data-listing-id={item.id}
                data-selected={isSelected ? 'true' : 'false'}
                data-hovered={isHovered ? 'true' : 'false'}
                onMouseEnter={() => onHoverListing?.(item.id)}
                onMouseLeave={() => onHoverListing?.(null)}
                onFocus={() => onHoverListing?.(item.id)}
                onBlur={() => onHoverListing?.(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectListing(item.id);
                }}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                }}
                title={`${item.title}${hotelMinRate !== null ? ` — ₹${hotelMinRate.toLocaleString('en-IN')}/night` : ''} (${item.locality})`}
                aria-label={`Select hotel map marker for ${item.title}`}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md transition-all duration-150 flex items-center justify-center gap-1 font-extrabold text-[10px] tracking-tight whitespace-nowrap ${
                  hotelMinRate !== null ? 'px-2 py-0.5' : 'w-7 h-7'
                } ${
                  isSelected
                    ? 'z-[999] bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] border-[var(--ps-surface)] scale-115 ring-4 ring-[var(--ps-accent)]/45 shadow-xl'
                    : isHovered
                      ? 'z-[500] bg-[var(--ps-surface)] text-[var(--ps-text)] border-[var(--ps-accent)] scale-110 ring-2 ring-[var(--ps-accent)]/50 shadow-xl'
                      : 'z-[200] bg-indigo-600 text-white border-white hover:bg-indigo-700 hover:scale-110 hover:z-[500]'
                }`}
              >
                <BedDouble className="w-3 h-3 shrink-0" aria-hidden="true" />
                {hotelMinRate !== null && (
                  <span className="font-mono tabular-nums">
                    ₹{hotelMinRate.toLocaleString('en-IN')}
                  </span>
                )}
              </button>
            );
          }

          const badgeMeta = resolveListingBadgeIcon(item, categoriesById);
          const BadgeIcon = badgeMeta.icon;
          const pinAccentColor = badgeMeta.colorHex || bgColor;
          const printBadge = printProfilesByListingId?.[item.id];
          const isOfficialPrintSwift = Boolean(
            !isCivicPin && !isBookingVenuePin && printBadge?.isFirstParty
          );
          const isPrintEnabledPin = Boolean(
            !isCivicPin &&
              !isBookingVenuePin &&
              printBadge &&
              (printBadge.isFirstParty ||
                (printBadge.hasActiveEntitlement &&
                  printBadge.isAcceptingOrders &&
                  !printBadge.isBusyPaused))
          );

          return (
            <button
              key={item.id}
              type="button"
              data-map-pin="true"
              data-listing-id={item.id}
              data-selected={isSelected ? 'true' : 'false'}
              data-hovered={isHovered ? 'true' : 'false'}
              data-civic-pin={isCivicPin ? 'true' : undefined}
              data-booking-pin={isBookingVenuePin ? 'true' : undefined}
              data-print-pin={isPrintEnabledPin ? 'true' : undefined}
              data-official-printswift={isOfficialPrintSwift ? 'true' : undefined}
              onMouseEnter={() => onHoverListing?.(item.id)}
              onMouseLeave={() => onHoverListing?.(null)}
              onFocus={() => onHoverListing?.(item.id)}
              onBlur={() => onHoverListing?.(null)}
              onClick={(e) => {
                e.stopPropagation();
                onSelectListing(item.id);
              }}
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
                backgroundColor: isSelected
                  ? 'var(--ps-accent)'
                  : isHovered
                    ? 'var(--ps-surface)'
                    : isOfficialPrintSwift
                      ? 'hsl(var(--color-primary))'
                      : pinAccentColor,
                borderColor: isSelected
                  ? 'var(--ps-surface)'
                  : isHovered
                    ? 'var(--ps-accent)'
                    : isCivicPin
                      ? '#e2e8f0'
                      : isBookingVenuePin
                        ? '#d1fae5'
                        : isShopPin
                          ? '#e0f2fe'
                          : isRestaurantPin
                            ? '#ffedd5'
                            : isOfficialPrintSwift
                              ? 'var(--ps-surface)'
                              : '#ffffff',
                color: isSelected
                  ? 'var(--ps-accent-fg)'
                  : isHovered
                    ? 'var(--ps-text)'
                    : '#ffffff',
              }}
              title={
                isCivicPin
                  ? `${item.title} — ${badgeMeta.label} (${item.locality})`
                  : isBookingVenuePin
                    ? `${item.title} — Bookable Venue (${item.locality})`
                    : isOfficialPrintSwift
                      ? `${item.title} — Official DD oodle Print (${item.locality})`
                      : isPrintEnabledPin
                        ? `${item.title} — Online Print Counter (${item.locality})`
                        : `${item.title} · ${badgeMeta.label} (${item.locality})`
              }
              aria-label={`Select map marker for ${item.title}`}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-lg transition-transform flex items-center justify-center font-bold ${
                isSelected
                  ? 'w-9 h-9 z-[999] scale-125 ring-4 ring-[var(--ps-accent)]/45 text-[11px]'
                  : isHovered
                    ? 'w-8 h-8 z-[500] scale-125 ring-2 ring-[var(--ps-accent)]/45 text-[10px]'
                    : isCivicPin
                      ? 'w-7 h-7 z-[200] ring-2 ring-slate-400/70 hover:scale-125 text-[10px]'
                      : isBookingVenuePin
                        ? 'w-7 h-7 z-[200] ring-2 ring-emerald-400/70 hover:scale-125 text-[10px]'
                        : isOfficialPrintSwift
                          ? 'w-7 h-7 z-[200] ring-2 ring-[var(--ps-accent)]/70 hover:scale-125 text-[10px]'
                          : 'w-6 h-6 z-[150] hover:scale-125 text-[9px]'
              }`}
            >
              <BadgeIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {isCivicPin && civicHasAlert ? (
                <span
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border border-white bg-[var(--ps-accent)]"
                />
              ) : isCivicPin && isEmergencyCivic ? (
                <span
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 flex h-3 w-3 items-center justify-center rounded-full border border-white bg-red-700 text-white shadow-2xs"
                >
                  <HeartPulse className="h-2 w-2 stroke-[2.5]" />
                </span>
              ) : null}
              {isPrintEnabledPin && (
                <span
                  aria-hidden="true"
                  className={`absolute -bottom-1 -right-1 h-2.5 w-2.5 rounded-full border border-white ${
                    isOfficialPrintSwift ? 'bg-[var(--ps-accent)]' : 'bg-emerald-500'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>
      )}

      {/* Conditional Active Polygon Edit Priority Badge (Only rendered when active edits occur on property polygons) */}
      {!isNavigating &&
        (hasActivePolygonEdits ||
        inProgressPoints.length > 0 ||
        Boolean(selectedShapeId)) && (
        <div
          data-map-control="true"
          data-testid="active-polygon-edit-priority-pill"
          className="absolute bottom-3 left-3 z-25 pointer-events-auto flex items-center gap-1.5 rounded-lg border border-[var(--ps-accent)]/60 bg-[var(--ps-surface)]/95 px-2.5 py-1 text-[10px] font-bold text-[var(--ps-text)] shadow-md backdrop-blur-md"
        >
          <PenTool className="w-3 h-3 text-[var(--ps-accent)] shrink-0" />
          <span>Active Polygon Edit Mode</span>
          {onTogglePolygonEditTools && (
            <button
              type="button"
              onClick={onTogglePolygonEditTools}
              className="ml-1 rounded px-1.5 py-0.5 bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] hover:opacity-90 transition-opacity"
            >
              Tools
            </button>
          )}
        </div>
      )}

      {/* Ultra-Slim Built-in Controls (only shown when not hosted inside DiscoveryWorkspace's FloatingMapToolbar) */}
      {!hideBuiltInControls && (
        <div
          data-map-control="true"
          className="absolute top-2 right-2 z-20 flex flex-col gap-0.5 bg-[var(--ps-surface)]/90 backdrop-blur-md border border-[var(--ps-border)]/80 rounded-lg p-0.5 shadow-sm"
        >
          {(hasActivePolygonEdits ||
            inProgressPoints.length > 0 ||
            Boolean(selectedShapeId)) &&
            onTogglePolygonEditTools && (
              <button
                type="button"
                onClick={onTogglePolygonEditTools}
                aria-label="Edit property polygon"
                title="Active Polygon Edit Tools"
                className="w-7 h-7 rounded-md flex items-center justify-center bg-[var(--ps-accent)] text-[var(--ps-accent-fg)] font-bold"
              >
                <PenTool className="w-3.5 h-3.5" />
              </button>
            )}
          <button
            type="button"
            onClick={() =>
              updateCamera(
                center,
                Math.min(DEEP_LINK_ZOOM_MAX, Number((zoom + 0.6).toFixed(1)))
              )
            }
            aria-label="Zoom in map"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--ps-surface-alt)] text-[var(--ps-text)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              updateCamera(
                center,
                Math.max(DEEP_LINK_ZOOM_MIN, Number((zoom - 0.6).toFixed(1)))
              )
            }
            aria-label="Zoom out map"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--ps-surface-alt)] text-[var(--ps-text)]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default InteractiveVectorMap;
