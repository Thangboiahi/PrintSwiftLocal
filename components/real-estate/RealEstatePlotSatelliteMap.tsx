'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { APIProvider, Map, Marker, useMap } from '@vis.gl/react-google-maps';
import { MapLayerModeController } from '@/components/discovery/MapLayerModeController';
import { getPublicGoogleMapsApiKey } from '@/lib/env';
import { getDDoodleMapStyles } from '@/lib/map-cloud-styles';
import { isSatelliteMapType } from '@/lib/maps/layer-mode';
import {
  formatEdgeLength,
  parsePlotRing,
  polygonEdgeLengths,
  polygonVisualCenter,
} from '@/lib/maps/plot-snap';
import { isSupabaseConfigured, supabase } from '@/lib/supabase/client';
import type { LatLngPoint } from '@/lib/types';

/**
 * v40r: Property detail plot map — auto-satellite (roadmap → hybrid at zoom ≥16.5),
 * white plot borders on imagery, sibling layout plots with plot numbers, edge
 * dimensions (zoom ≥17) and a dashed privacy halo when the exact pin is hidden.
 * Classic `Marker`s only; no `mapId` / AdvancedMarkerElement.
 */
export interface RealEstatePlotSatelliteMapProps {
  listingId: string;
  coordinates: LatLngPoint | null;
  boundaryGeoJson: unknown;
  showExactPin: boolean;
  layoutId?: string | null;
  plotNumber?: string | null;
  focusLayout?: boolean;
  className?: string;
}

interface SiblingPlot {
  listingId: string;
  plotNumber: string | null;
  availability: string | null;
  ring: LatLngPoint[];
}

const AVAILABILITY_TINT: Record<string, string> = {
  available: '#22c55e',
  under_offer: '#f59e0b',
  sold_rented: '#94a3b8',
  paused: '#94a3b8',
};

function svgLabel(text: string, opts: { bg: string; fg: string; border: string }) {
  const width = Math.max(34, Math.round(text.length * 6.8 + 14));
  const height = 20;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="0.5" y="0.5" rx="9.5" width="${width - 1}" height="${height - 1}" fill="${opts.bg}" stroke="${opts.border}" stroke-width="1"/><text x="50%" y="14" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700" fill="${opts.fg}">${text}</text></svg>`;
  return { url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, width, height };
}

function toIcon(spec: { url: string; width: number; height: number }) {
  if (typeof google === 'undefined' || !google.maps?.Size || !google.maps?.Point) return spec.url;
  return {
    url: spec.url,
    scaledSize: new google.maps.Size(spec.width, spec.height),
    anchor: new google.maps.Point(spec.width / 2, spec.height / 2),
  };
}

function PlotLayers({
  ring,
  siblings,
  center,
  showExactPin,
  plotNumber,
  focusLayout = false,
  onTelemetry,
}: {
  ring: LatLngPoint[];
  siblings: SiblingPlot[];
  center: LatLngPoint;
  showExactPin: boolean;
  plotNumber: string | null;
  focusLayout?: boolean;
  onTelemetry?: (zoom: number, mapType: string) => void;
}) {
  const map = useMap();
  const [isSat, setIsSat] = useState(focusLayout);
  const [zoomOk, setZoomOk] = useState(focusLayout);

  useEffect(() => {
    if (!map) return;
    const sync = () => {
      const mType = String(map.getMapTypeId() || 'roadmap');
      const z = map.getZoom() ?? 15;
      setIsSat(isSatelliteMapType(mType));
      setZoomOk(z >= 17);
      onTelemetry?.(z, mType);
    };
    sync();
    const a = map.addListener('maptypeid_changed', sync);
    const b = map.addListener('zoom_changed', sync);
    return () => {
      a.remove();
      b.remove();
    };
  }, [map, onTelemetry]);

  // Fit once to plot + siblings
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    if (focusLayout) {
      map.setMapTypeId('hybrid');
    }
    const pts = [...ring, ...siblings.flatMap((s) => s.ring)];
    if (pts.length < 3) {
      map.setCenter(center);
      map.setZoom(focusLayout ? 18 : showExactPin ? 17 : 15);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    pts.forEach((p) => bounds.extend(p));
    map.fitBounds(bounds, { top: 36, right: 36, bottom: 36, left: 36 });
    const once = google.maps.event.addListenerOnce(map, 'idle', () => {
      const z = map.getZoom() ?? (focusLayout ? 18 : 17);
      if (z > 20) map.setZoom(20);
      else if (focusLayout && z < 18) map.setZoom(18);
      else if (!focusLayout && z < 16.5 && ring.length >= 3) map.setZoom(17);
    });
    return () => google.maps.event.removeListener(once);
  }, [map, ring, siblings, center, showExactPin, focusLayout]);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    const created: Array<google.maps.Polygon | google.maps.Polyline> = [];
    for (const s of siblings) {
      created.push(
        new google.maps.Polygon({
          paths: s.ring,
          strokeColor: isSat ? '#FFFFFF' : '#7c3aed',
          strokeOpacity: isSat ? 0.7 : 0.55,
          strokeWeight: 1.5,
          fillColor: AVAILABILITY_TINT[s.availability || 'available'] || '#ffffff',
          fillOpacity: 0.12,
          clickable: false,
          zIndex: 10,
          map,
        })
      );
    }
    if (ring.length >= 3) {
      created.push(
        new google.maps.Polygon({
          paths: ring,
          strokeColor: isSat ? '#FFFFFF' : '#6d28d9',
          strokeOpacity: 0.98,
          strokeWeight: 3,
          fillColor: isSat ? '#FFFFFF' : '#7c3aed',
          fillOpacity: isSat ? 0.22 : 0.26,
          clickable: false,
          zIndex: 20,
          map,
        })
      );
    } else if (!showExactPin) {
      const dLat = 140 / 111320;
      const dLng = dLat / Math.cos((center.lat * Math.PI) / 180);
      const path: google.maps.LatLngLiteral[] = [];
      for (let i = 0; i <= 48; i += 1) {
        const a = (i / 48) * Math.PI * 2;
        path.push({ lat: center.lat + dLat * Math.sin(a), lng: center.lng + dLng * Math.cos(a) });
      }
      created.push(
        new google.maps.Polyline({
          path,
          strokeOpacity: 0,
          clickable: false,
          icons: [
            {
              icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: isSat ? '#ffffff' : '#7c3aed', scale: 3 },
              offset: '0',
              repeat: '10px',
            },
          ],
          map,
        })
      );
    }
    return () => created.forEach((o) => o.setMap(null));
  }, [map, ring, siblings, isSat, showExactPin, center]);

  const edges = useMemo(
    () => (zoomOk && showExactPin && ring.length >= 3 ? polygonEdgeLengths(ring).filter((e) => e.meters >= 2) : []),
    [zoomOk, showExactPin, ring]
  );

  return (
    <>
      {edges.map((e) => (
        <Marker
          key={`edge-${e.index}`}
          position={e.midpoint}
          clickable={false}
          zIndex={60}
          icon={toIcon(svgLabel(formatEdgeLength(e.meters), { bg: 'rgba(2,6,23,0.82)', fg: '#ffffff', border: '#ffffff' }))}
          title={`Edge ${e.index + 1}: ${formatEdgeLength(e.meters)}`}
        />
      ))}
      {siblings.map((s) => {
        if (!s.plotNumber) return null;
        const c = polygonVisualCenter(s.ring);
        if (!c) return null;
        return (
          <Marker
            key={`sib-${s.listingId}`}
            position={c}
            clickable={false}
            zIndex={40}
            icon={toIcon(svgLabel(`#${s.plotNumber}`, { bg: 'rgba(255,255,255,0.92)', fg: '#1e1b4b', border: AVAILABILITY_TINT[s.availability || 'available'] || '#7c3aed' }))}
            title={`Plot #${s.plotNumber}`}
          />
        );
      })}
      {ring.length >= 3 && plotNumber && (
        <Marker
          position={polygonVisualCenter(ring) ?? center}
          clickable={false}
          zIndex={70}
          icon={toIcon(svgLabel(`This plot · #${plotNumber}`, { bg: '#6d28d9', fg: '#ffffff', border: '#ffffff' }))}
          title={`This plot #${plotNumber}`}
        />
      )}
    </>
  );
}

export function RealEstatePlotSatelliteMap({
  listingId,
  coordinates,
  boundaryGeoJson,
  showExactPin,
  layoutId,
  plotNumber,
  focusLayout = false,
  className = '',
}: RealEstatePlotSatelliteMapProps) {
  const apiKey = getPublicGoogleMapsApiKey();
  const ring = useMemo(
    () => (showExactPin ? parsePlotRing(boundaryGeoJson) : []),
    [boundaryGeoJson, showExactPin]
  );
  const center = useMemo<LatLngPoint>(() => {
    if (ring.length >= 3) return polygonVisualCenter(ring) ?? ring[0];
    return coordinates ?? { lat: 24.3335, lng: 93.6978 };
  }, [ring, coordinates]);
  const [siblings, setSiblings] = useState<SiblingPlot[]>([]);
  const [mapZoom, setMapZoom] = useState<number>(focusLayout ? 18 : ring.length >= 3 ? 17.5 : showExactPin ? 17 : 15);
  const [mapType, setMapType] = useState<string>(focusLayout ? 'hybrid' : 'roadmap');
  const handleTelemetry = React.useCallback((z: number, mType: string) => {
    setMapZoom(Math.round(z * 10) / 10);
    setMapType(mType);
  }, []);

  useEffect(() => {
    if (!layoutId || !isSupabaseConfigured()) return;
    let active = true;
    (async () => {
      const { data } = await supabase
        .from('listing_real_estate_profiles')
        .select('listing_id, plot_number, availability_status, boundary_geojson, show_exact_pin')
        .eq('layout_id', layoutId)
        .neq('listing_id', listingId)
        .limit(60);
      if (!active || !Array.isArray(data)) return;
      setSiblings(
        (data as Array<Record<string, unknown>>)
          .filter((r) => r.show_exact_pin !== false)
          .map((r) => ({
            listingId: String(r.listing_id),
            plotNumber: typeof r.plot_number === 'string' ? r.plot_number : null,
            availability: typeof r.availability_status === 'string' ? r.availability_status : null,
            ring: parsePlotRing(r.boundary_geojson),
          }))
          .filter((s) => s.ring.length >= 3)
      );
    })().catch(() => {
      // optional
    });
    return () => {
      active = false;
    };
  }, [layoutId, listingId]);

  if (apiKey.length <= 5) {
    return (
      <div className={`flex h-64 items-center justify-center rounded-xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-xs text-[var(--ps-text-muted)] ${className}`}>
        Map preview unavailable
      </div>
    );
  }

  return (
    <div
      data-testid="re-plot-satellite-map"
      data-sibling-count={siblings.length}
      data-map-zoom={mapZoom}
      data-map-type={mapType}
      className={`relative h-72 sm:h-96 w-full overflow-hidden rounded-xl border border-[var(--ps-border)] ${className}`}
    >
      <APIProvider apiKey={apiKey}>
        <Map
          defaultCenter={center}
          defaultZoom={focusLayout ? 18 : ring.length >= 3 ? 17.5 : showExactPin ? 17 : 15}
          maxZoom={20}
          gestureHandling="cooperative"
          disableDefaultUI
          zoomControl
          styles={getDDoodleMapStyles('light')}
          clickableIcons={false}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          className="h-full w-full"
        >
          <MapLayerModeController mode="auto" baseMapType={focusLayout ? 'hybrid' : 'roadmap'} isRealEstate />
          {showExactPin && ring.length < 3 && <Marker position={center} />}
          <PlotLayers
            ring={ring}
            siblings={siblings}
            center={center}
            showExactPin={showExactPin}
            plotNumber={plotNumber ?? null}
            focusLayout={focusLayout}
            onTelemetry={handleTelemetry}
          />
        </Map>
      </APIProvider>
      {siblings.length > 0 && (
        <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap gap-1 text-[10px] font-semibold">
          {(['available', 'under_offer', 'sold_rented'] as const).map((k) => (
            <span key={k} className="inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2 py-0.5 text-white">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: AVAILABILITY_TINT[k] }} />
              {k === 'available' ? 'Available' : k === 'under_offer' ? 'Under Offer' : 'Sold'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default RealEstatePlotSatelliteMap;
