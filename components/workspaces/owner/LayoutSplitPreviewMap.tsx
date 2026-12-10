'use client';

import React, { useEffect, useRef } from 'react';
import { APIProvider, Map, Marker, useMap } from '@vis.gl/react-google-maps';
import { MapLayerModeController } from '@/components/discovery/MapLayerModeController';
import { getPublicGoogleMapsApiKey } from '@/lib/env';
import type { SplitCell } from '@/lib/real-estate/layout-splitter';
import type { LatLngPoint } from '@/lib/types';

/**
 * v40s: Satellite preview for the Master Layout splitter (owner chunk only).
 * Draws the outer Patta boundary, every split cell (tap a cell to Include/Skip),
 * and a live `#N · sq.ft` label per included plot. Classic Markers only.
 */
export interface LayoutSplitPreviewMapProps {
  outerRing: LatLngPoint[];
  cells: SplitCell[];
  onToggleCell: (key: string) => void;
  className?: string;
}

function labelIcon(text: string, skipped: boolean) {
  const width = Math.max(40, Math.round(text.length * 6.6 + 16));
  const height = 22;
  const bg = skipped ? 'rgba(15,23,42,0.72)' : 'rgba(255,255,255,0.94)';
  const fg = skipped ? '#e2e8f0' : '#0f172a';
  const border = skipped ? '#94a3b8' : '#10b981';
  const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="0.5" y="0.5" rx="10.5" width="${width - 1}" height="${height - 1}" fill="${bg}" stroke="${border}" stroke-width="1.2"/><text x="50%" y="15" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700" fill="${fg}">${safe}</text></svg>`;
  const url = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  if (typeof google === 'undefined' || !google.maps?.Size || !google.maps?.Point) return url;
  return {
    url,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height / 2),
  };
}

function SplitLayers({ outerRing, cells, onToggleCell }: Omit<LayoutSplitPreviewMapProps, 'className'>) {
  const map = useMap();
  const toggleRef = useRef(onToggleCell);
  useEffect(() => {
    toggleRef.current = onToggleCell;
  }, [onToggleCell]);

  // Fit to the outer boundary whenever it changes (not on every grid tweak).
  const outerKey = outerRing.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|');
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps || outerRing.length < 3) return;
    const bounds = new google.maps.LatLngBounds();
    outerRing.forEach((p) => bounds.extend(p));
    map.fitBounds(bounds, { top: 28, right: 28, bottom: 28, left: 28 });
    const once = google.maps.event.addListenerOnce(map, 'idle', () => {
      const z = map.getZoom() ?? 18;
      if (z > 20) map.setZoom(20);
    });
    return () => google.maps.event.removeListener(once);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- outerKey is the stable identity of outerRing
  }, [map, outerKey]);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;
    const created: google.maps.Polygon[] = [];
    if (outerRing.length >= 3) {
      created.push(
        new google.maps.Polygon({
          paths: outerRing,
          strokeColor: '#FACC15',
          strokeOpacity: 0.95,
          strokeWeight: 2.5,
          fillOpacity: 0,
          clickable: false,
          zIndex: 5,
          map,
        })
      );
    }
    for (const cell of cells) {
      if (cell.ring.length < 3) continue;
      const poly = new google.maps.Polygon({
        paths: cell.ring,
        strokeColor: cell.included ? '#FFFFFF' : '#94a3b8',
        strokeOpacity: cell.included ? 0.98 : 0.6,
        strokeWeight: cell.included ? 2 : 1,
        fillColor: cell.included ? '#10b981' : '#0f172a',
        fillOpacity: cell.included ? 0.22 : 0.35,
        clickable: true,
        zIndex: cell.included ? 20 : 10,
        map,
      });
      poly.addListener('click', () => toggleRef.current(cell.key));
      created.push(poly);
    }
    return () => created.forEach((o) => o.setMap(null));
  }, [map, outerRing, cells]);

  return (
    <>
      {cells.map((cell) => {
        if (cell.ring.length < 3) return null;
        const text = cell.included && cell.plotNumber
          ? `#${cell.plotNumber} · ${Math.round(cell.areaSqft).toLocaleString('en-IN')} ft²`
          : 'Skipped';
        return (
          <Marker
            key={`lbl-${cell.key}`}
            position={cell.center}
            zIndex={cell.included ? 60 : 40}
            icon={labelIcon(text, !cell.included)}
            title={cell.included ? `Plot #${cell.plotNumber} — tap to skip` : 'Skipped — tap to include'}
            onClick={() => toggleRef.current(cell.key)}
          />
        );
      })}
    </>
  );
}

export function LayoutSplitPreviewMap({ outerRing, cells, onToggleCell, className = '' }: LayoutSplitPreviewMapProps) {
  const apiKey = getPublicGoogleMapsApiKey();
  const center = outerRing[0] ?? { lat: 24.3335, lng: 93.6978 };

  if (apiKey.length <= 5) {
    return (
      <div
        data-testid="layout-split-preview-map"
        data-cell-count={cells.length}
        className={`flex h-64 items-center justify-center rounded-2xl border border-[var(--ps-border)] bg-[var(--ps-surface-alt)] text-xs text-[var(--ps-text-muted)] ${className}`}
      >
        Satellite preview unavailable — use the plot grid below.
      </div>
    );
  }

  return (
    <div
      data-testid="layout-split-preview-map"
      data-cell-count={cells.length}
      className={`relative h-72 w-full overflow-hidden rounded-2xl border border-[var(--ps-border)] sm:h-80 ${className}`}
    >
      <APIProvider apiKey={apiKey}>
        <Map
          defaultCenter={center}
          defaultZoom={18}
          gestureHandling="greedy"
          disableDefaultUI
          zoomControl
          clickableIcons={false}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          className="h-full w-full"
        >
          <MapLayerModeController mode="satellite" baseMapType="roadmap" isRealEstate />
          <SplitLayers outerRing={outerRing} cells={cells} onToggleCell={onToggleCell} />
        </Map>
      </APIProvider>
      <div className="pointer-events-none absolute left-2 top-2 rounded-full bg-slate-950/75 px-2.5 py-1 text-[10px] font-semibold text-white">
        Tap a plot to Include / Skip
      </div>
    </div>
  );
}

export default LayoutSplitPreviewMap;
