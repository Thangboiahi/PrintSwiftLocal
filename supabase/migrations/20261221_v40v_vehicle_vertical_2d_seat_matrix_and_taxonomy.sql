-- =============================================================================
-- Migration: 20261221_v40v_vehicle_vertical_2d_seat_matrix_and_taxonomy.sql
-- Purpose:
--   1. Fix Layer 2 add-on stacking in public.get_effective_entitlements so
--      both max_vehicle_listings and legacy max_vehicles / vehicles.limit stack.
--   2. Align addon_extra_vehicles & vehicle_booking_starter subscription_plans
--      with the standalone vehicle_fleet root and max_vehicle_listings quota.
--   3. Extend public.vehicle_listings with subcategory_id (FK -> categories.id)
--      and seat_pricing_mode ('per_seat' | 'per_person').
--   4. Bridge public.bus_routes, public.bus_schedules, and
--      public.bus_ticket_bookings to support standalone vehicle_listing_id
--      (making listing_id nullable with CHECK (listing_id IS NOT NULL OR vehicle_listing_id IS NOT NULL)).
--   5. Add public.can_manage_vehicle_or_bus_route(p_listing_id, p_vehicle_listing_id)
--      and update RLS policies + create_bus_ticket_booking + verify_bus_boarding_otp.
--   6. Upsert vehicle_booking policy into public.payment_feature_policies.
--
-- Security & Hosted-Supabase Guardrails:
--   - Zero current_user inside SECURITY DEFINER functions.
--   - All SECURITY DEFINER functions set search_path = public, pg_temp.
--   - Checks auth.uid() and coalesce(auth.jwt() ->> 'role', '').
--   - Never leaks boarding_otp on verify_bus_boarding_otp.
--   - 100% idempotent; touches only project-owned objects.
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. FIX ADD-ON VEHICLE SLOT STACKING IN subscription_plans
-- =============================================================================

UPDATE public.subscription_plans
SET
  target_verticals = ARRAY['vehicle_fleet']::text[],
  applicable_root_keys = ARRAY['vehicle_fleet']::text[],
  addon_type = 'vehicle_pack',
  limits = COALESCE(limits, '{}'::jsonb)
    || jsonb_build_object(
      'max_vehicle_listings', COALESCE(
        NULLIF((limits ->> 'max_vehicle_listings')::integer, 0),
        NULLIF((limits ->> 'max_vehicles')::integer, 0),
        3
      )
    ),
  entitlements = COALESCE(entitlements, '{}'::jsonb)
    || jsonb_build_object(
      'allowed_listing_types', jsonb_build_array('vehicle_fleet'),
      'allowed_root_keys', jsonb_build_array('vehicle_fleet'),
      'max_vehicle_listings', COALESCE(
        NULLIF((entitlements ->> 'max_vehicle_listings')::integer, 0),
        NULLIF((entitlements #>> '{vehicles,limit}')::integer, 0),
        3
      )
    ),
  updated_at = now()
WHERE slug = 'addon_extra_vehicles';

UPDATE public.subscription_plans
SET
  target_verticals = ARRAY['vehicle_fleet']::text[],
  applicable_root_keys = ARRAY['vehicle_fleet']::text[],
  entitlements = COALESCE(entitlements, '{}'::jsonb)
    || jsonb_build_object(
      'allowed_listing_types', jsonb_build_array('vehicle_fleet'),
      'allowed_root_keys', jsonb_build_array('vehicle_fleet')
    ),
  updated_at = now()
WHERE slug = 'vehicle_booking_starter';

-- Patch Layer 2 of get_effective_entitlements dynamically so both
-- max_vehicle_listings and legacy max_vehicles / vehicles.limit stack cleanly.
DO $$
DECLARE
  v_def text;
  v_old text := 'v_raw := COALESCE(v_ent ->> ''max_vehicle_listings'', v_lim ->> ''max_vehicle_listings'');';
  v_new text := 'v_raw := COALESCE(v_ent ->> ''max_vehicle_listings'', v_ent #>> ''{vehicles,limit}'', v_lim ->> ''max_vehicle_listings'', v_lim ->> ''max_vehicles'');';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'get_effective_entitlements'
    AND pg_get_function_identity_arguments(p.oid) = 'p_user_id uuid, p_listing_id uuid';

  IF v_def IS NOT NULL AND position(v_old IN v_def) > 0 THEN
    v_def := replace(v_def, v_old, v_new);
    EXECUTE v_def;
  END IF;
END $$;

-- =============================================================================
-- §2. EXTEND public.vehicle_listings (subcategory_id + seat_pricing_mode)
-- =============================================================================

ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS subcategory_id uuid,
  ADD COLUMN IF NOT EXISTS seat_pricing_mode text NOT NULL DEFAULT 'per_seat';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_category_id_fkey'
  ) THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_category_id_fkey
      FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_subcategory_id_fkey'
  ) THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_subcategory_id_fkey
      FOREIGN KEY (subcategory_id) REFERENCES public.categories(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_listings_seat_pricing_mode_v40v_chk'
  ) THEN
    ALTER TABLE public.vehicle_listings
      ADD CONSTRAINT vehicle_listings_seat_pricing_mode_v40v_chk
      CHECK (seat_pricing_mode IN ('per_seat', 'per_person'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_vehicle_listings_category_id_v40v
  ON public.vehicle_listings (category_id) WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vehicle_listings_subcategory_id_v40v
  ON public.vehicle_listings (subcategory_id) WHERE subcategory_id IS NOT NULL;

-- =============================================================================
-- §3. BRIDGE bus_routes, bus_schedules & bus_ticket_bookings TO vehicle_listing_id
-- =============================================================================

ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS vehicle_listing_id uuid;
ALTER TABLE public.bus_routes
  ALTER COLUMN listing_id DROP NOT NULL;

ALTER TABLE public.bus_schedules
  ADD COLUMN IF NOT EXISTS vehicle_listing_id uuid;
ALTER TABLE public.bus_schedules
  ALTER COLUMN listing_id DROP NOT NULL;

ALTER TABLE public.bus_ticket_bookings
  ADD COLUMN IF NOT EXISTS vehicle_listing_id uuid;
ALTER TABLE public.bus_ticket_bookings
  ALTER COLUMN listing_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_routes_vehicle_listing_id_v40v_fkey') THEN
    ALTER TABLE public.bus_routes
      ADD CONSTRAINT bus_routes_vehicle_listing_id_v40v_fkey
      FOREIGN KEY (vehicle_listing_id) REFERENCES public.vehicle_listings(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_routes_owner_target_v40v_chk') THEN
    ALTER TABLE public.bus_routes
      ADD CONSTRAINT bus_routes_owner_target_v40v_chk
      CHECK (listing_id IS NOT NULL OR vehicle_listing_id IS NOT NULL);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_schedules_vehicle_listing_id_v40v_fkey') THEN
    ALTER TABLE public.bus_schedules
      ADD CONSTRAINT bus_schedules_vehicle_listing_id_v40v_fkey
      FOREIGN KEY (vehicle_listing_id) REFERENCES public.vehicle_listings(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_schedules_owner_target_v40v_chk') THEN
    ALTER TABLE public.bus_schedules
      ADD CONSTRAINT bus_schedules_owner_target_v40v_chk
      CHECK (listing_id IS NOT NULL OR vehicle_listing_id IS NOT NULL);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_ticket_bookings_vehicle_listing_id_v40v_fkey') THEN
    ALTER TABLE public.bus_ticket_bookings
      ADD CONSTRAINT bus_ticket_bookings_vehicle_listing_id_v40v_fkey
      FOREIGN KEY (vehicle_listing_id) REFERENCES public.vehicle_listings(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_ticket_bookings_owner_target_v40v_chk') THEN
    ALTER TABLE public.bus_ticket_bookings
      ADD CONSTRAINT bus_ticket_bookings_owner_target_v40v_chk
      CHECK (listing_id IS NOT NULL OR vehicle_listing_id IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bus_routes_vehicle_listing_id_v40v
  ON public.bus_routes (vehicle_listing_id) WHERE vehicle_listing_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bus_schedules_vehicle_listing_id_v40v
  ON public.bus_schedules (vehicle_listing_id) WHERE vehicle_listing_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bus_ticket_bookings_vehicle_listing_id_v40v
  ON public.bus_ticket_bookings (vehicle_listing_id) WHERE vehicle_listing_id IS NOT NULL;

-- =============================================================================
-- §4. UNIFIED AUTHORIZATION HELPER & RLS UPDATES
-- =============================================================================

CREATE OR REPLACE FUNCTION public.can_manage_vehicle_or_bus_route(
  p_listing_id uuid DEFAULT NULL,
  p_vehicle_listing_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (
      auth.uid() IS NOT NULL
      AND (
        public.is_super_admin()
        OR public.is_pnd_admin(auth.uid())
        OR (
          p_listing_id IS NOT NULL
          AND (
            public.can_manage_bus_listing_v33a(p_listing_id)
            OR EXISTS (
              SELECT 1 FROM public.listings l
              WHERE l.id = p_listing_id
                AND l.hub_id IS NOT NULL
                AND public.is_hub_manager_for(l.hub_id)
            )
          )
        )
        OR (
          p_vehicle_listing_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.vehicle_listings vl
            LEFT JOIN public.drivers d ON d.id = vl.driver_id
            WHERE vl.id = p_vehicle_listing_id
              AND (
                vl.owner_id = auth.uid()
                OR d.profile_id = auth.uid()
                OR (vl.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(vl.origin_hub_id))
                OR (
                  vl.linked_listing_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1 FROM public.staff_delegations sd
                    WHERE sd.listing_id = vl.linked_listing_id
                      AND sd.staff_id = auth.uid()
                      AND coalesce(sd.status, 'active') = 'active'
                  )
                )
                OR EXISTS (
                  SELECT 1 FROM public.staff_delegations sd
                  WHERE sd.owner_id = vl.owner_id
                    AND sd.staff_id = auth.uid()
                    AND coalesce(sd.status, 'active') = 'active'
                    AND (
                      coalesce(sd.vertical_scopes, '[]'::jsonb) ?| ARRAY['bookings', 'booking_checkin', 'vehicles', 'vehicle_fleet', 'fleet']
                      OR coalesce((sd.permissions ->> 'booking_checkin')::boolean, false)
                      OR coalesce((sd.permissions ->> 'manage_bookings')::boolean, false)
                      OR coalesce((sd.permissions ->> 'manage_vehicles')::boolean, false)
                      OR coalesce((sd.permissions ->> 'check_in')::boolean, false)
                    )
                )
              )
          )
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_manage_vehicle_or_bus_route(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_vehicle_or_bus_route(uuid, uuid) TO anon, authenticated, service_role;

-- Update RLS policies on bus_routes
DROP POLICY IF EXISTS bus_routes_operator_manage_v33a ON public.bus_routes;
CREATE POLICY bus_routes_operator_manage_v33a
  ON public.bus_routes
  FOR ALL
  TO authenticated
  USING (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id))
  WITH CHECK (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id));

DROP POLICY IF EXISTS bus_routes_public_select_v33a ON public.bus_routes;
CREATE POLICY bus_routes_public_select_v33a
  ON public.bus_routes
  FOR SELECT
  TO public
  USING (is_active = true OR public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id));

-- Update RLS policies on bus_schedules
DROP POLICY IF EXISTS bus_schedules_operator_manage_v33a ON public.bus_schedules;
CREATE POLICY bus_schedules_operator_manage_v33a
  ON public.bus_schedules
  FOR ALL
  TO authenticated
  USING (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id))
  WITH CHECK (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id));

DROP POLICY IF EXISTS bus_schedules_public_select_v33a ON public.bus_schedules;
CREATE POLICY bus_schedules_public_select_v33a
  ON public.bus_schedules
  FOR SELECT
  TO public
  USING (status <> 'cancelled' OR public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id));

-- Update RLS policies on bus_ticket_bookings
DROP POLICY IF EXISTS bus_ticket_bookings_operator_manage_v33a ON public.bus_ticket_bookings;
CREATE POLICY bus_ticket_bookings_operator_manage_v33a
  ON public.bus_ticket_bookings
  FOR ALL
  TO authenticated
  USING (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id))
  WITH CHECK (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id));

DROP POLICY IF EXISTS bus_ticket_bookings_passenger_select_v33a ON public.bus_ticket_bookings;
CREATE POLICY bus_ticket_bookings_passenger_select_v33a
  ON public.bus_ticket_bookings
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id));

-- =============================================================================
-- §5. UPGRADE create_bus_ticket_booking & verify_bus_boarding_otp
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_bus_ticket_booking(
  p_schedule_id uuid,
  p_seat_numbers text[],
  p_passenger_name text,
  p_passenger_phone text,
  p_boarding_point text,
  p_dropping_point text DEFAULT NULL::text,
  p_passenger_age integer DEFAULT NULL::integer,
  p_booking_source text DEFAULT 'online'::text,
  p_notes text DEFAULT NULL::text,
  p_seat_count integer DEFAULT NULL::integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_schedule public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_vehicle_listing_id uuid;
  v_hub_id uuid;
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

  SELECT * INTO v_schedule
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

  SELECT * INTO v_route
  FROM public.bus_routes
  WHERE id = v_schedule.route_id;

  v_vehicle_listing_id := COALESCE(v_schedule.vehicle_listing_id, v_route.vehicle_listing_id);

  IF v_source = 'counter_walkin'
     AND v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(
       COALESCE(v_schedule.listing_id, v_route.listing_id),
       v_vehicle_listing_id
     ) THEN
    RAISE EXCEPTION 'Forbidden: Only the operator, delegated staff, Hub Manager, or super admin can issue counter walk-in tickets.'
      USING ERRCODE = '42501';
  END IF;

  v_hub_id := COALESCE(v_schedule.hub_id, v_route.hub_id);
  IF v_hub_id IS NULL AND v_vehicle_listing_id IS NOT NULL THEN
    SELECT origin_hub_id INTO v_hub_id
    FROM public.vehicle_listings
    WHERE id = v_vehicle_listing_id;
  END IF;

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
      RAISE EXCEPTION 'Please select at least 1 passenger.' USING ERRCODE = '22023';
    END IF;

    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 passengers per online transaction.' USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(sum(btb.seat_count), 0)::integer
      INTO v_booked_count
    FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id))
      );

    v_blocked_count := coalesce(cardinality(v_schedule.blocked_seats), 0);
    v_remaining := greatest(0, v_schedule.total_seats - v_booked_count - v_blocked_count);

    IF v_seat_count > v_remaining THEN
      RAISE EXCEPTION 'Only % seat(s) remaining on this trip.', v_remaining USING ERRCODE = 'P0001';
    END IF;

    SELECT array_agg('PAX-' || v_code_suffix || '-' || g::text ORDER BY g)
      INTO v_clean_seats
    FROM generate_series(1, v_seat_count) AS g;

    v_unit_fare := round(v_schedule.fare_inr::numeric, 2);
    v_total_fare := round((v_schedule.fare_inr * v_seat_count)::numeric, 2);
  ELSE
    SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[])
      INTO v_clean_seats
    FROM unnest(coalesce(p_seat_numbers, '{}'::text[])) AS s
    WHERE length(trim(coalesce(s, ''))) > 0;

    v_seat_count := coalesce(cardinality(v_clean_seats), 0);
    IF v_seat_count < 1 THEN
      RAISE EXCEPTION 'Please select at least one seat.' USING ERRCODE = '22023';
    END IF;

    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 seats per online transaction.' USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(array_agg(s), '{}'::text[])
      INTO v_conflict_seats
    FROM unnest(v_clean_seats) AS s
    WHERE s = ANY(coalesce(v_schedule.blocked_seats, '{}'::text[]));

    IF cardinality(v_conflict_seats) > 0 THEN
      RAISE EXCEPTION 'Seat(s) % are currently held at the counter.', array_to_string(v_conflict_seats, ', ')
        USING ERRCODE = 'P0001';
    END IF;

    SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[])
      INTO v_taken_seats
    FROM public.bus_ticket_bookings btb,
         unnest(btb.seat_numbers) AS seat_no
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id))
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

    IF jsonb_array_length(v_matrix) > 0 THEN
      v_total_fare := 0;
      FOREACH v_seat IN ARRAY v_clean_seats LOOP
        SELECT elem INTO v_matched_cell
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
          EXCEPTION WHEN OTHERS THEN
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
    vehicle_listing_id,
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
    COALESCE(v_schedule.listing_id, v_route.listing_id),
    v_vehicle_listing_id,
    v_hub_id,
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
      v_hub_id,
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
    'booking', to_jsonb(v_booking) || jsonb_build_object('boarding_otp', v_otp),
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_bus_ticket_booking(uuid, text[], text, text, text, text, integer, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_bus_ticket_booking(uuid, text[], text, text, text, text, integer, text, text, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.verify_bus_boarding_otp(p_booking_id uuid, p_otp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_booking public.bus_ticket_bookings%ROWTYPE;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_booking
  FROM public.bus_ticket_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus ticket booking not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role' AND NOT public.can_manage_vehicle_or_bus_route(v_booking.listing_id, v_booking.vehicle_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: You cannot verify boarding for this bus or vehicle route.' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status = 'pending_payment' THEN
    RAISE EXCEPTION 'Payment not yet confirmed for this ticket — it cannot board until the payment is approved.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_booking.status <> 'confirmed' THEN
    RAISE EXCEPTION 'Ticket cannot be boarded in current status (%).', v_booking.status
      USING ERRCODE = 'P0001';
  END IF;

  IF trim(coalesce(p_otp, '')) = '' OR trim(coalesce(p_otp, '')) <> trim(coalesce(v_booking.boarding_otp, '')) THEN
    RAISE EXCEPTION 'Invalid 4-digit boarding OTP.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.bus_ticket_bookings
  SET
    status = 'boarded',
    boarded_at = now(),
    updated_at = now()
  WHERE id = v_booking.id
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking) - 'boarding_otp');
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_bus_boarding_otp(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_bus_boarding_otp(uuid, text) TO authenticated, service_role;

-- =============================================================================
-- §6. PAYMENT FEATURE POLICY FOR vehicle_booking
-- =============================================================================

INSERT INTO public.payment_feature_policies (
  scope_key,
  scope_type,
  label,
  upi_enabled,
  manual_enabled,
  escrow_required,
  allow_listing_override,
  updated_at
)
VALUES (
  'vehicle_booking',
  'feature',
  'Vehicle & Fleet Charter Bookings',
  true,
  true,
  true,
  true,
  now()
)
ON CONFLICT (scope_key) DO UPDATE SET
  label = EXCLUDED.label,
  upi_enabled = EXCLUDED.upi_enabled,
  manual_enabled = EXCLUDED.manual_enabled,
  escrow_required = EXCLUDED.escrow_required,
  allow_listing_override = EXCLUDED.allow_listing_override,
  updated_at = now();

COMMIT;
