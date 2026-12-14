-- =============================================================================
-- v40-SIM4: Wave 3 §4 Dine-In Counter Settlement + Wave 4 Real Estate Fixes
-- Idempotent & transaction-wrapped for Supabase SQL Editor replay.
--
-- 1. verify_commerce_pickup_otp:
--    - Ensures dine-in orders (and direct_counter / direct_shop_upi orders)
--      update payment_status = 'paid_direct_confirmed' when staff confirms
--      p_direct_payment_confirmed = true during OTP handover.
-- 2. trg_fn_v22a_orders_and_bookings:
--    - Dine-in restaurant orders transitioning to 'ready_for_pickup' notify
--      the customer with "Order Ready / Served" instead of "Ready for Pickup".
-- 3. _v40q1_staffing_entitlements_for_listing:
--    - Recognizes real_estate agency plans/listings on agency storefronts
--      ('general' root) so agents on starter/pro plans can invite field staff
--      before properties are created.
-- 4. is_real_estate_operator_for:
--    - Grants property_visits / visit_desk operations to active staff delegated
--      on any sibling listing owned by the same real-estate agent.
-- 5. verify_site_visit_checkin_qr:
--    - Authorizes agency-delegated property_visits / visit_desk field staff via
--      is_real_estate_operator_for(v_v.listing_id).
--    - Refuses check-in QR replays explicitly with ok=false, replay=true,
--      code='already_checked_in'.
-- 6. trg_fn_v22a_enquiries_reviews_visits:
--    - Routes property_visit_requests INSERT alerts to agency-level delegated
--      field staff (visit_desk / property_visits) in addition to listing staff,
--      using deep links '/workspace/owner?tab=real_estate' and
--      '/workspace/staff?tab=real_estate'.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. verify_commerce_pickup_otp (Part 1: Dine-in payment settlement)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_commerce_pickup_otp(
  p_order_type text,
  p_order_id uuid,
  p_otp text,
  p_direct_payment_confirmed boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_clean_otp text := trim(COALESCE(p_otp, ''));
  v_otp_hash text;
  v_shop public.shop_orders%ROWTYPE;
  v_rest public.restaurant_orders%ROWTYPE;
  v_next_status text;
  v_next_payment_status text;
  v_next_settlement_status text;
BEGIN
  IF p_order_type NOT IN ('shop_order', 'restaurant_order') THEN
    RAISE EXCEPTION 'Invalid order_type. Must be shop_order or restaurant_order.'
      USING ERRCODE = '22023';
  END IF;

  IF length(v_clean_otp) < 4 THEN
    RAISE EXCEPTION 'A valid 4-digit Pickup OTP is required.'
      USING ERRCODE = '22023';
  END IF;

  v_otp_hash := encode(digest(v_clean_otp, 'sha256'), 'hex');

  IF p_order_type = 'shop_order' THEN
    SELECT * INTO v_shop
    FROM public.shop_orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Shop order not found.' USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_commerce_operator_for(v_shop.listing_id) THEN
      RAISE EXCEPTION 'Forbidden: Only authorized shop operators may verify pickup OTP.'
        USING ERRCODE = '42501';
    END IF;

    IF v_shop.order_status IN ('completed', 'cancelled') THEN
      RAISE EXCEPTION 'Order is already % and cannot be handed over.', v_shop.order_status
        USING ERRCODE = 'P0001';
    END IF;

    IF v_shop.pickup_otp_hash IS NULL OR lower(v_shop.pickup_otp_hash) <> lower(v_otp_hash) THEN
      RAISE EXCEPTION 'Invalid Pickup OTP.' USING ERRCODE = 'P0001';
    END IF;

    v_next_status := CASE
      WHEN v_shop.handover_mode = 'pick_n_drop' THEN 'handed_to_rider'
      ELSE 'completed'
    END;

    v_next_payment_status := v_shop.payment_status;
    IF p_direct_payment_confirmed = true
       AND (
         v_shop.payment_rail IN ('direct_counter', 'direct_shop_upi')
         OR COALESCE(v_shop.payment_status, 'unpaid') IN ('unpaid', 'pending')
       ) THEN
      v_next_payment_status := 'paid_direct_confirmed';
    END IF;

    v_next_settlement_status := v_shop.settlement_status;
    IF v_shop.payment_rail = 'platform_escrow' THEN
      UPDATE public.merchant_settlements
      SET status = 'eligible', updated_at = v_now
      WHERE shop_order_id = v_shop.id
        AND status = 'locked';
      IF FOUND OR v_shop.settlement_status = 'locked' THEN
        v_next_settlement_status := 'eligible';
      END IF;
    END IF;

    UPDATE public.shop_orders
    SET
      order_status = v_next_status,
      payment_status = v_next_payment_status,
      settlement_status = v_next_settlement_status,
      completed_at = CASE WHEN v_next_status = 'completed' THEN COALESCE(completed_at, v_now) ELSE completed_at END,
      updated_at = v_now
    WHERE id = v_shop.id
    RETURNING * INTO v_shop;

    RETURN jsonb_build_object(
      'ok', true,
      'order_type', 'shop_order',
      'order_id', v_shop.id,
      'order_code', v_shop.order_code,
      'order_status', v_shop.order_status,
      'payment_status', v_shop.payment_status,
      'settlement_status', v_shop.settlement_status
    );
  ELSE
    SELECT * INTO v_rest
    FROM public.restaurant_orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Restaurant order not found.' USING ERRCODE = 'P0002';
    END IF;

    IF NOT public.is_commerce_operator_for(v_rest.listing_id) THEN
      RAISE EXCEPTION 'Forbidden: Only authorized kitchen operators may verify pickup OTP.'
        USING ERRCODE = '42501';
    END IF;

    IF v_rest.kitchen_status IN ('completed', 'rejected', 'cancelled') THEN
      RAISE EXCEPTION 'Order is already % and cannot be handed over.', v_rest.kitchen_status
        USING ERRCODE = 'P0001';
    END IF;

    IF v_rest.pickup_otp_hash IS NULL OR lower(v_rest.pickup_otp_hash) <> lower(v_otp_hash) THEN
      RAISE EXCEPTION 'Invalid Pickup OTP.' USING ERRCODE = 'P0001';
    END IF;

    v_next_status := CASE
      WHEN v_rest.fulfillment_mode = 'pick_n_drop' THEN 'handed_to_rider'
      ELSE 'completed'
    END;

    v_next_payment_status := v_rest.payment_status;
    IF p_direct_payment_confirmed = true
       AND (
         v_rest.payment_rail IN ('direct_counter', 'direct_shop_upi')
         OR (
           v_rest.fulfillment_mode = 'dine_in'
           AND COALESCE(v_rest.payment_status, 'unpaid') IN ('unpaid', 'pending')
         )
       ) THEN
      v_next_payment_status := 'paid_direct_confirmed';
    END IF;

    v_next_settlement_status := v_rest.settlement_status;
    IF v_rest.payment_rail = 'platform_escrow' THEN
      UPDATE public.merchant_settlements
      SET status = 'eligible', updated_at = v_now
      WHERE restaurant_order_id = v_rest.id
        AND status = 'locked';
      IF FOUND OR v_rest.settlement_status = 'locked' THEN
        v_next_settlement_status := 'eligible';
      END IF;
    END IF;

    UPDATE public.restaurant_orders
    SET
      kitchen_status = v_next_status,
      payment_status = v_next_payment_status,
      settlement_status = v_next_settlement_status,
      completed_at = CASE WHEN v_next_status = 'completed' THEN COALESCE(completed_at, v_now) ELSE completed_at END,
      updated_at = v_now
    WHERE id = v_rest.id
    RETURNING * INTO v_rest;

    RETURN jsonb_build_object(
      'ok', true,
      'order_type', 'restaurant_order',
      'order_id', v_rest.id,
      'order_code', v_rest.order_code,
      'kitchen_status', v_rest.kitchen_status,
      'payment_status', v_rest.payment_status,
      'settlement_status', v_rest.settlement_status
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_commerce_pickup_otp(text, uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_commerce_pickup_otp(text, uuid, text, boolean) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. trg_fn_v22a_orders_and_bookings (Part 1: Dine-in "Order Ready / Served")
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_v22a_orders_and_bookings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_id text := v_new ->> 'id';
  v_customer_id uuid := COALESCE(
    NULLIF(v_new ->> 'customer_id', ''),
    CASE WHEN TG_TABLE_NAME = 'bus_ticket_bookings' THEN NULLIF(v_new ->> 'user_id', '') END
  )::uuid;
  v_listing_id uuid := NULLIF(v_new ->> 'listing_id', '')::uuid;
  v_status text := '';
  v_old_status text := '';
  v_status_field text := 'status';
  v_code text := COALESCE(
    NULLIF(v_new ->> 'order_code', ''),
    NULLIF(v_new ->> 'booking_code', ''),
    left(v_id, 8)
  );
  v_listing_title text := 'Local Business';
  v_label text;
  v_status_label text;
  v_notif_title text;
  v_is_dinein_served boolean := false;
  v_customer_url text;
  v_owner_url text := '/workspace?hat=owner';
  v_staff_url text := '/workspace?hat=staff';
  v_priority text := 'normal';
  v_new_fulfil text := COALESCE(v_new ->> 'fulfillment_status', '');
  v_old_fulfil text := COALESCE(v_old ->> 'fulfillment_status', '');
  v_new_quote text := COALESCE(v_new ->> 'quote_status', '');
  v_old_quote text := COALESCE(v_old ->> 'quote_status', '');
  v_notify_operators boolean := false;
  v_notify_customer boolean := false;
  v_new_pay text := COALESCE(v_new ->> 'payment_status', '');
  v_old_pay text := COALESCE(v_old ->> 'payment_status', '');
  v_activity_logged boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'shop_orders' THEN
    v_status_field := 'order_status';
    v_status := COALESCE(v_new ->> 'order_status', '');
    v_old_status := COALESCE(v_old ->> 'order_status', '');
  ELSIF TG_TABLE_NAME = 'restaurant_orders' THEN
    v_status_field := 'kitchen_status';
    v_status := COALESCE(v_new ->> 'kitchen_status', '');
    v_old_status := COALESCE(v_old ->> 'kitchen_status', '');
  ELSIF TG_TABLE_NAME = 'resource_bookings' THEN
    v_status_field := 'booking_status';
    v_status := COALESCE(v_new ->> 'booking_status', '');
    v_old_status := COALESCE(v_old ->> 'booking_status', '');
  ELSIF TG_TABLE_NAME = 'print_orders' THEN
    IF TG_OP = 'UPDATE' AND v_new_fulfil IS NOT DISTINCT FROM v_old_fulfil
       AND v_new_quote IS DISTINCT FROM v_old_quote THEN
      v_status_field := 'quote_status';
      v_status := v_new_quote;
      v_old_status := v_old_quote;
    ELSE
      v_status_field := 'fulfillment_status';
      v_status := v_new_fulfil;
      v_old_status := v_old_fulfil;
    END IF;
  ELSE
    v_status := COALESCE(v_new ->> 'status', v_new ->> 'booking_status', '');
    v_old_status := COALESCE(v_old ->> 'status', v_old ->> 'booking_status', '');
  END IF;

  IF v_listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'Local Business')
      INTO v_listing_title
      FROM public.listings l
     WHERE l.id = v_listing_id;
    v_listing_title := COALESCE(v_listing_title, 'Local Business');
  END IF;

  IF TG_TABLE_NAME = 'shop_orders' THEN
    v_label := 'Shop Order';
    v_customer_url := '/activity?tab=commerce';
    v_owner_url := '/workspace/owner?tab=shop_kitchen';
    v_staff_url := '/workspace/staff?tab=shop_kitchen';
  ELSIF TG_TABLE_NAME = 'restaurant_orders' THEN
    v_label := 'Food Order';
    v_customer_url := '/activity?tab=commerce';
    v_owner_url := '/workspace/owner?tab=shop_kitchen';
    v_staff_url := '/workspace/staff?tab=shop_kitchen';
  ELSIF TG_TABLE_NAME = 'resource_bookings' THEN
    v_label := 'Venue / Stay Booking';
    v_customer_url := '/activity?tab=vehicles';
    v_owner_url := '/workspace/owner?tab=bookings';
  ELSIF TG_TABLE_NAME = 'bus_ticket_bookings' THEN
    v_label := 'Bus Ticket';
    v_customer_url := '/bookings?tab=my_tickets';
  ELSE
    v_label := 'Print Order';
    v_customer_url := '/activity?tab=print';
  END IF;

  v_is_dinein_served :=
    TG_TABLE_NAME = 'restaurant_orders'
    AND COALESCE(v_new ->> 'fulfillment_mode', '') = 'dine_in'
    AND v_status IN ('ready_for_pickup', 'ready');

  IF v_is_dinein_served THEN
    v_status_label := 'Order Ready / Served';
  ELSE
    v_status_label := public._humanize_order_status_v38a(v_status);
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'print_orders' THEN
      v_notify_operators := (v_new_fulfil <> 'draft' OR v_new_quote = 'awaiting_shop_quote');
    ELSE
      v_notify_operators := true;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'print_orders' THEN
      v_notify_operators :=
        (v_old_fulfil = 'draft' AND v_new_fulfil NOT IN ('draft', 'cancelled')
           AND COALESCE(v_new ->> 'job_mode', '') <> 'custom_digital')
        OR (v_new_quote = 'awaiting_shop_quote' AND v_old_quote IS DISTINCT FROM 'awaiting_shop_quote'
           AND v_old_fulfil = 'draft');

      IF v_status IS DISTINCT FROM v_old_status THEN
        IF v_status_field = 'quote_status' THEN
          v_notify_customer := (v_status = 'quoted' AND v_old_status = 'awaiting_shop_quote')
                               OR v_status = 'expired';
        ELSIF v_old_status = 'draft' AND v_status = 'confirmed' THEN
          v_notify_customer := COALESCE(v_new ->> 'payment_status', '') IN ('escrow_held', 'paid_direct_confirmed')
                               AND (v_new ->> 'payment_status') IS DISTINCT FROM (v_old ->> 'payment_status');
        ELSIF v_old_status = 'draft' AND v_status = 'cancelled' THEN
          v_notify_customer := v_new_quote <> 'unquoted';
        ELSE
          v_notify_customer := v_status <> 'draft';
        END IF;
      END IF;
    ELSE
      v_notify_customer := v_status IS DISTINCT FROM v_old_status AND v_status <> '';
    END IF;
  END IF;

  IF v_notify_operators THEN
    PERFORM public._notify_listing_operators_v22a(
      p_listing_id => v_listing_id,
      p_title      => 'New ' || v_label || ' (' || v_code || ')',
      p_message    => 'New ' || lower(v_label) || ' received for ' || v_listing_title || '. Review and update status in your workspace.',
      p_category   => 'orders_bookings',
      p_priority   => 'high',
      p_owner_url  => v_owner_url,
      p_staff_url  => v_staff_url,
      p_metadata   => jsonb_build_object(
        'table', TG_TABLE_NAME,
        'entity_id', v_id,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field
      )
    );
  END IF;

  IF v_customer_id IS NOT NULL
     AND ( (TG_OP = 'INSERT' AND NOT (TG_TABLE_NAME = 'print_orders' AND NOT v_notify_operators))
        OR (TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'print_orders' AND v_notify_operators) ) THEN
    PERFORM public._log_user_activity_v22a(
      p_user_id      => v_customer_id,
      p_action_type  => TG_TABLE_NAME || CASE WHEN TG_OP = 'INSERT' THEN '_created' ELSE '_submitted' END,
      p_entity_id    => v_id,
      p_entity_title => v_label || ' ' || v_code || ' · ' || v_listing_title,
      p_metadata     => jsonb_build_object(
        'workspace', 'personal',
        'table', TG_TABLE_NAME,
        'code', v_code,
        'status', v_status,
        'action_url', v_customer_url
      )
    );
    v_activity_logged := true;
  END IF;

  IF v_notify_customer AND v_customer_id IS NOT NULL THEN
    IF v_status IN ('ready_for_pickup', 'ready', 'confirmed', 'checked_in', 'boarded',
                    'quoted', 'awaiting_customer_approval', 'handed_to_rider', 'rejected', 'cancelled') THEN
      v_priority := 'high';
    END IF;

    v_notif_title := CASE
      WHEN v_is_dinein_served THEN 'Order Ready / Served (' || v_code || ')'
      ELSE v_label || ' ' || v_status_label || ' (' || v_code || ')'
    END;

    PERFORM public._dispatch_notification_v22a(
      p_user_id         => v_customer_id,
      p_title           => v_notif_title,
      p_message         => v_listing_title || ' updated your ' || lower(v_label) || ' (' || v_code || '): ' || v_status_label || '.',
      p_category        => 'orders_bookings',
      p_priority        => v_priority,
      p_role_scope      => 'visitor',
      p_action_url      => v_customer_url,
      p_metadata        => jsonb_build_object(
        'table', TG_TABLE_NAME,
        'entity_id', v_id,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field
      ),
      p_link_listing_id => v_listing_id
    );

    PERFORM public._log_user_activity_v22a(
      p_user_id      => v_customer_id,
      p_action_type  => TG_TABLE_NAME || '_' || v_status,
      p_entity_id    => v_id,
      p_entity_title => v_label || ' ' || v_code || ' · ' || v_status_label,
      p_metadata     => jsonb_build_object(
        'workspace', 'personal',
        'table', TG_TABLE_NAME,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field,
        'action_url', v_customer_url
      )
    );
    v_activity_logged := true;
  END IF;

  IF TG_OP = 'UPDATE'
     AND v_customer_id IS NOT NULL
     AND NOT v_activity_logged
     AND v_new_pay <> ''
     AND v_new_pay IS DISTINCT FROM v_old_pay THEN
    PERFORM public._log_user_activity_v22a(
      p_user_id      => v_customer_id,
      p_action_type  => TG_TABLE_NAME || '_payment_' || v_new_pay,
      p_entity_id    => v_id,
      p_entity_title => v_label || ' ' || v_code || ' · Payment ' || public._humanize_order_status_v38a(v_new_pay),
      p_metadata     => jsonb_build_object(
        'workspace', 'personal',
        'table', TG_TABLE_NAME,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field,
        'payment_status', v_new_pay,
        'previous_payment_status', NULLIF(v_old_pay, ''),
        'action_url', v_customer_url
      )
    );
    v_activity_logged := true;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. _v40q1_staffing_entitlements_for_listing (Real Estate agency staffing)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v40q1_staffing_entitlements_for_listing(
  p_owner_id uuid,
  p_listing_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ent jsonb;
  v_owner_ent jsonb;
  v_status text;
  v_has_fleet boolean;
  v_has_real_estate boolean;
BEGIN
  v_ent := public.get_effective_entitlements(p_owner_id, p_listing_id);

  IF COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_ent #>> '{features,staff_delegation}')::boolean, false) THEN
    RETURN v_ent;
  END IF;

  SELECT l.status INTO v_status FROM public.listings l WHERE l.id = p_listing_id;
  v_owner_ent := public.get_effective_entitlements(p_owner_id, NULL);

  v_has_fleet := COALESCE(v_owner_ent -> 'allowed_root_keys', '[]'::jsonb) ? 'vehicles'
    OR EXISTS (
      SELECT 1 FROM public.vehicle_listings vl
      WHERE vl.linked_listing_id = p_listing_id AND vl.owner_id = p_owner_id
    );

  v_has_real_estate := COALESCE(v_owner_ent -> 'allowed_root_keys', '[]'::jsonb) ? 'real_estate'
    OR EXISTS (
      SELECT 1 FROM public.listings pl
      WHERE pl.owner_id = p_owner_id
        AND public.is_real_estate_listing_row(pl.listing_vertical, pl.root_key, pl.category)
    );

  IF COALESCE(v_status, 'draft') IN ('draft', 'pending', 'pending_review', 'pending_payment', 'changes_requested')
     OR v_has_fleet
     OR v_has_real_estate THEN
    IF COALESCE((v_owner_ent #>> '{staffing,enabled}')::boolean, (v_owner_ent #>> '{features,staff_delegation}')::boolean, false) THEN
      RETURN v_owner_ent;
    END IF;
  END IF;

  RETURN v_ent;
END;
$function$;

REVOKE ALL ON FUNCTION public._v40q1_staffing_entitlements_for_listing(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40q1_staffing_entitlements_for_listing(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. is_real_estate_operator_for (Agency-level sibling visit_desk grant)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_real_estate_operator_for(p_listing_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_owner uuid;
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR public._v40s1_jwt_role() = 'service_role' THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL OR p_listing_id IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_super_admin() THEN
    RETURN true;
  END IF;

  SELECT l.owner_id INTO v_owner
  FROM public.listings l
  WHERE l.id = p_listing_id;

  IF v_owner IS NULL THEN
    RETURN false;
  END IF;

  IF v_owner = v_uid THEN
    RETURN true;
  END IF;

  IF public.staff_has_listing_grant(p_listing_id, NULL, 'property_visits', v_uid) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.listings al
    WHERE al.owner_id = v_owner
      AND public.staff_has_listing_grant(al.id, NULL, 'property_visits', v_uid)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.is_real_estate_operator_for(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_real_estate_operator_for(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. verify_site_visit_checkin_qr (Agency field staff + explicit replay refuse)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_site_visit_checkin_qr(p_visit_id uuid, p_token_or_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := public._v40s1_jwt_role() = 'service_role'
    OR current_setting('role', true) = 'service_role';
  v_v public.property_visit_requests%ROWTYPE;
  v_owner uuid;
  v_title text;
  v_token text := upper(trim(COALESCE(p_token_or_code, '')));
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to confirm site visits.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_v FROM public.property_visit_requests WHERE id = p_visit_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Visit request not found.');
  END IF;

  SELECT owner_id, title INTO v_owner, v_title FROM public.listings WHERE id = v_v.listing_id;
  IF NOT v_is_service
     AND NOT public.is_super_admin()
     AND v_owner IS DISTINCT FROM v_uid
     AND NOT public.is_real_estate_operator_for(v_v.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: only the listing''s agent or visit staff can confirm this visit.' USING ERRCODE = '42501';
  END IF;

  IF v_token = '' OR (v_token <> upper(v_v.request_code) AND v_token <> upper(v_v.id::text)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'code_mismatch', 'error', 'This QR belongs to a different visit.');
  END IF;

  IF v_v.status IN ('declined', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_active', 'status', v_v.status,
      'error', format('This visit was %s.', v_v.status));
  END IF;

  IF v_v.checked_in_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'replay', true,
      'code', 'already_checked_in',
      'error', 'Visit already checked in — replay refused.',
      'visit_id', v_v.id,
      'request_code', v_v.request_code,
      'requester_name', v_v.requester_name,
      'listing_title', v_title,
      'checked_in_at', v_v.checked_in_at,
      'status', v_v.status
    );
  END IF;

  UPDATE public.property_visit_requests
  SET checked_in_at = now(), checked_in_by = v_uid, status = 'completed', updated_at = now()
  WHERE id = v_v.id
  RETURNING * INTO v_v;

  PERFORM public._v40s1_audit('site_visit_qr_checkin', 'property_visit_requests', v_v.id::text, v_v.request_code,
    'Buyer arrived for site visit', jsonb_build_object('listing_id', v_v.listing_id));

  RETURN jsonb_build_object(
    'ok', true,
    'replay', false,
    'code', 'checked_in',
    'visit_id', v_v.id,
    'request_code', v_v.request_code,
    'requester_name', v_v.requester_name,
    'listing_title', v_title,
    'checked_in_at', v_v.checked_in_at,
    'status', v_v.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_site_visit_checkin_qr(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_site_visit_checkin_qr(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. trg_fn_v22a_enquiries_reviews_visits (Notify agency field staff on visit)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_v22a_enquiries_reviews_visits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_id text := v_new ->> 'id';
  v_listing_id uuid := NULLIF(v_new ->> 'listing_id', '')::uuid;
  v_listing_title text := 'Directory Listing';
  v_owner_id uuid;
  v_customer_id uuid;
  v_staff_id uuid;
  v_status text := COALESCE(v_new ->> 'status', '');
  v_old_status text := COALESCE(v_old ->> 'status', '');
  v_contact_revealed boolean := COALESCE((v_new ->> 'contact_revealed')::boolean, false);
  v_old_contact_revealed boolean := COALESCE((v_old ->> 'contact_revealed')::boolean, false);
  v_code text := COALESCE(NULLIF(v_new ->> 'request_code', ''), left(v_id, 8));
BEGIN
  IF v_listing_id IS NOT NULL THEN
    SELECT l.owner_id, COALESCE(l.title, 'Directory Listing')
      INTO v_owner_id, v_listing_title
      FROM public.listings l
     WHERE l.id = v_listing_id;
  END IF;

  IF TG_TABLE_NAME = 'enquiries' THEN
    v_customer_id := COALESCE(
      NULLIF(v_new ->> 'user_id', '')::uuid,
      NULLIF(v_new ->> 'sender_id', '')::uuid
    );

    IF TG_OP = 'INSERT' THEN
      PERFORM public._notify_listing_operators_v22a(
        p_listing_id => v_listing_id,
        p_title      => 'New Enquiry: ' || v_listing_title,
        p_message    => 'From ' || COALESCE(NULLIF(v_new ->> 'sender_name', ''), 'Visitor') || ': ' || left(COALESCE(v_new ->> 'message', ''), 180),
        p_category   => 'enquiries_reviews',
        p_priority   => 'normal',
        p_owner_url  => '/workspace?hat=owner',
        p_staff_url  => '/workspace?hat=staff',
        p_metadata   => jsonb_build_object('table', 'enquiries', 'entity_id', v_id)
      );

      IF v_owner_id IS NOT NULL THEN
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_owner_id,
          p_action_type  => 'enquiry_received',
          p_entity_id    => v_id,
          p_entity_title => 'Enquiry on ' || v_listing_title,
          p_metadata     => jsonb_build_object('workspace', 'owner', 'listing_id', v_listing_id)
        );
      END IF;

      IF v_customer_id IS NOT NULL THEN
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'enquiry_sent',
          p_entity_id    => v_id,
          p_entity_title => 'Enquiry sent to ' || v_listing_title,
          p_metadata     => jsonb_build_object('workspace', 'personal', 'listing_id', v_listing_id)
        );
      END IF;

    ELSIF TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status AND v_customer_id IS NOT NULL THEN
      PERFORM public._dispatch_notification_v22a(
        p_user_id         => v_customer_id,
        p_title           => 'Enquiry Updated: ' || v_listing_title,
        p_message         => 'Your enquiry for ' || v_listing_title || ' is now marked "' || replace(v_status, '_', ' ') || '".',
        p_category        => 'enquiries_reviews',
        p_priority        => 'normal',
        p_role_scope      => 'visitor',
        p_action_url      => '/activity?tab=enquiries',
        p_metadata        => jsonb_build_object('table', 'enquiries', 'entity_id', v_id, 'status', v_status),
        p_link_listing_id => v_listing_id
      );
    END IF;

  ELSIF TG_TABLE_NAME = 'reviews' THEN
    v_customer_id := NULLIF(v_new ->> 'user_id', '')::uuid;

    IF TG_OP = 'INSERT' THEN
      IF v_owner_id IS NOT NULL AND v_owner_id IS DISTINCT FROM v_customer_id THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id         => v_owner_id,
          p_title           => 'New Review on ' || v_listing_title,
          p_message         => COALESCE(NULLIF(v_new ->> 'user_name', ''), 'A customer') || ' left a ' || COALESCE(v_new ->> 'rating', '5') || '★ review.',
          p_category        => 'enquiries_reviews',
          p_priority        => 'normal',
          p_role_scope      => 'owner',
          p_action_url      => '/workspace?hat=owner',
          p_metadata        => jsonb_build_object('table', 'reviews', 'entity_id', v_id),
          p_link_listing_id => v_listing_id,
          p_type            => 'review'
        );
      END IF;
    ELSIF TG_OP = 'UPDATE'
      AND NULLIF(btrim(COALESCE(v_new ->> 'owner_reply', '')), '') IS NOT NULL
      AND NULLIF(btrim(COALESCE(v_old ->> 'owner_reply', '')), '') IS NULL
      AND v_customer_id IS NOT NULL
    THEN
      PERFORM public._dispatch_notification_v22a(
        p_user_id         => v_customer_id,
        p_title           => v_listing_title || ' replied to your review',
        p_message         => left(COALESCE(v_new ->> 'owner_reply', ''), 200),
        p_category        => 'enquiries_reviews',
        p_priority        => 'normal',
        p_role_scope      => 'visitor',
        p_action_url      => CASE WHEN v_listing_id IS NOT NULL THEN '/listing/' || v_listing_id::text ELSE '/activity' END,
        p_metadata        => jsonb_build_object('table', 'reviews', 'entity_id', v_id),
        p_link_listing_id => v_listing_id,
        p_type            => 'review'
      );
    END IF;

  ELSIF TG_TABLE_NAME = 'property_visit_requests' THEN
    v_customer_id := NULLIF(v_new ->> 'requester_id', '')::uuid;
    v_owner_id := COALESCE(NULLIF(v_new ->> 'owner_id', '')::uuid, v_owner_id);

    IF TG_OP = 'INSERT' THEN
      PERFORM public._notify_listing_operators_v22a(
        p_listing_id => v_listing_id,
        p_title      => 'New Site Visit Request (' || v_code || ')',
        p_message    => COALESCE(NULLIF(v_new ->> 'requester_name', ''), 'A buyer/tenant') || ' requested a property visit for ' || v_listing_title || ' on ' || COALESCE(v_new ->> 'preferred_date', 'upcoming slot') || '.',
        p_category   => 'enquiries_reviews',
        p_priority   => 'high',
        p_owner_url  => '/workspace/owner?tab=real_estate',
        p_staff_url  => '/workspace/staff?tab=real_estate',
        p_metadata   => jsonb_build_object('table', 'property_visit_requests', 'entity_id', v_id, 'code', v_code)
      );

      IF v_owner_id IS NOT NULL THEN
        FOR v_staff_id IN
          SELECT DISTINCT sd.staff_id
          FROM public.listings al
          JOIN public.staff_delegations sd ON sd.listing_id = al.id
          WHERE al.owner_id = v_owner_id
            AND al.id IS DISTINCT FROM v_listing_id
            AND sd.staff_id IS NOT NULL
            AND sd.status = 'active'
            AND sd.staff_id IS DISTINCT FROM v_owner_id
            AND sd.staff_id IS DISTINCT FROM v_customer_id
            AND NOT EXISTS (
              SELECT 1
              FROM public.staff_delegations d_cur
              WHERE d_cur.listing_id = v_listing_id
                AND d_cur.staff_id = sd.staff_id
                AND d_cur.status = 'active'
            )
            AND public.staff_has_listing_grant(al.id, NULL, 'property_visits', sd.staff_id)
        LOOP
          PERFORM public._dispatch_notification_v22a(
            p_user_id         => v_staff_id,
            p_title           => 'New Site Visit Request (' || v_code || ')',
            p_message         => COALESCE(NULLIF(v_new ->> 'requester_name', ''), 'A buyer/tenant') || ' requested a property visit for ' || v_listing_title || ' on ' || COALESCE(v_new ->> 'preferred_date', 'upcoming slot') || '.',
            p_category        => 'enquiries_reviews',
            p_priority        => 'high',
            p_role_scope      => 'staff',
            p_action_url      => '/workspace/staff?tab=real_estate',
            p_metadata        => jsonb_build_object('table', 'property_visit_requests', 'entity_id', v_id, 'code', v_code),
            p_link_listing_id => v_listing_id
          );
        END LOOP;
      END IF;

      IF v_customer_id IS NOT NULL THEN
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'property_visit_requested',
          p_entity_id    => v_id,
          p_entity_title => 'Site Visit Requested · ' || v_listing_title,
          p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'listing_id', v_listing_id)
        );
      END IF;

    ELSIF TG_OP = 'UPDATE'
      AND (v_status IS DISTINCT FROM v_old_status OR v_contact_revealed IS DISTINCT FROM v_old_contact_revealed)
      AND v_customer_id IS NOT NULL
    THEN
      PERFORM public._dispatch_notification_v22a(
        p_user_id         => v_customer_id,
        p_title           => CASE
          WHEN v_status = 'accepted' OR v_contact_revealed THEN 'Site Visit Approved — Owner Contact Unlocked!'
          ELSE 'Site Visit ' || initcap(replace(v_status, '_', ' ')) || ' (' || v_code || ')'
        END,
        p_message         => CASE
          WHEN v_status = 'accepted' OR v_contact_revealed THEN
            'Your site visit request (' || v_code || ') for ' || v_listing_title || ' was approved. Direct owner phone call is now unlocked.'
          ELSE
            'Your site visit request (' || v_code || ') for ' || v_listing_title || ' is now "' || replace(v_status, '_', ' ') || '".'
        END,
        p_category        => 'enquiries_reviews',
        p_priority        => CASE WHEN v_status = 'accepted' OR v_contact_revealed THEN 'high' ELSE 'normal' END,
        p_role_scope      => 'visitor',
        p_action_url      => CASE WHEN v_listing_id IS NOT NULL THEN '/listing/' || v_listing_id::text ELSE '/activity?tab=enquiries' END,
        p_metadata        => jsonb_build_object(
          'table', 'property_visit_requests',
          'entity_id', v_id,
          'code', v_code,
          'status', v_status,
          'contact_revealed', v_contact_revealed
        ),
        p_link_listing_id => v_listing_id
      );

      PERFORM public._log_user_activity_v22a(
        p_user_id      => v_customer_id,
        p_action_type  => 'property_visit_' || v_status,
        p_entity_id    => v_id,
        p_entity_title => 'Site Visit ' || initcap(replace(v_status, '_', ' ')) || ' · ' || v_listing_title,
        p_metadata     => jsonb_build_object(
          'workspace', 'personal',
          'code', v_code,
          'status', v_status,
          'contact_revealed', v_contact_revealed
        )
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
