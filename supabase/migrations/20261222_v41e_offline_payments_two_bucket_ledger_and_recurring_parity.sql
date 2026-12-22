-- ============================================================================
-- Sprint v41e: Lightweight Offline / External Payments, Two-Bucket Owner Ledger,
-- Recurring Series Parity (2D Study Desks) & Bulk Bus Schedule Generator
-- Idempotent & atomic. Zero extension functions touched.
-- ============================================================================
BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Standardized Offline / External Payment Tracking Columns
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_cname text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'resource_bookings',
    'bus_ticket_bookings',
    'vehicle_bookings',
    'event_tickets'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS offline_payment_method text', v_tbl);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS offline_amount_paid_inr numeric(10,2) NOT NULL DEFAULT 0', v_tbl);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS external_payment_ref text', v_tbl);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS payment_recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL', v_tbl);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS payment_recorded_at timestamptz', v_tbl);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS payment_notes text', v_tbl);

    v_cname := v_tbl || '_offline_method_chk_v41e';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = v_cname AND conrelid = ('public.' || v_tbl)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (offline_payment_method IS NULL OR offline_payment_method IN (''just_block'',''cash'',''direct_upi'',''bank_transfer'',''card'',''comp_free'',''external_paper'',''unpaid_due''))',
        v_tbl, v_cname
      );
    END IF;

    v_cname := v_tbl || '_offline_amt_chk_v41e';
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = v_cname AND conrelid = ('public.' || v_tbl)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (offline_amount_paid_inr >= 0)',
        v_tbl, v_cname
      );
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.event_tickets
  ADD COLUMN IF NOT EXISTS ticket_source text NOT NULL DEFAULT 'online';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'event_tickets_ticket_source_chk_v41e'
      AND conrelid = 'public.event_tickets'::regclass
  ) THEN
    ALTER TABLE public.event_tickets
      ADD CONSTRAINT event_tickets_ticket_source_chk_v41e
      CHECK (ticket_source IN ('online', 'counter_offline', 'external_paper', 'comp_free'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Extend payment_intents status & Mediator SELECT policy for event_ticket
-- ----------------------------------------------------------------------------
ALTER TABLE public.payment_intents
  DROP CONSTRAINT IF EXISTS payment_intents_status_check;

ALTER TABLE public.payment_intents
  ADD CONSTRAINT payment_intents_status_check
  CHECK (status = ANY (ARRAY[
    'awaiting_payment'::text,
    'pending_manual'::text,
    'succeeded'::text,
    'failed'::text,
    'rejected'::text,
    'refunded'::text,
    'cancelled'::text
  ]));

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
        'event_ticket'::text,
        'shop_order'::text,
        'shop_order_with_delivery'::text,
        'restaurant_order'::text,
        'restaurant_order_with_delivery'::text,
        'print_order'::text,
        'print_order_with_delivery'::text
      ])
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Helper: write 13-col audit_logs row for v41e
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v41e_write_audit(
  p_actor_id uuid,
  p_workspace text,
  p_action text,
  p_target_table text,
  p_target_id text,
  p_target_name text,
  p_details text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text;
  v_role text;
BEGIN
  SELECT coalesce(nullif(trim(full_name), ''), nullif(trim(name), ''), email, 'User'),
         coalesce(role, 'authenticated')
    INTO v_name, v_role
  FROM public.profiles
  WHERE id = p_actor_id;

  INSERT INTO public.audit_logs (
    actor_id, actor_name, actor_role, workspace, action,
    target_id, target_name, details, target_table, metadata
  ) VALUES (
    p_actor_id, coalesce(v_name, 'User'), coalesce(v_role, 'authenticated'),
    p_workspace, p_action, p_target_id, p_target_name, p_details, p_target_table,
    coalesce(p_metadata, '{}'::jsonb)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Owner-Only Escape Hatch: confirm_booking_paid_offline(...)
--    Strictly rejects delegated staff (42501).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_booking_paid_offline(
  p_domain text,
  p_record_id uuid,
  p_method text,
  p_amount_paid_inr numeric DEFAULT NULL,
  p_external_ref text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_domain text := lower(trim(coalesce(p_domain, '')));
  v_method text := lower(trim(coalesce(p_method, '')));
  v_ref text := nullif(trim(coalesce(p_external_ref, '')), '');
  v_notes text := nullif(trim(coalesce(p_notes, '')), '');
  v_is_admin boolean := false;
  v_owner_id uuid;
  v_hub_id uuid;
  v_code text;
  v_total numeric(10,2) := 0;
  v_paid numeric(10,2) := 0;
  v_intent_id uuid;
  v_rec_group uuid;
  v_rows_updated integer := 0;
  v_res public.resource_bookings%ROWTYPE;
  v_bus public.bus_ticket_bookings%ROWTYPE;
  v_veh public.vehicle_bookings%ROWTYPE;
  v_evt public.event_tickets%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_domain NOT IN ('resource_booking', 'bus_ticket', 'vehicle_booking', 'event_ticket') THEN
    RAISE EXCEPTION 'Unsupported domain "%".', p_domain USING ERRCODE = '22023';
  END IF;

  IF v_method NOT IN ('just_block','cash','direct_upi','bank_transfer','card','comp_free','external_paper','unpaid_due') THEN
    RAISE EXCEPTION 'Invalid offline payment method "%".', p_method USING ERRCODE = '22023';
  END IF;

  v_is_admin := public.is_super_admin() OR public.is_pnd_admin(v_uid);

  IF v_domain = 'resource_booking' THEN
    SELECT * INTO v_res FROM public.resource_bookings WHERE id = p_record_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Booking not found.' USING ERRCODE = 'P0002';
    END IF;
    SELECT l.owner_id, l.hub_id INTO v_owner_id, v_hub_id
    FROM public.listings l WHERE l.id = v_res.listing_id;

    IF NOT (v_owner_id = v_uid OR v_is_admin OR (v_hub_id IS NOT NULL AND public.is_hub_manager_for(v_hub_id))) THEN
      RAISE EXCEPTION 'Forbidden: Only the business owner (not delegated staff) can mark a booking paid offline.'
        USING ERRCODE = '42501';
    END IF;

    v_code := v_res.booking_code;
    v_intent_id := v_res.payment_intent_id;
    v_rec_group := v_res.recurrence_group_id;

    IF v_rec_group IS NOT NULL THEN
      SELECT coalesce(sum(total_amount_inr), 0) INTO v_total
      FROM public.resource_bookings
      WHERE recurrence_group_id = v_rec_group AND booking_status <> 'cancelled';
    ELSE
      v_total := coalesce(v_res.total_amount_inr, 0);
    END IF;

    v_paid := CASE
      WHEN v_method IN ('just_block', 'unpaid_due', 'comp_free') THEN 0
      WHEN p_amount_paid_inr IS NOT NULL THEN greatest(0, p_amount_paid_inr)
      ELSE v_total
    END;

    IF v_rec_group IS NOT NULL THEN
      UPDATE public.resource_bookings
      SET booking_status = CASE WHEN booking_status = 'pending_payment' THEN 'confirmed' ELSE booking_status END,
          payment_status = CASE
            WHEN v_method = 'comp_free' THEN 'not_applicable'
            WHEN v_method IN ('just_block', 'unpaid_due') THEN 'unpaid'
            ELSE 'paid_direct_confirmed'
          END,
          settlement_status = 'not_applicable',
          offline_payment_method = v_method,
          offline_amount_paid_inr = CASE WHEN id = v_res.id THEN v_paid ELSE offline_amount_paid_inr END,
          external_payment_ref = coalesce(v_ref, external_payment_ref),
          payment_recorded_by = v_uid,
          payment_recorded_at = now(),
          payment_notes = coalesce(v_notes, payment_notes),
          balance_due_inr = CASE
            WHEN v_method = 'comp_free' THEN 0
            WHEN id = v_res.id THEN greatest(0, total_amount_inr - v_paid)
            ELSE CASE WHEN v_paid >= v_total THEN 0 ELSE total_amount_inr END
          END,
          balance_at_venue_inr = CASE
            WHEN v_method = 'comp_free' THEN 0
            WHEN id = v_res.id THEN greatest(0, total_amount_inr - v_paid)
            ELSE CASE WHEN v_paid >= v_total THEN 0 ELSE total_amount_inr END
          END,
          updated_at = now()
      WHERE recurrence_group_id = v_rec_group AND booking_status <> 'cancelled';
      GET DIAGNOSTICS v_rows_updated = ROW_COUNT;
    ELSE
      UPDATE public.resource_bookings
      SET booking_status = CASE WHEN booking_status = 'pending_payment' THEN 'confirmed' ELSE booking_status END,
          payment_status = CASE
            WHEN v_method = 'comp_free' THEN 'not_applicable'
            WHEN v_method IN ('just_block', 'unpaid_due') THEN 'unpaid'
            ELSE 'paid_direct_confirmed'
          END,
          settlement_status = 'not_applicable',
          offline_payment_method = v_method,
          offline_amount_paid_inr = v_paid,
          external_payment_ref = coalesce(v_ref, external_payment_ref),
          payment_recorded_by = v_uid,
          payment_recorded_at = now(),
          payment_notes = coalesce(v_notes, payment_notes),
          balance_due_inr = CASE WHEN v_method = 'comp_free' THEN 0 ELSE greatest(0, v_total - v_paid) END,
          balance_at_venue_inr = CASE WHEN v_method = 'comp_free' THEN 0 ELSE greatest(0, v_total - v_paid) END,
          updated_at = now()
      WHERE id = v_res.id;
      v_rows_updated := 1;
    END IF;

  ELSIF v_domain = 'bus_ticket' THEN
    SELECT * INTO v_bus FROM public.bus_ticket_bookings WHERE id = p_record_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bus ticket not found.' USING ERRCODE = 'P0002';
    END IF;
    SELECT coalesce(l.owner_id, vl.owner_id), coalesce(v_bus.hub_id, l.hub_id, vl.origin_hub_id)
      INTO v_owner_id, v_hub_id
    FROM (SELECT 1) _
    LEFT JOIN public.listings l ON l.id = v_bus.listing_id
    LEFT JOIN public.vehicle_listings vl ON vl.id = v_bus.vehicle_listing_id;

    IF NOT (v_owner_id = v_uid OR v_is_admin OR (v_hub_id IS NOT NULL AND public.is_hub_manager_for(v_hub_id))) THEN
      RAISE EXCEPTION 'Forbidden: Only the operator owner (not delegated staff) can confirm a ticket paid offline.'
        USING ERRCODE = '42501';
    END IF;

    v_code := v_bus.booking_code;
    v_intent_id := v_bus.payment_intent_id;
    v_total := coalesce(v_bus.total_fare_inr, 0);
    v_paid := CASE
      WHEN v_method IN ('just_block', 'unpaid_due', 'comp_free') THEN 0
      WHEN p_amount_paid_inr IS NOT NULL THEN greatest(0, p_amount_paid_inr)
      ELSE v_total
    END;

    UPDATE public.bus_ticket_bookings
    SET status = CASE WHEN status = 'pending_payment' THEN 'confirmed' ELSE status END,
        offline_payment_method = v_method,
        offline_amount_paid_inr = v_paid,
        external_payment_ref = coalesce(v_ref, external_payment_ref),
        payment_recorded_by = v_uid,
        payment_recorded_at = now(),
        payment_notes = coalesce(v_notes, payment_notes),
        updated_at = now()
    WHERE id = v_bus.id;
    v_rows_updated := 1;

  ELSIF v_domain = 'vehicle_booking' THEN
    SELECT * INTO v_veh FROM public.vehicle_bookings WHERE id = p_record_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Vehicle booking not found.' USING ERRCODE = 'P0002';
    END IF;
    SELECT vl.owner_id, coalesce(v_veh.hub_id, vl.origin_hub_id)
      INTO v_owner_id, v_hub_id
    FROM public.vehicle_listings vl WHERE vl.id = v_veh.vehicle_listing_id;

    IF NOT (v_owner_id = v_uid OR v_is_admin OR (v_hub_id IS NOT NULL AND public.is_hub_manager_for(v_hub_id))) THEN
      RAISE EXCEPTION 'Forbidden: Only the vehicle owner (not delegated staff) can confirm a booking paid offline.'
        USING ERRCODE = '42501';
    END IF;

    v_code := v_veh.booking_code;
    v_intent_id := v_veh.payment_intent_id;
    v_total := coalesce(v_veh.total_fare_inr, 0);
    v_paid := CASE
      WHEN v_method IN ('just_block', 'unpaid_due', 'comp_free') THEN 0
      WHEN p_amount_paid_inr IS NOT NULL THEN greatest(0, p_amount_paid_inr)
      ELSE v_total
    END;

    UPDATE public.vehicle_bookings
    SET status = CASE WHEN status IN ('soft_hold', 'pending_payment_confirm') THEN 'confirmed' ELSE status END,
        hold_expires_at = NULL,
        escrow_status = CASE WHEN v_method = 'comp_free' THEN 'not_applicable' ELSE 'paid_offline' END,
        balance_due_inr = CASE WHEN v_method = 'comp_free' THEN 0 ELSE greatest(0, v_total - v_paid) END,
        offline_payment_method = v_method,
        offline_amount_paid_inr = v_paid,
        external_payment_ref = coalesce(v_ref, external_payment_ref),
        payment_recorded_by = v_uid,
        payment_recorded_at = now(),
        payment_notes = coalesce(v_notes, payment_notes),
        updated_at = now()
    WHERE id = v_veh.id;
    v_rows_updated := 1;

  ELSIF v_domain = 'event_ticket' THEN
    SELECT * INTO v_evt FROM public.event_tickets WHERE id = p_record_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Event ticket not found.' USING ERRCODE = 'P0002';
    END IF;
    SELECT b.author_id, coalesce(v_evt.hub_id, b.hub_id)
      INTO v_owner_id, v_hub_id
    FROM public.bulletins b WHERE b.id = v_evt.event_id;

    IF NOT (v_owner_id = v_uid OR v_is_admin OR (v_hub_id IS NOT NULL AND public.is_hub_manager_for(v_hub_id))) THEN
      RAISE EXCEPTION 'Forbidden: Only the event organizer (not delegated volunteers) can confirm a ticket paid offline.'
        USING ERRCODE = '42501';
    END IF;

    v_code := v_evt.ticket_code;
    v_intent_id := v_evt.payment_intent_id;
    v_total := coalesce(v_evt.total_amount_inr, 0);
    v_paid := CASE
      WHEN v_method IN ('just_block', 'unpaid_due', 'comp_free') THEN 0
      WHEN p_amount_paid_inr IS NOT NULL THEN greatest(0, p_amount_paid_inr)
      ELSE v_total
    END;

    UPDATE public.event_tickets
    SET status = CASE WHEN status = 'pending_payment' THEN 'confirmed' ELSE status END,
        offline_payment_method = v_method,
        offline_amount_paid_inr = v_paid,
        external_payment_ref = coalesce(v_ref, external_payment_ref),
        payment_recorded_by = v_uid,
        payment_recorded_at = now(),
        payment_notes = coalesce(v_notes, payment_notes),
        updated_at = now()
    WHERE id = v_evt.id;
    v_rows_updated := 1;
  END IF;

  -- Cancel any linked unpaid/pending payment_intent so Mediator never sees stale proofs
  IF v_intent_id IS NOT NULL THEN
    UPDATE public.payment_intents
    SET status = 'cancelled',
        refund_notes = coalesce(refund_notes || ' | ', '') || 'paid_offline_to_owner (' || v_method || ')',
        updated_at = now()
    WHERE id = v_intent_id
      AND status IN ('awaiting_payment', 'pending_manual');
  END IF;

  PERFORM public._v41e_write_audit(
    v_uid,
    CASE WHEN v_domain = 'event_ticket' THEN 'advertiser' ELSE 'owner' END,
    'confirm_booking_paid_offline',
    v_domain,
    p_record_id::text,
    v_code,
    format('Marked %s (%s) paid offline via %s (₹%s).', v_code, v_domain, v_method, v_paid),
    jsonb_build_object(
      'domain', v_domain,
      'method', v_method,
      'amount_paid_inr', v_paid,
      'external_ref', v_ref,
      'rows_updated', v_rows_updated,
      'recurrence_group_id', v_rec_group
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'domain', v_domain,
    'record_id', p_record_id,
    'code', v_code,
    'method', v_method,
    'amount_paid_inr', v_paid,
    'rows_updated', v_rows_updated,
    'settlement_status', 'not_applicable'
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Counter / Offline Event Ticket Logger: log_offline_event_tickets(...)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_offline_event_tickets(
  p_event_id uuid,
  p_tier_id uuid,
  p_qty integer,
  p_method text DEFAULT 'cash',
  p_amount_paid_inr numeric DEFAULT NULL,
  p_external_ref text DEFAULT NULL,
  p_attendee_name text DEFAULT 'Counter Guest',
  p_attendee_phone text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_method text := lower(trim(coalesce(p_method, 'cash')));
  v_qty integer := greatest(1, least(20, coalesce(p_qty, 1)));
  v_ev public.bulletins%ROWTYPE;
  v_tier public.event_ticket_tiers%ROWTYPE;
  v_allowed boolean := false;
  v_total numeric(10,2);
  v_paid numeric(10,2);
  v_code text;
  v_otp text;
  v_ticket_id uuid;
  v_remaining integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_method NOT IN ('just_block','cash','direct_upi','bank_transfer','card','comp_free','external_paper','unpaid_due') THEN
    RAISE EXCEPTION 'Invalid payment method "%".', p_method USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ev FROM public.bulletins WHERE id = p_event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found.' USING ERRCODE = 'P0002';
  END IF;

  v_allowed := (
    v_ev.author_id = v_uid
    OR public.is_super_admin()
    OR (v_ev.hub_id IS NOT NULL AND public.is_hub_manager_for(v_ev.hub_id))
    OR EXISTS (
      SELECT 1 FROM public.staff_delegations sd
      WHERE sd.event_id = v_ev.id
        AND sd.staff_id = v_uid
        AND sd.status = 'active'
    )
  );
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: Only the event organizer or authorized event staff can log offline tickets.'
      USING ERRCODE = '42501';
  END IF;

  -- Lock tier row to prevent concurrent oversell
  SELECT * INTO v_tier
  FROM public.event_ticket_tiers
  WHERE id = p_tier_id AND event_id = p_event_id
  FOR UPDATE;

  IF NOT FOUND OR NOT coalesce(v_tier.is_active, false) THEN
    RAISE EXCEPTION 'Ticket tier unavailable.' USING ERRCODE = 'P0002';
  END IF;

  IF (coalesce(v_tier.sold_count, 0) + v_qty) > v_tier.capacity THEN
    RAISE EXCEPTION 'Tier "%" has only % ticket(s) remaining (requested %).',
      v_tier.name, greatest(0, v_tier.capacity - coalesce(v_tier.sold_count, 0)), v_qty
      USING ERRCODE = 'P0001';
  END IF;

  v_total := round((coalesce(v_tier.price_inr, 0) * v_qty)::numeric, 2);
  v_paid := CASE
    WHEN v_method IN ('just_block', 'unpaid_due', 'comp_free') THEN 0
    WHEN p_amount_paid_inr IS NOT NULL THEN greatest(0, p_amount_paid_inr)
    ELSE v_total
  END;

  v_code := 'EVT-' || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 7));
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  INSERT INTO public.event_tickets (
    ticket_code, event_id, tier_id, buyer_id, hub_id,
    attendee_name, attendee_phone, qty, unit_price_inr, total_amount_inr,
    convenience_fee_inr, checkin_otp_hash, status, ticket_source,
    offline_payment_method, offline_amount_paid_inr, external_payment_ref,
    payment_recorded_by, payment_recorded_at, payment_notes
  ) VALUES (
    v_code, v_ev.id, v_tier.id, v_uid, v_ev.hub_id,
    coalesce(nullif(trim(p_attendee_name), ''), 'Counter Guest'),
    nullif(trim(coalesce(p_attendee_phone, '')), ''),
    v_qty, coalesce(v_tier.price_inr, 0), v_total,
    0, encode(extensions.digest(v_otp, 'sha256'), 'hex'),
    'confirmed',
    CASE
      WHEN v_method = 'comp_free' THEN 'comp_free'
      WHEN v_method = 'external_paper' THEN 'external_paper'
      ELSE 'counter_offline'
    END,
    v_method, v_paid, nullif(trim(coalesce(p_external_ref, '')), ''),
    v_uid, now(), nullif(trim(coalesce(p_notes, '')), '')
  )
  RETURNING id INTO v_ticket_id;

  INSERT INTO public.event_ticket_otps (ticket_id, buyer_id, otp_display)
  VALUES (v_ticket_id, v_uid, v_otp);

  UPDATE public.event_ticket_tiers
  SET sold_count = coalesce(sold_count, 0) + v_qty
  WHERE id = v_tier.id;

  v_remaining := greatest(0, v_tier.capacity - (coalesce(v_tier.sold_count, 0) + v_qty));

  PERFORM public._v41e_write_audit(
    v_uid, 'advertiser', 'log_offline_event_tickets', 'event_tickets',
    v_ticket_id::text, v_code,
    format('Logged %s × %s offline ticket(s) via %s (₹%s).', v_qty, v_tier.name, v_method, v_paid),
    jsonb_build_object('event_id', v_ev.id, 'tier_id', v_tier.id, 'qty', v_qty, 'method', v_method, 'amount_paid_inr', v_paid)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'ticket_id', v_ticket_id,
    'ticket_code', v_code,
    'otp_display', v_otp,
    'tier_name', v_tier.name,
    'qty', v_qty,
    'total_amount_inr', v_total,
    'offline_amount_paid_inr', v_paid,
    'remaining_capacity', v_remaining
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Bulk Recurring Bus Schedule Generator (idempotent, max 60 days)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_recurring_bus_schedules(
  p_route_id uuid,
  p_start_date date,
  p_end_date date,
  p_weekdays integer[],
  p_departure_time time,
  p_fare_inr numeric DEFAULT NULL,
  p_include_return_leg boolean DEFAULT false,
  p_return_departure_time time DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_route public.bus_routes%ROWTYPE;
  v_ret_route public.bus_routes%ROWTYPE;
  v_d date;
  v_wd integer[];
  v_fare numeric(10,2);
  v_ret_fare numeric(10,2);
  v_created integer := 0;
  v_skipped integer := 0;
  v_ret_created integer := 0;
  v_ret_skipped integer := 0;
  v_has_return boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_route_id IS NULL OR p_start_date IS NULL OR p_end_date IS NULL OR p_departure_time IS NULL THEN
    RAISE EXCEPTION 'Route, start date, end date, and departure time are required.' USING ERRCODE = '22023';
  END IF;

  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date.' USING ERRCODE = '22023';
  END IF;

  IF (p_end_date - p_start_date) > 60 THEN
    RAISE EXCEPTION 'Bulk schedule generation is capped at 60 days per run.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_route.vehicle_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to schedule departures for this route.'
      USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(array_agg(DISTINCT w ORDER BY w), ARRAY[0,1,2,3,4,5,6])
    INTO v_wd
  FROM unnest(coalesce(p_weekdays, ARRAY[0,1,2,3,4,5,6])) AS w
  WHERE w BETWEEN 0 AND 6;

  v_fare := coalesce(p_fare_inr, v_route.base_fare_inr, 0);

  IF coalesce(p_include_return_leg, false) AND v_route.return_route_id IS NOT NULL THEN
    SELECT * INTO v_ret_route FROM public.bus_routes WHERE id = v_route.return_route_id;
    IF FOUND THEN
      v_has_return := true;
      v_ret_fare := coalesce(p_fare_inr, v_ret_route.base_fare_inr, v_fare);
    END IF;
  END IF;

  FOR v_d IN SELECT generate_series(p_start_date, p_end_date, interval '1 day')::date LOOP
    IF extract(dow FROM v_d)::integer = ANY (v_wd) THEN
      IF EXISTS (
        SELECT 1 FROM public.bus_schedules bs
        WHERE bs.route_id = v_route.id
          AND bs.travel_date = v_d
          AND bs.departure_time = p_departure_time
      ) THEN
        v_skipped := v_skipped + 1;
      ELSE
        INSERT INTO public.bus_schedules (
          route_id, listing_id, vehicle_listing_id, hub_id,
          travel_date, departure_time, fare_inr, total_seats,
          seat_pricing_mode, seat_matrix_snapshot, status
        ) VALUES (
          v_route.id, v_route.listing_id, v_route.vehicle_listing_id, v_route.hub_id,
          v_d, p_departure_time, v_fare, greatest(1, coalesce(v_route.total_seats, 12)),
          coalesce(v_route.seat_pricing_mode, 'per_seat'),
          coalesce(v_route.seat_matrix_json, '[]'::jsonb),
          'scheduled'
        );
        v_created := v_created + 1;
      END IF;

      IF v_has_return THEN
        IF EXISTS (
          SELECT 1 FROM public.bus_schedules bs
          WHERE bs.route_id = v_ret_route.id
            AND bs.travel_date = v_d
            AND bs.departure_time = coalesce(p_return_departure_time, p_departure_time)
        ) THEN
          v_ret_skipped := v_ret_skipped + 1;
        ELSE
          INSERT INTO public.bus_schedules (
            route_id, listing_id, vehicle_listing_id, hub_id,
            travel_date, departure_time, fare_inr, total_seats,
            seat_pricing_mode, seat_matrix_snapshot, status
          ) VALUES (
            v_ret_route.id, v_ret_route.listing_id, v_ret_route.vehicle_listing_id, v_ret_route.hub_id,
            v_d, coalesce(p_return_departure_time, p_departure_time), v_ret_fare,
            greatest(1, coalesce(v_ret_route.total_seats, 12)),
            coalesce(v_ret_route.seat_pricing_mode, 'per_seat'),
            coalesce(v_ret_route.seat_matrix_json, '[]'::jsonb),
            'scheduled'
          );
          v_ret_created := v_ret_created + 1;
        END IF;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'route_id', v_route.id,
    'created_count', v_created,
    'skipped_existing_count', v_skipped,
    'return_created_count', v_ret_created,
    'return_skipped_existing_count', v_ret_skipped,
    'total_created', v_created + v_ret_created,
    'total_skipped', v_skipped + v_ret_skipped
  );
END;
$$;

COMMIT;
