import { NextRequest, NextResponse } from 'next/server';
import {
  CommercePricingError,
  computeRestaurantBasketQuote,
  estimateLocalDeliveryFee,
  type RequestedRestaurantBasketItem,
} from '@/lib/commerce/pricing-engine';
import {
  assertCommerceModuleEnabledForHub,
  assertListingHasCommerceEntitlement,
  authenticateCommerceRequest,
  COMMERCE_HOLD_WINDOW_MS,
  CommerceApiError,
  createLinkedPickNDropDeliveryOrder,
  generateCommerceOrderCode,
  generateCommercePaymentIntentCode,
  generatePickupOtp,
  normalizeMenuItemRow,
  normalizeRestaurantProfileRow,
} from '@/lib/commerce/server-helpers';
import type {
  CommercePaymentRail,
  RestaurantFulfillmentMode,
} from '@/lib/commerce/types';
import { fetchServerPaymentConfig } from '@/lib/config/server';
import {
  buildPlatformUpiDetails,
  isUuid,
  type PaymentIntentRecord,
} from '@/lib/payments/types';
import {
  resolveCategoryAncestorIds,
  resolveLocalityTargetContext,
  validatePromoCodeAgainstContext,
} from '@/lib/payments/promo-validation';

export async function POST(req: NextRequest) {
  try {
    const actor = await authenticateCommerceRequest(req);
    if (!actor) {
      return NextResponse.json(
        { error: 'Authentication required to place a food order.' },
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

    const listingId = String(body.listingId ?? body.listing_id ?? '').trim();
    if (!isUuid(listingId)) {
      return NextResponse.json(
        { error: 'Valid listingId (UUID) is required.' },
        { status: 400 }
      );
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    const requestedItems: RequestedRestaurantBasketItem[] = rawItems.map((it) => {
      const obj = (it && typeof it === 'object' ? it : {}) as Record<
        string,
        unknown
      >;
      return {
        menuItemId: String(obj.menuItemId ?? obj.menu_item_id ?? '').trim(),
        qty: Number(obj.qty ?? obj.quantity ?? 0),
        variantKey: obj.variantKey
          ? String(obj.variantKey)
          : obj.variant_key
            ? String(obj.variant_key)
            : null,
        addonKeys: Array.isArray(obj.addonKeys ?? obj.addon_keys)
          ? ((obj.addonKeys ?? obj.addon_keys) as unknown[]).map((k) =>
              String(k || '')
            )
          : [],
      };
    });

    const fulfillmentMode: RestaurantFulfillmentMode =
      body.fulfillmentMode === 'pick_n_drop' ||
      body.fulfillment_mode === 'pick_n_drop'
        ? 'pick_n_drop'
        : 'takeaway';

    // v40-S1: scanned table QR (/q/t/<listing>/<n>) → online dine-in with the table label.
    const rawTable = String(body.tableLabel ?? body.table_label ?? '').trim();
    const tableLabel =
      fulfillmentMode !== 'pick_n_drop' && /^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$/.test(rawTable)
        ? (/^\d+$/.test(rawTable) ? `Table ${rawTable}` : rawTable)
        : null;

    const requestedRailRaw = String(
      body.paymentRail ?? body.payment_rail ?? ''
    ).trim();
    const requestedPaymentRail: CommercePaymentRail | null =
      requestedRailRaw === 'platform_escrow' ||
      requestedRailRaw === 'direct_counter' ||
      requestedRailRaw === 'direct_shop_upi'
        ? requestedRailRaw
        : null;

    const [profileRes, listingRes, menuRes] = await Promise.all([
      actor.supabaseAdmin
        .from('listing_restaurant_profiles')
        .select('*')
        .eq('listing_id', listingId)
        .maybeSingle(),
      actor.supabaseAdmin
        .from('listings')
        .select('id, title, address, locality, locality_id, lat, lng, phone, whatsapp, hub_id, category_id')
        .eq('id', listingId)
        .maybeSingle(),
      actor.supabaseAdmin
        .from('restaurant_menu_items')
        .select('*')
        .eq('listing_id', listingId),
    ]);

    if (profileRes.error || !profileRes.data || !listingRes.data) {
      return NextResponse.json(
        { error: 'Restaurant kitchen profile not found for this listing.' },
        { status: 404 }
      );
    }

    const profile = normalizeRestaurantProfileRow(
      profileRes.data as Record<string, unknown>
    );
    const listing = listingRes.data as Record<string, unknown>;

    await assertCommerceModuleEnabledForHub(
      actor.supabaseAdmin,
      profile.hub_id,
      'restaurant_food'
    );
    await assertListingHasCommerceEntitlement(
      actor.supabaseAdmin,
      listingId,
      'restaurant_food'
    );

    const dropoffAddress = String(
      body.dropoffAddress ?? body.dropoff_address ?? ''
    ).trim();
    const dropoffLat = Number(body.dropoffLat ?? body.dropoff_lat);
    const dropoffLng = Number(body.dropoffLng ?? body.dropoff_lng);
    const cookingInstructions =
      String(body.cookingInstructions ?? body.cooking_instructions ?? '').trim() ||
      null;

    let deliveryFeeInr = 0;
    let distanceKm = 1;

    if (fulfillmentMode === 'pick_n_drop') {
      if (!dropoffAddress) {
        return NextResponse.json(
          { error: 'dropoffAddress is required for Pick N Drop food delivery.' },
          { status: 400 }
        );
      }
      const restLat = Number(listing.lat);
      const restLng = Number(listing.lng);
      const est = estimateLocalDeliveryFee(
        restLat,
        restLng,
        Number.isFinite(dropoffLat) ? dropoffLat : restLat,
        Number.isFinite(dropoffLng) ? dropoffLng : restLng
      );
      deliveryFeeInr = est.deliveryFeeInr;
      distanceKm = est.distanceKm;
    }

    const dbMenuItems = ((menuRes.data || []) as Array<Record<string, unknown>>).map(
      (row) => normalizeMenuItemRow(row)
    );

    const { quote, itemsSnapshot } = computeRestaurantBasketQuote({
      profile,
      dbMenuItems,
      requestedItems,
      fulfillmentMode,
      deliveryFeeInr,
      requestedPaymentRail,
    });

    // v30b: strict server-side entity-level promo targeting enforcement if promoCode is supplied
    const requestedPromoCode = String(
      body.promoCode ?? body.promo_code ?? ''
    ).trim();
    const purpose =
      fulfillmentMode === 'pick_n_drop'
        ? ('restaurant_order_with_delivery' as const)
        : ('restaurant_order' as const);

    let appliedPromoId: string | null = null;
    let appliedPromoCode: string | null = null;
    let appliedDiscountInr = 0;
    let finalOrderTotalInr = quote.total_amount_inr;

    if (requestedPromoCode) {
      const resolvedHubId =
        profile.hub_id || (listing.hub_id ? String(listing.hub_id) : null);
      const [expandedCategoryIds, localityCtx] = await Promise.all([
        resolveCategoryAncestorIds(
          actor.supabaseAdmin,
          [listing.category_id ? String(listing.category_id) : null]
        ),
        resolveLocalityTargetContext(actor.supabaseAdmin, {
          hubId: resolvedHubId,
          localityId: listing.locality_id ? String(listing.locality_id) : null,
          localityName: listing.locality ? String(listing.locality) : null,
        }),
      ]);
      const promoCheck = await validatePromoCodeAgainstContext({
        supabaseAdmin: actor.supabaseAdmin,
        code: requestedPromoCode,
        purpose,
        baseAmountInr: quote.total_amount_inr,
        context: {
          hubId: resolvedHubId,
          listingId,
          localityId: localityCtx.localityId,
          localityName: localityCtx.localityName,
          localities: localityCtx.localities,
          categoryIds: expandedCategoryIds,
          productIds: itemsSnapshot.map((it) => it.menu_item_id),
        },
      });
      if (!promoCheck.ok) {
        return NextResponse.json(
          { error: promoCheck.error, code: promoCheck.code },
          { status: 400 }
        );
      }
      appliedPromoId = promoCheck.promo.id;
      appliedPromoCode = promoCheck.promo.code;
      appliedDiscountInr = promoCheck.discountInr;
      finalOrderTotalInr = promoCheck.finalAmountInr;
    }

    const { otp: pickupOtp, hash: pickupOtpHash } = generatePickupOtp();
    const orderCode = generateCommerceOrderCode('DDF');
    const isEscrow = quote.payment_rail === 'platform_escrow';

    const { data: createdOrder, error: orderErr } = await actor.supabaseAdmin
      .from('restaurant_orders')
      .insert({
        order_code: orderCode,
        hub_id: profile.hub_id,
        listing_id: listingId,
        customer_id: actor.userId,
        items_snapshot: itemsSnapshot,
        subtotal_inr: quote.subtotal_inr,
        packaging_fee_inr: quote.packaging_fee_inr,
        delivery_fee_inr: quote.delivery_fee_inr,
        total_amount_inr: finalOrderTotalInr,
        fulfillment_mode: tableLabel ? 'dine_in' : fulfillmentMode,
        table_or_token_label: tableLabel,
        payment_rail: quote.payment_rail,
        estimated_prep_mins: quote.estimated_prep_mins,
        pickup_otp_hash: pickupOtpHash,
        pickup_otp_display_for_customer: pickupOtp,
        cooking_instructions: cookingInstructions,
        dropoff_address:
          fulfillmentMode === 'pick_n_drop' ? dropoffAddress : null,
        dropoff_lat:
          fulfillmentMode === 'pick_n_drop' && Number.isFinite(dropoffLat)
            ? dropoffLat
            : null,
        dropoff_lng:
          fulfillmentMode === 'pick_n_drop' && Number.isFinite(dropoffLng)
            ? dropoffLng
            : null,
        kitchen_status: isEscrow ? 'pending_payment' : 'new_order',
        payment_status: 'unpaid',
        settlement_status: isEscrow ? 'locked' : 'not_applicable',
      })
      .select('*')
      .single();

    if (orderErr || !createdOrder) {
      return NextResponse.json(
        { error: orderErr?.message || 'Failed to create restaurant order.' },
        { status: 500 }
      );
    }

    let linkedDeliveryOrderId: string | null = null;
    if (fulfillmentMode === 'pick_n_drop') {
      const restLat = Number(listing.lat || 24.3333);
      const restLng = Number(listing.lng || 93.6833);
      linkedDeliveryOrderId = await createLinkedPickNDropDeliveryOrder({
        supabaseAdmin: actor.supabaseAdmin,
        customerId: actor.userId,
        hubId: profile.hub_id,
        listingTitle: String(listing.title || 'Restaurant').replace(
          /^\[SAMPLE\]\s*/i,
          ''
        ),
        pickupAddress: String(
          listing.address || listing.locality || 'Kitchen Counter'
        ),
        pickupLat: restLat,
        pickupLng: restLng,
        senderPhone: String(
          listing.phone || listing.whatsapp || actor.profile.phone || '+910000000000'
        ),
        dropoffAddress,
        dropoffLat: Number.isFinite(dropoffLat) ? dropoffLat : restLat,
        dropoffLng: Number.isFinite(dropoffLng) ? dropoffLng : restLng,
        recipientName: String(
          body.recipientName ?? actor.profile.full_name ?? 'Customer'
        ).trim(),
        recipientPhone: String(
          body.recipientPhone ?? actor.profile.phone ?? '+910000000000'
        ).trim(),
        distanceKm,
        deliveryFeeInr: quote.delivery_fee_inr,
        declaredValueInr: quote.subtotal_inr,
        isFoodOrder: true,
        linkedRestaurantOrderId: String(createdOrder.id),
        instructions: cookingInstructions,
      });

      await actor.supabaseAdmin
        .from('restaurant_orders')
        .update({ linked_delivery_order_id: linkedDeliveryOrderId })
        .eq('id', createdOrder.id);
    }

    if (appliedPromoId) {
      const { data: currentPromo } = await actor.supabaseAdmin
        .from('promo_codes')
        .select('used_count')
        .eq('id', appliedPromoId)
        .maybeSingle();
      if (currentPromo) {
        await actor.supabaseAdmin
          .from('promo_codes')
          .update({ used_count: Number(currentPromo.used_count ?? 0) + 1 })
          .eq('id', appliedPromoId);
      }
    }

    if (!isEscrow) {
      return NextResponse.json(
        {
          order: {
            ...createdOrder,
            linked_delivery_order_id: linkedDeliveryOrderId,
          },
          pickupOtp,
          quote: {
            ...quote,
            discount_inr: appliedDiscountInr,
            promo_code: appliedPromoCode,
            total_amount_inr: finalOrderTotalInr,
          },
          shopUpi: profile.payment_policy.shop_upi_id
            ? {
                upiId: profile.payment_policy.shop_upi_id,
                payeeName:
                  profile.payment_policy.shop_upi_name ||
                  String(listing.title || 'Restaurant'),
                verified: profile.payment_policy.shop_upi_verified,
              }
            : null,
        },
        { status: 201 }
      );
    }

    const provider =
      body.provider === 'razorpay' ? 'razorpay' : ('manual_upi' as const);
    const expiresAtIso = new Date(
      Date.now() + COMMERCE_HOLD_WINDOW_MS
    ).toISOString();

    const { data: intentRow, error: intentErr } = await actor.supabaseAdmin
      .from('payment_intents')
      .insert({
        intent_code: generateCommercePaymentIntentCode(),
        user_id: actor.userId,
        hub_id: profile.hub_id,
        purpose,
        reference_id: createdOrder.id,
        restaurant_order_id: createdOrder.id,
        amount_inr: finalOrderTotalInr,
        base_amount_inr: quote.total_amount_inr,
        discount_inr: appliedDiscountInr,
        promo_code_id: appliedPromoId,
        convenience_fee_inr: quote.convenience_fee_inr,
        provider,
        status: 'awaiting_payment',
        expires_at: expiresAtIso,
      })
      .select('*')
      .single();

    if (intentErr || !intentRow) {
      return NextResponse.json(
        {
          error:
            intentErr?.message ||
            'Failed to initialize escrow payment intent for food order.',
        },
        { status: 500 }
      );
    }

    const paymentIntent = intentRow as PaymentIntentRecord;

    const { data: linkedOrder } = await actor.supabaseAdmin
      .from('restaurant_orders')
      .update({
        payment_intent_id: paymentIntent.id,
        linked_delivery_order_id: linkedDeliveryOrderId,
      })
      .eq('id', createdOrder.id)
      .select('*')
      .single();

    const paymentConfig = await fetchServerPaymentConfig(
      actor.supabaseAdmin,
      profile.hub_id
    );
    const upiDetails = buildPlatformUpiDetails({
      intentCode: paymentIntent.intent_code,
      amountInr: Number(paymentIntent.amount_inr || quote.total_amount_inr),
      purpose,
      upiIdOverride: paymentConfig.upi_id,
      upiPayeeNameOverride: paymentConfig.upi_payee_name,
    });

    return NextResponse.json(
      {
        order: linkedOrder || createdOrder,
        paymentIntent,
        upiDetails,
        pickupOtp,
        quote: {
          ...quote,
          discount_inr: appliedDiscountInr,
          promo_code: appliedPromoCode,
          total_amount_inr: finalOrderTotalInr,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof CommerceApiError || err instanceof CommercePricingError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Unexpected error while creating restaurant order.',
      },
      { status: 500 }
    );
  }
}
