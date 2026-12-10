import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseReadClient } from '@/lib/pick-n-drop/fare';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 12;

/**
 * GET /api/real-estate/nearby?ids=<uuid>[,<uuid>…]&radius=5000
 * Public, read-only batch wrapper over `public.get_property_nearby_essentials`.
 * The RPC already rounds distances & strips coordinates for `show_exact_pin = false`.
 */
export async function GET(req: NextRequest) {
  const idsParam = req.nextUrl.searchParams.get('ids') || req.nextUrl.searchParams.get('id') || '';
  const ids = [...new Set(idsParam.split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)))].slice(
    0,
    MAX_IDS
  );
  if (ids.length === 0) {
    return NextResponse.json({ error: 'Provide ?ids=<listing uuid>.' }, { status: 400 });
  }
  const radiusRaw = Number(req.nextUrl.searchParams.get('radius'));
  const radius = Number.isFinite(radiusRaw) && radiusRaw > 0 ? Math.min(10000, Math.round(radiusRaw)) : 5000;

  const supabase = createServerSupabaseReadClient();
  if (!supabase) {
    return NextResponse.json({ results: {} }, { status: 200 });
  }

  const entries = await Promise.all(
    ids.map(async (id) => {
      const { data, error } = await supabase.rpc('get_property_nearby_essentials', {
        p_listing_id: id,
        p_radius_m: radius,
      });
      return [id, error ? { is_approximate: false, items: [] } : data] as const;
    })
  );

  return NextResponse.json(
    { results: Object.fromEntries(entries) },
    {
      status: 200,
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' },
    }
  );
}
