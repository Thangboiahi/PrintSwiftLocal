/**
 * DD oodle — v40r: Neighborhood & Nearby Essentials helpers.
 * Thin wrapper over `public.get_property_nearby_essentials(p_listing_id, p_radius_m)`
 * (SECURITY DEFINER; rounds distances + hides coordinates when `show_exact_pin = false`).
 * Client-safe: the fetch helper calls our cached `/api/real-estate/nearby` route.
 */

import { formatMeters } from '@/lib/real-estate/specs';

export type NearbyEssentialGroup =
  | 'schools'
  | 'healthcare'
  | 'civic_govt'
  | 'banks_post'
  | 'worship_community'
  | 'daily_needs'
  | 'transport';

export interface NearbyEssentialItem {
  id: string;
  title: string;
  locality: string | null;
  group: NearbyEssentialGroup;
  category_label: string;
  is_civic_record: boolean;
  lat: number | null;
  lng: number | null;
  distance_m: number;
  is_approximate: boolean;
}

export interface NearbyEssentialsResult {
  is_approximate: boolean;
  items: NearbyEssentialItem[];
}

export const NEARBY_GROUP_ORDER: NearbyEssentialGroup[] = [
  'schools',
  'healthcare',
  'civic_govt',
  'banks_post',
  'worship_community',
  'daily_needs',
  'transport',
];

export const NEARBY_GROUP_LABELS: Record<NearbyEssentialGroup, string> = {
  schools: 'Schools',
  healthcare: 'Healthcare',
  civic_govt: 'Civic / Police',
  banks_post: 'Banks & Post',
  worship_community: 'Worship / Halls',
  daily_needs: 'Daily Needs',
  transport: 'Transport',
};

/** One-word labels for card micro-strips (`School 350m · Hospital 1.1km`). */
export const NEARBY_GROUP_SHORT: Record<NearbyEssentialGroup, string> = {
  schools: 'School',
  healthcare: 'Hospital',
  civic_govt: 'Police',
  banks_post: 'Bank',
  worship_community: 'Church',
  daily_needs: 'Market',
  transport: 'Bus',
};

const EMPTY: NearbyEssentialsResult = { is_approximate: false, items: [] };

export function normalizeNearbyResult(raw: unknown): NearbyEssentialsResult {
  if (!raw || typeof raw !== 'object') return EMPTY;
  const r = raw as Record<string, unknown>;
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    is_approximate: r.is_approximate === true,
    items: items
      .map((it): NearbyEssentialItem | null => {
        if (!it || typeof it !== 'object') return null;
        const o = it as Record<string, unknown>;
        const group = String(o.group || '') as NearbyEssentialGroup;
        if (!NEARBY_GROUP_ORDER.includes(group)) return null;
        const dist = Number(o.distance_m);
        if (!Number.isFinite(dist)) return null;
        const lat = o.lat === null || o.lat === undefined ? null : Number(o.lat);
        const lng = o.lng === null || o.lng === undefined ? null : Number(o.lng);
        return {
          id: String(o.id || ''),
          title: String(o.title || ''),
          locality: o.locality ? String(o.locality) : null,
          group,
          category_label: String(o.category_label || ''),
          is_civic_record: o.is_civic_record === true,
          lat: Number.isFinite(lat as number) ? (lat as number) : null,
          lng: Number.isFinite(lng as number) ? (lng as number) : null,
          distance_m: dist,
          is_approximate: o.is_approximate === true,
        };
      })
      .filter((x): x is NearbyEssentialItem => Boolean(x))
      .sort((a, b) => a.distance_m - b.distance_m),
  };
}

export function formatNearbyDistance(item: Pick<NearbyEssentialItem, 'distance_m' | 'is_approximate'>): string {
  return formatMeters(item.distance_m, item.is_approximate);
}

/** Closest item per group, ordered by distance; `limit` groups. */
export function topNearbyByGroup(result: NearbyEssentialsResult, limit: number): NearbyEssentialItem[] {
  const seen = new Set<NearbyEssentialGroup>();
  const out: NearbyEssentialItem[] = [];
  for (const it of result.items) {
    if (seen.has(it.group)) continue;
    seen.add(it.group);
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

export function groupNearby(result: NearbyEssentialsResult): Array<{
  group: NearbyEssentialGroup;
  label: string;
  items: NearbyEssentialItem[];
}> {
  return NEARBY_GROUP_ORDER.map((group) => ({
    group,
    label: NEARBY_GROUP_LABELS[group],
    items: result.items.filter((i) => i.group === group),
  })).filter((g) => g.items.length > 0);
}

/** Micro-strip text: `School 350m · Hospital 1.1km`. */
export function formatNearbyMicroStrip(result: NearbyEssentialsResult, limit = 2): string | null {
  const top = topNearbyByGroup(result, limit);
  if (top.length === 0) return null;
  return top
    .map((i) => `${NEARBY_GROUP_SHORT[i.group]} ${formatNearbyDistance(i).replace(' ', '')}`)
    .join(' · ');
}

// ── Lightweight client cache + batcher (cards render in lists; avoid N requests) ──
const cache = new Map<string, NearbyEssentialsResult>();
const inflight = new Map<string, Promise<NearbyEssentialsResult>>();
let pendingIds = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const waiters = new Map<string, Array<(r: NearbyEssentialsResult) => void>>();

export function getCachedNearby(listingId: string): NearbyEssentialsResult | null {
  return cache.get(listingId) ?? null;
}

async function flushBatch() {
  flushTimer = null;
  const ids = [...pendingIds];
  pendingIds = new Set();
  if (ids.length === 0) return;
  let payload: Record<string, unknown> = {};
  try {
    const res = await fetch(`/api/real-estate/nearby?ids=${ids.map(encodeURIComponent).join(',')}`);
    if (res.ok) payload = ((await res.json()) as { results?: Record<string, unknown> }).results || {};
  } catch {
    payload = {};
  }
  for (const id of ids) {
    const normalized = normalizeNearbyResult(payload[id]);
    cache.set(id, normalized);
    inflight.delete(id);
    (waiters.get(id) || []).forEach((fn) => fn(normalized));
    waiters.delete(id);
  }
}

/** Batched (≤12 ids per request, 40ms window) + memoized nearby fetch for cards. */
export function fetchNearbyEssentials(listingId: string): Promise<NearbyEssentialsResult> {
  const cached = cache.get(listingId);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(listingId);
  if (existing) return existing;
  const p = new Promise<NearbyEssentialsResult>((resolve) => {
    const list = waiters.get(listingId) || [];
    list.push(resolve);
    waiters.set(listingId, list);
  });
  inflight.set(listingId, p);
  pendingIds.add(listingId);
  if (pendingIds.size >= 12) {
    if (flushTimer) clearTimeout(flushTimer);
    void flushBatch();
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => void flushBatch(), 40);
  }
  return p;
}

/** Google Maps directions deep link (destination only; never leaks the origin). */
export function directionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}
