/**
 * DD oodle — v40r: Canonical CloudPano-style multi-scene 360° Virtual Tour contracts.
 *
 * Storage: `listing_real_estate_profiles.panorama_scenes jsonb` (array of PanoramaScene).
 * Angles are stored in DEGREES (yaw ∈ [-180, 180], pitch ∈ [-90, 90]) so owners and
 * seeders can author them by hand; viewers convert to radians at render time.
 *
 * Pure + client-safe: zero viewer/WebGL imports, so public bundles can use it freely.
 */

export type PanoramaHotspotType = 'scene_link' | 'info';

export interface PanoramaHotspot {
  id: string;
  type: PanoramaHotspotType;
  /** Degrees, -180..180 (0 = image centre). */
  yaw: number;
  /** Degrees, -90..90 (negative = floor). */
  pitch: number;
  label: string;
  target_scene_id?: string;
  /** Where the camera should look on arrival in the target scene (degrees). */
  target_yaw?: number;
  target_pitch?: number;
  description?: string;
}

export interface PanoramaScene {
  id: string;
  title: string;
  image_url: string;
  thumb_url?: string;
  default_yaw?: number;
  default_pitch?: number;
  is_primary?: boolean;
  sort_order: number;
  is_sample?: boolean;
  hotspots: PanoramaHotspot[];
}

export const MAX_PANORAMA_EDGE_WIDTH = 3072;
export const MAX_PANORAMA_EDGE_HEIGHT = 1536;
/** Equirectangular images must be roughly 2:1 (we tolerate ±12%). */
export const PANORAMA_RATIO_TOLERANCE = 0.12;

const asString = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const asNumber = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

export function clampYaw(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let y = ((deg + 180) % 360 + 360) % 360 - 180;
  if (y === -180) y = 180;
  return Math.round(y * 10) / 10;
}

export function clampPitch(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return Math.round(Math.max(-89, Math.min(89, deg)) * 10) / 10;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function isApproxEquirectangular(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  const ratio = width / height;
  return Math.abs(ratio - 2) <= 2 * PANORAMA_RATIO_TOLERANCE;
}

export function makeTourId(prefix = 'scn'): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

function normalizeHotspot(raw: unknown, idx: number): PanoramaHotspot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const type: PanoramaHotspotType = r.type === 'info' ? 'info' : 'scene_link';
  const target = asString(r.target_scene_id);
  if (type === 'scene_link' && !target) return null;
  const yaw = asNumber(r.yaw);
  const pitch = asNumber(r.pitch);
  if (yaw === undefined || pitch === undefined) return null;
  const tYaw = asNumber(r.target_yaw);
  const tPitch = asNumber(r.target_pitch);
  return {
    id: asString(r.id) || `hs_${idx + 1}`,
    type,
    yaw: clampYaw(yaw),
    pitch: clampPitch(pitch),
    label: asString(r.label) || (type === 'info' ? 'Info' : 'Go'),
    ...(type === 'scene_link' ? { target_scene_id: target } : {}),
    ...(tYaw !== undefined ? { target_yaw: clampYaw(tYaw) } : {}),
    ...(tPitch !== undefined ? { target_pitch: clampPitch(tPitch) } : {}),
    ...(asString(r.description) ? { description: asString(r.description) } : {}),
  };
}

/** Normalizes one raw scene object from `panorama_scenes`. Returns null when unusable. */
export function normalizePanoramaScene(raw: unknown, idx: number): PanoramaScene | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const imageUrl = asString(r.image_url) || asString(r.url) || asString(r.imageUrl);
  if (!imageUrl) return null;
  const hotspots = Array.isArray(r.hotspots)
    ? (r.hotspots.map(normalizeHotspot).filter(Boolean) as PanoramaHotspot[])
    : [];
  const dy = asNumber(r.default_yaw);
  const dp = asNumber(r.default_pitch);
  return {
    id: asString(r.id) || `scene_${idx + 1}`,
    title: asString(r.title) || asString(r.label) || asString(r.name) || `360° View ${idx + 1}`,
    image_url: imageUrl,
    ...(asString(r.thumb_url) ? { thumb_url: asString(r.thumb_url) } : {}),
    ...(dy !== undefined ? { default_yaw: clampYaw(dy) } : {}),
    ...(dp !== undefined ? { default_pitch: clampPitch(dp) } : {}),
    is_primary: r.is_primary === true,
    sort_order: asNumber(r.sort_order) ?? idx,
    is_sample: r.is_sample === true,
    hotspots,
  };
}

/** Removes links pointing at scenes that no longer exist and fixes primary/sort order. */
export function sanitizeTour(scenes: PanoramaScene[]): PanoramaScene[] {
  const sorted = [...scenes].sort((a, b) => a.sort_order - b.sort_order);
  const ids = new Set(sorted.map((s) => s.id));
  const primaryIdx = Math.max(
    0,
    sorted.findIndex((s) => s.is_primary)
  );
  return sorted.map((s, idx) => ({
    ...s,
    sort_order: idx,
    is_primary: idx === primaryIdx,
    hotspots: s.hotspots.filter(
      (h) =>
        h.type === 'info' ||
        (h.target_scene_id && h.target_scene_id !== s.id && ids.has(h.target_scene_id))
    ),
  }));
}

interface LooseListingPanoramaSource {
  panoramas_360?: unknown;
  panorama_url?: unknown;
  panoramaUrl?: unknown;
  realEstateDetails?: { panoramas?: unknown; panoramaUrl?: unknown } | null;
}

interface LooseRealEstateProfileSource {
  panorama_scenes?: unknown;
}

/**
 * Graceful normalization supporting, in priority order:
 * 1. `listing_real_estate_profiles.panorama_scenes` (canonical, with hotspots)
 * 2. `listings.panoramas_360` named scenes (`{ id, label, url }`, no hotspots)
 * 3. legacy `realEstateDetails.panoramas` / single `panorama_url`
 */
export function normalizePanoramaScenes(
  listing: LooseListingPanoramaSource | null | undefined,
  realEstateProfile?: LooseRealEstateProfileSource | null
): PanoramaScene[] {
  const canonical = Array.isArray(realEstateProfile?.panorama_scenes)
    ? (realEstateProfile!.panorama_scenes as unknown[])
        .map(normalizePanoramaScene)
        .filter((s): s is PanoramaScene => Boolean(s))
    : [];
  if (canonical.length > 0) return sanitizeTour(canonical);

  const named = Array.isArray(listing?.panoramas_360)
    ? (listing!.panoramas_360 as unknown[])
        .map(normalizePanoramaScene)
        .filter((s): s is PanoramaScene => Boolean(s))
    : [];
  if (named.length > 0) return sanitizeTour(named);

  const legacyList = Array.isArray(listing?.realEstateDetails?.panoramas)
    ? ((listing!.realEstateDetails!.panoramas as unknown[])
        .map(normalizePanoramaScene)
        .filter(Boolean) as PanoramaScene[])
    : [];
  if (legacyList.length > 0) return sanitizeTour(legacyList);

  const single =
    asString(listing?.panorama_url) ||
    asString(listing?.panoramaUrl) ||
    asString(listing?.realEstateDetails?.panoramaUrl);
  if (single) {
    return [
      {
        id: 'scene_1',
        title: '360° View',
        image_url: single,
        is_primary: true,
        sort_order: 0,
        hotspots: [],
      },
    ];
  }
  return [];
}

export function getPrimarySceneId(scenes: PanoramaScene[]): string | null {
  if (scenes.length === 0) return null;
  return (scenes.find((s) => s.is_primary) || scenes[0]).id;
}

/** Adds (or replaces) a return link in `target` that points back to `source`. */
export function addReturnLink(
  scenes: PanoramaScene[],
  sourceSceneId: string,
  forward: PanoramaHotspot
): PanoramaScene[] {
  if (forward.type !== 'scene_link' || !forward.target_scene_id) return scenes;
  const source = scenes.find((s) => s.id === sourceSceneId);
  if (!source) return scenes;
  // Place the return portal roughly behind where the visitor arrives.
  const arriveYaw = forward.target_yaw ?? 0;
  const returnYaw = clampYaw(arriveYaw + 180);
  return scenes.map((s) => {
    if (s.id !== forward.target_scene_id) return s;
    const filtered = s.hotspots.filter(
      (h) => !(h.type === 'scene_link' && h.target_scene_id === sourceSceneId)
    );
    return {
      ...s,
      hotspots: [
        ...filtered,
        {
          id: makeTourId('hs'),
          type: 'scene_link',
          yaw: returnYaw,
          pitch: clampPitch(forward.pitch),
          label: `Back to ${source.title}`,
          target_scene_id: sourceSceneId,
          target_yaw: clampYaw(forward.yaw + 180),
          target_pitch: 0,
        },
      ],
    };
  });
}

/** Serializable payload for `listing_real_estate_profiles.panorama_scenes`. */
export function toPanoramaScenesJson(scenes: PanoramaScene[]): PanoramaScene[] {
  return sanitizeTour(scenes).map((s) => ({
    id: s.id,
    title: s.title.trim() || '360° View',
    image_url: s.image_url,
    ...(s.thumb_url ? { thumb_url: s.thumb_url } : {}),
    ...(typeof s.default_yaw === 'number' ? { default_yaw: s.default_yaw } : {}),
    ...(typeof s.default_pitch === 'number' ? { default_pitch: s.default_pitch } : {}),
    is_primary: Boolean(s.is_primary),
    sort_order: s.sort_order,
    ...(s.is_sample ? { is_sample: true } : {}),
    hotspots: s.hotspots.map((h) => ({ ...h })),
  }));
}
