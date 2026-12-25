'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMap } from '@vis.gl/react-google-maps';
import * as turf from '@turf/turf';
import { isRealEstateBoostActive } from '@/lib/verticals/filter-catalog';
import {
  formatListingPrice,
  PRICE_ON_REQUEST_LABEL,
} from '@/lib/verticals/listing-vertical-config';
import { formatArea } from '@/lib/rules';
import {
  formatEdgeLength,
  polygonEdgeLengths,
} from '@/lib/maps/plot-snap';
import { getPolygonVisualCenter } from '@/lib/map/polygon-center';
import { isSatelliteMapType } from '@/lib/maps/layer-mode';
import type { AreaUnit, LatLngPoint, Listing } from '@/lib/types';

/** Zoom at which polygon listings hand off from MarkerClusterer to persistent morphing DOM labels. */
export const OVERLAY_HANDOFF_ZOOM = 14.5;
/** Zoom at which compact marker pills morph smoothly into embedded Patta polygon text & visible boundaries. */
export const SHOW_POLYGON_ZOOM = 17.5;
export const HIDE_POLYGON_ZOOM = 17.5;
/** Zoom at which unselected available plots with width >= 80px display a subtle second-line area readout. */
export const SECOND_LINE_AREA_ZOOM = 18.5;
/** Very-high-zoom threshold for selected-plot side-length chips. */
export const EDGE_LABEL_ZOOM = 19;
/** Minimum rendered screen pixel width of a polygon to show the second-line area text on unselected plots. */
export const MIN_POLY_WIDTH_FOR_AREA_PX = 80;
/** Minimum rendered screen pixel length of a polygon edge to show its side-length chip. */
export const MIN_EDGE_SCREEN_PX = 56;
/** Privacy halo radius (m) for listings with show_exact_pin === false. */
export const PRIVACY_HALO_RADIUS_M = 140;

/** Muted slate/grey styling for unavailable/reserved/under-offer plots (never bright yellow/amber). */
const UNAVAILABLE_PLOT_STATUSES = new Set([
  'sold_rented',
  'under_offer',
  'reserved',
  'paused',
]);

function getUnavailablePlotTag(availability: string): 'Sold' | 'Hold' | null {
  if (availability === 'sold_rented') return 'Sold';
  if (
    availability === 'under_offer' ||
    availability === 'reserved' ||
    availability === 'paused'
  ) {
    return 'Hold';
  }
  return null;
}

function readApproxCenter(listing: Listing): LatLngPoint | null {
  const c = listing.coordinates as LatLngPoint | undefined;
  if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
    return { lat: c.lat, lng: c.lng };
  }
  return null;
}

export interface RealEstateZoomPolygonsLayerProps {
  listings: Listing[];
  selectedListingId: string | null;
  hoveredListingId: string | null;
  areaUnit: AreaUnit;
  onSelectListing: (listingId: string) => void;
  onHoverListing: (listingId: string | null) => void;
  /** Emits listing IDs whose persistent pill/polygon label is actively managed here so standard point pins are suppressed. */
  onVisiblePolygonIdsChange?: (listingIds: string[]) => void;
  hasValidMapId?: boolean;
}

/**
 * Extracts a valid polygon ring (at least 3 LatLngPoints) from any supported
 * real-estate boundary shape while strictly honoring `show_exact_pin !== false`.
 */
export function extractExactRealEstatePolygon(
  listing: Listing
): LatLngPoint[] | null {
  const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
  if (summary.show_exact_pin === false) return null;

  const isEstate =
    listing.listing_vertical === 'real_estate' ||
    listing.category === 'real_estate';
  if (!isEstate) return null;

  // 1. Existing realEstateDetails.boundaryPolygon
  const legacyPoly = listing.realEstateDetails?.boundaryPolygon;
  if (Array.isArray(legacyPoly) && legacyPoly.length >= 3) {
    const valid = legacyPoly.filter(
      (pt) =>
        pt &&
        typeof pt.lat === 'number' &&
        typeof pt.lng === 'number' &&
        Number.isFinite(pt.lat) &&
        Number.isFinite(pt.lng)
    );
    if (valid.length >= 3) return valid;
  }

  // 2. GeoJSON Polygon in vertical_summary.boundary_geojson or listing.boundary_geojson
  const rawRec = listing as unknown as Record<string, unknown>;
  const geo = (summary.boundary_geojson ||
    rawRec.boundary_geojson ||
    rawRec.polygon_coords) as
    | { type?: string; coordinates?: unknown }
    | LatLngPoint[]
    | null
    | undefined;

  if (!geo) return null;

  if (Array.isArray(geo) && geo.length >= 3) {
    const valid = geo.filter(
      (pt): pt is LatLngPoint =>
        Boolean(pt) &&
        typeof pt.lat === 'number' &&
        typeof pt.lng === 'number' &&
        Number.isFinite(pt.lat) &&
        Number.isFinite(pt.lng)
    );
    return valid.length >= 3 ? valid : null;
  }

  if (
    typeof geo === 'object' &&
    !Array.isArray(geo) &&
    geo.type === 'Polygon' &&
    Array.isArray(geo.coordinates) &&
    Array.isArray(geo.coordinates[0])
  ) {
    const ring = geo.coordinates[0] as unknown[];
    const pts: LatLngPoint[] = [];
    for (const pair of ring) {
      if (Array.isArray(pair) && pair.length >= 2) {
        const lng = Number(pair[0]);
        const lat = Number(pair[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          pts.push({ lat, lng });
        }
      }
    }
    return pts.length >= 3 ? pts : null;
  }

  return null;
}

function computePolygonCentroid(pts: LatLngPoint[]): LatLngPoint {
  let latSum = 0;
  let lngSum = 0;
  for (const pt of pts) {
    latSum += pt.lat;
    lngSum += pt.lng;
  }
  return {
    lat: latSum / pts.length,
    lng: lngSum / pts.length,
  };
}

/**
 * Computes approximate geodesic polygon area in square meters using
 * `google.maps.geometry.spherical.computeArea` if loaded, or equirectangular Shoelace fallback.
 */
function computePolygonAreaSqMeters(pts: LatLngPoint[]): number {
  if (pts.length < 3) return 0;
  if (
    typeof google !== 'undefined' &&
    google.maps?.geometry?.spherical?.computeArea
  ) {
    try {
      const path = pts.map((p) => new google.maps.LatLng(p.lat, p.lng));
      return Math.max(0, google.maps.geometry.spherical.computeArea(path));
    } catch {
      // fall through to Shoelace
    }
  }
  const centroid = computePolygonCentroid(pts);
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((centroid.lat * Math.PI) / 180);
  let area = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const j = (i + 1) % pts.length;
    const x1 = (pts[i].lng - centroid.lng) * metersPerDegLng;
    const y1 = (pts[i].lat - centroid.lat) * metersPerDegLat;
    const x2 = (pts[j].lng - centroid.lng) * metersPerDegLng;
    const y2 = (pts[j].lat - centroid.lat) * metersPerDegLat;
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/**
 * Geodesic polygon area (m²) via `@turf/turf` area, with the local fallback above
 * when turf rejects the ring. Returns 0 for invalid / degenerate rings.
 */
export function computePlotPolygonAreaSqMeters(pts: LatLngPoint[]): number {
  const ring = (pts || []).filter(
    (pt) =>
      pt &&
      typeof pt.lat === 'number' &&
      typeof pt.lng === 'number' &&
      Number.isFinite(pt.lat) &&
      Number.isFinite(pt.lng)
  );
  if (ring.length < 3) return 0;
  try {
    const coords = ring.map((pt) => [pt.lng, pt.lat]);
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coords.push([first[0], first[1]]);
    }
    if (coords.length < 4) return 0;
    const a = turf.area(turf.polygon([coords]));
    return Number.isFinite(a) && a > 0 ? a : 0;
  } catch {
    return computePolygonAreaSqMeters(ring);
  }
}

/**
 * Adaptive max zoom for a selected plot so tiny plots are not blown up to
 * street-level 21+ and large estates still fit: <500m² → 19.5, <2500m² → 18.5,
 * <10000m² → 17, else 15.5.
 */
export function getAdaptivePlotZoomCap(areaSqMeters: number): number {
  if (!Number.isFinite(areaSqMeters) || areaSqMeters <= 0) return 17;
  if (areaSqMeters < 500) return 19.5;
  if (areaSqMeters < 2500) return 18.5;
  if (areaSqMeters < 10000) return 17;
  return 15.5;
}

/** Mobile padding keeps the plot clear of the top header and bottom floating card. */
export const PLOT_FIT_PADDING_MOBILE = { top: 135, bottom: 250, left: 44, right: 44 };
export const PLOT_FIT_PADDING_DESKTOP = { top: 48, bottom: 48, left: 48, right: 48 };

/**
 * Fits the map to a plot polygon (mobile-aware padding) and then caps the zoom
 * adaptively by plot area once the camera settles. Returns a cleanup that
 * cancels the pending cap listener, or `null` when the ring is invalid / empty.
 */
export function fitMapToPlotPolygon(
  map: google.maps.Map,
  ring: LatLngPoint[] | null | undefined,
  opts: { isMobile?: boolean } = {}
): (() => void) | null {
  if (typeof google === 'undefined' || !google.maps?.LatLngBounds) return null;
  const pts = (ring || []).filter(
    (pt) =>
      pt &&
      typeof pt.lat === 'number' &&
      typeof pt.lng === 'number' &&
      Number.isFinite(pt.lat) &&
      Number.isFinite(pt.lng) &&
      Math.abs(pt.lat) <= 90 &&
      Math.abs(pt.lng) <= 180
  );
  if (pts.length < 3) return null;
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const pt of pts) {
    minLat = Math.min(minLat, pt.lat);
    maxLat = Math.max(maxLat, pt.lat);
    minLng = Math.min(minLng, pt.lng);
    maxLng = Math.max(maxLng, pt.lng);
  }
  if (maxLat - minLat <= 0 && maxLng - minLng <= 0) return null;

  const isMobile =
    opts.isMobile ??
    (typeof window !== 'undefined' ? window.innerWidth < 640 : false);
  const padding = isMobile ? PLOT_FIT_PADDING_MOBILE : PLOT_FIT_PADDING_DESKTOP;
  const cap = getAdaptivePlotZoomCap(computePlotPolygonAreaSqMeters(pts));
  const bounds = new google.maps.LatLngBounds();
  for (const pt of pts) bounds.extend(pt);
  const center = bounds.getCenter();

  let done = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let idleListener: google.maps.MapsEventListener | null = null;

  const cleanup = () => {
    done = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (idleListener) {
      idleListener.remove();
      idleListener = null;
    }
  };

  const applyCap = () => {
    if (done) return;
    cleanup();
    const z = map.getZoom();
    if (typeof z === 'number' && z > cap) {
      map.setZoom(cap);
      map.setCenter(center);
      const dx = (padding.right - padding.left) / 2;
      const dy = (padding.bottom - padding.top) / 2;
      if (dx !== 0 || dy !== 0) map.panBy(dx, dy);
    }
  };

  idleListener = google.maps.event.addListenerOnce(map, 'idle', applyCap);
  fallbackTimer = setTimeout(applyCap, 1200);
  map.fitBounds(bounds, padding);
  return cleanup;
}

interface PolygonEntry {
  listing: Listing;
  ring: LatLngPoint[];
  ringKey: string;
  centroid: LatLngPoint;
  priceText: string | null;
  areaText: string;
  isBoosted: boolean;
  isPattaVerified: boolean;
  layoutId: string | null;
  availability: string;
  edges: Array<{
    index: number;
    a: LatLngPoint;
    b: LatLngPoint;
    midpoint: LatLngPoint;
    meters: number;
    text: string;
  }>;
}

interface LabelDomNode {
  root: HTMLDivElement;
  pillWrap: HTMLDivElement;
  pillBadge: HTMLDivElement;
  pillTail: HTMLDivElement;
  embedWrap: HTMLDivElement;
  embedLine1: HTMLDivElement;
  embedLine2: HTMLDivElement;
}

function buildRingKey(ring: LatLngPoint[]): string {
  if (ring.length === 0) return '';
  const first = ring[0];
  const last = ring[ring.length - 1];
  return `${ring.length}:${first.lat.toFixed(6)},${first.lng.toFixed(6)}:${last.lat.toFixed(6)},${last.lng.toFixed(6)}`;
}

export function RealEstateZoomPolygonsLayer({
  listings,
  selectedListingId,
  hoveredListingId,
  areaUnit,
  onSelectListing,
  onHoverListing,
  onVisiblePolygonIdsChange,
}: RealEstateZoomPolygonsLayerProps) {
  const map = useMap();
  const [overlayOwnedByZoom, setOverlayOwnedByZoom] = useState(false);
  const [isHighZoom, setIsHighZoom] = useState(false);
  const [isSatelliteView, setIsSatelliteView] = useState(false);

  // Persistent Google Maps object caches keyed strictly by listing.id (zero recreate on pan/hover/selection)
  const polygonsRef = useRef<
    Map<
      string,
      {
        polygon: google.maps.Polygon;
        ringKey: string;
        listeners: google.maps.MapsEventListener[];
      }
    >
  >(new Map());
  const halosRef = useRef<Map<string, google.maps.Polyline>>(new Map());
  const lastEmittedIdsKeyRef = useRef<string>('');

  // Stabilized callback & state refs for persistent listeners and 60fps OverlayView.draw()
  const onSelectListingRef = useRef(onSelectListing);
  const onHoverListingRef = useRef(onHoverListing);
  onSelectListingRef.current = onSelectListing;
  onHoverListingRef.current = onHoverListing;

  const selectedIdRef = useRef<string | null>(selectedListingId);
  const hoveredIdRef = useRef<string | null>(hoveredListingId);
  const isSatelliteRef = useRef<boolean>(isSatelliteView);
  selectedIdRef.current = selectedListingId;
  hoveredIdRef.current = hoveredListingId;
  isSatelliteRef.current = isSatelliteView;

  // Sync threshold booleans strictly on map idle & maptypeid_changed (zero per-frame React setState)
  useEffect(() => {
    if (!map) return;
    const syncState = () => {
      const z = map.getZoom() ?? 14;
      setOverlayOwnedByZoom((prev) => {
        const next = z >= OVERLAY_HANDOFF_ZOOM;
        return prev === next ? prev : next;
      });
      setIsHighZoom((prev) => {
        const next = z >= SHOW_POLYGON_ZOOM;
        return prev === next ? prev : next;
      });
      setIsSatelliteView((prev) => {
        const next = isSatelliteMapType(map.getMapTypeId());
        return prev === next ? prev : next;
      });
    };
    syncState();
    const idleListener = map.addListener('idle', syncState);
    const typeListener = map.addListener('maptypeid_changed', syncState);
    return () => {
      idleListener.remove();
      typeListener.remove();
    };
  }, [map]);

  // Privacy halos for approximate-location listings (never draw the exact plot)
  const haloEntries = useMemo(() => {
    const out: Array<{ id: string; center: LatLngPoint }> = [];
    for (const listing of listings) {
      const isEstate =
        listing.listing_vertical === 'real_estate' || listing.category === 'real_estate';
      if (!isEstate) continue;
      const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
      if (summary.show_exact_pin !== false) continue;
      const center = readApproxCenter(listing);
      if (center) out.push({ id: listing.id, center });
    }
    return out;
  }, [listings]);

  // Persistent diff-only privacy halos (never flash on pan)
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    const visible = haloEntries.filter(
      (h) => isHighZoom || h.id === selectedListingId
    );
    const visibleIds = new Set(visible.map((h) => h.id));

    halosRef.current.forEach((line, id) => {
      if (!visibleIds.has(id)) {
        line.setMap(null);
        halosRef.current.delete(id);
      }
    });

    for (const h of visible) {
      const isSelected = h.id === selectedListingId;
      const iconOpts = [
        {
          icon: {
            path: 'M 0,-1 0,1',
            strokeOpacity: 1,
            strokeColor: isSatelliteView
              ? '#ffffff'
              : isSelected
                ? '#10b981'
                : '#7c3aed',
            scale: isSelected ? 3 : 2,
          },
          offset: '0',
          repeat: '10px',
        },
      ];
      const existing = halosRef.current.get(h.id);
      if (existing) {
        existing.setOptions({
          zIndex: isSelected ? 530 : 410,
          icons: iconOpts,
        });
        continue;
      }

      const path: google.maps.LatLngLiteral[] = [];
      const dLat = PRIVACY_HALO_RADIUS_M / 111320;
      const dLng = dLat / Math.cos((h.center.lat * Math.PI) / 180);
      for (let i = 0; i <= 48; i += 1) {
        const a = (i / 48) * Math.PI * 2;
        path.push({
          lat: h.center.lat + dLat * Math.sin(a),
          lng: h.center.lng + dLng * Math.cos(a),
        });
      }
      const line = new google.maps.Polyline({
        path,
        strokeOpacity: 0,
        clickable: false,
        zIndex: isSelected ? 530 : 410,
        icons: iconOpts,
        map,
      });
      halosRef.current.set(h.id, line);
    }
  }, [map, haloEntries, isHighZoom, selectedListingId, isSatelliteView]);

  // Clean up persistent polygons & halos only when map changes or component unmounts
  useEffect(() => {
    const polyMap = polygonsRef.current;
    const haloMap = halosRef.current;
    return () => {
      polyMap.forEach((rec) => {
        rec.listeners.forEach((l) => l.remove());
        rec.polygon.setMap(null);
      });
      polyMap.clear();
      haloMap.forEach((line) => line.setMap(null));
      haloMap.clear();
    };
  }, [map]);

  // Precompute valid exact real-estate polygons once per listings/areaUnit change
  const polygonEntries = useMemo<PolygonEntry[]>(() => {
    const out: PolygonEntry[] = [];

    for (const listing of listings) {
      const ring = extractExactRealEstatePolygon(listing);
      if (!ring) continue;
      const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
      const formattedPrice = formatListingPrice(listing, { compact: true });
      const priceText =
        formattedPrice === PRICE_ON_REQUEST_LABEL ? null : formattedPrice;

      const areaSqftVal = Number(summary.area_sqft ?? 0);
      const plotAreaSqmVal = Number(listing.realEstateDetails?.plotAreaSqm ?? 0);
      const sqMeters =
        Number.isFinite(areaSqftVal) && areaSqftVal > 0
          ? areaSqftVal / 10.7639
          : Number.isFinite(plotAreaSqmVal) && plotAreaSqmVal > 0
            ? plotAreaSqmVal
            : computePolygonAreaSqMeters(ring);

      const areaText = sqMeters > 0 ? formatArea(sqMeters, areaUnit) : '';
      const rawEdges = polygonEdgeLengths(ring);
      const edges = rawEdges
        .filter((e) => e.meters >= 2)
        .map((e) => ({
          index: e.index,
          a: ring[e.index],
          b: ring[(e.index + 1) % ring.length],
          midpoint: e.midpoint,
          meters: e.meters,
          text: formatEdgeLength(e.meters),
        }));

      out.push({
        listing,
        ring,
        ringKey: buildRingKey(ring),
        centroid: getPolygonVisualCenter(ring, listing.coordinates),
        priceText,
        areaText,
        isBoosted: isRealEstateBoostActive(summary),
        isPattaVerified: Boolean(summary.patta_verified || summary.site_verified),
        layoutId:
          typeof summary.layout_id === 'string' && summary.layout_id
            ? summary.layout_id
            : null,
        availability:
          typeof summary.availability_status === 'string'
            ? summary.availability_status
            : 'available',
        edges,
      });
    }
    return out;
  }, [listings, areaUnit]);

  const selectedLayoutId = useMemo(
    () =>
      polygonEntries.find((e) => e.listing.id === selectedListingId)?.layoutId ??
      null,
    [polygonEntries, selectedListingId]
  );

  // Expose highlighted-sibling count on map element (QA / e2e hook; no UI)
  const selectedLayoutSiblingCount = useMemo(
    () =>
      selectedLayoutId === null
        ? 0
        : polygonEntries.filter(
            (e) =>
              e.layoutId === selectedLayoutId && e.listing.id !== selectedListingId
          ).length,
    [polygonEntries, selectedLayoutId, selectedListingId]
  );
  useEffect(() => {
    const el = map?.getDiv?.();
    if (!el) return;
    el.setAttribute(
      'data-layout-sibling-count',
      String(selectedLayoutSiblingCount)
    );
  }, [map, selectedLayoutSiblingCount]);

  // At zoom >= OVERLAY_HANDOFF_ZOOM (14.5), this layer owns ALL polygon listings so the
  // transition across zoom 17.5 (compact pill <-> embedded polygon text) happens smoothly on
  // the exact same persistent DOM node with ZERO unmount/remount flicker.
  // Below 14.5, MarkerClusterer clusters unselected plots while the selected plot (and layout siblings) stay rendered here.
  const activeEntries = useMemo(
    () =>
      overlayOwnedByZoom
        ? polygonEntries
        : polygonEntries.filter(
            (entry) =>
              entry.listing.id === selectedListingId ||
              (selectedLayoutId !== null && entry.layoutId === selectedLayoutId)
          ),
    [overlayOwnedByZoom, polygonEntries, selectedListingId, selectedLayoutId]
  );

  const activeEntriesRef = useRef<PolygonEntry[]>(activeEntries);
  activeEntriesRef.current = activeEntries;

  // Notify parent of listing IDs managed here so MarkerClusterer suppresses duplicate pins
  useEffect(() => {
    if (!onVisiblePolygonIdsChange) return;
    const ids = activeEntries.map((entry) => entry.listing.id);
    const key = ids.slice().sort().join(',');
    if (key !== lastEmittedIdsKeyRef.current) {
      lastEmittedIdsKeyRef.current = key;
      onVisiblePolygonIdsChange(ids);
    }
  }, [activeEntries, onVisiblePolygonIdsChange]);

  useEffect(() => {
    return () => {
      if (onVisiblePolygonIdsChange && lastEmittedIdsKeyRef.current !== '') {
        lastEmittedIdsKeyRef.current = '';
        onVisiblePolygonIdsChange([]);
      }
    };
  }, [onVisiblePolygonIdsChange]);

  // 1. PERSISTENT GOOGLE MAPS POLYGONS (diff-only create/remove + setOptions updates; never destroy on pan/zoom/select)
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const polyCache = polygonsRef.current;
    const activeIds = new Set(activeEntries.map((e) => e.listing.id));

    // Remove ONLY polygons whose listing ID left the active set
    polyCache.forEach((rec, id) => {
      if (!activeIds.has(id)) {
        rec.listeners.forEach((l) => l.remove());
        rec.polygon.setMap(null);
        polyCache.delete(id);
      }
    });

    // Diff-add new polygons & update options in-place on existing polygons
    for (const entry of activeEntries) {
      const id = entry.listing.id;
      const isSelected = id === selectedListingId;
      const isHovered = id === hoveredListingId;
      const isUnavailable = UNAVAILABLE_PLOT_STATUSES.has(entry.availability);

      // Polygons are hidden (opacity: 0, non-clickable) at low/mid zoom (< 17.5) and visible at high zoom (>= 17.5)
      const showBoundary = isHighZoom;

      const strokeColor = isSelected
        ? '#10b981'
        : isUnavailable
          ? '#94a3b8'
          : isSatelliteView
            ? '#FFFFFF'
            : '#475569';
      const fillColor = isSelected
        ? '#10b981'
        : isUnavailable
          ? '#0f172a'
          : isSatelliteView
            ? '#FFFFFF'
            : '#0f172a';
      const fillOpacity = !showBoundary
        ? 0
        : isSelected
          ? isSatelliteView
            ? 0.18
            : 0.22
          : isUnavailable
            ? 0.48
            : isHovered
              ? 0.16
              : 0.08;
      const strokeOpacity = !showBoundary
        ? 0
        : isSelected
          ? 1
          : isUnavailable
            ? 0.8
            : 0.95;
      const strokeWeight = isSelected ? 3 : isHovered ? 2.25 : 1.75;
      const zIndex = isSelected ? 540 : isHovered ? 480 : 420;

      const existing = polyCache.get(id);
      if (existing) {
        if (existing.ringKey !== entry.ringKey) {
          existing.polygon.setPaths(entry.ring);
          existing.ringKey = entry.ringKey;
        }
        existing.polygon.setOptions({
          strokeColor,
          strokeOpacity,
          strokeWeight,
          fillColor,
          fillOpacity,
          clickable: showBoundary,
          zIndex,
        });
      } else {
        const polygon = new google.maps.Polygon({
          paths: entry.ring,
          strokeColor,
          strokeOpacity,
          strokeWeight,
          fillColor,
          fillOpacity,
          clickable: showBoundary,
          zIndex,
          map,
        });
        const clickListener = polygon.addListener('click', () => {
          onSelectListingRef.current(id);
        });
        const overListener = polygon.addListener('mouseover', () => {
          onHoverListingRef.current(id);
        });
        const outListener = polygon.addListener('mouseout', () => {
          onHoverListingRef.current(null);
        });
        polyCache.set(id, {
          polygon,
          ringKey: entry.ringKey,
          listeners: [clickListener, overListener, outListener],
        });
      }
    }
  }, [map, activeEntries, isHighZoom, selectedListingId, hoveredListingId, isSatelliteView]);

  // 2. PERSISTENT 60FPS OVERLAYVIEW FOR MORPHING PILL <-> EMBEDDED TEXT + HIGH-ZOOM EDGE CHIPS
  const overlayRef = useRef<{
    overlay: google.maps.OverlayView;
    syncContent: () => void;
    redraw: () => void;
  } | null>(null);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.OverlayView) return;
    const activeMap = map;

    const labelNodes = new Map<string, LabelDomNode>();
    const edgeNodes = new Map<string, HTMLDivElement>();
    let container: HTMLDivElement | null = null;
    let labelsLayer: HTMLDivElement | null = null;
    let edgesLayer: HTMLDivElement | null = null;

    const applyLabelVisualContent = (node: LabelDomNode, entry: PolygonEntry) => {
      const id = entry.listing.id;
      const isSelected = id === selectedIdRef.current;
      const isHovered = id === hoveredIdRef.current;
      const isSat = isSatelliteRef.current;
      const unavailableTag = getUnavailablePlotTag(entry.availability);
      const isUnavailable = unavailableTag !== null;

      const primaryText = unavailableTag
        ? unavailableTag
        : entry.priceText || PRICE_ON_REQUEST_LABEL;

      // Low/Mid zoom compact price-only pill
      node.pillBadge.textContent = primaryText;
      if (isSelected) {
        node.pillBadge.className =
          'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-extrabold leading-none tracking-tight whitespace-nowrap bg-slate-950 text-emerald-300 border-2 border-emerald-400 shadow-lg ring-2 ring-emerald-500/35';
        node.pillTail.className =
          'mx-auto -mt-[3px] h-1.5 w-1.5 rotate-45 bg-slate-950 border-r-2 border-b-2 border-emerald-400';
      } else if (isUnavailable) {
        node.pillBadge.className =
          'inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none whitespace-nowrap bg-slate-900/85 text-slate-300 border border-slate-500/75 shadow-sm';
        node.pillTail.className =
          'mx-auto -mt-[3px] h-1.5 w-1.5 rotate-45 bg-slate-900/85 border-r border-b border-slate-500/75';
      } else if (isHovered) {
        node.pillBadge.className =
          'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold leading-none tracking-tight whitespace-nowrap bg-slate-950 text-white border border-emerald-300 shadow-md scale-105';
        node.pillTail.className =
          'mx-auto -mt-[3px] h-1.5 w-1.5 rotate-45 bg-slate-950 border-r border-b border-emerald-300';
      } else {
        node.pillBadge.className =
          'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold leading-none tracking-tight whitespace-nowrap bg-slate-900/95 text-white border border-white/85 shadow-md';
        node.pillTail.className =
          'mx-auto -mt-[3px] h-1.5 w-1.5 rotate-45 bg-slate-900/95 border-r border-b border-white/85';
      }

      // High zoom embedded Patta polygon typography
      node.embedLine1.textContent = primaryText;
      node.embedLine2.textContent = entry.areaText;

      if (isSelected) {
        node.embedWrap.className =
          'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center text-center transition-all duration-200 ease-out rounded-lg bg-slate-950/78 backdrop-blur-xs border border-emerald-400/75 px-2 py-0.5 shadow-md overflow-hidden';
        node.embedLine1.className =
          'w-full truncate text-[12px] font-extrabold leading-tight text-emerald-300 tabular-nums';
        node.embedLine2.className =
          'w-full truncate text-[10px] font-semibold leading-tight text-white/90 tabular-nums';
      } else if (isUnavailable) {
        node.embedWrap.className =
          'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center text-center transition-all duration-200 ease-out overflow-hidden';
        node.embedLine1.className = isSat
          ? 'w-full truncate text-[10px] font-bold uppercase tracking-wide leading-tight text-slate-200/80 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]'
          : 'w-full truncate text-[10px] font-bold uppercase tracking-wide leading-tight text-slate-500 drop-shadow-[0_1px_2px_rgba(255,255,255,0.9)]';
        node.embedLine2.className = 'hidden';
      } else {
        node.embedWrap.className =
          'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center text-center transition-all duration-200 ease-out overflow-hidden';
        node.embedLine1.className = isSat
          ? 'w-full truncate text-[12px] font-extrabold leading-tight text-white tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]'
          : 'w-full truncate text-[12px] font-extrabold leading-tight text-slate-900 tabular-nums drop-shadow-[0_1px_2px_rgba(255,255,255,0.95)]';
        node.embedLine2.className = isSat
          ? 'w-full truncate text-[10px] font-semibold leading-tight text-white/85 tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]'
          : 'w-full truncate text-[10px] font-semibold leading-tight text-slate-700 tabular-nums drop-shadow-[0_1px_2px_rgba(255,255,255,0.95)]';
      }

      node.root.style.zIndex = isSelected ? '1020' : isHovered ? '850' : '660';
      node.root.title = `${entry.listing.title}: ${entry.priceText || PRICE_ON_REQUEST_LABEL}${entry.areaText ? ` · ${entry.areaText}` : ''}`;
    };

    const createLabelNode = (entry: PolygonEntry): LabelDomNode => {
      const id = entry.listing.id;
      const root = document.createElement('div');
      root.dataset.polygonLabelId = id;
      root.className =
        'absolute left-0 top-0 pointer-events-auto cursor-pointer select-none will-change-transform';

      // Drag-safe click detection so 1-finger panning over plots never triggers accidental selection
      let downX = 0;
      let downY = 0;
      root.addEventListener('pointerdown', (ev) => {
        downX = ev.clientX;
        downY = ev.clientY;
      });
      root.addEventListener('click', (ev) => {
        const dx = ev.clientX - downX;
        const dy = ev.clientY - downY;
        if (dx * dx + dy * dy > 36) return;
        ev.stopPropagation();
        onSelectListingRef.current(id);
      });
      root.addEventListener('mouseenter', () => {
        onHoverListingRef.current(id);
      });
      root.addEventListener('mouseleave', () => {
        onHoverListingRef.current(null);
      });

      // Layer A: Compact Overview Marker Pill (shown at zoom < 17.5, cross-fades out at >= 17.5)
      const pillWrap = document.createElement('div');
      pillWrap.className =
        'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full flex flex-col items-center transition-all duration-200 ease-out';
      const pillBadge = document.createElement('div');
      const pillTail = document.createElement('div');
      pillWrap.appendChild(pillBadge);
      pillWrap.appendChild(pillTail);

      // Layer B: Embedded Patta Polygon Typography (cross-fades in at zoom >= 17.5)
      const embedWrap = document.createElement('div');
      const embedLine1 = document.createElement('div');
      const embedLine2 = document.createElement('div');
      embedWrap.appendChild(embedLine1);
      embedWrap.appendChild(embedLine2);

      root.appendChild(pillWrap);
      root.appendChild(embedWrap);

      const node: LabelDomNode = {
        root,
        pillWrap,
        pillBadge,
        pillTail,
        embedWrap,
        embedLine1,
        embedLine2,
      };
      applyLabelVisualContent(node, entry);
      return node;
    };

    const syncContent = () => {
      if (!labelsLayer) return;
      const entries = activeEntriesRef.current;
      const validIds = new Set(entries.map((e) => e.listing.id));

      // Diff-remove nodes whose IDs left the set
      labelNodes.forEach((node, id) => {
        if (!validIds.has(id)) {
          node.root.remove();
          labelNodes.delete(id);
        }
      });

      // Diff-add new nodes & update existing nodes in place (ZERO unmount/remount)
      for (const entry of entries) {
        const existing = labelNodes.get(entry.listing.id);
        if (existing) {
          applyLabelVisualContent(existing, entry);
        } else {
          const created = createLabelNode(entry);
          labelNodes.set(entry.listing.id, created);
          labelsLayer.appendChild(created.root);
        }
      }
    };

    class PlotLabelOverlay extends google.maps.OverlayView {
      onAdd() {
        container = document.createElement('div');
        container.className = 'absolute left-0 top-0 pointer-events-none';
        container.style.overflow = 'visible';

        labelsLayer = document.createElement('div');
        labelsLayer.className = 'absolute left-0 top-0 pointer-events-none';
        edgesLayer = document.createElement('div');
        edgesLayer.className = 'absolute left-0 top-0 pointer-events-none';

        container.appendChild(labelsLayer);
        container.appendChild(edgesLayer);

        const panes = this.getPanes();
        panes?.overlayMouseTarget.appendChild(container);
        syncContent();
      }

      draw() {
        const projection = this.getProjection();
        if (!projection || !labelsLayer || !edgesLayer) return;

        const zoom = activeMap.getZoom() ?? 14;
        const highZoomMode = zoom >= SHOW_POLYGON_ZOOM;
        const secondLineZoomOk = zoom >= SECOND_LINE_AREA_ZOOM;
        const edgeZoomOk = zoom >= EDGE_LABEL_ZOOM;
        const entries = activeEntriesRef.current;
        const activeSelectedId = selectedIdRef.current;

        // 1. Reposition persistent centroid labels & drive smooth CSS morph between pill <-> embedded text
        for (const entry of entries) {
          const node = labelNodes.get(entry.listing.id);
          if (!node) continue;

          const centerPx = projection.fromLatLngToDivPixel(
            new google.maps.LatLng(entry.centroid.lat, entry.centroid.lng)
          );
          if (!centerPx) continue;

          node.root.style.transform = `translate3d(${Math.round(centerPx.x)}px, ${Math.round(centerPx.y)}px, 0)`;

          const isSelected = entry.listing.id === activeSelectedId;
          const isUnavailable = UNAVAILABLE_PLOT_STATUSES.has(entry.availability);

          if (highZoomMode) {
            // Measure actual projected polygon screen width so text stays strictly inside the parcel
            let minX = Infinity;
            let maxX = -Infinity;
            for (const pt of entry.ring) {
              const p = projection.fromLatLngToDivPixel(
                new google.maps.LatLng(pt.lat, pt.lng)
              );
              if (!p) continue;
              if (p.x < minX) minX = p.x;
              if (p.x > maxX) maxX = p.x;
            }
            const polyPixelWidth =
              Number.isFinite(minX) && Number.isFinite(maxX)
                ? Math.max(0, maxX - minX)
                : 0;

            // Cross-fade OUT floating pill (centered strictly on visual center)
            node.pillWrap.style.opacity = '0';
            node.pillWrap.style.transform = 'translate(-50%, -50%) scale(0.88)';
            node.pillWrap.style.pointerEvents = 'none';

            // Cross-fade IN embedded polygon typography bounded cleanly inside the polygon
            node.embedWrap.style.opacity = '1';
            node.embedWrap.style.transform = 'translate(-50%, -50%) scale(1)';
            node.embedWrap.style.pointerEvents = 'auto';
            node.embedWrap.style.maxWidth = `${Math.max(44, Math.floor(polyPixelWidth - 8))}px`;

            // Second-line area display rule:
            // - Selected plot: show area when available and polygon width >= 64px
            // - Unselected available plot: show ONLY when zoom >= 18.5 AND polyPixelWidth >= 80px
            // - Unselected Sold / Hold plot: never show second line
            const showSecondLine =
              Boolean(entry.areaText) &&
              !isUnavailable &&
              (isSelected
                ? polyPixelWidth >= 64
                : secondLineZoomOk &&
                  polyPixelWidth >= MIN_POLY_WIDTH_FOR_AREA_PX);
            node.embedLine2.style.display = showSecondLine ? 'block' : 'none';
          } else {
            // Low / Mid zoom (< 17.5): show compact price-only pill centered dead-center on parcel
            node.pillWrap.style.opacity = '1';
            node.pillWrap.style.transform = 'translate(-50%, -50%) scale(1)';
            node.pillWrap.style.pointerEvents = 'auto';

            node.embedWrap.style.opacity = '0';
            node.embedWrap.style.transform = 'translate(-50%, -50%) scale(0.92)';
            node.embedWrap.style.pointerEvents = 'none';
          }
        }

        // 2. Very-high-zoom (>= 19) edge-length chips ONLY for selected polygon & edges >= 56px screen length
        const activeEdgeKeys = new Set<string>();
        if (edgeZoomOk && activeSelectedId) {
          const selectedEntry = entries.find(
            (e) => e.listing.id === activeSelectedId
          );
          if (selectedEntry) {
            const centerPx = projection.fromLatLngToDivPixel(
              new google.maps.LatLng(
                selectedEntry.centroid.lat,
                selectedEntry.centroid.lng
              )
            );
            for (const edge of selectedEntry.edges) {
              const p1 = projection.fromLatLngToDivPixel(
                new google.maps.LatLng(edge.a.lat, edge.a.lng)
              );
              const p2 = projection.fromLatLngToDivPixel(
                new google.maps.LatLng(edge.b.lat, edge.b.lng)
              );
              if (!p1 || !p2) continue;

              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const screenLenPx = Math.hypot(dx, dy);
              if (screenLenPx < MIN_EDGE_SCREEN_PX) continue;

              const midX = (p1.x + p2.x) / 2;
              const midY = (p1.y + p2.y) / 2;

              // Outward unit normal away from polygon visual center so chip stays clear of plot interior
              let nx = -dy / screenLenPx;
              let ny = dx / screenLenPx;
              if (centerPx) {
                const toMidX = midX - centerPx.x;
                const toMidY = midY - centerPx.y;
                if (nx * toMidX + ny * toMidY < 0) {
                  nx = -nx;
                  ny = -ny;
                }
              }
              const outwardOffsetPx = 11;
              const chipX = midX + nx * outwardOffsetPx;
              const chipY = midY + ny * outwardOffsetPx;

              const edgeKey = `${selectedEntry.listing.id}:${edge.index}`;
              activeEdgeKeys.add(edgeKey);
              let chip = edgeNodes.get(edgeKey);
              if (!chip) {
                chip = document.createElement('div');
                chip.className =
                  'absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[9px] font-semibold bg-slate-950/75 text-white backdrop-blur-sm rounded-full whitespace-nowrap pointer-events-none select-none shadow-xs tabular-nums';
                chip.style.zIndex = '960';
                edgeNodes.set(edgeKey, chip);
                edgesLayer.appendChild(chip);
              }
              if (chip.textContent !== edge.text) {
                chip.textContent = edge.text;
              }
              chip.style.transform = `translate3d(${Math.round(chipX)}px, ${Math.round(chipY)}px, 0) translate(-50%, -50%)`;
            }
          }
        }

        // Clean up any edge chips that no longer meet zoom >= 19 / >= 56px / selected criteria
        edgeNodes.forEach((chip, key) => {
          if (!activeEdgeKeys.has(key)) {
            chip.remove();
            edgeNodes.delete(key);
          }
        });
      }

      onRemove() {
        labelNodes.forEach((n) => n.root.remove());
        labelNodes.clear();
        edgeNodes.forEach((c) => c.remove());
        edgeNodes.clear();
        if (container) {
          container.remove();
          container = null;
          labelsLayer = null;
          edgesLayer = null;
        }
      }
    }

    const overlay = new PlotLabelOverlay();
    overlay.setMap(activeMap);

    // Trigger lightweight draw() during live zoom animations so morphing across 17.5/18.5/19 feels instant
    const zoomListener = activeMap.addListener('zoom_changed', () => {
      const z = activeMap.getZoom() ?? 14;
      const nextHigh = z >= SHOW_POLYGON_ZOOM;
      // Update polygon visibility immediately when crossing 17.5 without waiting for idle
      setIsHighZoom((prev) => (prev === nextHigh ? prev : nextHigh));
      overlay.draw();
    });

    overlayRef.current = {
      overlay,
      syncContent,
      redraw: () => overlay.draw(),
    };

    return () => {
      zoomListener.remove();
      overlay.setMap(null);
      overlayRef.current = null;
    };
  }, [map]);

  // Sync DOM label text/selection/hover styling in place whenever props change (ZERO DOM teardown)
  useEffect(() => {
    if (!overlayRef.current) return;
    overlayRef.current.syncContent();
    overlayRef.current.redraw();
  }, [activeEntries, selectedListingId, hoveredListingId, isSatelliteView]);

  return null;
}

export default RealEstateZoomPolygonsLayer;
