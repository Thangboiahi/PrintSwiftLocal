'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AdvancedMarker, Marker, useMap } from '@vis.gl/react-google-maps';
import { Home } from 'lucide-react';
import * as turf from '@turf/turf';
import { isRealEstateBoostActive } from '@/lib/verticals/filter-catalog';
import {
  formatListingPrice,
  PRICE_ON_REQUEST_LABEL,
} from '@/lib/verticals/listing-vertical-config';
import { formatArea } from '@/lib/rules';
import type { AreaUnit, LatLngPoint, Listing } from '@/lib/types';

export const SHOW_POLYGON_ZOOM = 16;
export const HIDE_POLYGON_ZOOM = 15.5;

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
    syncZoom();
    const listener = map.addListener('zoom_changed', syncZoom);
    return () => {
      listener.remove();
    };
  }, [map]);

  const polygonEntries = useMemo(() => {
    const out: Array<{
      listing: Listing;
      ring: LatLngPoint[];
      centroid: LatLngPoint;
      priceText: string | null;
      areaText: string;
      isBoosted: boolean;
      isPattaVerified: boolean;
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
        centroid: computePolygonCentroid(ring),
        priceText,
        areaText,
        isBoosted: isRealEstateBoostActive(summary),
        isPattaVerified: Boolean(
          summary.patta_verified || summary.site_verified
        ),
      });
    }
    return out;
  }, [listings, areaUnit]);

  // Below the zoom threshold only the CURRENTLY SELECTED plot is drawn, so its
  // boundary appears immediately on selection; other plots keep the threshold.
  const visibleEntries = useMemo(
    () =>
      polygonsVisible
        ? polygonEntries
        : polygonEntries.filter((entry) => entry.listing.id === selectedListingId),
    [polygonsVisible, polygonEntries, selectedListingId]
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
      const strokeColor =
        isSelected || entry.isBoosted ? '#f59e0b' : '#7c3aed';
      const fillColor = isSelected ? '#f59e0b' : '#7c3aed';
      const targetFill = isSelected || isHovered ? 0.34 : 0.2;
      const targetStroke = 0.95;

      const poly = new google.maps.Polygon({
        paths: entry.ring,
        strokeColor,
        strokeOpacity: 0,
        strokeWeight: isSelected ? 3 : 2.5,
        fillColor,
        fillOpacity: 0,
        clickable: true,
        zIndex: isSelected ? 540 : 420,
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
  ]);

  if (visibleEntries.length === 0) return null;

  return (
    <>
      {visibleEntries.map((entry) => {
        const isSelected = entry.listing.id === selectedListingId;
        const isHovered = entry.listing.id === hoveredListingId;
        if (!hasValidMapId) {
          return (
            <Marker
              key={`re-zoom-plot-pill-${entry.listing.id}`}
              position={entry.centroid}
              zIndex={isSelected ? 1160 : isHovered ? 1060 : 660}
              title={`${entry.listing.title}: ${entry.priceText || PRICE_ON_REQUEST_LABEL} · ${entry.areaText}`}
              onClick={() => onSelectListing(entry.listing.id)}
            />
          );
        }
        return (
          <AdvancedMarker
            key={`re-zoom-plot-pill-${entry.listing.id}`}
            position={entry.centroid}
            zIndex={isSelected ? 1160 : isHovered ? 1060 : 660}
            onClick={() => onSelectListing(entry.listing.id)}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectListing(entry.listing.id);
              }}
              onMouseEnter={() => onHoverListing(entry.listing.id)}
              onMouseLeave={() => onHoverListing(null)}
              data-testid={`re-zoom-plot-pill-${entry.listing.id}`}
              data-zillow-price-bubble="true"
              data-listing-id={entry.listing.id}
              data-selected={isSelected ? 'true' : 'false'}
              data-hovered={isHovered ? 'true' : 'false'}
              aria-label={`Select property ${entry.listing.title}: ${entry.priceText || PRICE_ON_REQUEST_LABEL} · ${entry.areaText}`}
              className={`inline-flex items-center gap-1 rounded-full border-2 px-2.5 py-1 text-[11px] font-extrabold leading-tight shadow-xl whitespace-nowrap transition-all duration-200 cursor-pointer ${
                isSelected
                  ? 'bg-slate-950 text-amber-300 border-amber-400 scale-110 ring-2 ring-amber-400/70'
                  : isHovered
                    ? 'bg-white text-slate-950 border-violet-600 scale-105'
                    : entry.isBoosted
                      ? 'bg-violet-700 text-white border-amber-300 ring-2 ring-amber-400/80'
                      : 'bg-violet-700/95 text-white border-white hover:bg-white hover:text-slate-950 hover:border-violet-600 hover:scale-105'
              }`}
            >
              {entry.priceText ? (
                <span>{entry.priceText}</span>
              ) : (
                <>
                  <Home className="w-3 h-3 shrink-0" />
                  <span>{PRICE_ON_REQUEST_LABEL}</span>
                </>
              )}
              <span className="opacity-70" aria-hidden="true">
                ·
              </span>
              <span className="font-bold opacity-95">{entry.areaText}</span>
              {entry.isPattaVerified && (
                <span
                  title="Patta / Site Verified"
                  className="h-1.5 w-1.5 rounded-full bg-amber-300 shrink-0"
                />
              )}
            </button>
          </AdvancedMarker>
        );
      })}
    </>
  );
}

export default RealEstateZoomPolygonsLayer;
