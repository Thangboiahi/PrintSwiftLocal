import { NextRequest, NextResponse } from 'next/server';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';
import { normalizeReferralRewardConfig } from '@/lib/founding-partner';

export const dynamic = 'force-dynamic';

/**
 * GET /api/credits
 * v40-F1: the signed-in user's DD oodle Credits balance, Founding Partner status
 * and the 25 most recent ledger entries.
 */
export async function GET(req: NextRequest) {
  try {
    const token = extractSupabaseAccessToken(req);
    if (!token) {
      return NextResponse.json({ error: 'Please sign in to view your credits.' }, { status: 401 });
    }

    const admin = createServerSupabaseAdminClient();
    const {
      data: { user },
      error: authError,
    } = await admin.auth.getUser(token);
    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Invalid or expired session.' }, { status: 401 });
    }

    const [profileRes, ledgerRes, cfgRes] = await Promise.all([
      admin
        .from('profiles')
        .select(
          'credit_balance_inr, is_founding_partner, founding_partner_number, founding_partner_cohort, founding_partner_granted_at'
        )
        .eq('id', user.id)
        .maybeSingle(),
      admin
        .from('ecosystem_credit_ledger')
        .select('id, entry_type, amount_inr, source_type, note, expires_at, balance_after_inr, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(25),
      admin.from('platform_settings').select('value').eq('key', 'referral_reward_config').maybeSingle(),
    ]);

    if (profileRes.error) {
      return NextResponse.json({ error: profileRes.error.message }, { status: 500 });
    }

    const p = (profileRes.data || {}) as Record<string, unknown>;
    const cfg = normalizeReferralRewardConfig(cfgRes.data?.value);

    return NextResponse.json(
      {
        balance_inr: Number(p.credit_balance_inr || 0),
        max_redemption_pct: cfg.max_redemption_pct,
        credit_expiry_days: cfg.credit_expiry_days,
        founding_partner: p.is_founding_partner
          ? {
              number: p.founding_partner_number ?? null,
              cohort: p.founding_partner_cohort ?? null,
              granted_at: p.founding_partner_granted_at ?? null,
            }
          : null,
        ledger: ledgerRes.data || [],
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load credits.' },
      { status: 500 }
    );
  }
}
