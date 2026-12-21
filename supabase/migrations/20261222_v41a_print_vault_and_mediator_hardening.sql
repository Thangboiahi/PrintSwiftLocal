-- =============================================================================
-- Sprint v41a: Print & Digital 48h Private Vault & Mediator Hardening
-- =============================================================================
-- 1. Extends `payment_intents` SELECT RLS so Dispatch Mediators can inspect
--    pending manual UPI proofs for `print_order` & `print_order_with_delivery`.
-- 2. Extends `print_orders` SELECT RLS so Dispatch Mediators can view order
--    METADATA ONLY (order code, amount, status) for UPI verification.
--    NOTE: `print_order_files` RLS remains STRICTLY blind to Mediators and
--    Hub Managers (customer + active shop operator ONLY).
-- 3. Upgrades `mediator_verify_upi_payment(uuid, text, text)` to verify/reject
--    `print_orders` cleanly (updating linked delivery order + audit log).
-- 4. Updates `verify_print_collection_otp(...)` service-role check to inspect
--    `auth.jwt() ->> 'role'` in addition to `current_setting('role', true)`.
-- =============================================================================

BEGIN;

-- 1. payment_intents SELECT RLS: include print_order & print_order_with_delivery
DROP POLICY IF EXISTS "Users view own payment intents and admins view all" ON public.payment_intents;
CREATE POLICY "Users view own payment intents and admins view all"
  ON public.payment_intents
  FOR SELECT
  USING (
    auth.uid() = user_id
    OR public.is_pnd_admin(auth.uid())
    OR (
      public.is_pnd_mediator(auth.uid())
      AND purpose = ANY (ARRAY[
        'pick_n_drop'::text,
        'vehicle_booking'::text,
        'bus_ticket'::text,
        'resource_booking'::text,
        'shop_order'::text,
        'shop_order_with_delivery'::text,
        'restaurant_order'::text,
        'restaurant_order_with_delivery'::text,
        'print_order'::text,
        'print_order_with_delivery'::text
      ])
    )
  );

-- 2. print_orders SELECT RLS: metadata-only read for Dispatch Mediators
--    (`print_order_files` stays strictly restricted to customer + active operator)
DROP POLICY IF EXISTS "Authorized actors can view print orders metadata" ON public.print_orders;
CREATE POLICY "Authorized actors can view print orders metadata"
  ON public.print_orders
  FOR SELECT
  USING (
    customer_id = auth.uid()
    OR public.is_print_operator_for(listing_id)
    OR public.is_hub_manager_for(hub_id)
    OR public.is_pnd_mediator(auth.uid())
    OR public.is_super_admin()
  );

-- 3. Harden verify_print_collection_otp service-role check to use auth.jwt()
CREATE OR REPLACE FUNCTION public.verify_print_collection_otp(
  p_order_id uuid,
  p_otp text,
  p_direct_payment_confirmed boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_is_service boolean := (
    COALESCE(auth.jwt() ->> 'role', '') = 'service_role'
    OR current_setting('role', true) = 'service_role'
  );
  v_order public.print_orders%ROWTYPE;
  v_clean_otp text := trim(COALESCE(p_otp, ''));
  v_computed_hash text;
  v_actor_role text := 'operator';
  v_next_fulfillment text;
  v_next_payment text;
  v_next_settlement text;
  v_now timestamptz := now();
  v_purge_at timestamptz := now() + interval '48 hours';
BEGIN
  IF v_clean_otp = '' THEN
    RAISE EXCEPTION 'Collection OTP is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_order
  FROM public.print_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Print order not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_is_service AND NOT public.is_print_operator_for(v_order.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: Only authorized shop operators may verify collection OTP.'
      USING ERRCODE = '42501';
  END IF;

  IF v_order.fulfillment_status IN ('collected', 'cancelled') THEN
    RAISE EXCEPTION 'Order is already finalized (%).', v_order.fulfillment_status
      USING ERRCODE = 'P0001';
  END IF;

  IF v_order.collection_otp_hash IS NULL OR trim(v_order.collection_otp_hash) = '' THEN
    RAISE EXCEPTION 'No collection OTP is registered for this order.'
      USING ERRCODE = 'P0001';
  END IF;

  v_computed_hash := encode(digest(convert_to(v_clean_otp, 'UTF8'), 'sha256'), 'hex');
  IF lower(v_computed_hash) <> lower(trim(v_order.collection_otp_hash)) THEN
    RAISE EXCEPTION 'Invalid collection OTP.'
      USING ERRCODE = '22023';
  END IF;

  IF v_is_service THEN
    v_actor_role := 'system';
  ELSIF public.is_super_admin() AND v_order.is_first_party_order THEN
    v_actor_role := 'printswift_operator';
  ELSE
    SELECT COALESCE(p.role, 'operator')
      INTO v_actor_role
    FROM public.profiles p
    WHERE p.id = v_caller_uid;
  END IF;

  v_next_payment := v_order.payment_status;
  v_next_settlement := v_order.settlement_status;

  IF v_order.handover_mode = 'pick_n_drop' THEN
    v_next_fulfillment := 'handed_to_rider';
  ELSE
    v_next_fulfillment := 'collected';
    IF v_order.payment_rail IN ('direct_counter', 'direct_shop_upi')
       AND p_direct_payment_confirmed = true THEN
      v_next_payment := 'paid_direct_confirmed';
    END IF;
  END IF;

  IF v_order.payment_rail = 'platform_escrow' AND NOT v_order.is_first_party_order THEN
    v_next_settlement := 'eligible';
    UPDATE public.merchant_settlements
    SET
      status = 'eligible',
      updated_at = v_now
    WHERE print_order_id = v_order.id
      AND status = 'locked';
  END IF;

  UPDATE public.print_orders
  SET
    fulfillment_status = v_next_fulfillment,
    payment_status = v_next_payment,
    settlement_status = v_next_settlement,
    collected_at = v_now,
    purge_scheduled_at = v_purge_at,
    purge_status = 'scheduled',
    updated_at = v_now
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.print_order_events (
    print_order_id,
    actor_id,
    actor_role,
    event_type,
    metadata
  )
  VALUES (
    v_order.id,
    v_caller_uid,
    COALESCE(v_actor_role, 'operator'),
    'otp_verified_handover',
    jsonb_build_object(
      'handover_mode', v_order.handover_mode,
      'fulfillment_status', v_order.fulfillment_status,
      'payment_status', v_order.payment_status,
      'settlement_status', v_order.settlement_status,
      'direct_payment_confirmed', p_direct_payment_confirmed,
      'purge_scheduled_at', v_purge_at
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_order.id,
    'order_code', v_order.order_code,
    'handover_mode', v_order.handover_mode,
    'fulfillment_status', v_order.fulfillment_status,
    'payment_status', v_order.payment_status,
    'settlement_status', v_order.settlement_status,
    'purge_status', v_order.purge_status,
    'collected_at', v_order.collected_at,
    'purge_scheduled_at', v_order.purge_scheduled_at
  );
END;
$function$;

-- 4. Extend mediator_verify_upi_payment to support print_order & print_order_with_delivery
CREATE OR REPLACE FUNCTION public.mediator_verify_upi_payment(
  p_booking_id uuid,
  p_decision text,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := lower(trim(COALESCE(p_decision, '')));
  v_notes text := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_order public.delivery_orders%ROWTYPE;
  v_booking public.vehicle_bookings%ROWTYPE;
  v_bus public.bus_ticket_bookings%ROWTYPE;
  v_res public.resource_bookings%ROWTYPE;
  v_shop public.shop_orders%ROWTYPE;
  v_rest public.restaurant_orders%ROWTYPE;
  v_print public.print_orders%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_utr_ref text;
  v_proof_path text;
  v_has_escrow_tx boolean := false;
  v_target_id uuid := p_booking_id;
  v_domain text := NULL;
BEGIN
  IF v_uid IS NULL OR NOT public.is_pnd_mediator(v_uid) THEN
    RAISE EXCEPTION 'Forbidden: Only authorized Dispatch Mediators, Hub Managers, or Admins may verify UPI payments.'
      USING ERRCODE = '42501';
  END IF;

  IF v_decision NOT IN ('verify', 'reject') THEN
    RAISE EXCEPTION 'Invalid decision "%". Expected verify or reject.', p_decision
      USING ERRCODE = '22023';
  END IF;

  IF v_decision = 'reject' AND (v_notes IS NULL OR length(v_notes) < 3) THEN
    RAISE EXCEPTION 'A rejection reason (at least 3 characters) is mandatory when rejecting a UPI payment.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order FROM public.delivery_orders WHERE id = v_target_id FOR UPDATE;
  IF FOUND THEN
    v_domain := 'delivery_orders';
  ELSE
    SELECT * INTO v_booking FROM public.vehicle_bookings WHERE id = v_target_id FOR UPDATE;
    IF FOUND THEN
      v_domain := 'vehicle_bookings';
    ELSE
      SELECT * INTO v_bus FROM public.bus_ticket_bookings WHERE id = v_target_id FOR UPDATE;
      IF FOUND THEN
        v_domain := 'bus_ticket_bookings';
      ELSE
        SELECT * INTO v_res FROM public.resource_bookings WHERE id = v_target_id FOR UPDATE;
        IF FOUND THEN
          v_domain := 'resource_bookings';
        ELSE
          SELECT * INTO v_shop FROM public.shop_orders WHERE id = v_target_id FOR UPDATE;
          IF FOUND THEN
            v_domain := 'shop_orders';
          ELSE
            SELECT * INTO v_rest FROM public.restaurant_orders WHERE id = v_target_id FOR UPDATE;
            IF FOUND THEN
              v_domain := 'restaurant_orders';
            ELSE
              SELECT * INTO v_print FROM public.print_orders WHERE id = v_target_id FOR UPDATE;
              IF FOUND THEN
                v_domain := 'print_orders';
              ELSE
                SELECT * INTO v_intent
                FROM public.payment_intents
                WHERE id = v_target_id
                  AND purpose IN (
                    'pick_n_drop', 'vehicle_booking', 'bus_ticket', 'resource_booking',
                    'shop_order', 'shop_order_with_delivery',
                    'restaurant_order', 'restaurant_order_with_delivery',
                    'print_order', 'print_order_with_delivery'
                  )
                FOR UPDATE;

                IF FOUND THEN
                  IF v_intent.purpose = 'pick_n_drop' THEN
                    SELECT * INTO v_order FROM public.delivery_orders WHERE id = v_intent.reference_id FOR UPDATE;
                    IF FOUND THEN v_domain := 'delivery_orders'; v_target_id := v_order.id; END IF;
                  ELSIF v_intent.purpose = 'vehicle_booking' THEN
                    SELECT * INTO v_booking FROM public.vehicle_bookings WHERE id = v_intent.reference_id FOR UPDATE;
                    IF FOUND THEN v_domain := 'vehicle_bookings'; v_target_id := v_booking.id; END IF;
                  ELSIF v_intent.purpose = 'bus_ticket' THEN
                    SELECT * INTO v_bus FROM public.bus_ticket_bookings WHERE id = COALESCE(v_intent.bus_ticket_booking_id, v_intent.reference_id) FOR UPDATE;
                    IF FOUND THEN v_domain := 'bus_ticket_bookings'; v_target_id := v_bus.id; END IF;
                  ELSIF v_intent.purpose = 'resource_booking' THEN
                    SELECT * INTO v_res FROM public.resource_bookings WHERE id = COALESCE(v_intent.resource_booking_id, v_intent.reference_id) FOR UPDATE;
                    IF FOUND THEN v_domain := 'resource_bookings'; v_target_id := v_res.id; END IF;
                  ELSIF v_intent.purpose IN ('shop_order', 'shop_order_with_delivery') THEN
                    SELECT * INTO v_shop FROM public.shop_orders WHERE id = COALESCE(v_intent.shop_order_id, v_intent.reference_id) FOR UPDATE;
                    IF FOUND THEN v_domain := 'shop_orders'; v_target_id := v_shop.id; END IF;
                  ELSIF v_intent.purpose IN ('restaurant_order', 'restaurant_order_with_delivery') THEN
                    SELECT * INTO v_rest FROM public.restaurant_orders WHERE id = COALESCE(v_intent.restaurant_order_id, v_intent.reference_id) FOR UPDATE;
                    IF FOUND THEN v_domain := 'restaurant_orders'; v_target_id := v_rest.id; END IF;
                  ELSIF v_intent.purpose IN ('print_order', 'print_order_with_delivery') THEN
                    SELECT * INTO v_print FROM public.print_orders WHERE id = COALESCE(v_intent.print_order_id, v_intent.reference_id) FOR UPDATE;
                    IF FOUND THEN v_domain := 'print_orders'; v_target_id := v_print.id; END IF;
                  END IF;
                END IF;
              END IF;
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_domain IS NULL THEN
    RAISE EXCEPTION 'Booking, order, or payment record not found.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM public._v21a_assert_dispatch_hub_scope(
    v_uid,
    CASE
      WHEN v_domain = 'delivery_orders' THEN v_order.hub_id
      WHEN v_domain = 'vehicle_bookings' THEN v_booking.hub_id
      WHEN v_domain = 'bus_ticket_bookings' THEN v_bus.hub_id
      WHEN v_domain = 'shop_orders' THEN v_shop.hub_id
      WHEN v_domain = 'restaurant_orders' THEN v_rest.hub_id
      WHEN v_domain = 'print_orders' THEN v_print.hub_id
      ELSE v_res.hub_id
    END
  );

  IF v_domain = 'print_orders' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE (v_print.payment_intent_id IS NOT NULL AND id = v_print.payment_intent_id)
         OR (purpose IN ('print_order', 'print_order_with_delivery') AND (print_order_id = v_print.id OR reference_id = v_print.id))
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;
    v_utr_ref := v_intent.upi_utr_ref;

    IF v_decision = 'verify' THEN
      IF v_print.fulfillment_status NOT IN ('draft', 'confirmed') THEN
        RAISE EXCEPTION 'Print order % cannot be verified from status "%".', v_print.order_code, v_print.fulfillment_status
          USING ERRCODE = 'P0001';
      END IF;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now()
        WHERE id = v_intent.id;
      END IF;
      UPDATE public.print_orders
      SET fulfillment_status = CASE WHEN fulfillment_status = 'draft' THEN 'confirmed' ELSE fulfillment_status END,
          payment_status = 'escrow_held',
          settlement_status = CASE WHEN is_first_party_order THEN 'not_applicable' ELSE 'locked' END,
          payment_intent_id = COALESCE(payment_intent_id, v_intent.id),
          updated_at = now()
      WHERE id = v_print.id;
      IF v_print.linked_delivery_order_id IS NOT NULL THEN
        UPDATE public.delivery_orders
        SET status = CASE WHEN status IN ('awaiting_payment', 'payment_submitted') THEN 'escrow_held' ELSE status END,
            mediator_id = COALESCE(mediator_id, v_uid),
            payment_verified_by = COALESCE(payment_verified_by, v_uid),
            payment_verified_at = COALESCE(payment_verified_at, now()),
            updated_at = now()
        WHERE id = v_print.linked_delivery_order_id;
      END IF;
      INSERT INTO public.print_order_events (print_order_id, actor_id, actor_role, event_type, metadata)
      VALUES (v_print.id, v_uid, 'mediator', 'payment_verified',
        jsonb_build_object('decision', 'verify', 'utr_ref', v_utr_ref, 'amount_inr', COALESCE(v_intent.amount_inr, v_print.quoted_amount_inr), 'notes', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'print_orders', v_print.id::text, v_print.order_code,
        'Verified Protected UPI payment for print order ' || v_print.order_code,
        jsonb_build_object('decision', 'verify', 'domain', 'print_order', 'order_code', v_print.order_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_print.quoted_amount_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'print_order', 'booking_id', v_print.id, 'code', v_print.order_code, 'status', 'confirmed', 'verified_at', now());
    ELSE
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now() WHERE id = v_intent.id;
      END IF;
      UPDATE public.print_orders
      SET fulfillment_status = 'cancelled',
          purge_status = CASE WHEN files_purged_at IS NULL THEN 'scheduled' ELSE purge_status END,
          purge_scheduled_at = CASE WHEN files_purged_at IS NULL THEN COALESCE(purge_scheduled_at, now() + interval '48 hours') ELSE purge_scheduled_at END,
          updated_at = now()
      WHERE id = v_print.id AND fulfillment_status = 'draft';
      INSERT INTO public.print_order_events (print_order_id, actor_id, actor_role, event_type, metadata)
      VALUES (v_print.id, v_uid, 'mediator', 'payment_rejected',
        jsonb_build_object('decision', 'reject', 'utr_ref', v_utr_ref, 'reason', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'print_orders', v_print.id::text, v_print.order_code,
        'Rejected Protected UPI payment for print order ' || v_print.order_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'print_order', 'order_code', v_print.order_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_print.quoted_amount_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'print_order', 'booking_id', v_print.id, 'code', v_print.order_code, 'status', 'cancelled', 'rejected', true);
    END IF;
  END IF;

  IF v_domain = 'shop_orders' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE (v_shop.payment_intent_id IS NOT NULL AND id = v_shop.payment_intent_id)
         OR (purpose IN ('shop_order', 'shop_order_with_delivery') AND (shop_order_id = v_shop.id OR reference_id = v_shop.id))
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;
    v_utr_ref := v_intent.upi_utr_ref;

    IF v_decision = 'verify' THEN
      IF v_shop.order_status NOT IN ('pending_payment', 'confirmed') THEN
        RAISE EXCEPTION 'Shop order % cannot be verified from status "%".', v_shop.order_code, v_shop.order_status
          USING ERRCODE = 'P0001';
      END IF;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now()
        WHERE id = v_intent.id;
      END IF;
      UPDATE public.shop_orders
      SET order_status = CASE WHEN order_status = 'pending_payment' THEN 'confirmed' ELSE order_status END,
          payment_status = 'escrow_held',
          settlement_status = 'locked',
          payment_intent_id = COALESCE(payment_intent_id, v_intent.id),
          updated_at = now()
      WHERE id = v_shop.id;
      IF v_shop.linked_delivery_order_id IS NOT NULL THEN
        UPDATE public.delivery_orders
        SET status = CASE WHEN status IN ('awaiting_payment', 'payment_submitted') THEN 'escrow_held' ELSE status END,
            mediator_id = COALESCE(mediator_id, v_uid),
            payment_verified_by = COALESCE(payment_verified_by, v_uid),
            payment_verified_at = COALESCE(payment_verified_at, now()),
            updated_at = now()
        WHERE id = v_shop.linked_delivery_order_id;
      END IF;
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'shop_orders', v_shop.id::text, v_shop.order_code,
        'Verified Protected UPI payment for shop order ' || v_shop.order_code,
        jsonb_build_object('decision', 'verify', 'domain', 'shop_order', 'order_code', v_shop.order_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_shop.total_amount_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'shop_order', 'booking_id', v_shop.id, 'code', v_shop.order_code, 'status', 'confirmed', 'verified_at', now());
    ELSE
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now() WHERE id = v_intent.id;
      END IF;
      UPDATE public.shop_orders SET order_status = 'cancelled', updated_at = now() WHERE id = v_shop.id AND order_status = 'pending_payment';
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'shop_orders', v_shop.id::text, v_shop.order_code,
        'Rejected Protected UPI payment for shop order ' || v_shop.order_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'shop_order', 'order_code', v_shop.order_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_shop.total_amount_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'shop_order', 'booking_id', v_shop.id, 'code', v_shop.order_code, 'status', 'cancelled', 'rejected', true);
    END IF;
  END IF;

  IF v_domain = 'restaurant_orders' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE (v_rest.payment_intent_id IS NOT NULL AND id = v_rest.payment_intent_id)
         OR (purpose IN ('restaurant_order', 'restaurant_order_with_delivery') AND (restaurant_order_id = v_rest.id OR reference_id = v_rest.id))
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;
    v_utr_ref := v_intent.upi_utr_ref;

    IF v_decision = 'verify' THEN
      IF v_rest.kitchen_status NOT IN ('pending_payment', 'new_order') THEN
        RAISE EXCEPTION 'Food order % cannot be verified from status "%".', v_rest.order_code, v_rest.kitchen_status
          USING ERRCODE = 'P0001';
      END IF;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now()
        WHERE id = v_intent.id;
      END IF;
      UPDATE public.restaurant_orders
      SET kitchen_status = CASE WHEN kitchen_status = 'pending_payment' THEN 'new_order' ELSE kitchen_status END,
          payment_status = 'escrow_held',
          settlement_status = 'locked',
          payment_intent_id = COALESCE(payment_intent_id, v_intent.id),
          updated_at = now()
      WHERE id = v_rest.id;
      IF v_rest.linked_delivery_order_id IS NOT NULL THEN
        UPDATE public.delivery_orders
        SET status = CASE WHEN status IN ('awaiting_payment', 'payment_submitted') THEN 'escrow_held' ELSE status END,
            mediator_id = COALESCE(mediator_id, v_uid),
            payment_verified_by = COALESCE(payment_verified_by, v_uid),
            payment_verified_at = COALESCE(payment_verified_at, now()),
            updated_at = now()
        WHERE id = v_rest.linked_delivery_order_id;
      END IF;
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'restaurant_orders', v_rest.id::text, v_rest.order_code,
        'Verified Protected UPI payment for food order ' || v_rest.order_code,
        jsonb_build_object('decision', 'verify', 'domain', 'restaurant_order', 'order_code', v_rest.order_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_rest.total_amount_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'restaurant_order', 'booking_id', v_rest.id, 'code', v_rest.order_code, 'status', 'new_order', 'verified_at', now());
    ELSE
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now() WHERE id = v_intent.id;
      END IF;
      UPDATE public.restaurant_orders SET kitchen_status = 'cancelled', updated_at = now() WHERE id = v_rest.id AND kitchen_status = 'pending_payment';
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'restaurant_orders', v_rest.id::text, v_rest.order_code,
        'Rejected Protected UPI payment for food order ' || v_rest.order_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'restaurant_order', 'order_code', v_rest.order_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_rest.total_amount_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'restaurant_order', 'booking_id', v_rest.id, 'code', v_rest.order_code, 'status', 'cancelled', 'rejected', true);
    END IF;
  END IF;

  IF v_domain = 'resource_bookings' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE (v_res.payment_intent_id IS NOT NULL AND id = v_res.payment_intent_id)
         OR (purpose = 'resource_booking' AND (resource_booking_id = v_res.id OR reference_id = v_res.id))
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;
    v_utr_ref := v_intent.upi_utr_ref;
    IF v_decision = 'verify' THEN
      IF v_res.booking_status NOT IN ('pending_payment', 'confirmed') THEN
        RAISE EXCEPTION 'Booking % cannot be verified from status "%".', v_res.booking_code, v_res.booking_status USING ERRCODE = 'P0001';
      END IF;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now() WHERE id = v_intent.id;
      END IF;
      UPDATE public.resource_bookings
      SET booking_status = 'confirmed',
          payment_status = CASE WHEN coalesce(balance_due_inr, balance_at_venue_inr, 0) > 0 THEN 'advance_escrow_held' ELSE 'fully_prepaid_escrow' END,
          settlement_status = CASE WHEN coalesce(advance_amount_inr, 0) > 0 THEN 'locked' ELSE settlement_status END,
          payment_intent_id = COALESCE(payment_intent_id, v_intent.id), updated_at = now()
      WHERE id = v_res.id OR (v_intent.id IS NOT NULL AND payment_intent_id = v_intent.id);
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'resource_bookings', v_res.id::text, v_res.booking_code,
        'Verified Protected UPI payment and confirmed booking ' || v_res.booking_code,
        jsonb_build_object('decision', 'verify', 'domain', 'resource_booking', 'booking_code', v_res.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_res.advance_amount_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'resource_booking', 'booking_id', v_res.id, 'code', v_res.booking_code, 'status', 'confirmed', 'verified_at', now());
    ELSE
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now() WHERE id = v_intent.id;
      END IF;
      UPDATE public.resource_bookings SET booking_status = 'cancelled', cancelled_at = COALESCE(cancelled_at, now()), updated_at = now()
      WHERE (id = v_res.id OR (v_intent.id IS NOT NULL AND payment_intent_id = v_intent.id)) AND booking_status = 'pending_payment';
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'resource_bookings', v_res.id::text, v_res.booking_code,
        'Rejected Protected UPI payment for booking ' || v_res.booking_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'resource_booking', 'booking_code', v_res.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_res.advance_amount_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'resource_booking', 'booking_id', v_res.id, 'code', v_res.booking_code, 'status', 'cancelled', 'rejected', true);
    END IF;
  END IF;

  IF v_domain = 'bus_ticket_bookings' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent FROM public.payment_intents
      WHERE (v_bus.payment_intent_id IS NOT NULL AND id = v_bus.payment_intent_id)
         OR (purpose = 'bus_ticket' AND (bus_ticket_booking_id = v_bus.id OR reference_id = v_bus.id))
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;
    v_utr_ref := v_intent.upi_utr_ref;
    IF v_decision = 'verify' THEN
      IF v_bus.status NOT IN ('pending_payment', 'confirmed') THEN
        RAISE EXCEPTION 'Bus ticket % cannot be verified from status "%".', v_bus.booking_code, v_bus.status USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.bus_ticket_bookings SET status = 'confirmed', payment_intent_id = COALESCE(payment_intent_id, v_intent.id), updated_at = now() WHERE id = v_bus.id;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now() WHERE id = v_intent.id;
      END IF;
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'bus_ticket_bookings', v_bus.id::text, v_bus.booking_code,
        'Verified Protected UPI payment and confirmed bus ticket ' || v_bus.booking_code,
        jsonb_build_object('decision', 'verify', 'domain', 'bus_ticket', 'booking_code', v_bus.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_bus.total_fare_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'bus_ticket', 'booking_id', v_bus.id, 'code', v_bus.booking_code, 'status', 'confirmed', 'verified_at', now());
    ELSE
      UPDATE public.bus_ticket_bookings SET status = 'cancelled', updated_at = now() WHERE id = v_bus.id AND status = 'pending_payment';
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now() WHERE id = v_intent.id;
      END IF;
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'bus_ticket_bookings', v_bus.id::text, v_bus.booking_code,
        'Rejected Protected UPI payment for bus ticket ' || v_bus.booking_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'bus_ticket', 'booking_code', v_bus.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_bus.total_fare_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'bus_ticket', 'booking_id', v_bus.id, 'code', v_bus.booking_code, 'status', 'cancelled', 'rejected', true);
    END IF;
  END IF;

  IF v_domain = 'delivery_orders' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent FROM public.payment_intents WHERE purpose = 'pick_n_drop' AND reference_id = v_order.id ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;
    SELECT dt.upi_utr_ref, dt.payment_proof_path INTO v_utr_ref, v_proof_path FROM public.delivery_transactions dt
    WHERE dt.order_id = v_order.id AND dt.tx_type = 'upi_payment' AND dt.status IN ('active', 'verified') ORDER BY dt.created_at DESC LIMIT 1;
    v_utr_ref := COALESCE(v_utr_ref, v_intent.upi_utr_ref);
    v_proof_path := COALESCE(v_proof_path, v_intent.payment_proof_path);
    IF v_decision = 'verify' THEN
      IF v_order.status NOT IN ('awaiting_payment', 'payment_submitted', 'escrow_held') THEN
        RAISE EXCEPTION 'Order % cannot be verified from status "%".', v_order.order_code, v_order.status USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.delivery_orders SET status = 'escrow_held', mediator_id = COALESCE(mediator_id, v_uid), payment_verified_by = v_uid, payment_verified_at = now(), updated_at = now() WHERE id = v_order.id;
      UPDATE public.delivery_transactions SET status = 'verified' WHERE order_id = v_order.id AND tx_type = 'upi_payment' AND status = 'active';
      SELECT EXISTS (SELECT 1 FROM public.delivery_transactions WHERE order_id = v_order.id AND tx_type = 'escrow_hold') INTO v_has_escrow_tx;
      IF NOT v_has_escrow_tx THEN
        INSERT INTO public.delivery_transactions (order_id, tx_type, amount_inr, upi_utr_ref, payment_proof_path, recorded_by, status, notes)
        VALUES (v_order.id, 'escrow_hold', v_order.quoted_fare_inr, v_utr_ref, v_proof_path, v_uid, 'verified', COALESCE(v_notes, 'UPI UTR verified and Protected UPI funded by Dispatch Mediator'));
      END IF;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now() WHERE id = v_intent.id;
      END IF;
      INSERT INTO public.delivery_order_events (order_id, actor_id, event_type, payload)
      VALUES (v_order.id, v_uid, 'escrow_held', jsonb_build_object('utr_ref', v_utr_ref, 'amount_inr', v_order.quoted_fare_inr, 'notes', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'delivery_orders', v_order.id::text, v_order.order_code,
        'Verified UPI payment and funded Protected UPI for ' || v_order.order_code,
        jsonb_build_object('decision', 'verify', 'domain', 'pick_n_drop', 'order_code', v_order.order_code, 'amount_inr', v_order.quoted_fare_inr, 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'pick_n_drop', 'booking_id', v_order.id, 'code', v_order.order_code, 'status', 'escrow_held', 'verified_at', now());
    ELSE
      UPDATE public.delivery_orders SET status = 'awaiting_payment', mediator_id = COALESCE(mediator_id, v_uid), dispute_reason = v_notes, updated_at = now()
      WHERE id = v_order.id AND status IN ('awaiting_payment', 'payment_submitted');
      UPDATE public.delivery_transactions SET status = 'rejected', notes = COALESCE(notes || ' | ', '') || 'Rejected by Mediator: ' || v_notes
      WHERE order_id = v_order.id AND tx_type = 'upi_payment' AND status = 'active';
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now() WHERE id = v_intent.id;
      END IF;
      INSERT INTO public.delivery_order_events (order_id, actor_id, event_type, payload)
      VALUES (v_order.id, v_uid, 'upi_payment_rejected', jsonb_build_object('utr_ref', v_utr_ref, 'reason', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'delivery_orders', v_order.id::text, v_order.order_code,
        'Rejected UPI payment for ' || v_order.order_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'pick_n_drop', 'order_code', v_order.order_code, 'amount_inr', v_order.quoted_fare_inr, 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'pick_n_drop', 'booking_id', v_order.id, 'code', v_order.order_code, 'status', 'awaiting_payment', 'rejected', true);
    END IF;
  END IF;

  IF v_intent.id IS NULL THEN
    SELECT * INTO v_intent FROM public.payment_intents
    WHERE (v_booking.payment_intent_id IS NOT NULL AND id = v_booking.payment_intent_id)
       OR (purpose = 'vehicle_booking' AND reference_id = v_booking.id)
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  END IF;
  v_utr_ref := v_intent.upi_utr_ref;
  IF v_decision = 'verify' THEN
    IF v_booking.status NOT IN ('soft_hold', 'pending_payment_confirm', 'confirmed') THEN
      RAISE EXCEPTION 'Vehicle booking % cannot be verified from status "%".', v_booking.booking_code, v_booking.status USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.vehicle_bookings SET status = 'confirmed', hold_expires_at = NULL, mediator_id = COALESCE(mediator_id, v_uid),
        payment_verified_by = v_uid, payment_verified_at = now(), escrow_status = 'escrow_held', updated_at = now() WHERE id = v_booking.id;
    IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
      UPDATE public.payment_intents SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now() WHERE id = v_intent.id;
    END IF;
    PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'vehicle_bookings', v_booking.id::text, v_booking.booking_code,
      'Verified UPI advance and confirmed vehicle booking ' || v_booking.booking_code,
      jsonb_build_object('decision', 'verify', 'domain', 'vehicle_booking', 'booking_code', v_booking.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_booking.advance_amount_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
    RETURN jsonb_build_object('ok', true, 'domain', 'vehicle_booking', 'booking_id', v_booking.id, 'code', v_booking.booking_code, 'status', 'confirmed', 'verified_at', now());
  ELSE
    UPDATE public.vehicle_bookings SET status = 'cancelled', hold_expires_at = NULL, mediator_id = COALESCE(mediator_id, v_uid),
        escrow_status = 'rejected', dispute_reason = v_notes, updated_at = now()
    WHERE id = v_booking.id AND status IN ('soft_hold', 'pending_payment_confirm');
    IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
      UPDATE public.payment_intents SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now() WHERE id = v_intent.id;
    END IF;
    PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'vehicle_bookings', v_booking.id::text, v_booking.booking_code,
      'Rejected UPI payment for vehicle booking ' || v_booking.booking_code || ': ' || v_notes,
      jsonb_build_object('decision', 'reject', 'domain', 'vehicle_booking', 'booking_code', v_booking.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_booking.advance_amount_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
    RETURN jsonb_build_object('ok', true, 'domain', 'vehicle_booking', 'booking_id', v_booking.id, 'code', v_booking.booking_code, 'status', 'cancelled', 'rejected', true);
  END IF;
END;
$function$;

COMMIT;
