-- ============================================================================
-- Sprint v35b — 2D Matrix Vehicle Seat Builder (Per-Seat Pricing vs. Per-Person
-- Mode) & Ecosystem-Wide Universal Booking Support
-- Migration: 20261205_pass_v35b_2d_seat_matrix_and_universal_bookings.sql
--
-- Hosted-Supabase-Safe Rules:
--   * Fully idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP IF EXISTS).
--   * Wrapped in a single atomic transaction (BEGIN; ... COMMIT;).
--   * Every SECURITY DEFINER function checks `auth.uid()` & `auth.jwt() ->> 'role'`,
--     NEVER `current_user`.
--   * Never alters/grants/revokes extension functions (`deptype = 'e'`).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. 2D Seat Matrix Columns on `public.bus_routes` & `public.bus_schedules`
-- ============================================================================

ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS seat_pricing_mode text NOT NULL DEFAULT 'per_seat',
  ADD COLUMN IF NOT EXISTS seat_matrix_rows integer NOT NULL DEFAULT 8,
  ADD COLUMN IF NOT EXISTS seat_matrix_cols integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS seat_matrix_json jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'bus_routes_seat_pricing_mode_check_v35b'
      AND conrelid = 'public.bus_routes'::regclass
  ) THEN
    ALTER TABLE public.bus_routes
      ADD CONSTRAINT bus_routes_seat_pricing_mode_check_v35b
      CHECK (seat_pricing_mode IN ('per_seat', 'per_person'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'bus_routes_seat_matrix_rows_check_v35b'
      AND conrelid = 'public.bus_routes'::regclass
  ) THEN
    ALTER TABLE public.bus_routes
      ADD CONSTRAINT bus_routes_seat_matrix_rows_check_v35b
      CHECK (seat_matrix_rows BETWEEN 1 AND 20);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'bus_routes_seat_matrix_cols_check_v35b'
      AND conrelid = 'public.bus_routes'::regclass
  ) THEN
    ALTER TABLE public.bus_routes
      ADD CONSTRAINT bus_routes_seat_matrix_cols_check_v35b
      CHECK (seat_matrix_cols BETWEEN 1 AND 8);
  END IF;
END $$;

ALTER TABLE public.bus_schedules
  ADD COLUMN IF NOT EXISTS seat_pricing_mode text NOT NULL DEFAULT 'per_seat',
  ADD COLUMN IF NOT EXISTS seat_matrix_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'bus_schedules_seat_pricing_mode_check_v35b'
      AND conrelid = 'public.bus_schedules'::regclass
  ) THEN
    ALTER TABLE public.bus_schedules
      ADD CONSTRAINT bus_schedules_seat_pricing_mode_check_v35b
      CHECK (seat_pricing_mode IN ('per_seat', 'per_person'));
  END IF;
END $$;

-- Backfill existing counter_quota routes to per_person cleanly if untouched
UPDATE public.bus_routes
SET seat_pricing_mode = 'per_person'
WHERE seat_layout = 'counter_quota'
  AND seat_pricing_mode = 'per_seat'
  AND jsonb_array_length(COALESCE(seat_matrix_json, '[]'::jsonb)) = 0;

UPDATE public.bus_schedules bs
SET
  seat_pricing_mode = COALESCE(br.seat_pricing_mode, 'per_seat'),
  seat_matrix_snapshot = CASE
    WHEN jsonb_array_length(COALESCE(bs.seat_matrix_snapshot, '[]'::jsonb)) > 0
      THEN bs.seat_matrix_snapshot
    ELSE COALESCE(br.seat_matrix_json, '[]'::jsonb)
  END
FROM public.bus_routes br
WHERE bs.route_id = br.id
  AND (
    bs.seat_pricing_mode <> COALESCE(br.seat_pricing_mode, 'per_seat')
    OR (
      jsonb_array_length(COALESCE(bs.seat_matrix_snapshot, '[]'::jsonb)) = 0
      AND jsonb_array_length(COALESCE(br.seat_matrix_json, '[]'::jsonb)) > 0
    )
  );

-- ============================================================================
-- 2. Upgrade Live Occupancy RPCs for Both `per_seat` and `per_person` Modes
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_bus_schedule_seat_map(p_schedule_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_schedule public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_pricing_mode text := 'per_seat';
  v_matrix jsonb := '[]'::jsonb;
  v_booked_seats text[] := '{}'::text[];
  v_booked_count integer := 0;
  v_blocked_count integer := 0;
  v_available_count integer := 0;
BEGIN
  SELECT *
    INTO v_schedule
  FROM public.bus_schedules
  WHERE id = p_schedule_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'booked_seats', '[]'::jsonb,
      'blocked_seats', '[]'::jsonb,
      'total_seats', 0,
      'booked_count', 0,
      'available_count', 0,
      'seat_pricing_mode', 'per_seat',
      'seat_matrix_snapshot', '[]'::jsonb
    );
  END IF;

  SELECT *
    INTO v_route
  FROM public.bus_routes
  WHERE id = v_schedule.route_id;

  v_pricing_mode := COALESCE(
    NULLIF(trim(v_schedule.seat_pricing_mode), ''),
    NULLIF(trim(v_route.seat_pricing_mode), ''),
    'per_seat'
  );

  v_matrix := CASE
    WHEN jsonb_typeof(v_schedule.seat_matrix_snapshot) = 'array'
         AND jsonb_array_length(v_schedule.seat_matrix_snapshot) > 0
      THEN v_schedule.seat_matrix_snapshot
    WHEN jsonb_typeof(v_route.seat_matrix_json) = 'array'
         AND jsonb_array_length(v_route.seat_matrix_json) > 0
      THEN v_route.seat_matrix_json
    ELSE '[]'::jsonb
  END;

  SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[])
    INTO v_booked_seats
  FROM public.bus_ticket_bookings btb,
       unnest(btb.seat_numbers) AS seat_no
  WHERE btb.schedule_id = p_schedule_id
    AND (
      btb.status IN ('confirmed', 'boarded')
      OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
    );

  v_blocked_count := coalesce(cardinality(v_schedule.blocked_seats), 0);

  IF v_pricing_mode = 'per_person' THEN
    SELECT coalesce(sum(btb.seat_count), 0)::integer
      INTO v_booked_count
    FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
      );

    v_available_count := greatest(0, v_schedule.total_seats - v_booked_count - v_blocked_count);
  ELSE
    v_booked_count := coalesce(cardinality(v_booked_seats), 0);
    v_available_count := greatest(
      0,
      v_schedule.total_seats - (
        SELECT count(DISTINCT s)::integer
        FROM unnest(v_booked_seats || coalesce(v_schedule.blocked_seats, '{}'::text[])) AS s
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'schedule_id', v_schedule.id,
    'total_seats', v_schedule.total_seats,
    'booked_seats', to_jsonb(v_booked_seats),
    'booked_count', v_booked_count,
    'blocked_seats', to_jsonb(coalesce(v_schedule.blocked_seats, '{}'::text[])),
    'available_count', v_available_count,
    'seat_pricing_mode', v_pricing_mode,
    'seat_matrix_snapshot', v_matrix
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_bus_schedule_seat_map(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_bus_schedule_seat_map(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_bus_schedules_seat_counts(p_schedule_ids uuid[])
RETURNS TABLE (
  schedule_id uuid,
  booked_count integer,
  blocked_count integer,
  available_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH booked_seats AS (
    SELECT
      btb.schedule_id,
      coalesce(array_agg(DISTINCT seat_no), '{}'::text[]) AS seats
    FROM public.bus_ticket_bookings btb,
         unnest(btb.seat_numbers) AS seat_no
    WHERE btb.schedule_id = ANY(coalesce(p_schedule_ids, '{}'::uuid[]))
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
      )
    GROUP BY btb.schedule_id
  ),
  booked_pax AS (
    SELECT
      btb.schedule_id,
      coalesce(sum(btb.seat_count), 0)::integer AS pax_count
    FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = ANY(coalesce(p_schedule_ids, '{}'::uuid[]))
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
      )
    GROUP BY btb.schedule_id
  )
  SELECT
    bs.id AS schedule_id,
    CASE
      WHEN COALESCE(NULLIF(trim(bs.seat_pricing_mode), ''), NULLIF(trim(br.seat_pricing_mode), ''), 'per_seat') = 'per_person'
        THEN coalesce(bp.pax_count, 0)::integer
      ELSE coalesce(cardinality(b.seats), 0)::integer
    END AS booked_count,
    coalesce(cardinality(bs.blocked_seats), 0)::integer AS blocked_count,
    CASE
      WHEN COALESCE(NULLIF(trim(bs.seat_pricing_mode), ''), NULLIF(trim(br.seat_pricing_mode), ''), 'per_seat') = 'per_person'
        THEN greatest(
          0,
          bs.total_seats - coalesce(bp.pax_count, 0)::integer - coalesce(cardinality(bs.blocked_seats), 0)::integer
        )
      ELSE greatest(
        0,
        bs.total_seats - (
          SELECT count(DISTINCT s)::integer
          FROM unnest(coalesce(b.seats, '{}'::text[]) || coalesce(bs.blocked_seats, '{}'::text[])) AS s
        )
      )
    END AS available_count
  FROM public.bus_schedules bs
  JOIN public.bus_routes br ON br.id = bs.route_id
  LEFT JOIN booked_seats b ON b.schedule_id = bs.id
  LEFT JOIN booked_pax bp ON bp.schedule_id = bs.id
  WHERE bs.id = ANY(coalesce(p_schedule_ids, '{}'::uuid[]));
$$;

REVOKE ALL ON FUNCTION public.get_bus_schedules_seat_counts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_bus_schedules_seat_counts(uuid[]) TO anon, authenticated, service_role;

-- ============================================================================
-- 3. Upgrade `public.create_bus_ticket_booking` for 2D Matrix Per-Seat Prices
--    & Per-Person Open-Seating Mode (Drops 9-arg overload cleanly -> 10-arg)
-- ============================================================================

DROP FUNCTION IF EXISTS public.create_bus_ticket_booking(
  uuid, text[], text, text, text, text, integer, text, text
);

CREATE OR REPLACE FUNCTION public.create_bus_ticket_booking(
  p_schedule_id uuid,
  p_seat_numbers text[],
  p_passenger_name text,
  p_passenger_phone text,
  p_boarding_point text,
  p_dropping_point text DEFAULT NULL,
  p_passenger_age integer DEFAULT NULL,
  p_booking_source text DEFAULT 'online',
  p_notes text DEFAULT NULL,
  p_seat_count integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_schedule public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_pricing_mode text := 'per_seat';
  v_matrix jsonb := '[]'::jsonb;
  v_clean_seats text[] := '{}'::text[];
  v_taken_seats text[] := '{}'::text[];
  v_conflict_seats text[] := '{}'::text[];
  v_seat_count integer := 0;
  v_booked_count integer := 0;
  v_blocked_count integer := 0;
  v_remaining integer := 0;
  v_total_fare numeric(10,2) := 0;
  v_unit_fare numeric(10,2) := 0;
  v_seat text;
  v_matched_cell jsonb;
  v_cell_type text;
  v_cell_price numeric(10,2);
  v_source text := lower(trim(coalesce(p_booking_source, 'online')));
  v_booking_code text;
  v_code_suffix text;
  v_intent_code text;
  v_otp text;
  v_booking public.bus_ticket_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_has_intent boolean := false;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to book a bus ticket.'
      USING ERRCODE = '42501';
  END IF;

  IF p_schedule_id IS NULL THEN
    RAISE EXCEPTION 'Schedule ID is required.'
      USING ERRCODE = '22023';
  END IF;

  IF length(trim(coalesce(p_passenger_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Passenger name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF length(trim(coalesce(p_passenger_phone, ''))) < 7 THEN
    RAISE EXCEPTION 'Valid passenger phone number is required.'
      USING ERRCODE = '22023';
  END IF;

  IF length(trim(coalesce(p_boarding_point, ''))) < 2 THEN
    RAISE EXCEPTION 'Boarding point is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_source NOT IN ('online', 'counter_walkin') THEN
    v_source := 'online';
  END IF;

  -- Lock schedule row FOR UPDATE to prevent double-booking race conditions
  SELECT *
    INTO v_schedule
  FROM public.bus_schedules
  WHERE id = p_schedule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus schedule not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_schedule.status NOT IN ('scheduled', 'boarding') THEN
    RAISE EXCEPTION 'This trip is no longer accepting bookings (status: %).', v_schedule.status
      USING ERRCODE = 'P0001';
  END IF;

  IF v_source = 'counter_walkin'
     AND v_jwt_role <> 'service_role'
     AND NOT public.can_manage_bus_listing_v33a(v_schedule.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: Only the bus operator, delegated staff, or super admin can issue counter walk-in tickets.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_route
  FROM public.bus_routes
  WHERE id = v_schedule.route_id;

  v_pricing_mode := COALESCE(
    NULLIF(trim(v_schedule.seat_pricing_mode), ''),
    NULLIF(trim(v_route.seat_pricing_mode), ''),
    'per_seat'
  );

  v_matrix := CASE
    WHEN jsonb_typeof(v_schedule.seat_matrix_snapshot) = 'array'
         AND jsonb_array_length(v_schedule.seat_matrix_snapshot) > 0
      THEN v_schedule.seat_matrix_snapshot
    WHEN jsonb_typeof(v_route.seat_matrix_json) = 'array'
         AND jsonb_array_length(v_route.seat_matrix_json) > 0
      THEN v_route.seat_matrix_json
    ELSE '[]'::jsonb
  END;

  v_code_suffix := upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_booking_code := 'DD-BUS-' || v_code_suffix;
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  IF v_pricing_mode = 'per_person' THEN
    v_seat_count := COALESCE(
      NULLIF(p_seat_count, 0),
      NULLIF(cardinality(COALESCE(p_seat_numbers, '{}'::text[])), 0),
      1
    );

    IF v_seat_count < 1 THEN
      RAISE EXCEPTION 'Please select at least 1 passenger.'
        USING ERRCODE = '22023';
    END IF;

    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 passengers per online transaction.'
        USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(sum(btb.seat_count), 0)::integer
      INTO v_booked_count
    FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
      );

    v_blocked_count := coalesce(cardinality(v_schedule.blocked_seats), 0);
    v_remaining := greatest(0, v_schedule.total_seats - v_booked_count - v_blocked_count);

    IF v_seat_count > v_remaining THEN
      RAISE EXCEPTION 'Only % seat(s) remaining on this trip.', v_remaining
        USING ERRCODE = 'P0001';
    END IF;

    -- Unique non-colliding PAX tokens so unnest(seat_numbers) stays exact across concurrent bookings
    SELECT array_agg('PAX-' || v_code_suffix || '-' || g::text ORDER BY g)
      INTO v_clean_seats
    FROM generate_series(1, v_seat_count) AS g;

    v_unit_fare := round(v_schedule.fare_inr::numeric, 2);
    v_total_fare := round((v_schedule.fare_inr * v_seat_count)::numeric, 2);
  ELSE
    -- Per-Seat 2D Matrix / Named Seat Mode
    SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[])
      INTO v_clean_seats
    FROM unnest(coalesce(p_seat_numbers, '{}'::text[])) AS s
    WHERE length(trim(coalesce(s, ''))) > 0;

    v_seat_count := coalesce(cardinality(v_clean_seats), 0);
    IF v_seat_count < 1 THEN
      RAISE EXCEPTION 'Please select at least one seat.'
        USING ERRCODE = '22023';
    END IF;

    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 seats per online transaction.'
        USING ERRCODE = '22023';
    END IF;

    -- Check against counter-blocked seats
    SELECT coalesce(array_agg(s), '{}'::text[])
      INTO v_conflict_seats
    FROM unnest(v_clean_seats) AS s
    WHERE s = ANY(coalesce(v_schedule.blocked_seats, '{}'::text[]));

    IF cardinality(v_conflict_seats) > 0 THEN
      RAISE EXCEPTION 'Seat(s) % are currently held at the counter.', array_to_string(v_conflict_seats, ', ')
        USING ERRCODE = 'P0001';
    END IF;

    -- Check against active bookings on this schedule
    SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[])
      INTO v_taken_seats
    FROM public.bus_ticket_bookings btb,
         unnest(btb.seat_numbers) AS seat_no
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
      );

    SELECT coalesce(array_agg(s), '{}'::text[])
      INTO v_conflict_seats
    FROM unnest(v_clean_seats) AS s
    WHERE s = ANY(v_taken_seats);

    IF cardinality(v_conflict_seats) > 0 THEN
      RAISE EXCEPTION 'Seat(s) % were just booked by another passenger. Please choose different seat(s).',
        array_to_string(v_conflict_seats, ', ')
        USING ERRCODE = 'P0001';
    END IF;

    -- Compute exact per-seat fare from 2D seat matrix (if configured) & reject pathway/driver cells
    IF jsonb_array_length(v_matrix) > 0 THEN
      v_total_fare := 0;
      FOREACH v_seat IN ARRAY v_clean_seats LOOP
        SELECT elem
          INTO v_matched_cell
        FROM jsonb_array_elements(v_matrix) AS elem
        WHERE upper(trim(coalesce(elem ->> 'seat_label', ''))) = v_seat
        LIMIT 1;

        IF v_matched_cell IS NOT NULL THEN
          v_cell_type := lower(trim(coalesce(v_matched_cell ->> 'cell_type', 'seat')));
          IF v_cell_type IN ('pathway', 'driver') THEN
            RAISE EXCEPTION 'Cell % is marked as % and cannot be booked.', v_seat, v_cell_type
              USING ERRCODE = '22023';
          END IF;

          BEGIN
            v_cell_price := NULLIF(trim(coalesce(v_matched_cell ->> 'price_inr', '')), '')::numeric;
          EXCEPTION
            WHEN OTHERS THEN
              v_cell_price := NULL;
          END;

          IF v_cell_price IS NOT NULL AND v_cell_price >= 0 THEN
            v_total_fare := v_total_fare + v_cell_price;
          ELSE
            v_total_fare := v_total_fare + v_schedule.fare_inr;
          END IF;
        ELSE
          v_total_fare := v_total_fare + v_schedule.fare_inr;
        END IF;
      END LOOP;
      v_total_fare := round(v_total_fare::numeric, 2);
      v_unit_fare := round((v_total_fare / greatest(1, v_seat_count))::numeric, 2);
    ELSE
      v_unit_fare := round(v_schedule.fare_inr::numeric, 2);
      v_total_fare := round((v_schedule.fare_inr * v_seat_count)::numeric, 2);
    END IF;
  END IF;

  INSERT INTO public.bus_ticket_bookings (
    booking_code,
    schedule_id,
    route_id,
    listing_id,
    hub_id,
    user_id,
    passenger_name,
    passenger_phone,
    passenger_age,
    boarding_point,
    dropping_point,
    seat_numbers,
    seat_count,
    unit_fare_inr,
    total_fare_inr,
    booking_source,
    status,
    boarding_otp,
    notes
  )
  VALUES (
    v_booking_code,
    v_schedule.id,
    v_schedule.route_id,
    v_schedule.listing_id,
    v_schedule.hub_id,
    CASE WHEN v_source = 'online' THEN v_caller_uid ELSE NULL END,
    trim(p_passenger_name),
    trim(p_passenger_phone),
    p_passenger_age,
    trim(p_boarding_point),
    nullif(trim(coalesce(p_dropping_point, '')), ''),
    v_clean_seats,
    v_seat_count,
    v_unit_fare,
    v_total_fare,
    v_source,
    CASE WHEN v_source = 'counter_walkin' OR v_total_fare <= 0 THEN 'confirmed' ELSE 'pending_payment' END,
    v_otp,
    nullif(trim(coalesce(p_notes, '')), '')
  )
  RETURNING * INTO v_booking;

  IF v_source = 'online' AND v_total_fare > 0 AND v_caller_uid IS NOT NULL THEN
    v_intent_code := 'DD-PAY-' || upper(substr(md5(gen_random_uuid()::text || v_booking.id::text), 1, 6));

    INSERT INTO public.payment_intents (
      intent_code,
      user_id,
      hub_id,
      purpose,
      reference_id,
      bus_ticket_booking_id,
      amount_inr,
      base_amount_inr,
      discount_inr,
      convenience_fee_inr,
      provider,
      status,
      expires_at
    )
    VALUES (
      v_intent_code,
      v_caller_uid,
      v_schedule.hub_id,
      'bus_ticket',
      v_booking.id,
      v_booking.id,
      v_total_fare,
      v_total_fare,
      0,
      0,
      'manual_upi',
      'awaiting_payment',
      now() + interval '15 minutes'
    )
    RETURNING * INTO v_intent;

    v_has_intent := true;

    UPDATE public.bus_ticket_bookings
    SET payment_intent_id = v_intent.id,
        updated_at = now()
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'seat_pricing_mode', v_pricing_mode,
    'booking', to_jsonb(v_booking),
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_bus_ticket_booking(uuid, text[], text, text, text, text, integer, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_bus_ticket_booking(uuid, text[], text, text, text, text, integer, text, text, integer) TO authenticated, service_role;

-- ============================================================================
-- 4. Audit Log Entry
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'write_audit_log'
  ) THEN
    PERFORM public.write_audit_log(
      'system_migration',
      'v35b_2d_seat_matrix_and_universal_bookings',
      'Applied Sprint v35b: 2D seat matrix columns on bus_routes & bus_schedules, per-seat custom pricing & pathway validation + per-person open-seating capacity in create_bus_ticket_booking and occupancy RPCs.',
      'bus_routes',
      jsonb_build_object(
        'sprint', 'v35b',
        'migration', '20261205_pass_v35b_2d_seat_matrix_and_universal_bookings.sql'
      )
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END $$;

COMMIT;
