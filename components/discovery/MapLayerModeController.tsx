'use client';

import { useEffect, useRef } from 'react';
import { useMap } from '@vis.gl/react-google-maps';
import {
  isSatelliteMapType,
  nextAutoSatelliteState,
  type MapLayerMode,
} from '@/lib/maps/layer-mode';

export interface MapLayerModeControllerProps {
  mode: MapLayerMode;
  /** The styled base map type from the cloud/JSON config (roadmap, terrain, …). */
  baseMapType: string;
  isRealEstate: boolean;
  onAutoSatelliteChange?: (active: boolean) => void;
  is3DTilt?: boolean;
  suppressTilt?: boolean;
}

/**
 * v40r / v42f: Imperative map-type & 3D tilt switcher (renders nothing).
 * Must be mounted inside the `<GoogleMap>` tree.
 */
export function MapLayerModeController({
  mode,
  baseMapType,
  isRealEstate,
  onAutoSatelliteChange,
  is3DTilt = false,
  suppressTilt = false,
}: MapLayerModeControllerProps) {
  const map = useMap();
  const autoActiveRef = useRef(false);
  const lastReportedRef = useRef<boolean | null>(null);
  const onChangeRef = useRef(onAutoSatelliteChange);

  useEffect(() => {
    onChangeRef.current = onAutoSatelliteChange;
  }, [onAutoSatelliteChange]);

  useEffect(() => {
    if (!map) return;
    const apply = () => {
      const zoom = map.getZoom() ?? 14;
      let target = baseMapType || 'roadmap';
      if (mode === 'satellite') {
        target = 'hybrid';
      } else if (mode === 'auto') {
        autoActiveRef.current = nextAutoSatelliteState(
          autoActiveRef.current,
          zoom,
          isRealEstate
        );
        if (autoActiveRef.current && !isSatelliteMapType(baseMapType)) {
          target = 'hybrid';
        }
      }
      if (mode !== 'auto') autoActiveRef.current = false;
      try {
        if (map.getMapTypeId() !== target) map.setMapTypeId(target);
      } catch {
        // Map still initialising.
      }
      const reported = mode === 'auto' && autoActiveRef.current && !isSatelliteMapType(baseMapType);
      if (lastReportedRef.current !== reported) {
        lastReportedRef.current = reported;
        onChangeRef.current?.(reported);
      }
    };
    apply();
    const listener = map.addListener('idle', apply);
    return () => {
      listener.remove();
    };
  }, [map, mode, baseMapType, isRealEstate]);

  useEffect(() => {
    if (!map || suppressTilt) return;
    try {
      if (typeof map.setTilt === 'function') {
        map.setTilt(is3DTilt ? 45 : 0);
      }
    } catch {
      // Raster maps gracefully ignore tilt
    }
  }, [map, is3DTilt, suppressTilt]);

  return null;
}

export default MapLayerModeController;
