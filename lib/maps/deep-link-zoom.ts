/**
 * v40s: `/explore?zoom=` deep-link support.
 *
 * Accepts fractional zoom (e.g. `17.5` from "Open Layout on Map") and clamps it to
 * the 10–21 range so links land directly at parcel / auto-satellite zoom without
 * ever producing an out-of-range camera.
 */
export const DEEP_LINK_ZOOM_MIN = 10;
export const DEEP_LINK_ZOOM_MAX = 21;

export function clampDeepLinkZoom(
  raw: string | number | null | undefined,
  fallback: number
): number {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = typeof raw === 'number' ? raw : Number.parseFloat(String(raw).trim());
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(DEEP_LINK_ZOOM_MIN, Math.min(DEEP_LINK_ZOOM_MAX, n));
  // Keep one decimal of precision (Google Maps supports fractional zoom on vector maps).
  return Math.round(clamped * 10) / 10;
}
