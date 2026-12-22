/**
 * v42a — Canonical In-App Explore Directions & Google Maps Fallback Utility.
 * Default across all public cards, detail pages, passes, and civic modals is ALWAYS
 * the in-app Explore route dock (`/explore?routeTo=lat,lng&routeName=...`), with
 * Google Maps offered as an explicit secondary option.
 */

export interface DirectionsTarget {
  lat: number;
  lng: number;
  label?: string | null;
  listingId?: string | null;
  vehicleId?: string | null;
  standId?: string | null;
  civicId?: string | null;
  hubSlug?: string | null;
}

export function isValidDirectionCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

export function buildInAppDirectionsUrl(target: DirectionsTarget): string {
  const lat = Number(target.lat);
  const lng = Number(target.lng);
  if (!isValidDirectionCoord(lat, lng)) {
    return '/explore';
  }
  const params = new URLSearchParams();
  params.set('routeTo', `${lat.toFixed(6)},${lng.toFixed(6)}`);
  const cleanLabel = String(target.label || '').trim();
  if (cleanLabel) {
    params.set('routeName', cleanLabel.slice(0, 96));
  }
  if (target.listingId) params.set('listing', target.listingId);
  if (target.vehicleId) params.set('vehicle', target.vehicleId);
  if (target.standId) params.set('stand', target.standId);
  if (target.civicId) params.set('civic', target.civicId);
  if (target.hubSlug) params.set('hub', target.hubSlug);
  return `/explore?${params.toString()}`;
}

export function buildGoogleMapsDirectionsUrl(target: {
  lat: number;
  lng: number;
  label?: string | null;
}): string {
  const lat = Number(target.lat);
  const lng = Number(target.lng);
  if (!isValidDirectionCoord(lat, lng)) {
    return 'https://www.google.com/maps';
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}`;
}
