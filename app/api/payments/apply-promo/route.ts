import { NextRequest, NextResponse } from 'next/server';
import {
  resolvePaymentIntentTargetContext,
  validatePromoCodeAgainstContext,
} from '@/lib/payments/promo-validation';
import { isUuid, type PaymentIntentRecord } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * POST /api/payments/apply-promo
 * Authenticated server route that strictly enforces v30b entity-level promo targeting
 * (All Platform / Selected Hubs / Selected Categories / Selected Listings / Selected Products),
 * active dates, redemption caps, module scope, and minimum order value before updating
 * `public.payment_intents`.
 */
export async function POST(req: NextRequest) {
  try {
    const token = extractSupabaseAccessToken(req);
    if (!token) {
      return NextResponse.json(
        { error: 'Please sign in to apply a promo code.' },
        { status: 401 }
      );
    }

    const supabaseAdmin = createServerSupabaseAdminClient();
    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user?.id) {
      return NextResponse.json(
        { error: 'Invalid or expired session. Please sign in again.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const intentId = String(body.intent_id ?? body.intentId ?? '').trim();
    const rawCode = String(body.code ?? body.promoCode ?? '').trim();

    if (!isUuid(intentId)) {
      return NextResponse.json(
        { error: 'Valid intent_id is required.' },
        { status: 400 }
      );
    }

    if (!rawCode || rawCode.length > 48) {
      return NextResponse.json(
        { error: 'Enter a valid promo code.' },
        { status: 400 }
      );
    }

    // Fetch payment_intents row and enforce ownership + status
    const { data: intentRow, error: fetchErr } = await supabaseAdmin
      .from('payment_intents')
      .select('*')
      .eq('id', intentId)
      .maybeSingle();

    if (fetchErr || !intentRow) {
      return NextResponse.json(
        { error: 'Payment session not found.' },
        { status: 404 }
      );
    }

    const intent = intentRow as PaymentIntentRecord & Record<string, unknown>;
    if (intent.user_id !== user.id) {
      return NextResponse.json(
        { error: 'You do not have permission to modify this payment session.' },
        { status: 403 }
      );
    }

    if (intent.status !== 'awaiting_payment') {
      return NextResponse.json(
        { error: 'Promo codes can only be applied before payment is submitted.' },
        { status: 409 }
      );
    }

    if (Number(intent.credit_applied_inr ?? 0) > 0) {
      return NextResponse.json(
        {
          error:
            'DD oodle Credits are already applied to this payment. Apply promo codes before using credits.',
          reason: 'CREDITS_ALREADY_APPLIED',
        },
        { status: 409 }
      );
    }

    if (intent.expires_at && Date.parse(intent.expires_at) <= Date.now()) {
      return NextResponse.json(
        { error: 'This payment session has expired.' },
        { status: 410 }
      );
    }

    const baseAmountInr =
      intent.base_amount_inr !== null &&
      intent.base_amount_inr !== undefined &&
      Number(intent.base_amount_inr) > 0
        ? Number(intent.base_amount_inr)
        : Number(intent.amount_inr || 0);

    const convenienceFeeInr = Math.max(
      0,
      Number(intent.convenience_fee_inr ?? 0)
    );

    const targetContext = await resolvePaymentIntentTargetContext(
      supabaseAdmin,
      intent
    );

    const validation = await validatePromoCodeAgainstContext({
      supabaseAdmin,
      code: rawCode,
      purpose: String(intent.purpose || ''),
      baseAmountInr,
      context: targetContext,
      alreadyAppliedPromoId: intent.promo_code_id
        ? String(intent.promo_code_id)
        : null,
    });

    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error, reason: validation.code },
        { status: 400 }
      );
    }

    const { promo, discountInr } = validation;
    const netAmountInr = Math.max(
      0,
      round2(baseAmountInr - discountInr + convenienceFeeInr)
    );

    const prevPromoId = intent.promo_code_id
      ? String(intent.promo_code_id)
      : null;

    // Update payment_intents authoritatively on server
    const { data: updatedIntent, error: updateErr } = await supabaseAdmin
      .from('payment_intents')
      .update({
        promo_code_id: promo.id,
        base_amount_inr: baseAmountInr,
        discount_inr: discountInr,
        amount_inr: netAmountInr,
      })
      .eq('id', intent.id)
      .eq('user_id', user.id)
      .eq('status', 'awaiting_payment')
      .select('*')
      .single();

    if (updateErr || !updatedIntent) {
      return NextResponse.json(
        { error: 'Failed to apply promo code. Please try again.' },
        { status: 500 }
      );
    }

    // Increment used_count only if this promo wasn't already attached to this intent
    if (prevPromoId !== promo.id) {
      await supabaseAdmin
        .from('promo_codes')
        .update({ used_count: Number(promo.used_count ?? 0) + 1 })
        .eq('id', promo.id);
    }

    return NextResponse.json({
      code: promo.code,
      description: promo.description,
      base_amount_inr: baseAmountInr,
      discount_inr: discountInr,
      convenience_fee_inr: convenienceFeeInr,
      amount_inr: netAmountInr,
      payment_intent: updatedIntent,
    });
  } catch {
    return NextResponse.json(
      { error: 'Unexpected error while validating promo code.' },
      { status: 500 }
    );
  }
}
