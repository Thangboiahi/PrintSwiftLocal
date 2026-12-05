import { NextRequest, NextResponse } from 'next/server';
import {
  resolveCategoryAncestorIds,
  resolveLocalityTargetContext,
  resolvePaymentIntentTargetContext,
  type ServerPromoRow,
} from '@/lib/payments/promo-validation';
import { isUuid } from '@/lib/payments/types';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';
import {
  matchTargetScope,
  type TargetMatchContext,
} from '@/lib/targeting/matchTargetScope';

export interface AvailableOfferItem {
  id: string;
  code: string;
  description: string | null;
  discount_type: 'flat' | 'percent';
  discount_value: number;
  max_discount_inr: number | null;
  min_order_inr: number;
  eligible: boolean;
  estimated_discount_inr: number;
  shortfall_inr: number;
  savings_label: string;
  hint: string;
  expires_at: string | null;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function computeDiscount(promo: ServerPromoRow, amountInr: number): number {
  const baseAmt = Math.max(0, amountInr);
  let discount = 0;
  if (promo.discount_type === 'percent') {
    discount = round2((baseAmt * Number(promo.discount_value || 0)) / 100);
    if (
      promo.max_discount_inr !== null &&
      promo.max_discount_inr !== undefined &&
      Number(promo.max_discount_inr) > 0
    ) {
      discount = Math.min(discount, Number(promo.max_discount_inr));
    }
  } else {
    discount = round2(Number(promo.discount_value || 0));
  }
  return Math.max(0, Math.min(round2(discount), round2(baseAmt)));
}

function formatSavingsLabel(promo: ServerPromoRow): string {
  if (promo.discount_type === 'percent') {
    const pct = Math.round(Number(promo.discount_value || 0));
    const cap =
      promo.max_discount_inr !== null &&
      promo.max_discount_inr !== undefined &&
      Number(promo.max_discount_inr) > 0
        ? ` (up to ₹${Math.round(Number(promo.max_discount_inr))})`
        : '';
    return `${pct}% OFF${cap}`;
  }
  return `₹${Math.round(Number(promo.discount_value || 0))} OFF`;
}

/**
 * GET /api/payments/available-offers
 * Returns active promo codes valid for the current hub, listing, and order purpose,
 * split into eligible (1-tap Apply) and locked (plain-English shortfall hint).
 */
export async function GET(req: NextRequest) {
  try {
    const url = req.nextUrl;
    const intentIdParam = String(url.searchParams.get('intent_id') ?? '').trim();
    const hubIdParam = String(url.searchParams.get('hub_id') ?? '').trim();
    const purposeParam = String(url.searchParams.get('purpose') ?? '').trim();
    const listingIdParam = String(url.searchParams.get('listing_id') ?? '').trim();
    const rawAmount = Number(url.searchParams.get('amount_inr') ?? 0);

    const supabaseAdmin = createServerSupabaseAdminClient();

    let purpose = purposeParam;
    let baseAmountInr =
      Number.isFinite(rawAmount) && rawAmount > 0 ? round2(rawAmount) : 0;
    let alreadyAppliedPromoId: string | null = null;
    let context: TargetMatchContext = {
      hubId: isUuid(hubIdParam) ? hubIdParam : null,
      listingId: isUuid(listingIdParam) ? listingIdParam : null,
      categoryIds: [],
      productIds: [],
    };

    // If intent_id is supplied by the authenticated owner, resolve full targeting context authoritatively
    if (isUuid(intentIdParam)) {
      const token = extractSupabaseAccessToken(req);
      if (token) {
        const {
          data: { user },
        } = await supabaseAdmin.auth.getUser(token);
        if (user?.id) {
          const { data: intentRow } = await supabaseAdmin
            .from('payment_intents')
            .select('*')
            .eq('id', intentIdParam)
            .eq('user_id', user.id)
            .maybeSingle();

          if (intentRow) {
            const intentRecord = intentRow as Record<string, unknown>;
            if (!purpose && intentRecord.purpose) {
              purpose = String(intentRecord.purpose).trim();
            }
            const intentBase =
              intentRecord.base_amount_inr !== null &&
              intentRecord.base_amount_inr !== undefined &&
              Number(intentRecord.base_amount_inr) > 0
                ? Number(intentRecord.base_amount_inr)
                : Number(intentRecord.amount_inr || 0);
            if (intentBase > 0) {
              baseAmountInr = round2(intentBase);
            }
            if (intentRecord.promo_code_id) {
              alreadyAppliedPromoId = String(intentRecord.promo_code_id);
            }
            context = await resolvePaymentIntentTargetContext(
              supabaseAdmin,
              intentRecord
            );
            if (!context.hubId && isUuid(hubIdParam)) {
              context.hubId = hubIdParam;
            }
            if (!context.listingId && isUuid(listingIdParam)) {
              context.listingId = listingIdParam;
            }
          }
        }
      }
    }

    // If no intent resolved listing metadata, enrich from listing_id directly
    if (context.listingId && (!context.categoryIds || context.categoryIds.length === 0)) {
      const { data: listingRow } = await supabaseAdmin
        .from('listings')
        .select('hub_id, category_id, locality_id, locality')
        .eq('id', context.listingId)
        .maybeSingle();

      if (listingRow) {
        if (!context.hubId && listingRow.hub_id) {
          context.hubId = String(listingRow.hub_id);
        }
        const [expandedCategories, localityCtx] = await Promise.all([
          resolveCategoryAncestorIds(
            supabaseAdmin,
            listingRow.category_id ? [String(listingRow.category_id)] : []
          ),
          resolveLocalityTargetContext(supabaseAdmin, {
            hubId: context.hubId,
            localityId: listingRow.locality_id ? String(listingRow.locality_id) : null,
            localityName: listingRow.locality ? String(listingRow.locality) : null,
          }),
        ]);
        context = {
          ...context,
          categoryIds: expandedCategories,
          localityId: localityCtx.localityId,
          localityName: localityCtx.localityName,
          localities: localityCtx.localities,
        };
      }
    }

    const { data: promoRows, error } = await supabaseAdmin
      .from('promo_codes')
      .select('*')
      .eq('is_active', true)
      .order('discount_value', { ascending: false })
      .limit(60);

    if (error) {
      return NextResponse.json(
        { offers: [], error: 'Unable to load offers right now.' },
        { status: 200 }
      );
    }

    const now = Date.now();
    const purposeNorm = purpose.trim();
    const purposeBase = purposeNorm.replace(/_with_delivery$/, '');

    const offers: AvailableOfferItem[] = [];

    for (const rawRow of (promoRows ?? []) as ServerPromoRow[]) {
      const code = String(rawRow.code ?? '').trim().toUpperCase();
      if (!code) continue;

      if (rawRow.starts_at) {
        const startMs = Date.parse(rawRow.starts_at);
        if (!Number.isNaN(startMs) && startMs > now) continue;
      }
      if (rawRow.expires_at) {
        const expMs = Date.parse(rawRow.expires_at);
        if (!Number.isNaN(expMs) && expMs < now) continue;
      }

      const usedCount = Number(rawRow.used_count ?? 0);
      const isSameApplied =
        Boolean(alreadyAppliedPromoId) && alreadyAppliedPromoId === rawRow.id;
      if (
        !isSameApplied &&
        rawRow.max_uses !== null &&
        rawRow.max_uses !== undefined &&
        usedCount >= Number(rawRow.max_uses)
      ) {
        continue;
      }

      // Module / purpose filter
      const appliesTo = Array.isArray(rawRow.applies_to) ? rawRow.applies_to : [];
      if (appliesTo.length > 0 && purposeNorm) {
        const matchesPurpose =
          appliesTo.includes(purposeNorm) || appliesTo.includes(purposeBase);
        if (!matchesPurpose) continue;
      }

      // Hub / listing / category / locality scope filter
      if (!matchTargetScope(rawRow, context)) {
        continue;
      }

      const minOrder = Math.max(0, Number(rawRow.min_order_inr ?? 0));
      const eligible = minOrder <= 0 || baseAmountInr >= minOrder;
      const shortfallInr = eligible
        ? 0
        : Math.max(1, Math.ceil(minOrder - baseAmountInr));
      const estimatedDiscountInr = eligible
        ? computeDiscount(rawRow, baseAmountInr)
        : computeDiscount(rawRow, Math.max(minOrder, baseAmountInr));

      const savingsLabel = formatSavingsLabel(rawRow);
      const hint = eligible
        ? estimatedDiscountInr > 0
          ? `Save ₹${Math.round(estimatedDiscountInr)} on this order`
          : rawRow.description?.trim() || 'Eligible for this order'
        : `Add ₹${shortfallInr} more to unlock ${code}`;

      offers.push({
        id: rawRow.id,
        code,
        description: rawRow.description ?? null,
        discount_type: rawRow.discount_type === 'percent' ? 'percent' : 'flat',
        discount_value: Number(rawRow.discount_value || 0),
        max_discount_inr:
          rawRow.max_discount_inr !== null && rawRow.max_discount_inr !== undefined
            ? Number(rawRow.max_discount_inr)
            : null,
        min_order_inr: minOrder,
        eligible,
        estimated_discount_inr: estimatedDiscountInr,
        shortfall_inr: shortfallInr,
        savings_label: savingsLabel,
        hint,
        expires_at: rawRow.expires_at ?? null,
      });
    }

    offers.sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      if (a.eligible) {
        return b.estimated_discount_inr - a.estimated_discount_inr;
      }
      return a.shortfall_inr - b.shortfall_inr;
    });

    return NextResponse.json({ offers: offers.slice(0, 12) });
  } catch {
    return NextResponse.json({ offers: [] }, { status: 200 });
  }
}
