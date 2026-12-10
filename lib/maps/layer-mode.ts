/**
 * v40r: Explore map layer modes.
 * - auto: base style (roadmap / JSON-styled light|dark) → hybrid satellite when zoomed in
 *   (≥16.5 in Real Estate, ≥17 elsewhere), back to base at ≤15.8 (hysteresis).
 * - map: always the base style (Data Saver — no satellite tiles).
 * - satellite: always hybrid satellite.
 * Switching is imperative (`map.setMapTypeId`) so the map never remounts and no
 * `mapId` / AdvancedMarkerElement is introduced in roadmap modes.
 */
export type MapLayerMode = 'auto' | 'map' | 'satellite';

export const AUTO_SATELLITE_ENTER_ZOOM_REAL_ESTATE = 16.5;
export const AUTO_SATELLITE_ENTER_ZOOM_GENERAL = 17;
export const AUTO_SATELLITE_EXIT_ZOOM = 15.8;

export const MAP_LAYER_MODE_STORAGE_KEY = 'dd_map_layer_mode_v40r';

export const MAP_LAYER_MODE_OPTIONS: ReadonlyArray<{
  id: MapLayerMode;
  label: string;
  hint: string;
}> = [
  { id: 'auto', label: 'Automatic', hint: 'Satellite when you zoom into plots' },
  { id: 'map', label: 'Map (Data Saver)', hint: 'Never loads satellite imagery' },
  { id: 'satellite', label: 'Satellite', hint: 'Always satellite with labels' },
];

export function isMapLayerMode(v: unknown): v is MapLayerMode {
  return v === 'auto' || v === 'map' || v === 'satellite';
}

/** Pure hysteresis step — returns whether auto-satellite should be active. */
export function nextAutoSatelliteState(
  wasActive: boolean,
  zoom: number,
  isRealEstate: boolean
): boolean {
  const enter = isRealEstate
    ? AUTO_SATELLITE_ENTER_ZOOM_REAL_ESTATE
    : AUTO_SATELLITE_ENTER_ZOOM_GENERAL;
  if (!wasActive && zoom >= enter) return true;
  if (wasActive && zoom <= AUTO_SATELLITE_EXIT_ZOOM) return false;
  return wasActive;
}

export function isSatelliteMapType(t: string | null | undefined): boolean {
  return t === 'satellite' || t === 'hybrid';
}
