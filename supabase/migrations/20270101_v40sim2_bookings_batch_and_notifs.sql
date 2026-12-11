-- v40-SIM2: batched /bookings entitlements, booking-desk notifications and venue/table check-in
--  1. get_active_booking_entitlements_batch(uuid[]) replaces the per-listing RPC fan-out on /bookings
--  2. owner vehicle-booking alerts deep-link to /workspace/owner?tab=vehicles
--  3. booking_checkin staff are alerted on new / confirmed vehicle bookings and confirmed venue bookings
--  4. restaurant table reservations notify operators + customer (there was no trigger at all)
--  5. table reservation QR check-in (replay refused)
--  6. venue / hotel QR check-in stops at "balance_due" until the desk confirms collection
--  7. weekly off-days & blackout dates for bookable spaces (server enforced)
-- Idempotent. Only touches functions this project owns.

BEGIN;

-- ─── 1. Batched booking entitlement ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_active_booking_entitlements_batch(p_listing_ids uuid[])
RETURNS TABLE (listing_id uuid, entitled boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT l.id,
         public.has_active_booking_entitlement(
           l.id,
           CASE WHEN l.listing_vertical = 'hotel_stay' THEN 'hotel_stay' ELSE 'booking_venue' END
         )
  FROM public.listings l
  WHERE l.id = ANY (COALESCE(p_listing_ids[1:500], '{}'::uuid[]));
$$;

REVOKE ALL ON FUNCTION public.get_active_booking_entitlements_batch(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_booking_entitlements_batch(uuid[]) TO anon, authenticated, service_role;

-- ─── 2. Owner vehicle alerts link to the fleet desk ──────────────────────────
CREATE OR REPLACE FUNCTION public.trg_fn_v22a_logistics_and_escrow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_id text := v_new ->> 'id';
  v_customer_id uuid := NULLIF(v_new ->> 'customer_id', '')::uuid;
  v_driver_id uuid := NULLIF(v_new ->> 'driver_id', '')::uuid;
  v_old_driver_id uuid := NULLIF(v_old ->> 'driver_id', '')::uuid;
  v_status text := COALESCE(v_new ->> 'status', '');
  v_old_status text := COALESCE(v_old ->> 'status', '');
  v_code text := COALESCE(
    NULLIF(v_new ->> 'order_code', ''),
    NULLIF(v_new ->> 'booking_code', ''),
    left(v_id, 8)
  );
  -- v38f L-01: vehicle_bookings uses vehicle_listing_id (vehicle_id kept as legacy fallback)
  v_vehicle_id uuid := COALESCE(
    NULLIF(v_new ->> 'vehicle_listing_id', ''),
    NULLIF(v_new ->> 'vehicle_id', '')
  )::uuid;
  v_vehicle_owner_id uuid;
  v_vehicle_title text := 'Scheduled Vehicle';
  v_priority text := 'normal';
  v_driver_profile_id uuid;
  -- v38f L-01: vehicle escrow column
  v_escrow text := COALESCE(v_new ->> 'escrow_status', '');
  v_old_escrow text := COALESCE(v_old ->> 'escrow_status', '');
BEGIN
  IF TG_TABLE_NAME = 'delivery_orders' THEN
    IF TG_OP = 'INSERT' AND v_customer_id IS NOT NULL THEN
      PERFORM public._log_user_activity_v22a(
        p_user_id      => v_customer_id,
        p_action_type  => 'delivery_order_created',
        p_entity_id    => v_id,
        p_entity_title => 'Pick N Drop ' || v_code,
        p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status, 'action_url', '/activity?tab=pick_n_drop')
      );
    END IF;

    -- Driver newly assigned (v37d-part2: delivery_orders.driver_id is drivers.id -> resolve profile_id)
    IF v_driver_id IS NOT NULL AND v_driver_id IS DISTINCT FROM v_old_driver_id THEN
      SELECT d.profile_id INTO v_driver_profile_id FROM public.drivers d WHERE d.id = v_driver_id;
      PERFORM public._dispatch_notification_v22a(
        p_user_id    => COALESCE(v_driver_profile_id, v_driver_id),
        p_title      => 'Trip Assigned (' || v_code || ')',
        p_message    => 'Pick N Drop trip ' || v_code || ' is assigned to you. Verify pickup & dropoff via handover OTP.',
        p_category   => 'logistics_escrow',
        p_priority   => 'urgent',
        p_role_scope => 'driver',
        p_action_url => '/workspace?hat=driver',
        p_metadata   => jsonb_build_object('table', 'delivery_orders', 'entity_id', v_id, 'code', v_code, 'status', v_status)
      );
    END IF;

    IF TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status THEN
      IF v_status IN ('driver_assigned', 'picked_up', 'delivered_pending_confirm', 'disputed', 'return_in_transit') THEN
        v_priority := 'urgent';
      ELSIF v_status IN ('payment_confirmed', 'in_transit', 'completed') THEN
        v_priority := 'high';
      END IF;

      IF v_customer_id IS NOT NULL THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id    => v_customer_id,
          p_title      => 'Pick N Drop ' || initcap(replace(v_status, '_', ' ')) || ' (' || v_code || ')',
          p_message    => 'Delivery ' || v_code || ' status updated to "' || replace(v_status, '_', ' ') || '".',
          p_category   => 'logistics_escrow',
          p_priority   => v_priority,
          p_role_scope => 'visitor',
          p_action_url => '/activity?tab=pick_n_drop',
          p_metadata   => jsonb_build_object('table', 'delivery_orders', 'entity_id', v_id, 'code', v_code, 'status', v_status)
        );

        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'delivery_' || v_status,
          p_entity_id    => v_id,
          p_entity_title => 'Pick N Drop ' || v_code || ' · ' || initcap(replace(v_status, '_', ' ')),
          p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status, 'action_url', '/activity?tab=pick_n_drop')
        );
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'vehicle_bookings' THEN
    IF v_vehicle_id IS NOT NULL AND to_regclass('public.vehicle_listings') IS NOT NULL THEN
      SELECT vl.owner_id, COALESCE(vl.title, 'Scheduled Vehicle')
        INTO v_vehicle_owner_id, v_vehicle_title
        FROM public.vehicle_listings vl
       WHERE vl.id = v_vehicle_id;
      v_vehicle_title := COALESCE(v_vehicle_title, 'Scheduled Vehicle');
    END IF;

    IF TG_OP = 'INSERT' THEN
      IF v_vehicle_owner_id IS NOT NULL THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id    => v_vehicle_owner_id,
          p_title      => 'New Vehicle Booking (' || v_code || ')',
          p_message    => 'New seat/charter booking (' || v_code || ') received for ' || v_vehicle_title || '.',
          p_category   => 'logistics_escrow',
          p_priority   => 'high',
          p_role_scope => 'owner',
          p_action_url => '/workspace/owner?tab=vehicles',
          p_metadata   => jsonb_build_object('table', 'vehicle_bookings', 'entity_id', v_id, 'code', v_code)
        );
      END IF;

      IF v_customer_id IS NOT NULL THEN
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'vehicle_booking_created',
          p_entity_id    => v_id,
          p_entity_title => 'Vehicle Booking ' || v_code || ' · ' || v_vehicle_title,
          p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status, 'action_url', '/activity?tab=vehicles')
        );
      END IF;

    ELSIF TG_OP = 'UPDATE' AND v_customer_id IS NOT NULL THEN
      IF v_status IS DISTINCT FROM v_old_status THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id    => v_customer_id,
          p_title      => 'Vehicle Booking ' || initcap(replace(v_status, '_', ' ')) || ' (' || v_code || ')',
          p_message    => v_vehicle_title || ' booking (' || v_code || ') is now "' || replace(v_status, '_', ' ') || '".',
          p_category   => 'logistics_escrow',
          p_priority   => CASE WHEN v_status IN ('confirmed', 'in_progress') THEN 'urgent' ELSE 'normal' END,
          p_role_scope => 'visitor',
          p_action_url => '/activity?tab=vehicles',
          p_metadata   => jsonb_build_object('table', 'vehicle_bookings', 'entity_id', v_id, 'code', v_code, 'status', v_status)
        );

        -- v38f L-01: status transitions were notified but never written to activity_logs
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'vehicle_booking_' || v_status,
          p_entity_id    => v_id,
          p_entity_title => 'Vehicle Booking ' || v_code || ' · ' || initcap(replace(v_status, '_', ' ')),
          p_metadata     => jsonb_build_object(
            'workspace', 'personal', 'table', 'vehicle_bookings', 'code', v_code,
            'status', v_status, 'escrow_status', NULLIF(v_escrow, ''), 'action_url', '/activity?tab=vehicles'
          )
        );
      ELSIF v_escrow <> '' AND v_escrow IS DISTINCT FROM v_old_escrow THEN
        -- v38f L-01: escrow-only transitions (verified / released / refunded)
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'vehicle_booking_escrow_' || v_escrow,
          p_entity_id    => v_id,
          p_entity_title => 'Vehicle Booking ' || v_code || ' · Payment ' || initcap(replace(v_escrow, '_', ' ')),
          p_metadata     => jsonb_build_object(
            'workspace', 'personal', 'table', 'vehicle_bookings', 'code', v_code,
            'status', v_status, 'escrow_status', v_escrow,
            'previous_escrow_status', NULLIF(v_old_escrow, ''), 'action_url', '/activity?tab=vehicles'
          )
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ─── 3. Booking-desk staff alerts ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._v40sim2_notify_booking_desk_staff(
  p_listing_id uuid,
  p_title text,
  p_message text,
  p_action_url text,
  p_metadata jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_staff record;
BEGIN
  IF p_listing_id IS NULL THEN
    RETURN;
  END IF;

  FOR v_staff IN
    SELECT DISTINCT sd.staff_id
    FROM public.staff_delegations sd
    JOIN public.listings l ON l.id = p_listing_id
    WHERE sd.staff_id IS NOT NULL
      AND sd.staff_id IS DISTINCT FROM l.owner_id
      AND public.staff_has_listing_grant(p_listing_id, NULL, 'booking_checkin', sd.staff_id)
  LOOP
    PERFORM public._dispatch_notification_v22a(
      p_user_id         => v_staff.staff_id,
      p_title           => p_title,
      p_message         => p_message,
      p_category        => 'orders_bookings',
      p_priority        => 'high',
      p_role_scope      => 'staff',
      p_action_url      => p_action_url,
      p_metadata        => p_metadata,
      p_link_listing_id => p_listing_id
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public._v40sim2_notify_booking_desk_staff(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_v40sim2_booking_desk_alerts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_status text := COALESCE(v_new ->> 'booking_status', v_new ->> 'status', '');
  v_old_status text := CASE WHEN TG_OP = 'UPDATE'
    THEN COALESCE(to_jsonb(OLD) ->> 'booking_status', to_jsonb(OLD) ->> 'status', '') ELSE '' END;
  v_confirmed boolean;
  v_listing_id uuid;
  v_title text;
  v_url text;
BEGIN
  v_confirmed := TG_OP = 'UPDATE' AND v_status = 'confirmed' AND v_old_status IS DISTINCT FROM v_status;

  IF TG_TABLE_NAME = 'vehicle_bookings' THEN
    IF TG_OP = 'UPDATE' AND NOT v_confirmed THEN
      RETURN NEW;
    END IF;
    SELECT vl.linked_listing_id, vl.title INTO v_listing_id, v_title
    FROM public.vehicle_listings vl WHERE vl.id = (v_new ->> 'vehicle_listing_id')::uuid;
    v_url := '/workspace/staff?tab=vehicles';
  ELSE
    -- New venue / stay bookings already reach staff via _notify_listing_operators_v22a.
    IF NOT v_confirmed THEN
      RETURN NEW;
    END IF;
    v_listing_id := (v_new ->> 'listing_id')::uuid;
    SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_listing_id;
    v_url := '/workspace/staff?tab=bookings';
  END IF;

  PERFORM public._v40sim2_notify_booking_desk_staff(
    v_listing_id,
    CASE WHEN v_confirmed THEN 'Booking Confirmed (' ELSE 'New Booking (' END || (v_new ->> 'booking_code') || ')',
    COALESCE(v_title, 'Your desk') || ': booking ' || (v_new ->> 'booking_code')
      || CASE WHEN v_confirmed THEN ' is confirmed. Check the guest in on arrival.' ELSE ' just arrived.' END,
    v_url,
    jsonb_build_object('table', TG_TABLE_NAME, 'entity_id', v_new ->> 'id', 'code', v_new ->> 'booking_code', 'status', v_status)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_v40sim2_desk_alerts_vehicle ON public.vehicle_bookings;
CREATE TRIGGER trg_v40sim2_desk_alerts_vehicle
  AFTER INSERT OR UPDATE OF status ON public.vehicle_bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v40sim2_booking_desk_alerts();

DROP TRIGGER IF EXISTS trg_v40sim2_desk_alerts_resource ON public.resource_bookings;
CREATE TRIGGER trg_v40sim2_desk_alerts_resource
  AFTER UPDATE OF booking_status ON public.resource_bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v40sim2_booking_desk_alerts();

-- ─── 4. Table reservation notifications ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.trg_fn_v40sim2_table_reservations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_title text;
  v_when text := to_char(NEW.reserved_for AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH12:MI AM');
  v_status_label text;
  v_meta jsonb := jsonb_build_object('table', 'restaurant_table_reservations', 'entity_id', NEW.id::text,
    'code', NEW.reservation_code, 'status', NEW.status);
BEGIN
  SELECT COALESCE(l.title, 'Restaurant') INTO v_title FROM public.listings l WHERE l.id = NEW.listing_id;

  IF TG_OP = 'INSERT' THEN
    PERFORM public._notify_listing_operators_v22a(
      p_listing_id => NEW.listing_id,
      p_title      => 'New Table Request (' || NEW.reservation_code || ')',
      p_message    => NEW.guest_name || ' asked for a table for ' || NEW.party_size || ' on ' || v_when || '. Accept or decline it.',
      p_category   => 'orders_bookings',
      p_priority   => 'high',
      p_owner_url  => '/workspace/owner?tab=shop_kitchen',
      p_staff_url  => '/workspace/staff?tab=shop_kitchen',
      p_metadata   => v_meta
    );
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.customer_id IS NOT NULL THEN
    v_status_label := initcap(NEW.status);
    PERFORM public._dispatch_notification_v22a(
      p_user_id         => NEW.customer_id,
      p_title           => 'Table Reservation ' || v_status_label || ' (' || NEW.reservation_code || ')',
      p_message         => v_title || ' · table for ' || NEW.party_size || ' on ' || v_when || ' is now ' || lower(v_status_label) || '.',
      p_category        => 'orders_bookings',
      p_priority        => CASE WHEN NEW.status IN ('confirmed', 'declined', 'cancelled') THEN 'high' ELSE 'normal' END,
      p_role_scope      => 'visitor',
      p_action_url      => '/activity?tab=commerce',
      p_metadata        => v_meta,
      p_link_listing_id => NEW.listing_id
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_v40sim2_notify_table_reservations ON public.restaurant_table_reservations;
CREATE TRIGGER trg_v40sim2_notify_table_reservations
  AFTER INSERT OR UPDATE OF status ON public.restaurant_table_reservations
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v40sim2_table_reservations();

-- ─── 5. Table reservation QR check-in ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.verify_table_reservation_qr(p_reservation_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := public._v40s1_jwt_role() = 'service_role';
  v_r public.restaurant_table_reservations%ROWTYPE;
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to seat guests.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_r FROM public.restaurant_table_reservations
  WHERE upper(reservation_code) = upper(trim(COALESCE(p_reservation_code, '')))
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'No table reservation matches this QR.');
  END IF;

  IF NOT v_is_service
     AND NOT public.is_commerce_operator_for(v_r.listing_id)
     AND NOT public.is_booking_operator_for(v_r.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: only this restaurant''s owner or staff can seat guests.' USING ERRCODE = '42501';
  END IF;

  IF v_r.status IN ('seated', 'completed') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_checked_in', 'error', 'Already checked in',
      'guest_name', v_r.guest_name, 'party_size', v_r.party_size);
  END IF;

  IF v_r.status <> 'confirmed' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_admissible',
      'error', CASE WHEN v_r.status = 'requested' THEN 'Accept this reservation before seating the guest.'
                    ELSE format('This reservation is %s.', v_r.status) END);
  END IF;

  UPDATE public.restaurant_table_reservations SET status = 'seated', updated_at = now() WHERE id = v_r.id;

  PERFORM public._v40s1_audit('table_qr_checkin', 'restaurant_table_reservations', v_r.id::text, v_r.reservation_code,
    'Guest seated by QR', jsonb_build_object('party_size', v_r.party_size));

  RETURN jsonb_build_object('ok', true, 'reservation_code', v_r.reservation_code,
    'guest_name', v_r.guest_name, 'party_size', v_r.party_size, 'reserved_for', v_r.reserved_for);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_table_reservation_qr(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_table_reservation_qr(text) TO authenticated, service_role;

-- ─── 6. Venue / hotel check-in: collect the balance before admitting ─────────
CREATE OR REPLACE FUNCTION public.verify_booking_checkin_qr(p_booking_code text, p_otp text, p_collect_balance boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := public._v40s1_jwt_role() = 'service_role';
  v_b public.resource_bookings%ROWTYPE;
  v_balance numeric;
  v_res jsonb;
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to check guests in.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_b FROM public.resource_bookings
  WHERE upper(booking_code) = upper(trim(COALESCE(p_booking_code, '')))
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'No booking matches this QR.');
  END IF;

  IF NOT v_is_service AND NOT public.is_booking_operator_for(v_b.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: only this venue''s owner or check-in staff can check guests in.' USING ERRCODE = '42501';
  END IF;

  v_balance := CASE
    WHEN v_b.payment_status IN ('paid_direct_confirmed', 'fully_prepaid_escrow', 'not_applicable', 'refunded') THEN 0
    ELSE GREATEST(COALESCE(v_b.balance_due_inr, 0), COALESCE(v_b.balance_at_venue_inr, 0), 0)
  END;

  IF v_b.booking_status IN ('checked_in', 'completed') THEN
    RETURN jsonb_build_object(
      'ok', true, 'replay', true, 'code', 'already_checked_in',
      'booking_id', v_b.id, 'booking_code', v_b.booking_code, 'booking_status', v_b.booking_status,
      'guest_name', v_b.guest_name, 'checked_in_at', v_b.checked_in_at, 'checked_in_by', v_b.checked_in_by,
      'balance_due_inr', v_balance, 'balance_collected', false);
  END IF;

  IF v_b.booking_status NOT IN ('confirmed') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_admissible', 'booking_status', v_b.booking_status,
      'error', format('This booking is %s and cannot be checked in.', replace(v_b.booking_status, '_', ' ')));
  END IF;

  -- Right code, money still owed: stop here. A wrong or locked code falls through so the
  -- attempt is counted by verify_booking_checkin_otp.
  IF v_balance > 0 AND NOT COALESCE(p_collect_balance, false) AND EXISTS (
    SELECT 1 FROM public.resource_booking_checkin_secrets s
    WHERE s.booking_id = v_b.id
      AND lower(trim(s.otp_hash)) = encode(digest(convert_to(trim(COALESCE(p_otp, '')), 'UTF8'), 'sha256'), 'hex')
      AND (s.locked_until IS NULL OR s.locked_until <= now())
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'balance_due',
      'error', 'Balance is still due for this booking.',
      'booking_code', v_b.booking_code, 'guest_name', v_b.guest_name, 'balance_due_inr', v_balance);
  END IF;

  v_res := public.verify_booking_checkin_otp(v_b.id, p_otp, COALESCE(p_collect_balance, false));
  IF COALESCE((v_res ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_res || jsonb_build_object('code', COALESCE(v_res ->> 'code', 'wrong_otp'), 'booking_code', v_b.booking_code);
  END IF;

  UPDATE public.resource_bookings SET checked_in_by = COALESCE(checked_in_by, v_uid) WHERE id = v_b.id;

  PERFORM public._v40s1_audit('booking_qr_checkin', 'resource_bookings', v_b.id::text, v_b.booking_code,
    'Guest checked in by QR', jsonb_build_object('balance_due_inr', v_balance, 'balance_collected', COALESCE(p_collect_balance, false)));

  RETURN v_res || jsonb_build_object(
    'replay', false, 'guest_name', v_b.guest_name, 'checked_in_by', v_uid,
    'balance_due_inr', v_balance,
    'balance_collected', COALESCE(p_collect_balance, false) AND v_balance > 0);
END;
$$;

-- ─── 7. Weekly off-days & blackout dates for bookable spaces ─────────────────
ALTER TABLE public.listing_booking_resources
  ADD COLUMN IF NOT EXISTS weekly_off_days smallint[] NOT NULL DEFAULT '{}'::smallint[],
  ADD COLUMN IF NOT EXISTS blackout_dates  date[]     NOT NULL DEFAULT '{}'::date[];

CREATE OR REPLACE FUNCTION public.trg_fn_v40sim2_resource_closed_days()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_res public.listing_booking_resources%ROWTYPE;
  v_first date;
  v_last date;
BEGIN
  -- Owner walk-in blocks and cancelled rows are not customer bookings.
  IF NEW.booking_status IN ('blocked', 'cancelled', 'no_show') THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_res FROM public.listing_booking_resources WHERE id = NEW.resource_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  v_first := (NEW.start_at AT TIME ZONE 'Asia/Kolkata')::date;
  v_last := CASE WHEN v_res.booking_unit = 'nightly'
    THEN GREATEST(v_first, (NEW.end_at AT TIME ZONE 'Asia/Kolkata')::date - 1)
    ELSE ((NEW.end_at - interval '1 second') AT TIME ZONE 'Asia/Kolkata')::date END;

  IF EXISTS (
    SELECT 1 FROM generate_series(v_first, LEAST(v_last, v_first + 92), interval '1 day') AS g(d)
    WHERE g.d::date = ANY (v_res.blackout_dates)
       OR extract(dow FROM g.d)::smallint = ANY (v_res.weekly_off_days)
  ) THEN
    RAISE EXCEPTION 'This space is closed on the selected date. Please pick another day.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_v40sim2_resource_closed_days ON public.resource_bookings;
CREATE TRIGGER trg_v40sim2_resource_closed_days
  BEFORE INSERT OR UPDATE OF start_at, end_at, resource_id ON public.resource_bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v40sim2_resource_closed_days();

-- ---------------------------------------------------------------------------
-- 8. Plan scope must honour the listing's business vertical, not only root_key.
--    KYC provisioning creates storefronts with root_key = 'general' and
--    listing_vertical = 'booking_venue' (etc.), so a paying owner was shown
--    "Free Directory Mode" (0 x 360 views, 1 photo) on their own draft.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v21a_plan_scope_matches_listing(p_listing_id uuid, p_root_keys text[], p_category_ids uuid[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_category_id uuid;
  v_root_key text;
  v_vertical text;
BEGIN
  IF p_listing_id IS NULL THEN
    RETURN true;
  END IF;

  IF COALESCE(array_length(p_root_keys, 1), 0) = 0
     AND COALESCE(array_length(p_category_ids, 1), 0) = 0 THEN
    RETURN true;
  END IF;

  IF p_root_keys IS NOT NULL AND '*' = ANY(p_root_keys) THEN
    RETURN true;
  END IF;

  SELECT l.category_id, NULLIF(l.root_key, ''), NULLIF(l.listing_vertical::text, '')
    INTO v_category_id, v_root_key, v_vertical
  FROM public.listings l
  WHERE l.id = p_listing_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_category_id IS NOT NULL
     AND public.category_matches_plan_scope(v_category_id, p_category_ids, p_root_keys) THEN
    RETURN true;
  END IF;

  RETURN p_root_keys IS NOT NULL
    AND (
      COALESCE(v_root_key = ANY(p_root_keys), false)
      OR COALESCE(v_vertical = ANY(p_root_keys), false)
    );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 9. Hub moderation plan badge. Hub managers cannot read user_subscriptions
--    (RLS), so every paid owner was labelled "Default Free Tier". Expose only
--    the plan label for owners that have a listing in a hub the caller manages.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_hub_owner_plan_labels(p_owner_ids uuid[])
 RETURNS TABLE (user_id uuid, plan_name text, is_default_free boolean, features jsonb, allow_listing_youtube boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT us.user_id,
         COALESCE(NULLIF(sp.title, ''), sp.name),
         COALESCE(sp.is_default_free, false),
         COALESCE(sp.features, '{}'::jsonb),
         COALESCE(sp.allow_listing_youtube, false)
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = ANY(COALESCE(p_owner_ids, '{}'::uuid[]))
    AND us.status IN ('active', 'trialing')
    AND COALESCE(sp.is_addon, false) = false
    AND (COALESCE(us.ends_at, us.expires_at) IS NULL OR COALESCE(us.ends_at, us.expires_at) > now())
    AND (
      public.is_super_admin()
      OR EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.owner_id = us.user_id
          AND l.hub_id IS NOT NULL
          AND public.is_hub_manager_for(l.hub_id)
      )
    );
$function$;

REVOKE ALL ON FUNCTION public.get_hub_owner_plan_labels(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hub_owner_plan_labels(uuid[]) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
