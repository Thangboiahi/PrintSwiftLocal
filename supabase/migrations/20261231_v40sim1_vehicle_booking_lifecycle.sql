-- v40-SIM1: complete vehicle booking lifecycle
--  * per-seat labels with server-side seat locking (+ public taken-seat lookup, no PII)
--  * vehicle_listings.payment_policy honoured at booking time
--      full_online            → full fare online
--      fixed_token_plus_cash  → fixed ₹ token online, balance in cash at boarding
--      percentage_escrow      → advance % online (legacy behaviour)
--      pay_at_counter         → no online payment; owner confirms; full fare at counter
--  * vehicle_listings.blocked_dates enforced (in addition to vehicle_availability_blocks)
--  * owner / check-in staff 1-tap confirm for pay-at-counter requests
--  * QR check-in pass for vehicle bookings (VBK-…) with balance-at-boarding collection,
--    replay rejection, 5-attempt / 15-min OTP lockout and operator-only access
--  * client-role guard on the new lifecycle / money columns
-- Idempotent. Only touches functions this project owns.

BEGIN;

ALTER TABLE public.vehicle_bookings
  ADD COLUMN IF NOT EXISTS seat_labels          text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS payment_policy       text,
  ADD COLUMN IF NOT EXISTS checked_in_at        timestamptz,
  ADD COLUMN IF NOT EXISTS checked_in_by        uuid,
  ADD COLUMN IF NOT EXISTS balance_collected_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_confirmed_at   timestamptz;

CREATE INDEX IF NOT EXISTS idx_vehicle_bookings_listing_window_v40sim1
  ON public.vehicle_bookings (vehicle_listing_id, start_time, end_time)
  WHERE status IN ('soft_hold', 'pending_payment_confirm', 'confirmed', 'in_progress');

-- ─── Operator check: vehicle owner / assigned driver / PnD admin, or check-in staff
--     of the vehicle's linked storefront.
CREATE OR REPLACE FUNCTION public._v40sim1_is_vehicle_operator(p_vehicle_listing_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_vehicle_listing_id IS NOT NULL
    AND (
      public.is_vehicle_listing_manager(p_vehicle_listing_id, auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = p_vehicle_listing_id
          AND vl.linked_listing_id IS NOT NULL
          AND public.is_booking_operator_for(vl.linked_listing_id)
      )
    );
$$;

-- ─── Client-role guard: lifecycle & money columns change only through definer RPCs.
CREATE OR REPLACE FUNCTION public.trg_fn_v40sim1_vehicle_booking_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(current_setting('ddoodle.vehicle_rpc', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF public._v40s1_jwt_role() NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF NEW.seat_labels IS DISTINCT FROM OLD.seat_labels
     OR NEW.payment_policy IS DISTINCT FROM OLD.payment_policy
     OR NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at
     OR NEW.checked_in_by IS DISTINCT FROM OLD.checked_in_by
     OR NEW.balance_collected_at IS DISTINCT FROM OLD.balance_collected_at
     OR NEW.owner_confirmed_at IS DISTINCT FROM OLD.owner_confirmed_at
     OR NEW.total_fare_inr IS DISTINCT FROM OLD.total_fare_inr
     OR NEW.advance_amount_inr IS DISTINCT FROM OLD.advance_amount_inr
     OR NEW.balance_due_inr IS DISTINCT FROM OLD.balance_due_inr THEN
    RAISE EXCEPTION 'Seat, payment and check-in fields can only change through the booking desk.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_v40sim1_vehicle_booking_guard ON public.vehicle_bookings;
CREATE TRIGGER trg_v40sim1_vehicle_booking_guard
  BEFORE UPDATE ON public.vehicle_bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v40sim1_vehicle_booking_guard();

-- ─── Public taken-seat lookup (labels only, no customer data).
CREATE OR REPLACE FUNCTION public.get_vehicle_taken_seats(
  p_vehicle_listing_id uuid,
  p_start_time timestamptz,
  p_end_time timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT jsonb_build_object(
    'taken_labels', COALESCE((
      SELECT jsonb_agg(DISTINCT lbl ORDER BY lbl)
      FROM public.vehicle_bookings vb, unnest(vb.seat_labels) AS lbl
      WHERE vb.vehicle_listing_id = p_vehicle_listing_id
        AND vb.status IN ('soft_hold', 'pending_payment_confirm', 'confirmed', 'in_progress')
        AND (vb.status <> 'soft_hold' OR vb.hold_expires_at IS NULL OR vb.hold_expires_at > now())
        AND tstzrange(vb.start_time, vb.end_time, '[)') && tstzrange(p_start_time, p_end_time, '[)')
    ), '[]'::jsonb),
    'seats_taken', COALESCE((
      SELECT SUM(CASE WHEN vb.booking_mode = 'full_vehicle' THEN 1000 ELSE vb.seats_booked END)
      FROM public.vehicle_bookings vb
      WHERE vb.vehicle_listing_id = p_vehicle_listing_id
        AND vb.status IN ('soft_hold', 'pending_payment_confirm', 'confirmed', 'in_progress')
        AND (vb.status <> 'soft_hold' OR vb.hold_expires_at IS NULL OR vb.hold_expires_at > now())
        AND tstzrange(vb.start_time, vb.end_time, '[)') && tstzrange(p_start_time, p_end_time, '[)')
    ), 0)
  )
  WHERE p_end_time > p_start_time;
$$;

-- ─── Booking RPC v2 (adds p_seat_labels; honours payment_policy & blocked_dates).
DROP FUNCTION IF EXISTS public.create_vehicle_booking_with_intent(uuid, text, integer, timestamptz, timestamptz, text, text, text, numeric, text, numeric);

CREATE OR REPLACE FUNCTION public.create_vehicle_booking_with_intent(
  p_vehicle_listing_id uuid,
  p_booking_mode text,
  p_seats_booked integer DEFAULT 1,
  p_start_time timestamptz DEFAULT NULL,
  p_end_time timestamptz DEFAULT NULL,
  p_pickup_location text DEFAULT '',
  p_dropoff_location text DEFAULT NULL,
  p_instructions text DEFAULT NULL,
  p_total_fare_inr numeric DEFAULT 0,
  p_pricing_key text DEFAULT NULL,
  p_estimated_km numeric DEFAULT NULL,
  p_seat_labels text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_customer_id uuid := auth.uid();
  v_listing public.vehicle_listings%ROWTYPE;
  v_effective_seats integer := GREATEST(1, COALESCE(p_seats_booked, 1));
  v_seat_labels text[] := '{}'::text[];
  v_layout_labels text[];
  v_conflict text[];
  v_bad text[];
  v_overlap_blocks integer := 0;
  v_overlap_full integer := 0;
  v_overlap_seats integer := 0;
  v_blocked_hit date;
  v_hours numeric;
  v_days numeric;
  v_total_fare numeric(10,2);
  v_advance_amount numeric(10,2);
  v_balance_due numeric(10,2);
  v_policy text;
  v_hold_until timestamptz := now() + interval '20 minutes';
  v_booking_code text;
  v_intent_code text;
  v_pickup_otp text;
  v_dropoff_otp text;
  v_booking public.vehicle_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_pricing_key text := lower(trim(COALESCE(p_pricing_key, '')));
  v_route jsonb;
  v_route_idx integer;
  v_route_count integer := 0;
  v_seat_divisor integer;
  v_km numeric;
  v_base numeric;
  v_adv_pct numeric;
BEGIN
  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to reserve a vehicle.' USING ERRCODE = '42501';
  END IF;
  IF p_start_time IS NULL OR p_end_time IS NULL OR p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'End time must be after start time.' USING ERRCODE = '22023';
  END IF;
  IF nullif(trim(COALESCE(p_pickup_location, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Pickup location is required.' USING ERRCODE = '22023';
  END IF;
  IF p_booking_mode NOT IN ('full_vehicle', 'per_seat') THEN
    RAISE EXCEPTION 'Invalid booking mode "%".', p_booking_mode USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_listing FROM public.vehicle_listings
  WHERE id = p_vehicle_listing_id AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle listing not found or inactive.' USING ERRCODE = 'P0002';
  END IF;
  IF v_listing.owner_id = v_customer_id THEN
    RAISE EXCEPTION 'You cannot book your own vehicle.' USING ERRCODE = '22023';
  END IF;
  IF v_listing.booking_mode <> 'both' AND v_listing.booking_mode <> p_booking_mode THEN
    RAISE EXCEPTION 'This vehicle only supports % booking mode.', v_listing.booking_mode USING ERRCODE = '22023';
  END IF;

  -- Seat labels (per-seat only).
  IF p_seat_labels IS NOT NULL AND cardinality(p_seat_labels) > 0 THEN
    IF p_booking_mode <> 'per_seat' THEN
      RAISE EXCEPTION 'Seat numbers apply to per-seat bookings only.' USING ERRCODE = '22023';
    END IF;
    SELECT COALESCE(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[])
      INTO v_seat_labels
      FROM unnest(p_seat_labels) s
      WHERE nullif(trim(s), '') IS NOT NULL;
    IF cardinality(v_seat_labels) = 0 OR cardinality(v_seat_labels) > 60 THEN
      RAISE EXCEPTION 'Pick between 1 and 60 seats.' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_listing.seat_layout_json -> 'cells') = 'array' THEN
      SELECT COALESCE(array_agg(upper(c ->> 'label')), '{}'::text[])
        INTO v_layout_labels
        FROM jsonb_array_elements(v_listing.seat_layout_json -> 'cells') c
        WHERE c ->> 'kind' = 'seat' AND nullif(c ->> 'label', '') IS NOT NULL;
      SELECT array_agg(l) INTO v_bad FROM unnest(v_seat_labels) l WHERE NOT (l = ANY (v_layout_labels));
      IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Seat(s) % are not on this vehicle.', array_to_string(v_bad, ', ') USING ERRCODE = '22023';
      END IF;
    END IF;
    v_effective_seats := cardinality(v_seat_labels);
  END IF;

  IF p_booking_mode = 'full_vehicle' THEN
    v_effective_seats := v_listing.total_seats;
  ELSIF v_effective_seats > v_listing.total_seats THEN
    RAISE EXCEPTION 'Requested seats (%) exceed capacity (%).', v_effective_seats, v_listing.total_seats USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('ddoodle.vehicle_rpc', '1', true);

  UPDATE public.vehicle_bookings
  SET status = 'expired', updated_at = now()
  WHERE vehicle_listing_id = p_vehicle_listing_id
    AND status = 'soft_hold'
    AND hold_expires_at IS NOT NULL
    AND hold_expires_at <= now();

  -- Owner-blocked whole days (IST calendar days the trip touches).
  SELECT d INTO v_blocked_hit
  FROM unnest(COALESCE(v_listing.blocked_dates, '{}'::date[])) d
  WHERE d BETWEEN (p_start_time AT TIME ZONE 'Asia/Kolkata')::date
              AND ((p_end_time - interval '1 second') AT TIME ZONE 'Asia/Kolkata')::date
  ORDER BY d LIMIT 1;
  IF v_blocked_hit IS NOT NULL THEN
    RAISE EXCEPTION 'This vehicle is not available on % (blocked by the owner).', to_char(v_blocked_hit, 'DD Mon YYYY')
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*) INTO v_overlap_blocks
  FROM public.vehicle_availability_blocks b
  WHERE b.vehicle_listing_id = p_vehicle_listing_id
    AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(p_start_time, p_end_time, '[)');
  IF v_overlap_blocks > 0 THEN
    RAISE EXCEPTION 'Vehicle is blocked for offline booking or maintenance during this slot.' USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*) FILTER (WHERE vb.booking_mode = 'full_vehicle'), COALESCE(SUM(vb.seats_booked), 0)
    INTO v_overlap_full, v_overlap_seats
  FROM public.vehicle_bookings vb
  WHERE vb.vehicle_listing_id = p_vehicle_listing_id
    AND vb.status IN ('soft_hold', 'pending_payment_confirm', 'confirmed', 'in_progress')
    AND tstzrange(vb.start_time, vb.end_time, '[)') && tstzrange(p_start_time, p_end_time, '[)');

  IF p_booking_mode = 'full_vehicle' AND (v_overlap_full > 0 OR v_overlap_seats > 0) THEN
    RAISE EXCEPTION 'Full vehicle is already reserved during the selected time window.' USING ERRCODE = 'P0001';
  END IF;
  IF p_booking_mode = 'per_seat' AND (v_overlap_full > 0 OR (v_overlap_seats + v_effective_seats) > v_listing.total_seats) THEN
    RAISE EXCEPTION 'Insufficient seats remaining for this time window.' USING ERRCODE = 'P0001';
  END IF;

  IF cardinality(v_seat_labels) > 0 THEN
    SELECT array_agg(DISTINCT l ORDER BY l) INTO v_conflict
    FROM public.vehicle_bookings vb, unnest(vb.seat_labels) l
    WHERE vb.vehicle_listing_id = p_vehicle_listing_id
      AND vb.status IN ('soft_hold', 'pending_payment_confirm', 'confirmed', 'in_progress')
      AND tstzrange(vb.start_time, vb.end_time, '[)') && tstzrange(p_start_time, p_end_time, '[)')
      AND l = ANY (v_seat_labels);
    IF v_conflict IS NOT NULL THEN
      RAISE EXCEPTION 'Seat(s) % were just booked by someone else. Pick other seats.', array_to_string(v_conflict, ', ')
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Server-authoritative fare (p_total_fare_inr ignored).
  v_hours := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (p_end_time - p_start_time)) / 3600.0));
  v_days := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (p_end_time - p_start_time)) / 86400.0));
  v_seat_divisor := GREATEST(1, COALESCE(v_listing.total_seats, 4));
  IF jsonb_typeof(v_listing.fixed_routes) = 'array' THEN
    v_route_count := jsonb_array_length(v_listing.fixed_routes);
  END IF;

  IF v_pricing_key = '' THEN
    v_pricing_key := CASE
      WHEN v_listing.pricing_model = 'fixed_route' AND v_route_count > 0 THEN 'route:0'
      WHEN v_listing.pricing_model = 'hourly' AND COALESCE(v_listing.rate_hourly_inr, 0) > 0 THEN 'rate:hourly'
      WHEN v_listing.pricing_model = 'per_km' AND COALESCE(v_listing.rate_per_km_inr, 0) > 0 THEN 'rate:per_km'
      WHEN COALESCE(v_listing.rate_daily_inr, 0) > 0 THEN 'rate:daily'
      WHEN v_route_count > 0 THEN 'route:0'
      WHEN COALESCE(v_listing.rate_hourly_inr, 0) > 0 THEN 'rate:hourly'
      WHEN COALESCE(v_listing.rate_per_km_inr, 0) > 0 THEN 'rate:per_km'
      ELSE 'rate:daily'
    END;
  END IF;

  IF v_pricing_key LIKE 'route:%' THEN
    IF v_pricing_key !~ '^route:[0-9]{1,4}$' THEN
      RAISE EXCEPTION 'Invalid fixed route selection.' USING ERRCODE = '22023';
    END IF;
    v_route_idx := substring(v_pricing_key FROM 7)::integer;
    IF v_route_idx >= v_route_count THEN
      RAISE EXCEPTION 'The selected fixed route is no longer offered by this vehicle.' USING ERRCODE = '22023';
    END IF;
    v_route := v_listing.fixed_routes -> v_route_idx;
    IF p_booking_mode = 'per_seat' THEN
      v_total_fare := ROUND(COALESCE(NULLIF(v_route->>'fare_inr', '')::numeric, 0) * v_effective_seats);
    ELSE
      v_total_fare := ROUND(COALESCE(
        NULLIF(NULLIF(v_route->>'full_vehicle_fare_inr', '')::numeric, 0),
        COALESCE(NULLIF(v_route->>'fare_inr', '')::numeric, 0) * v_seat_divisor));
    END IF;
  ELSIF v_pricing_key = 'rate:hourly' THEN
    v_base := ROUND(COALESCE(NULLIF(v_listing.rate_hourly_inr, 0), 350) * v_hours);
    v_total_fare := CASE WHEN p_booking_mode = 'per_seat'
      THEN GREATEST(100, ROUND((v_base / v_seat_divisor) * v_effective_seats)) ELSE v_base END;
  ELSIF v_pricing_key = 'rate:per_km' THEN
    v_km := GREATEST(5, LEAST(2000, COALESCE(NULLIF(p_estimated_km, 0), 20)));
    v_base := ROUND(COALESCE(NULLIF(v_listing.rate_per_km_inr, 0), 18) * v_km);
    v_total_fare := CASE WHEN p_booking_mode = 'per_seat'
      THEN GREATEST(100, ROUND((v_base / v_seat_divisor) * v_effective_seats)) ELSE v_base END;
  ELSIF v_pricing_key = 'rate:daily' THEN
    v_base := ROUND(COALESCE(NULLIF(v_listing.rate_daily_inr, 0), 2500) * v_days);
    v_total_fare := CASE WHEN p_booking_mode = 'per_seat'
      THEN GREATEST(150, ROUND((v_base / v_seat_divisor) * v_effective_seats)) ELSE v_base END;
  ELSE
    RAISE EXCEPTION 'Unknown pricing option "%".', p_pricing_key USING ERRCODE = '22023';
  END IF;

  IF v_total_fare IS NULL OR v_total_fare <= 0 THEN
    RAISE EXCEPTION 'This vehicle has no valid fare configured for the selected option.' USING ERRCODE = 'P0001';
  END IF;

  v_policy := COALESCE(v_listing.payment_policy, 'percentage_escrow');
  IF v_policy = 'full_online' THEN
    v_advance_amount := v_total_fare;
  ELSIF v_policy = 'fixed_token_plus_cash' THEN
    v_advance_amount := LEAST(v_total_fare, GREATEST(1, ROUND(COALESCE(NULLIF(v_listing.fixed_token_inr, 0), 100))));
  ELSIF v_policy = 'pay_at_counter' THEN
    v_advance_amount := 0;
  ELSE
    v_adv_pct := GREATEST(5, LEAST(100, COALESCE(NULLIF(v_listing.advance_percent, 0), 20)));
    v_advance_amount := GREATEST(1, ROUND(v_total_fare * v_adv_pct / 100.0));
  END IF;
  v_balance_due := GREATEST(0, v_total_fare - v_advance_amount);

  v_booking_code := 'VBK-' || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_pickup_otp := public.generate_6digit_otp();
  v_dropoff_otp := public.generate_6digit_otp();

  INSERT INTO public.vehicle_bookings (
    booking_code, vehicle_listing_id, customer_id, booking_mode, seats_booked, seat_labels,
    start_time, end_time, pickup_location, dropoff_location, instructions,
    total_fare_inr, advance_amount_inr, balance_due_inr, payment_policy,
    status, hold_expires_at, hub_id
  ) VALUES (
    v_booking_code, p_vehicle_listing_id, v_customer_id, p_booking_mode, v_effective_seats, v_seat_labels,
    p_start_time, p_end_time, trim(p_pickup_location),
    nullif(trim(COALESCE(p_dropoff_location, '')), ''), nullif(trim(COALESCE(p_instructions, '')), ''),
    v_total_fare, v_advance_amount, v_balance_due, v_policy,
    CASE WHEN v_policy = 'pay_at_counter' THEN 'pending_payment_confirm' ELSE 'soft_hold' END,
    CASE WHEN v_policy = 'pay_at_counter' THEN NULL ELSE v_hold_until END,
    v_listing.origin_hub_id
  )
  RETURNING * INTO v_booking;

  INSERT INTO public.vehicle_booking_otps (booking_id, pickup_otp, dropoff_otp)
  VALUES (v_booking.id, v_pickup_otp, v_dropoff_otp);

  IF v_policy <> 'pay_at_counter' THEN
    v_intent_code := 'DDL-' || upper(substr(md5(random()::text || gen_random_uuid()::text), 1, 6));
    INSERT INTO public.payment_intents (
      intent_code, user_id, purpose, reference_id, amount_inr, provider, status, expires_at, hub_id
    ) VALUES (
      v_intent_code, v_customer_id, 'vehicle_booking', v_booking.id, v_advance_amount,
      'manual_upi', 'awaiting_payment', v_hold_until, v_listing.origin_hub_id
    )
    RETURNING * INTO v_intent;

    UPDATE public.vehicle_bookings SET payment_intent_id = v_intent.id
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;
  END IF;

  RETURN jsonb_build_object(
    'booking', to_jsonb(v_booking) || jsonb_build_object('start_otp', v_pickup_otp, 'end_otp', v_dropoff_otp),
    'payment_intent', CASE WHEN v_intent.id IS NULL THEN NULL ELSE to_jsonb(v_intent) END
  );
END;
$function$;

-- ─── Owner / check-in staff: confirm or decline a pay-at-counter request.
CREATE OR REPLACE FUNCTION public.owner_confirm_vehicle_booking(
  p_booking_id uuid,
  p_decision text DEFAULT 'confirm'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_b public.vehicle_bookings%ROWTYPE;
  v_next text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to manage bookings.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_b FROM public.vehicle_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Booking not found.');
  END IF;
  IF NOT public._v40sim1_is_vehicle_operator(v_b.vehicle_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: only this vehicle''s owner or booking desk staff can confirm.' USING ERRCODE = '42501';
  END IF;
  IF v_b.status <> 'pending_payment_confirm' OR v_b.payment_intent_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_pending',
      'error', 'Only pay-at-counter requests waiting for you can be confirmed here. Online payments are verified by the payments desk.');
  END IF;

  v_next := CASE WHEN lower(COALESCE(p_decision, 'confirm')) = 'decline' THEN 'cancelled' ELSE 'confirmed' END;
  PERFORM set_config('ddoodle.vehicle_rpc', '1', true);
  UPDATE public.vehicle_bookings
  SET status = v_next,
      owner_confirmed_at = CASE WHEN v_next = 'confirmed' THEN now() ELSE owner_confirmed_at END,
      updated_at = now()
  WHERE id = v_b.id;

  PERFORM public._v40s1_audit(
    CASE WHEN v_next = 'confirmed' THEN 'vehicle_booking_owner_confirm' ELSE 'vehicle_booking_owner_decline' END,
    'vehicle_bookings', v_b.id::text, v_b.booking_code,
    CASE WHEN v_next = 'confirmed' THEN 'Pay-at-counter booking confirmed' ELSE 'Pay-at-counter booking declined' END,
    jsonb_build_object('balance_due_inr', v_b.balance_due_inr));

  RETURN jsonb_build_object('ok', true, 'status', v_next, 'booking_code', v_b.booking_code);
END;
$$;

-- ─── QR / manual-OTP check-in for vehicle bookings (VBK-…).
CREATE OR REPLACE FUNCTION public.verify_vehicle_checkin_qr(
  p_booking_code text,
  p_otp text,
  p_collect_balance boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_b public.vehicle_bookings%ROWTYPE;
  v_o public.vehicle_booking_otps%ROWTYPE;
  v_title text;
  v_guest text;
  v_balance numeric;
  v_otp text := regexp_replace(COALESCE(p_otp, ''), '\D', '', 'g');
  v_attempts integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to check passengers in.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_b FROM public.vehicle_bookings
  WHERE upper(booking_code) = upper(trim(COALESCE(p_booking_code, '')))
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'No vehicle booking matches this pass.');
  END IF;
  IF NOT public._v40sim1_is_vehicle_operator(v_b.vehicle_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: only this vehicle''s owner or check-in staff can board passengers.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(title, 'Vehicle') INTO v_title FROM public.vehicle_listings WHERE id = v_b.vehicle_listing_id;
  SELECT COALESCE(nullif(full_name, ''), 'Passenger') INTO v_guest FROM public.profiles WHERE id = v_b.customer_id;

  IF v_b.checked_in_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_checked_in',
      'error', 'Already checked in at ' || to_char(v_b.checked_in_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI, DD Mon'),
      'booking_code', v_b.booking_code, 'guest_name', v_guest, 'seat_labels', to_jsonb(v_b.seat_labels),
      'checked_in_at', v_b.checked_in_at);
  END IF;

  IF v_b.status <> 'confirmed' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_admissible', 'booking_status', v_b.status,
      'error', CASE
        WHEN v_b.status IN ('soft_hold', 'pending_payment_confirm') THEN 'Payment not yet confirmed for this booking.'
        ELSE format('This booking is %s and cannot be checked in.', replace(v_b.status, '_', ' '))
      END);
  END IF;

  SELECT * INTO v_o FROM public.vehicle_booking_otps WHERE booking_id = v_b.id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'otp_missing', 'error', 'This booking has no boarding code.');
  END IF;
  IF v_o.locked_until IS NOT NULL AND v_o.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'code', 'locked',
      'error', 'Too many wrong codes. Try again after ' || to_char(v_o.locked_until AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') || '.');
  END IF;
  IF v_otp = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'otp_required', 'error', 'Ask the passenger for the boarding code.');
  END IF;
  IF v_o.pickup_otp IS NULL OR v_otp <> v_o.pickup_otp THEN
    v_attempts := COALESCE(v_o.failed_attempts, 0) + 1;
    UPDATE public.vehicle_booking_otps
    SET failed_attempts = v_attempts,
        locked_until = CASE WHEN v_attempts >= 5 THEN now() + interval '15 minutes' ELSE locked_until END,
        updated_at = now()
    WHERE booking_id = v_b.id;
    RETURN jsonb_build_object('ok', false, 'code', 'wrong_otp', 'error', 'Wrong boarding code.',
      'attempts_remaining', GREATEST(0, 5 - v_attempts));
  END IF;

  v_balance := CASE WHEN v_b.balance_collected_at IS NOT NULL THEN 0 ELSE GREATEST(0, COALESCE(v_b.balance_due_inr, 0)) END;
  IF v_balance > 0 AND NOT COALESCE(p_collect_balance, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'balance_due',
      'error', 'Collect ₹' || trim(to_char(v_balance, 'FM999G999G990D00')) || ' balance at boarding',
      'balance_due_inr', v_balance, 'booking_code', v_b.booking_code, 'guest_name', v_guest,
      'seat_labels', to_jsonb(v_b.seat_labels), 'vehicle_title', v_title);
  END IF;

  PERFORM set_config('ddoodle.vehicle_rpc', '1', true);
  UPDATE public.vehicle_bookings
  SET checked_in_at = now(),
      checked_in_by = v_uid,
      balance_collected_at = CASE WHEN v_balance > 0 THEN now() ELSE balance_collected_at END,
      status = 'in_progress',
      updated_at = now()
  WHERE id = v_b.id;
  UPDATE public.vehicle_booking_otps
  SET pickup_verified_at = now(), failed_attempts = 0, locked_until = NULL, updated_at = now()
  WHERE booking_id = v_b.id;

  PERFORM public._v40s1_audit('vehicle_qr_checkin', 'vehicle_bookings', v_b.id::text, v_b.booking_code,
    'Passenger checked in by QR / boarding code',
    jsonb_build_object('balance_due_inr', v_balance, 'balance_collected', v_balance > 0, 'seat_labels', v_b.seat_labels));

  RETURN jsonb_build_object('ok', true, 'replay', false, 'booking_id', v_b.id, 'booking_code', v_b.booking_code,
    'guest_name', v_guest, 'vehicle_title', v_title, 'seat_labels', to_jsonb(v_b.seat_labels),
    'balance_due_inr', v_balance, 'balance_collected', v_balance > 0, 'checked_in_by', v_uid);
END;
$$;

REVOKE ALL ON FUNCTION public._v40sim1_is_vehicle_operator(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_vehicle_taken_seats(uuid, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_vehicle_booking_with_intent(uuid, text, integer, timestamptz, timestamptz, text, text, text, numeric, text, numeric, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.owner_confirm_vehicle_booking(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_vehicle_checkin_qr(text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.trg_fn_v40sim1_vehicle_booking_guard() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public._v40sim1_is_vehicle_operator(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_vehicle_taken_seats(uuid, timestamptz, timestamptz) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_vehicle_booking_with_intent(uuid, text, integer, timestamptz, timestamptz, text, text, text, numeric, text, numeric, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_confirm_vehicle_booking(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_vehicle_checkin_qr(text, text, boolean) TO authenticated, service_role;

-- ─── v40-SIM1 fix: owners cannot self-award the hub "Verified Stand ✓" badge ───
-- The owner UPDATE policy allowed any column, so an owner could PATCH is_verified=true.
-- Only the hub manager of origin_hub_id, PnD admins, super admins or service_role may change it.
CREATE OR REPLACE FUNCTION public.trg_fn_v40sim1_vehicle_listing_verified_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := public._v40s1_jwt_role();
  v_uid uuid := auth.uid();
  v_moderator boolean;
BEGIN
  IF v_role NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  v_moderator := v_uid IS NOT NULL AND (
    public.is_super_admin()
    OR public.is_pnd_admin(v_uid)
    OR (NEW.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(NEW.origin_hub_id))
  );
  IF v_moderator THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.is_verified := false;
  ELSIF NEW.is_verified IS DISTINCT FROM OLD.is_verified THEN
    NEW.is_verified := OLD.is_verified;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_v40sim1_vehicle_listing_verified_guard ON public.vehicle_listings;
CREATE TRIGGER trg_v40sim1_vehicle_listing_verified_guard
  BEFORE INSERT OR UPDATE ON public.vehicle_listings
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v40sim1_vehicle_listing_verified_guard();

REVOKE ALL ON FUNCTION public.trg_fn_v40sim1_vehicle_listing_verified_guard() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. Hub "Verify Stand" must actually verify: activating sets is_verified = true
--    (pausing keeps the earned verification so a resume does not need re-review).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hub_manager_verify_vehicle_listing(p_vehicle_listing_id uuid, p_is_active boolean, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_notes text := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_veh record;
BEGIN
  SELECT * INTO v_veh
  FROM public.vehicle_listings
  WHERE id = p_vehicle_listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_uid IS NULL OR (NOT public.is_super_admin() AND NOT public.is_hub_manager_for(v_veh.origin_hub_id)) THEN
    RAISE EXCEPTION 'Forbidden: only the Hub Manager for origin_hub_id or Super-Admin may moderate this vehicle listing.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.vehicle_listings
  SET
    is_active = p_is_active,
    is_verified = CASE WHEN p_is_active THEN true ELSE is_verified END,
    updated_at = now()
  WHERE id = p_vehicle_listing_id;

  INSERT INTO public.audit_logs (
    actor_id, actor_role, workspace, hub_id, action, target_table, target_id, target_name, details, metadata, created_at
  )
  VALUES (
    v_uid,
    CASE WHEN public.is_super_admin() THEN 'super_admin' ELSE 'hub_manager' END,
    'hub_manager',
    v_veh.origin_hub_id,
    CASE WHEN p_is_active THEN 'hub_verify_vehicle_listing' ELSE 'hub_pause_vehicle_listing' END,
    'vehicle_listings',
    p_vehicle_listing_id::text,
    v_veh.title,
    CASE WHEN p_is_active THEN 'Verified/activated vehicle listing' ELSE 'Paused vehicle listing' END,
    jsonb_build_object(
      'workspace', 'hub_manager',
      'hub_id', v_veh.origin_hub_id::text,
      'is_active', p_is_active,
      'is_verified', CASE WHEN p_is_active THEN true ELSE v_veh.is_verified END,
      'notes', v_notes
    ),
    now()
  );

  RETURN jsonb_build_object(
    'ok', true,
    'vehicle_listing_id', p_vehicle_listing_id,
    'is_active', p_is_active,
    'is_verified', CASE WHEN p_is_active THEN true ELSE v_veh.is_verified END
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 10. A vehicle operator's storefront (KYC vertical "general") must inherit the
--     owner's fleet plan staff seats (Vehicle & Fleet Starter + add-ons) so counter
--     staff can be invited with booking_checkin. Same owner-level fallback the
--     draft states already use; only for fleet operators (vehicles root in the
--     owner plan, or vehicles linked to this storefront).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v40q1_staffing_entitlements_for_listing(p_owner_id uuid, p_listing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ent jsonb;
  v_owner_ent jsonb;
  v_status text;
  v_has_fleet boolean;
BEGIN
  v_ent := public.get_effective_entitlements(p_owner_id, p_listing_id);

  IF COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_ent #>> '{features,staff_delegation}')::boolean, false) THEN
    RETURN v_ent;
  END IF;

  SELECT l.status INTO v_status FROM public.listings l WHERE l.id = p_listing_id;
  v_owner_ent := public.get_effective_entitlements(p_owner_id, NULL);
  -- Fleet operator: a plan that unlocks the vehicles root, or vehicles already linked here.
  v_has_fleet := COALESCE(v_owner_ent -> 'allowed_root_keys', '[]'::jsonb) ? 'vehicles'
    OR EXISTS (
      SELECT 1 FROM public.vehicle_listings vl
      WHERE vl.linked_listing_id = p_listing_id AND vl.owner_id = p_owner_id
    );

  IF COALESCE(v_status, 'draft') IN ('draft', 'pending', 'pending_review', 'pending_payment', 'changes_requested')
     OR v_has_fleet THEN
    IF COALESCE((v_owner_ent #>> '{staffing,enabled}')::boolean, (v_owner_ent #>> '{features,staff_delegation}')::boolean, false) THEN
      RETURN v_owner_ent;
    END IF;
  END IF;

  RETURN v_ent;
END;
$function$;

COMMIT;
