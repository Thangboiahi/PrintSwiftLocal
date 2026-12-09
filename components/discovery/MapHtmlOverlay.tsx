'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMap } from '@vis.gl/react-google-maps';

export interface MapHtmlOverlayProps {
  position: { lat: number; lng: number };
  zIndex?: number;
  className?: string;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}

/**
 * Clean React portal overlay using standard google.maps.OverlayView.
 * Renders rich HTML/React markers into overlayMouseTarget pane without
 * requiring any Google Maps Cloud Map ID (mapId), allowing 100% pure client-side
 * JSON styling to take full effect without Google pre-listed POIs.
 */
export function MapHtmlOverlay({
  position,
  zIndex = 100,
  className = '',
  onClick,
  children,
}: MapHtmlOverlayProps) {
  const map = useMap();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const overlayRef = useRef<google.maps.OverlayView | null>(null);

  // Keep latest props accessible in overlay draw method
  const posRef = useRef(position);
  posRef.current = position;
  const zIndexRef = useRef(zIndex);
  zIndexRef.current = zIndex;

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.OverlayView) {
      return;
    }

    const div = document.createElement('div');
    div.style.position = 'absolute';
    div.style.pointerEvents = 'auto';
    div.style.userSelect = 'none';
    div.style.cursor = 'pointer';
    div.style.zIndex = String(zIndexRef.current);
    div.style.transform = 'translate(-50%, -50%)';

    class CustomMarkerOverlay extends google.maps.OverlayView {
      onAdd() {
        const panes = this.getPanes();
        if (panes?.overlayMouseTarget) {
          panes.overlayMouseTarget.appendChild(div);
        }
      }

      draw() {
        const projection = this.getProjection();
        if (!projection) return;

        const pos = posRef.current;
        if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) {
          div.style.display = 'none';
          return;
        }

        const point = projection.fromLatLngToDivPixel(
          new google.maps.LatLng(pos.lat, pos.lng)
        );

        if (point) {
          div.style.display = 'block';
          div.style.left = `${Math.round(point.x)}px`;
          div.style.top = `${Math.round(point.y)}px`;
          div.style.zIndex = String(zIndexRef.current);
        }
      }

      onRemove() {
        if (div.parentNode) {
          div.parentNode.removeChild(div);
        }
      }
    }

    const overlay = new CustomMarkerOverlay();
    overlay.setMap(map);
    overlayRef.current = overlay;
    setContainer(div);

    return () => {
      overlay.setMap(null);
      overlayRef.current = null;
      if (div.parentNode) {
        div.parentNode.removeChild(div);
      }
      setContainer(null);
    };
  }, [map]);

  // Trigger draw when position or zIndex changes
  useEffect(() => {
    if (overlayRef.current) {
      if (container) {
        container.style.zIndex = String(zIndex);
      }
      overlayRef.current.draw();
    }
  }, [position.lat, position.lng, zIndex, container]);

  if (!container) return null;

  return createPortal(
    <div
      className={className}
      onClick={onClick}
      style={{ pointerEvents: 'auto' }}
    >
      {children}
    </div>,
    container
  );
}
