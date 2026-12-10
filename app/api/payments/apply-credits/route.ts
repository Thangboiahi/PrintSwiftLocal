import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';
import { isUuid } from '@/lib/payments/types';

export const dynamic = 'force-dynamic';

/**
 * POST /api/payments/apply-credits  { intent_id, amount_inr? }
 * v40-F1: applies DD oodle Credits to an `awaiting_payment` first-party intent.
 * The RPC runs as the caller (auth.uid()) so ownership, the first-party purpose
 * whitelist, the max-redemption cap and balance locking are all enforced in SQL.
 */
export async function POST(req: NextRequest) {
  try {
    const token = extractSupabaseAccessToken(req);
    if (!token) {
      return NextResponse.json({ error: 'Please sign in to use credits.' }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const intentId = String(body?.intent_id ?? body?.intentId ?? '').trim();
    if (!isUuid(intentId)) {
      return NextResponse.json({ error: 'A valid payment id is required.' }, { status: 400 });
    }
    const requested = Number(body?.amount_inr ?? 0);

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
    if (!url || !anonKey) {
      return NextResponse.json({ error: 'Server Supabase configuration missing.' }, { status: 500 });
    }

    const userClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data, error } = await userClient.rpc('apply_ecosystem_credits_to_intent', {
      p_intent_id: intentId,
      p_requested_inr: Number.isFinite(requested) && requested > 0 ? requested : null,
    });

    if (error) {
      const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : 409;
      return NextResponse.json({ error: error.message, code: error.code }, { status });
    }

    const admin = createServerSupabaseAdminClient();
    const { data: intent } = await admin
      .from('payment_intents')
      .select('*')
      .eq('id', intentId)
      .maybeSingle();

    return NextResponse.json({ result: data, payment_intent: intent });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not apply credits.' },
      { status: 500 }
    );
  }
}
