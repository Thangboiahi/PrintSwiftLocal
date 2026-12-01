import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { resolveServiceHubByIdOrDefault } from '@/lib/config/server';
import {
  createServerSupabaseReadClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

export const dynamic = 'force-dynamic';

import { normalizeLocalityNodes } from '@/lib/geography/localityTree';

export interface LocalitySuggestionItem {
  id: string | null;
  hub_id: string;
  parent_locality_id?: string | null;
  depth?: 1 | 2;
  breadcrumb?: string;
  slug: string | null;
  display_name: string;
  secondary_text?: string | null;
  aliases: string[];
  lat: number | null;
  lng: number | null;
  source: string;
  status: 'verified' | 'pending' | 'external';
  usage_count: number;
  origin: 'local_verified' | 'local_pending' | 'google_reference';
  place_id?: string | null;
}

interface GooglePlacePrediction {
  place_id?: string;
  description?: string;
  structured_formatting?: {
    main_text?: string;
    secondary_text?: string;
  };
}

interface GoogleAutocompleteResponse {
  status?: string;
  predictions?: GooglePlacePrediction[];
}

function createOptionalUserClient(req: NextRequest): SupabaseClient | null {
  const token = extractSupabaseAccessToken(req);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!token || !url || !anonKey) return null;

  return createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function getUsableGoogleMapsKey(): string | null {
  const raw = (
    process.env.GOOGLE_MAPS_SERVER_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();

  if (
    !raw ||
    raw.length < 12 ||
    raw.toUpperCase().startsWith('YOUR_') ||
    raw.toLowerCase().includes('placeholder')
  ) {
    return null;
  }
  return raw;
}

function normalizeLookupName(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ');
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const hubParam = (
      searchParams.get('hubId') ||
      searchParams.get('hub') ||
      ''
    ).trim();
    const q = (searchParams.get('q') || '').trim().slice(0, 80);
    const sessionToken = (searchParams.get('sessionToken') || '')
      .trim()
      .slice(0, 128);

    const readClient = createServerSupabaseReadClient();
    const userClient = createOptionalUserClient(req);
    const queryClient = userClient || readClient;

    const activeHub = await resolveServiceHubByIdOrDefault(
      readClient,
      hubParam || null
    );

    const localSuggestions: LocalitySuggestionItem[] = [];

    // Step 1 (Free & Instant): Local 2-level hub_localities hierarchy search
    if (queryClient) {
      let loadedTree = false;
      try {
        const { data, error } = await queryClient
          .from('hub_localities')
          .select('*')
          .eq('hub_id', activeHub.id)
          .in('status', ['verified', 'pending'])
          .order('sort_order', { ascending: true })
          .order('usage_count', { ascending: false })
          .order('display_name', { ascending: true });

        if (!error && Array.isArray(data) && data.length > 0) {
          loadedTree = true;
          const activeRows = (data as Array<Record<string, unknown>>).filter(
            (r) => r.is_active !== false
          );
          const { allNodes } = normalizeLocalityNodes(activeRows, {
            hubId: activeHub.id,
          });
          const qLower = q.toLowerCase();
          const matchedNodes = qLower
            ? allNodes.filter(
                (n) =>
                  n.display_name.toLowerCase().includes(qLower) ||
                  n.breadcrumb.toLowerCase().includes(qLower) ||
                  n.slug.toLowerCase().includes(qLower) ||
                  (n.parent_display_name &&
                    n.parent_display_name.toLowerCase().includes(qLower)) ||
                  n.aliases.some((a) => a.toLowerCase().includes(qLower))
              )
            : allNodes;

          for (const node of matchedNodes.slice(0, 14)) {
            const isVerified = node.status === 'verified';
            localSuggestions.push({
              id: node.id,
              hub_id: node.hub_id || activeHub.id,
              parent_locality_id: node.parent_locality_id,
              depth: node.depth,
              breadcrumb: node.breadcrumb,
              slug: node.slug,
              display_name: node.display_name,
              secondary_text:
                node.depth === 2 && node.parent_display_name
                  ? `${node.parent_display_name} · ${activeHub.name}`
                  : activeHub.name,
              aliases: node.aliases,
              lat: node.lat,
              lng: node.lng,
              source: isVerified ? 'admin_seed' : 'user_submitted',
              status: isVerified ? 'verified' : 'pending',
              usage_count: node.usage_count,
              origin: isVerified ? 'local_verified' : 'local_pending',
              place_id: null,
            });
          }
        }
      } catch {
        // Fallback below if direct table query failed
      }

      if (!loadedTree) {
        try {
          const { data, error } = await queryClient.rpc('search_hub_localities', {
            p_hub_id: activeHub.id,
            p_query: q,
            p_limit: 10,
          });

          if (!error && Array.isArray(data)) {
            for (const rawRow of data) {
              const row = rawRow as Record<string, unknown>;
              const rawStatus = String(row.status || 'verified').toLowerCase();
              const isVerified = rawStatus === 'verified';
              localSuggestions.push({
                id: row.id ? String(row.id) : null,
                hub_id: String(row.hub_id || activeHub.id),
                parent_locality_id: row.parent_locality_id
                  ? String(row.parent_locality_id)
                  : null,
                depth: row.parent_locality_id ? 2 : 1,
                breadcrumb: String(row.display_name || ''),
                slug: row.slug ? String(row.slug) : null,
                display_name: String(row.display_name || ''),
                secondary_text: activeHub.name,
                aliases: Array.isArray(row.aliases)
                  ? row.aliases.map((a) => String(a)).filter(Boolean)
                  : [],
                lat:
                  row.lat !== null &&
                  row.lat !== undefined &&
                  Number.isFinite(Number(row.lat))
                    ? Number(row.lat)
                    : null,
                lng:
                  row.lng !== null &&
                  row.lng !== undefined &&
                  Number.isFinite(Number(row.lng))
                    ? Number(row.lng)
                    : null,
                source: String(row.source || 'admin_seed'),
                status: isVerified ? 'verified' : 'pending',
                usage_count: Number(row.usage_count ?? 0),
                origin: isVerified ? 'local_verified' : 'local_pending',
                place_id: null,
              });
            }
          }
        } catch {
          // Graceful empty local list
        }
      }
    }

    const verifiedLocalCount = localSuggestions.filter(
      (item) => item.origin === 'local_verified'
    ).length;

    // Step 2 (Cost-Guarded Google Places Fallback):
    // Trigger ONLY if query >= 3 chars, < 3 verified local matches, and server key exists.
    let usedGoogleFallback = false;
    const googleSuggestions: LocalitySuggestionItem[] = [];
    const googleKey = getUsableGoogleMapsKey();

    if (q.length >= 3 && verifiedLocalCount < 3 && googleKey) {
      const seenNormalized = new Set<string>();
      for (const item of localSuggestions) {
        const normName = normalizeLookupName(item.display_name);
        if (normName) seenNormalized.add(normName);
        for (const alias of item.aliases) {
          const normAlias = normalizeLookupName(alias);
          if (normAlias) seenNormalized.add(normAlias);
        }
      }

      try {
        const radiusMeters = Math.max(
          5000,
          Math.min(50000, Math.round((activeHub.service_radius_km || 25) * 1000))
        );
        const params = new URLSearchParams({
          input: q,
          components: 'country:in',
          locationbias: `circle:${radiusMeters}@${activeHub.center_lat},${activeHub.center_lng}`,
          key: googleKey,
        });
        if (sessionToken) {
          params.set('sessiontoken', sessionToken);
        }

        const response = await fetch(
          `https://maps.googleapis.com/maps/api/place/autocomplete/json?${params.toString()}`,
          {
            method: 'GET',
            cache: 'no-store',
            signal: AbortSignal.timeout(3500),
          }
        );

        if (response.ok) {
          const payload = (await response.json()) as GoogleAutocompleteResponse;
          if (
            payload &&
            Array.isArray(payload.predictions) &&
            (payload.status === 'OK' || payload.status === 'ZERO_RESULTS')
          ) {
            usedGoogleFallback = true;
            for (const pred of payload.predictions) {
              if (googleSuggestions.length >= 4) break;

              const rawMain = (
                pred.structured_formatting?.main_text ||
                (pred.description || '').split(',')[0] ||
                ''
              ).trim();
              if (!rawMain || rawMain.length < 2) continue;

              const norm = normalizeLookupName(rawMain);
              if (!norm || seenNormalized.has(norm)) continue;
              seenNormalized.add(norm);

              googleSuggestions.push({
                id: null,
                hub_id: activeHub.id,
                slug: null,
                display_name: rawMain,
                secondary_text:
                  pred.structured_formatting?.secondary_text ||
                  pred.description ||
                  activeHub.name,
                aliases: [],
                lat: null,
                lng: null,
                source: 'google_places',
                status: 'external',
                usage_count: 0,
                origin: 'google_reference',
                place_id: pred.place_id || null,
              });
            }
          }
        }
      } catch {
        // Non-blocking fallback on slow/offline networks
      }
    }

    return NextResponse.json(
      {
        suggestions: [...localSuggestions, ...googleSuggestions],
        usedGoogleFallback,
        hubId: activeHub.id,
        hubSlug: activeHub.slug,
        hubName: activeHub.name,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error('[GET /api/localities/suggest] Unexpected error:', err);
    return NextResponse.json(
      {
        suggestions: [],
        usedGoogleFallback: false,
        error: 'Failed to load locality suggestions',
      },
      { status: 200 }
    );
  }
}
