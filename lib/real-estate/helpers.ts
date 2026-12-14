/**
 * DD oodle — Phase 75-B: Client-safe Pure Real Estate Helpers
 * Indian price formatting, privacy-preserving deterministic pin offset,
 * and 30-day freshness state calculation.
 */

import type { RealEstatePricePeriod } from '@/lib/real-estate/types';

export type PropertyFreshnessState = 'fresh' | 'expiring_soon' | 'stale';

/**
 * Formats Indian property prices crisply:
 * - Rent/Lease monthly: `₹11,000/mo`
 * - Yearly: `₹1.2L/yr` or `₹85,000/yr`
 * - Total sale: `₹28.5L`, `₹1.2Cr`, `₹95,000`
 */
export function formatIndianPropertyPrice(
  priceInr: number,
  period: RealEstatePricePeriod = 'total'
): string {
  const amount = Number.isFinite(priceInr) ? Math.max(0, priceInr) : 0;
  if (amount <= 0) {
    return 'Price on request';
  }
  const suffix =
    period === 'monthly' ? '/mo' : period === 'yearly' ? '/yr' : '';

  if (amount >= 10_000_000) {
    const cr = amount / 10_000_000;
    const formatted = cr % 1 === 0 ? cr.toFixed(0) : Number(cr.toFixed(2)).toString();
    return `₹${formatted}Cr${suffix}`;
  }

  if (amount >= 100_000) {
    const lakh = amount / 100_000;
    const formatted =
      lakh % 1 === 0 ? lakh.toFixed(0) : Number(lakh.toFixed(2)).toString();
    return `₹${formatted}L${suffix}`;
  }

  return `₹${Math.round(amount).toLocaleString('en-IN')}${suffix}`;
}

/**
 * When `showExactPin === false`, applies a deterministic hash-based ~180m
 * neighborhood offset so the map pin stays in the right locality without
 * exposing the exact house doorstep.
 */
export function getApproximatePinCoords(
  listingId: string,
  lat: number,
  lng: number,
  showExactPin: boolean
): { lat: number; lng: number; isApproximate: boolean } {
  if (showExactPin || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { lat, lng, isApproximate: false };
  }

  // Deterministic FNV-1a-style hash of listingId
  let h1 = 2166136261;
  for (let i = 0; i < listingId.length; i++) {
    h1 ^= listingId.charCodeAt(i);
    h1 = Math.imul(h1, 16777619);
  }
  const unsigned = h1 >>> 0;

  // Deterministic angle (0..2π) and radius (~140m..210m, centered around ~180m)
  const angleRad = ((unsigned % 3600) / 3600) * Math.PI * 2;
  const radiusMeters = 150 + ((unsigned >>> 12) % 61); // 150m - 210m (~180m avg)

  const metersPerDegLat = 111_320;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const metersPerDegLng = metersPerDegLat * cosLat;

  const dLat = (Math.sin(angleRad) * radiusMeters) / metersPerDegLat;
  const dLng = (Math.cos(angleRad) * radiusMeters) / metersPerDegLng;

  return {
    lat: Number((lat + dLat).toFixed(6)),
    lng: Number((lng + dLng).toFixed(6)),
    isApproximate: true,
  };
}

/**
 * Computes 30-day listing freshness state:
 * - `'stale'`: past expiry
 * - `'expiring_soon'`: within 5 days of expiry
 * - `'fresh'`: more than 5 days remaining
 */
export function getFreshnessState(
  freshnessExpiresAt?: string | null,
  nowMs: number = Date.now()
): PropertyFreshnessState {
  if (!freshnessExpiresAt) return 'fresh';
  const expMs = Date.parse(freshnessExpiresAt);
  if (Number.isNaN(expMs)) return 'fresh';

  const diffMs = expMs - nowMs;
  if (diffMs <= 0) return 'stale';

  const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
  if (diffMs <= FIVE_DAYS_MS) return 'expiring_soon';
  return 'fresh';
}

/**
 * Manipur / Churachandpur Land Area Conversion Constants:
 * - 1 Sangam = 0.25 Pari = 0.625 Acre = 62.5 Points = 27,225 sq.ft = 2,529.285264 m²
 * - 1 Acre = 43,560 sq.ft = 1.6 Sangam
 */
export const SQFT_PER_SANGAM = 27225;
export const SQM_PER_SANGAM = 2529.285264;

/**
 * Formats Manipur / Churachandpur plot area in Sangam + sq.ft / Acre:
 * - 1 Sangam = 0.25 Pari = 0.625 Acre = 62.5 Points = 27,225 sq.ft = 2,529.285264 m²
 * - 1 Acre = 43,560 sq.ft (1.6 Sangam)
 */
export function formatSangamArea(areaSqft: number): string {
  const sqft = Number.isFinite(areaSqft) ? Math.max(0, Math.round(areaSqft)) : 0;
  if (sqft <= 0) return '';
  const sangam = sqft / SQFT_PER_SANGAM;
  const acres = sqft / 43560;
  if (acres >= 1) {
    return `${sangam.toFixed(2)} Sangam (${acres.toFixed(2)} Acre · ${sqft.toLocaleString('en-IN')} sq.ft)`;
  }
  if (sangam >= 0.1) {
    return `${sangam.toFixed(2)} Sangam (${sqft.toLocaleString('en-IN')} sq.ft)`;
  }
  return `${sqft.toLocaleString('en-IN')} sq.ft`;
}

export function formatPropertyAreaForUnit(
  areaSqft: number,
  areaUnit?: 'sqft' | 'sqm' | 'sangam' | 'acre' | string | null
): string {
  const sqft = Number.isFinite(areaSqft) ? Math.max(0, Number(areaSqft)) : 0;
  if (sqft <= 0) return '';
  const unit = (areaUnit || 'sangam').toLowerCase();
  if (unit === 'sangam') {
    const sangam = sqft / SQFT_PER_SANGAM;
    return `${sangam.toFixed(2)} Sangam (${Math.round(sqft).toLocaleString('en-IN')} sq.ft)`;
  }
  if (unit === 'sqm') {
    const sqm = Math.round(sqft / 10.7639104);
    return `${sqm.toLocaleString('en-IN')} m² (${Math.round(sqft).toLocaleString('en-IN')} sq.ft)`;
  }
  if (unit === 'acre') {
    const acre = sqft / 43560;
    return `${acre.toFixed(2)} Acre (${Math.round(sqft).toLocaleString('en-IN')} sq.ft)`;
  }
  if (unit === 'hectare') {
    const ha = sqft / 107639.104;
    return `${ha.toFixed(2)} ha (${Math.round(sqft).toLocaleString('en-IN')} sq.ft)`;
  }
  return `${Math.round(sqft).toLocaleString('en-IN')} sq.ft`;
}

