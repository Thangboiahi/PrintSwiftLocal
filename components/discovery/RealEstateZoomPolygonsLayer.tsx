'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Marker, useMap } from '@vis.gl/react-google-maps';
import { buildPricePillSvgIcon } from '@/lib/map/category-pin-icons';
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
  polygonVisualCenter,
} from '@/lib/maps/plot-snap';
import { isSatelliteMapType } from '@/lib/maps/layer-mode';
import type { AreaUnit, LatLngPoint, Listing } from '@/lib/types';

export const SHOW_POLYGON_ZOOM = 16;
export const HIDE_POLYGON_ZOOM = 15.5;
/** v40r: Edge-dimension labels appear on the selected plot from this zoom. */
export const EDGE_LABEL_ZOOM = 17;
/** v40r: Privacy halo radius (m) for listings with show_exact_pin === false. */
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

function buildEdgeLabelIcon(text: string): { url: string; width: number; height: number } {
  const width = Math.max(44, Math.round(text.length * 6.6 + 14));
  const height = 20;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="0.5" y="0.5" rx="9.5" ry="9.5" width="${width - 1}" height="${height - 1}" fill="rgba(2,6,23,0.82)" stroke="#ffffff" stroke-width="1"/><text x="50%" y="14" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700" fill="#ffffff">${text}</text></svg>`;
  return { url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, width, height };
}

function readApproxCenter(listing: Listing): LatLngPoint | null {
  const c = listing.coordinates as LatLngPoint | undefined;
  if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) return { lat: c.lat, lng: c.lng };
  return null;
}

export interface RealEstateZoomPolygonsLayerProps {
  listings: Listing[];
  selectedListingId: string | null;
  hoveredListingId: string | null;
  areaUnit: AreaUnit;
  onSelectListing: (listingId: string) => void;
  onHoverListing: (listingId: string | null) => void;
  /** Emits listing IDs whose drawn polygon + centroid badge are actively rendered on the map */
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
  // Degenerate (all points identical / collinear on one axis) → nothing to fit.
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
      // setZoom scales around the viewport centre; re-centre on the plot and
      // shift it by the asymmetric padding so it stays above the bottom card.
      map.setCenter(center);
      const dx = (padding.right - padding.left) / 2;
      const dy = (padding.bottom - padding.top) / 2;
      if (dx !== 0 || dy !== 0) map.panBy(dx, dy);
    }
  };

  idleListener = google.maps.event.addListenerOnce(map, 'idle', applyCap);
  // Safety net: if fitBounds produced no camera change, `idle` may never fire.
  fallbackTimer = setTimeout(applyCap, 1200);
  map.fitBounds(bounds, padding);
  return cleanup;
}

export function RealEstateZoomPolygonsLayer({
  listings,
  selectedListingId,
  hoveredListingId,
  areaUnit,
  onSelectListing,
  onHoverListing,
  onVisiblePolygonIdsChange,
  hasValidMapId = false,
}: RealEstateZoomPolygonsLayerProps) {
  const map = useMap();
  const [polygonsVisible, setPolygonsVisible] = useState(false);
  const [isSatelliteView, setIsSatelliteView] = useState(false);
  const [edgeLabelZoomOk, setEdgeLabelZoomOk] = useState(false);
  const polygonsRef = useRef<Map<string, google.maps.Polygon>>(new Map());
  const animFrameRef = useRef<number | null>(null);
  const lastEmittedIdsKeyRef = useRef<string>('');

  // Hysteresis zoom listener: SHOW at >= 16, HIDE at < 15.5
  useEffect(() => {
    if (!map) return;
    const syncZoom = () => {
      const z = map.getZoom() ?? 14;
      setPolygonsVisible((prev) => {
        if (!prev && z >= SHOW_POLYGON_ZOOM) return true;
        if (prev && z < HIDE_POLYGON_ZOOM) return false;
        return prev;
      });
    };
    const syncDetails = () => {
      setEdgeLabelZoomOk((map.getZoom() ?? 14) >= EDGE_LABEL_ZOOM);
      setIsSatelliteView(isSatelliteMapType(map.getMapTypeId()));
    };
    syncZoom();
    syncDetails();
    const idleListener = map.addListener('idle', () => {
      syncZoom();
      syncDetails();
    });
    const typeListener = map.addListener('maptypeid_changed', syncDetails);
    return () => {
      idleListener.remove();
      typeListener.remove();
    };
  }, [map]);

  // v40r: Privacy halos for approximate-location listings (never draw the exact plot)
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

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    const visible = haloEntries.filter(
      (h) => polygonsVisible || h.id === selectedListingId
    );
    if (visible.length === 0) return;
    const created: google.maps.Polyline[] = [];
    for (const h of visible) {
      const isSelected = h.id === selectedListingId;
      const path: google.maps.LatLngLiteral[] = [];
      const dLat = PRIVACY_HALO_RADIUS_M / 111320;
      const dLng = dLat / Math.cos((h.center.lat * Math.PI) / 180);
      for (let i = 0; i <= 48; i += 1) {
        const a = (i / 48) * Math.PI * 2;
        path.push({ lat: h.center.lat + dLat * Math.sin(a), lng: h.center.lng + dLng * Math.cos(a) });
      }
      const line = new google.maps.Polyline({
        path,
        strokeOpacity: 0,
        clickable: false,
        zIndex: isSelected ? 530 : 410,
        icons: [
          {
            icon: {
              path: 'M 0,-1 0,1',
              strokeOpacity: 1,
              strokeColor: isSatelliteView ? '#ffffff' : isSelected ? '#f59e0b' : '#7c3aed',
              scale: isSelected ? 3 : 2,
            },
            offset: '0',
            repeat: '10px',
          },
        ],
        map,
      });
      created.push(line);
    }
    return () => {
      created.forEach((l) => l.setMap(null));
    };
  }, [map, haloEntries, polygonsVisible, selectedListingId, isSatelliteView]);

  const polygonEntries = useMemo(() => {
    const out: Array<{
      listing: Listing;
      ring: LatLngPoint[];
      centroid: LatLngPoint;
      priceText: string | null;
      areaText: string;
      isBoosted: boolean;
      isPattaVerified: boolean;
      layoutId: string | null;
      availability: string;
    }> = [];

    for (const listing of listings) {
      const ring = extractExactRealEstatePolygon(listing);
      if (!ring) continue;
      const summary = (listing.vertical_summary || {}) as Record<string, unknown>;
      // Shared formatter: price <= 0 / price_on_request → 'Price on Req' (never '₹0').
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

      const areaText =
        sqMeters > 0 ? formatArea(sqMeters, areaUnit) : 'Plot Boundary';

      out.push({
        listing,
        ring,
        centroid: polygonVisualCenter(ring) ?? computePolygonCentroid(ring),
        priceText,
        areaText,
        isBoosted: isRealEstateBoostActive(summary),
        isPattaVerified: Boolean(
          summary.patta_verified || summary.site_verified
        ),
        layoutId:
          typeof summary.layout_id === 'string' && summary.layout_id ? summary.layout_id : null,
        availability:
          typeof summary.availability_status === 'string' ? summary.availability_status : 'available',
      });
    }
    return out;
  }, [listings, areaUnit]);

  // v40s: selecting a plot inside a Master Layout highlights its sibling plots.
  const selectedLayoutId = useMemo(
    () => polygonEntries.find((e) => e.listing.id === selectedListingId)?.layoutId ?? null,
    [polygonEntries, selectedListingId]
  );

  // Expose the highlighted-sibling count on the map element (QA / e2e hook; no UI).
  const selectedLayoutSiblingCount = useMemo(
    () =>
      selectedLayoutId === null
        ? 0
        : polygonEntries.filter((e) => e.layoutId === selectedLayoutId && e.listing.id !== selectedListingId).length,
    [polygonEntries, selectedLayoutId, selectedListingId]
  );
  useEffect(() => {
    const el = map?.getDiv?.();
    if (!el) return;
    el.setAttribute('data-layout-sibling-count', String(selectedLayoutSiblingCount));
  }, [map, selectedLayoutSiblingCount]);

  // Below the zoom threshold only the CURRENTLY SELECTED plot (plus its layout
  // siblings) is drawn, so boundaries appear immediately on selection.
  const visibleEntries = useMemo(
    () =>
      polygonsVisible
        ? polygonEntries
        : polygonEntries.filter(
            (entry) =>
              entry.listing.id === selectedListingId ||
              (selectedLayoutId !== null && entry.layoutId === selectedLayoutId)
          ),
    [polygonsVisible, polygonEntries, selectedListingId, selectedLayoutId]
  );

  // Sync actively drawn polygon IDs to parent so duplicate standard point markers are suppressed
  useEffect(() => {
    if (!onVisiblePolygonIdsChange) return;
    const ids = visibleEntries.map((entry) => entry.listing.id);
    const key = ids.slice().sort().join(',');
    if (key !== lastEmittedIdsKeyRef.current) {
      lastEmittedIdsKeyRef.current = key;
      onVisiblePolygonIdsChange(ids);
    }
  }, [visibleEntries, onVisiblePolygonIdsChange]);

  useEffect(() => {
    return () => {
      if (onVisiblePolygonIdsChange && lastEmittedIdsKeyRef.current !== '') {
        lastEmittedIdsKeyRef.current = '';
        onVisiblePolygonIdsChange([]);
      }
    };
  }, [onVisiblePolygonIdsChange]);

  // Render & fluidly animate Google Maps Polygons with cubic ease-out
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const clearAll = () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      polygonsRef.current.forEach((poly) => poly.setMap(null));
      polygonsRef.current.clear();
    };

    if (visibleEntries.length === 0) {
      clearAll();
      return;
    }

    clearAll();

    const created: Array<{
      poly: google.maps.Polygon;
      targetFill: number;
      targetStroke: number;
    }> = [];

    for (const entry of visibleEntries) {
      const isSelected = entry.listing.id === selectedListingId;
      const isHovered = entry.listing.id === hoveredListingId;
      const isUnavailable = UNAVAILABLE_PLOT_STATUSES.has(entry.availability);

      // Consistent Zillow-style plot styling:
      // - Actively selected plot ONLY gets bright emerald accent border (#10b981, 3px).
      // - Unselected unavailable/under_offer/reserved/sold plots get muted slate/grey tint (rgba(15,23,42,0.45)).
      // - All unselected available plots (including corner/featured/boosted) get crisp white outline (#FFFFFF, 1.75px) + neutral 0.08 fill on satellite/hybrid, and clean slate outline on light roadmap.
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
      const targetFill = isSelected
        ? isSatelliteView
          ? 0.16
          : 0.2
        : isUnavailable
          ? 0.45
          : isHovered
            ? 0.16
            : 0.08;
      const targetStroke = isSelected ? 1 : isUnavailable ? 0.8 : 0.95;
      const strokeWeight = isSelected ? 3 : isHovered ? 2.25 : 1.75;

      const poly = new google.maps.Polygon({
        paths: entry.ring,
        strokeColor,
        strokeOpacity: 0,
        strokeWeight,
        fillColor,
        fillOpacity: 0,
        clickable: true,
        zIndex: isSelected ? 540 : isHovered ? 480 : 420,
        map,
      });

      poly.addListener('click', () => onSelectListing(entry.listing.id));
      poly.addListener('mouseover', () => onHoverListing(entry.listing.id));
      poly.addListener('mouseout', () => onHoverListing(null));

      polygonsRef.current.set(entry.listing.id, poly);
      created.push({ poly, targetFill, targetStroke });
    }

    // Smooth 280ms cubic ease-out entrance
    const startTs = performance.now();
    const durationMs = 280;
    const step = (now: number) => {
      const t = Math.min(1, (now - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      for (const item of created) {
        item.poly.setOptions({
          fillOpacity: item.targetFill * eased,
          strokeOpacity: item.targetStroke * eased,
        });
      }
      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(step);
      } else {
        animFrameRef.current = null;
      }
    };
    animFrameRef.current = requestAnimationFrame(step);

    return clearAll;
  }, [
    map,
    visibleEntries,
    selectedListingId,
    hoveredListingId,
    onSelectListing,
    onHoverListing,
    isSatelliteView,
    selectedLayoutId,
  ]);

  // v40r: Edge-dimension labels for the selected exact plot at zoom >= 17
  const edgeLabels = useMemo(() => {
    if (!edgeLabelZoomOk || !selectedListingId) return [];
    const entry = visibleEntries.find((e) => e.listing.id === selectedListingId);
    if (!entry) return [];
    return polygonEdgeLengths(entry.ring)
      .filter((e) => e.meters >= 2)
      .map((e) => ({ ...e, text: formatEdgeLength(e.meters), listingId: entry.listing.id }));
  }, [edgeLabelZoomOk, selectedListingId, visibleEntries]);

  if (visibleEntries.length === 0) return null;

  return (
    <>
      {visibleEntries.map((entry) => {
        const isSelected = entry.listing.id === selectedListingId;
        const isHovered = entry.listing.id === hoveredListingId;
        const unavailableTag = getUnavailablePlotTag(entry.availability);
        const isUnavailable = unavailableTag !== null;
        // Unselected plots render a compact price-only pill (or tiny Sold/Hold tag)
        // with NO area text and NO trailing dot so adjacent grouped colony plots never collide.
        const label = isSelected
          ? `${entry.priceText || PRICE_ON_REQUEST_LABEL} · ${entry.areaText}`
          : unavailableTag
            ? unavailableTag
            : entry.priceText || 'Price';
        const iconSpec = buildPricePillSvgIcon({
          text: label,
          iconKey: isSelected && !entry.priceText ? 'home' : null,
          fillColor: isSelected
            ? '#020617'
            : isUnavailable
              ? '#0f172a'
              : isHovered
                ? '#0f172a'
                : '#1e293b',
          textColor: isSelected
            ? '#34d399'
            : isUnavailable
              ? '#cbd5e1'
              : '#ffffff',
          borderColor: isSelected
            ? '#10b981'
            : isUnavailable
              ? '#64748b'
              : '#ffffff',
          ringColor: isSelected ? 'rgba(16,185,129,0.55)' : null,
          dotColor: null,
          isSelected,
          isHovered,
          compact: !isSelected,
        });
        const icon =
          typeof google !== 'undefined' && google.maps?.Size && google.maps?.Point
            ? {
                url: iconSpec.url,
                scaledSize: new google.maps.Size(iconSpec.width, iconSpec.height),
                anchor: new google.maps.Point(iconSpec.anchorX, iconSpec.anchorY),
              }
            : iconSpec.url;

        return (
          <Marker
            key={`re-zoom-plot-pill-${entry.listing.id}`}
            position={entry.centroid}
            zIndex={isSelected ? 1020 : isHovered ? 850 : 660}
            icon={icon}
            title={`${entry.listing.title}: ${entry.priceText || PRICE_ON_REQUEST_LABEL} · ${entry.areaText}`}
            onClick={() => onSelectListing(entry.listing.id)}
            onMouseOver={() => onHoverListing(entry.listing.id)}
            onMouseOut={() => onHoverListing(null)}
          />
        );
      })}
      {edgeLabels.map((edge) => {
        const spec = buildEdgeLabelIcon(edge.text);
        const icon =
          typeof google !== 'undefined' && google.maps?.Size && google.maps?.Point
            ? {
                url: spec.url,
                scaledSize: new google.maps.Size(spec.width, spec.height),
                anchor: new google.maps.Point(spec.width / 2, spec.height / 2),
              }
            : spec.url;
        return (
          <Marker
            key={`re-edge-${edge.listingId}-${edge.index}`}
            position={edge.midpoint}
            zIndex={960}
            clickable={false}
            icon={icon}
            title={`Edge ${edge.index + 1}: ${edge.text}`}
          />
        );
      })}
    </>
  );
}

export default RealEstateZoomPolygonsLayer;
