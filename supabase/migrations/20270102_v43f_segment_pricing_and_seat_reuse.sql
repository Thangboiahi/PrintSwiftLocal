-- =============================================================================
-- Sprint v43f: Waypoint-to-Waypoint Segment Pricing, Segment-Aware Seat Reuse,
-- Major Endpoints & Route Branch Variant Duplication
-- Idempotent atomic migration for public.bus_routes, bus_ticket_bookings & RPCs
-- =============================================================================

BEGIN;

-- 1. Segment pricing, explicit pair overrides & seat-reuse policy on bus_routes
ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS min_segment_fare_inr numeric(10,2) NOT NULL DEFAULT 100
    CHECK (min_segment_fare_inr >= 0),
  ADD COLUMN IF NOT EXISTS stop_pair_fares_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS allow_segment_seat_reuse boolean NOT NULL DEFAULT true;

-- Allow unlinked Shared Route Library branch variants owned via owner_id
ALTER TABLE public.bus_routes
  DROP CONSTRAINT IF EXISTS bus_routes_owner_target_v40v_chk;
ALTER TABLE public.bus_routes
  ADD CONSTRAINT bus_routes_owner_target_v40v_chk
  CHECK ((listing_id IS NOT NULL) OR (vehicle_listing_id IS NOT NULL) OR (owner_id IS NOT NULL));

COMMENT ON COLUMN public.bus_routes.waypoints IS
  'Ordered intermediate stops JSONB array. Each item supports: stop_name, locality, hub_id, offset_mins, boarding_allowed, dropping_allowed, segment_fare_from_origin_inr, distance_km, fare_mode (relative_delta|fixed), fare_delta_inr, is_major_endpoint (boolean), lat, lng.';

COMMENT ON COLUMN public.bus_routes.stop_pair_fares_json IS
  'Optional explicit segment fare overrides keyed by "boardIdx:dropIdx" (0 = origin, 1..N = waypoints, N+1 = destination), e.g. {"1:2": 450, "2:4": 250}.';

COMMENT ON COLUMN public.bus_routes.allow_segment_seat_reuse IS
  'When true, non-overlapping segment bookings may share the same seat on a trip (e.g. 0->1 and 1->4).';

-- 2. Segment bounds on bus_ticket_bookings + clean backfill for existing rows
ALTER TABLE public.bus_ticket_bookings
  ADD COLUMN IF NOT EXISTS boarding_stop_index integer NOT NULL DEFAULT 0
    CHECK (boarding_stop_index >= 0),
  ADD COLUMN IF NOT EXISTS dropping_stop_index integer;

UPDATE public.bus_ticket_bookings btb
SET dropping_stop_index = GREATEST(
  1,
  CASE
    WHEN br.waypoints IS NOT NULL AND jsonb_typeof(br.waypoints) = 'array'
      THEN 1 + jsonb_array_length(br.waypoints)
    ELSE 1
  END
)
FROM public.bus_routes br
WHERE br.id = btb.route_id
  AND btb.dropping_stop_index IS NULL;

-- Any orphan fallback where route_id wasn't matched
UPDATE public.bus_ticket_bookings
SET dropping_stop_index = 1
WHERE dropping_stop_index IS NULL;

CREATE INDEX IF NOT EXISTS idx_bus_ticket_bookings_segment_occ_v43f
  ON public.bus_ticket_bookings (schedule_id, status, boarding_stop_index, dropping_stop_index);

-- 3. Preserve is_major_endpoint inside stops_snapshot builder
CREATE OR REPLACE FUNCTION public._v42i_build_stops_snapshot(
  p_route bus_routes,
  p_travel_date date,
  p_departure_time time without time zone,
  p_buffer_mins integer DEFAULT 0,
  p_fare_mode text DEFAULT 'route_default'::text,
  p_fare_value numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_dep_ts timestamp := p_travel_date + p_departure_time;
  v_dur integer := greatest(15, coalesce(p_route.estimated_duration_mins, 120));
  v_buf integer := greatest(-120, least(360, coalesce(p_buffer_mins, 0)));
  v_stops jsonb := '[]'::jsonb;
  v_wp jsonb;
  v_off integer;
  v_ts timestamp;
  v_eff_base numeric;
  v_seg numeric;
  v_dist numeric;
BEGIN
  v_eff_base := public._v42i_adjust_fare(coalesce(p_route.base_fare_inr, 0), p_fare_mode, p_fare_value);

  v_stops := v_stops || jsonb_build_array(jsonb_build_object(
    'stop_name', p_route.origin_city,
    'kind', 'origin',
    'offset_mins', 0,
    'distance_km', 0,
    'eta_date', to_char(v_dep_ts, 'YYYY-MM-DD'),
    'eta_time', to_char(v_dep_ts, 'HH24:MI'),
    'day_offset', 0,
    'boarding_allowed', true,
    'dropping_allowed', false,
    'is_major_endpoint', true,
    'segment_fare_from_origin_inr', 0
  ));

  IF p_route.waypoints IS NOT NULL AND jsonb_typeof(p_route.waypoints) = 'array' THEN
    FOR v_wp IN SELECT elem FROM jsonb_array_elements(p_route.waypoints) AS elem LOOP
      v_off := greatest(0, coalesce(NULLIF(v_wp->>'offset_mins', '')::integer, 0)) + v_buf;
      v_ts := v_dep_ts + make_interval(mins => greatest(0, v_off));
      IF lower(btrim(coalesce(v_wp->>'fare_mode', ''))) = 'relative_delta'
         AND NULLIF(btrim(coalesce(v_wp->>'fare_delta_inr', '')), '') IS NOT NULL THEN
        v_seg := public._v43e_resolve_waypoint_fare(v_wp, v_eff_base);
      ELSE
        v_seg := CASE
          WHEN NULLIF(btrim(coalesce(v_wp->>'segment_fare_from_origin_inr', '')), '') IS NOT NULL
            THEN public._v42i_adjust_fare((v_wp->>'segment_fare_from_origin_inr')::numeric, p_fare_mode, p_fare_value)
          ELSE NULL
        END;
      END IF;
      BEGIN
        v_dist := NULLIF(btrim(coalesce(v_wp->>'distance_km', '')), '')::numeric;
      EXCEPTION WHEN OTHERS THEN
        v_dist := NULL;
      END;
      v_stops := v_stops || jsonb_build_array(jsonb_build_object(
        'stop_name', coalesce(v_wp->>'stop_name', ''),
        'locality', v_wp->>'locality',
        'kind', 'waypoint',
        'offset_mins', v_off,
        'distance_km', CASE WHEN v_dist IS NOT NULL AND v_dist >= 0 THEN round(v_dist, 1) ELSE NULL END,
        'eta_date', to_char(v_ts, 'YYYY-MM-DD'),
        'eta_time', to_char(v_ts, 'HH24:MI'),
        'day_offset', (v_ts::date - p_travel_date),
        'boarding_allowed', coalesce((v_wp->>'boarding_allowed')::boolean, true),
        'dropping_allowed', coalesce((v_wp->>'dropping_allowed')::boolean, true),
        'is_major_endpoint', coalesce((v_wp->>'is_major_endpoint')::boolean, false),
        'fare_mode', NULLIF(btrim(coalesce(v_wp->>'fare_mode', '')), ''),
        'fare_delta_inr', CASE
          WHEN NULLIF(btrim(coalesce(v_wp->>'fare_delta_inr', '')), '') IS NOT NULL
            THEN (btrim(v_wp->>'fare_delta_inr'))::numeric
          ELSE NULL
        END,
        'segment_fare_from_origin_inr', v_seg
      ));
    END LOOP;
  END IF;

  v_off := greatest(0, v_dur + v_buf);
  v_ts := v_dep_ts + make_interval(mins => v_off);
  v_stops := v_stops || jsonb_build_array(jsonb_build_object(
    'stop_name', p_route.destination_city,
    'kind', 'destination',
    'offset_mins', v_off,
    'distance_km', p_route.route_distance_km,
    'eta_date', to_char(v_ts, 'YYYY-MM-DD'),
    'eta_time', to_char(v_ts, 'HH24:MI'),
    'day_offset', (v_ts::date - p_travel_date),
    'boarding_allowed', false,
    'dropping_allowed', true,
    'is_major_endpoint', true,
    'segment_fare_from_origin_inr', v_eff_base
  ));

  RETURN v_stops;
END;
$function$;

-- 4. Pure SQL helper: public._v43f_resolve_segment_fare
CREATE OR REPLACE FUNCTION public._v43f_resolve_segment_fare(
  p_route_id uuid,
  p_board_idx integer,
  p_drop_idx integer,
  p_effective_base_fare numeric DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_route public.bus_routes%ROWTYPE;
  v_eff_base numeric(10,2);
  v_min_fare numeric(10,2);
  v_ordered jsonb := '[]'::jsonb;
  v_wp jsonb;
  v_stop_name text;
  v_last_idx integer := 0;
  v_pair_key text;
  v_pair_raw text;
  v_pair_fare numeric(10,2);
  v_b_stop jsonb;
  v_d_stop jsonb;
  v_b_fare numeric;
  v_d_fare numeric;
  v_diff numeric;
  v_b_dist numeric;
  v_d_dist numeric;
  v_total_dist numeric;
  v_ratio_fare numeric;
BEGIN
  IF p_board_idx IS NULL OR p_drop_idx IS NULL OR p_board_idx < 0 OR p_drop_idx <= p_board_idx THEN
    RAISE EXCEPTION 'Invalid segment indices: dropping stop index (%) must be greater than boarding stop index (%).', p_drop_idx, p_board_idx
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002';
  END IF;

  v_eff_base := GREATEST(0::numeric, round(coalesce(p_effective_base_fare, v_route.base_fare_inr, 0), 2));
  v_min_fare := GREATEST(0::numeric, round(coalesce(v_route.min_segment_fare_inr, 100), 2));

  -- Build canonical ordered stops: [origin (0), ...waypoints (1..N), destination (N+1)]
  v_ordered := jsonb_build_array(jsonb_build_object(
    'stop_name', v_route.origin_city,
    'distance_km', 0,
    'fare_mode', 'fixed',
    'segment_fare_from_origin_inr', 0
  ));

  IF v_route.waypoints IS NOT NULL AND jsonb_typeof(v_route.waypoints) = 'array' THEN
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_route.waypoints) LOOP
      v_stop_name := trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', ''));
      CONTINUE WHEN v_stop_name = '';
      v_ordered := v_ordered || jsonb_build_array(v_wp);
    END LOOP;
  END IF;

  v_ordered := v_ordered || jsonb_build_array(jsonb_build_object(
    'stop_name', v_route.destination_city,
    'distance_km', v_route.route_distance_km,
    'fare_mode', 'fixed',
    'segment_fare_from_origin_inr', v_eff_base
  ));

  v_last_idx := jsonb_array_length(v_ordered) - 1;
  IF p_drop_idx > v_last_idx THEN
    RAISE EXCEPTION 'Dropping stop index (%) exceeds route stop count (%).', p_drop_idx, v_last_idx
      USING ERRCODE = '22023';
  END IF;

  -- Priority 1: Explicit stop-pair override in stop_pair_fares_json["boardIdx:dropIdx"]
  v_pair_key := p_board_idx::text || ':' || p_drop_idx::text;
  IF v_route.stop_pair_fares_json IS NOT NULL
     AND jsonb_typeof(v_route.stop_pair_fares_json) = 'object'
     AND v_route.stop_pair_fares_json ? v_pair_key THEN
    v_pair_raw := NULLIF(btrim(coalesce(v_route.stop_pair_fares_json ->> v_pair_key, '')), '');
    IF v_pair_raw IS NOT NULL THEN
      BEGIN
        v_pair_fare := v_pair_raw::numeric;
        IF v_pair_fare >= 0 THEN
          RETURN round(v_pair_fare, 2);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;
  END IF;

  -- Priority 2: Full corridor returns effective base fare directly
  IF p_board_idx = 0 AND p_drop_idx = v_last_idx THEN
    RETURN v_eff_base;
  END IF;

  v_b_stop := v_ordered -> p_board_idx;
  v_d_stop := v_ordered -> p_drop_idx;

  -- Priority 3a: Difference between resolved fare_from_origin values (rounded to nearest ₹10, >= min_segment_fare_inr)
  IF p_board_idx = 0 THEN
    v_b_fare := 0;
  ELSE
    v_b_fare := public._v43e_resolve_waypoint_fare(v_b_stop, v_eff_base);
  END IF;

  IF p_drop_idx = v_last_idx THEN
    v_d_fare := v_eff_base;
  ELSE
    v_d_fare := public._v43e_resolve_waypoint_fare(v_d_stop, v_eff_base);
  END IF;

  IF v_b_fare IS NOT NULL AND v_d_fare IS NOT NULL THEN
    v_diff := v_d_fare - v_b_fare;
    -- Only trust difference if positive AND not degenerate (i.e. relative delta didn't clamp to 0 against a lower schedule fare)
    IF v_diff > 0 AND (p_board_idx = 0 OR v_b_fare > 0) THEN
      RETURN GREATEST(v_min_fare, round(v_diff / 10.0) * 10);
    END IF;
  END IF;

  -- Priority 3b: Cumulative highway distance_km ratio
  BEGIN
    v_total_dist := coalesce(NULLIF(v_route.route_distance_km, 0), NULLIF(btrim(coalesce(v_ordered -> v_last_idx ->> 'distance_km', '')), '')::numeric);
    v_b_dist := CASE WHEN p_board_idx = 0 THEN 0 ELSE NULLIF(btrim(coalesce(v_b_stop ->> 'distance_km', '')), '')::numeric END;
    v_d_dist := CASE WHEN p_drop_idx = v_last_idx THEN v_total_dist ELSE NULLIF(btrim(coalesce(v_d_stop ->> 'distance_km', '')), '')::numeric END;
  EXCEPTION WHEN OTHERS THEN
    v_total_dist := NULL; v_b_dist := NULL; v_d_dist := NULL;
  END;

  IF v_total_dist IS NOT NULL AND v_total_dist > 0
     AND v_b_dist IS NOT NULL AND v_d_dist IS NOT NULL AND v_d_dist > v_b_dist THEN
    v_ratio_fare := ((v_d_dist - v_b_dist) / v_total_dist) * v_eff_base;
    RETURN GREATEST(v_min_fare, round(v_ratio_fare / 10.0) * 10);
  END IF;

  -- Priority 3c: Stop-index proportional fallback
  v_ratio_fare := ((p_drop_idx - p_board_idx)::numeric / GREATEST(1, v_last_idx)::numeric) * v_eff_base;
  RETURN GREATEST(v_min_fare, round(v_ratio_fare / 10.0) * 10);
END;
$function$;

GRANT EXECUTE ON FUNCTION public._v43f_resolve_segment_fare(uuid, integer, integer, numeric)
  TO anon, authenticated, service_role;

-- 5. Upgrade get_bus_schedule_seat_map with trailing optional segment bounds
DROP FUNCTION IF EXISTS public.get_bus_schedule_seat_map(uuid);

CREATE OR REPLACE FUNCTION public.get_bus_schedule_seat_map(
  p_schedule_id uuid,
  p_boarding_stop_index integer DEFAULT NULL,
  p_dropping_stop_index integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_schedule public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_pricing_mode text := 'per_seat';
  v_matrix jsonb := '[]'::jsonb;
  v_booked_seats text[] := '{}'::text[];
  v_booked_count integer := 0;
  v_blocked_count integer := 0;
  v_available_count integer := 0;
  v_allow_reuse boolean := true;
  v_use_segment boolean := false;
BEGIN
  SELECT * INTO v_schedule FROM public.bus_schedules WHERE id = p_schedule_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'booked_seats', '[]'::jsonb,
      'blocked_seats', '[]'::jsonb,
      'total_seats', 0,
      'booked_count', 0,
      'available_count', 0,
      'seat_pricing_mode', 'per_seat',
      'seat_matrix_snapshot', '[]'::jsonb,
      'allow_segment_seat_reuse', true
    );
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = v_schedule.route_id;
  v_allow_reuse := coalesce(v_route.allow_segment_seat_reuse, true);
  v_use_segment := (
    v_allow_reuse
    AND p_boarding_stop_index IS NOT NULL
    AND p_dropping_stop_index IS NOT NULL
    AND p_boarding_stop_index >= 0
    AND p_dropping_stop_index > p_boarding_stop_index
  );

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
      OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id))
    )
    AND (
      NOT v_use_segment
      OR (
        btb.boarding_stop_index < p_dropping_stop_index
        AND p_boarding_stop_index < COALESCE(btb.dropping_stop_index, 999)
      )
    );

  v_blocked_count := coalesce(cardinality(v_schedule.blocked_seats), 0);

  IF v_pricing_mode = 'per_person' THEN
    SELECT coalesce(sum(btb.seat_count), 0)::integer
      INTO v_booked_count
    FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id))
      )
      AND (
        NOT v_use_segment
        OR (
          btb.boarding_stop_index < p_dropping_stop_index
          AND p_boarding_stop_index < COALESCE(btb.dropping_stop_index, 999)
        )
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
    'seat_matrix_snapshot', v_matrix,
    'allow_segment_seat_reuse', v_allow_reuse,
    'min_segment_fare_inr', coalesce(v_route.min_segment_fare_inr, 100),
    'boarding_stop_index', CASE WHEN v_use_segment THEN p_boarding_stop_index ELSE NULL END,
    'dropping_stop_index', CASE WHEN v_use_segment THEN p_dropping_stop_index ELSE NULL END
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_bus_schedule_seat_map(uuid, integer, integer)
  TO anon, authenticated, service_role;

-- 6. Upgrade create_bus_ticket_booking with segment indices, overlap check & authoritative segment fare
DROP FUNCTION IF EXISTS public.create_bus_ticket_booking(
  uuid, text[], text, text, text, text, integer, text, text, integer,
  text, double precision, double precision, text, text,
  text, double precision, double precision, text, text
);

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
  p_seat_count integer DEFAULT NULL::integer,
  p_pickup_mode text DEFAULT 'standard_stop'::text,
  p_custom_pickup_lat double precision DEFAULT NULL::double precision,
  p_custom_pickup_lng double precision DEFAULT NULL::double precision,
  p_custom_pickup_address text DEFAULT NULL::text,
  p_custom_pickup_landmark text DEFAULT NULL::text,
  p_dropoff_mode text DEFAULT 'standard_stop'::text,
  p_custom_dropoff_lat double precision DEFAULT NULL::double precision,
  p_custom_dropoff_lng double precision DEFAULT NULL::double precision,
  p_custom_dropoff_address text DEFAULT NULL::text,
  p_custom_dropoff_landmark text DEFAULT NULL::text,
  p_boarding_stop_index integer DEFAULT 0,
  p_dropping_stop_index integer DEFAULT NULL::integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
  v_segment_base_fare numeric(10,2) := 0;
  v_matrix_base numeric(10,2) := 0;
  v_seat text;
  v_matched_cell jsonb;
  v_cell_type text;
  v_cell_price numeric(10,2);
  v_tier_delta numeric(10,2);
  v_source text := lower(trim(coalesce(p_booking_source, 'online')));
  v_booking_code text;
  v_code_suffix text;
  v_intent_code text;
  v_otp text;
  v_booking public.bus_ticket_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_has_intent boolean := false;
  v_ordered_stops jsonb := '[]'::jsonb;
  v_wp jsonb;
  v_last_idx integer := 1;
  v_b_idx integer := NULL;
  v_d_idx integer := NULL;
  v_idx integer := 0;
  v_b_norm text := lower(trim(coalesce(p_boarding_point, '')));
  v_d_norm text := lower(trim(coalesce(p_dropping_point, '')));
  v_stop_name text;
  v_allow_reuse boolean := true;
  v_is_full_route boolean := true;
  v_pickup_mode text := CASE WHEN lower(trim(coalesce(p_pickup_mode, ''))) = 'custom_home' THEN 'custom_home' ELSE 'standard_stop' END;
  v_dropoff_mode text := CASE WHEN lower(trim(coalesce(p_dropoff_mode, ''))) = 'custom_home' THEN 'custom_home' ELSE 'standard_stop' END;
  v_pickup_fee numeric(10,2) := 0;
  v_dropoff_fee numeric(10,2) := 0;
  v_anchor_lat double precision;
  v_anchor_lng double precision;
  v_dist_km double precision;
  v_dest_lat double precision;
  v_dest_lng double precision;
  v_resolved_board_name text;
  v_resolved_drop_name text;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to book a bus ticket.' USING ERRCODE = '42501';
  END IF;
  IF p_schedule_id IS NULL THEN
    RAISE EXCEPTION 'Schedule ID is required.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_passenger_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Passenger name is required.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_passenger_phone, ''))) < 7 THEN
    RAISE EXCEPTION 'Valid passenger phone number is required.' USING ERRCODE = '22023';
  END IF;
  IF v_pickup_mode = 'standard_stop' AND length(trim(coalesce(p_boarding_point, ''))) < 2 AND coalesce(p_boarding_stop_index, -1) < 0 THEN
    RAISE EXCEPTION 'Boarding point is required.' USING ERRCODE = '22023';
  END IF;
  IF v_source NOT IN ('online', 'counter_walkin') THEN
    v_source := 'online';
  END IF;

  SELECT * INTO v_schedule FROM public.bus_schedules WHERE id = p_schedule_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus schedule not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_schedule.status NOT IN ('scheduled', 'boarding') THEN
    RAISE EXCEPTION 'This trip is no longer accepting bookings (status: %).', v_schedule.status USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = v_schedule.route_id;
  v_vehicle_listing_id := COALESCE(v_schedule.vehicle_listing_id, v_route.vehicle_listing_id);
  v_allow_reuse := coalesce(v_route.allow_segment_seat_reuse, true);

  IF v_source = 'counter_walkin' AND v_jwt_role <> 'service_role'
     AND NOT coalesce(public.can_manage_vehicle_or_bus_route(COALESCE(v_schedule.listing_id, v_route.listing_id), v_vehicle_listing_id, v_route.id), false) THEN
    RAISE EXCEPTION 'Forbidden: Only the operator, delegated staff, Hub Manager, or super admin can issue counter walk-in tickets.' USING ERRCODE = '42501';
  END IF;

  IF v_pickup_mode = 'custom_home' THEN
    IF NOT coalesce(v_schedule.custom_pickup_enabled, false) THEN
      RAISE EXCEPTION 'Custom Home Pickup is not enabled for this departure.' USING ERRCODE = 'P0001';
    END IF;
    IF p_custom_pickup_lat IS NULL OR p_custom_pickup_lng IS NULL
       OR p_custom_pickup_lat < -90 OR p_custom_pickup_lat > 90
       OR p_custom_pickup_lng < -180 OR p_custom_pickup_lng > 180 THEN
      RAISE EXCEPTION 'Please pin your exact pickup location on the map.' USING ERRCODE = '22023';
    END IF;
    IF v_route.custom_pickup_radius_km IS NOT NULL AND v_route.custom_pickup_radius_km > 0 THEN
      SELECT coalesce(ts.lat, cl.lat, vl.lat, sh.center_lat), coalesce(ts.lng, cl.lng, vl.lng, sh.center_lng)
        INTO v_anchor_lat, v_anchor_lng
      FROM public.bus_routes br
      LEFT JOIN public.vehicle_listings vl ON vl.id = COALESCE(v_schedule.vehicle_listing_id, br.vehicle_listing_id)
      LEFT JOIN public.transport_stands ts ON ts.id = coalesce(br.origin_stand_id, vl.transport_stand_id)
      LEFT JOIN public.listings cl ON cl.id = coalesce(br.origin_counter_listing_id, vl.counter_listing_id)
      LEFT JOIN public.service_hubs sh ON sh.id = coalesce(v_schedule.hub_id, br.hub_id, vl.origin_hub_id)
      WHERE br.id = v_route.id;
      IF v_anchor_lat IS NOT NULL AND v_anchor_lng IS NOT NULL THEN
        v_dist_km := public._v42m_haversine_km(v_anchor_lat, v_anchor_lng, p_custom_pickup_lat, p_custom_pickup_lng);
        IF v_dist_km > v_route.custom_pickup_radius_km THEN
          RAISE EXCEPTION 'Selected pickup pin is %.1f km away, outside the % km home pickup radius.', v_dist_km, v_route.custom_pickup_radius_km USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_dropoff_mode = 'custom_home' THEN
    IF NOT coalesce(v_schedule.custom_dropoff_enabled, false) THEN
      RAISE EXCEPTION 'Custom Home Drop-Off is not enabled for this departure.' USING ERRCODE = 'P0001';
    END IF;
    IF p_custom_dropoff_lat IS NULL OR p_custom_dropoff_lng IS NULL
       OR p_custom_dropoff_lat < -90 OR p_custom_dropoff_lat > 90
       OR p_custom_dropoff_lng < -180 OR p_custom_dropoff_lng > 180 THEN
      RAISE EXCEPTION 'Please pin your exact drop-off location on the map.' USING ERRCODE = '22023';
    END IF;
    IF v_route.custom_dropoff_radius_km IS NOT NULL AND v_route.custom_dropoff_radius_km > 0 THEN
      SELECT sh.center_lat, sh.center_lng INTO v_dest_lat, v_dest_lng
      FROM public.service_hubs sh
      WHERE lower(v_route.destination_city) LIKE '%' || lower(sh.name) || '%'
      ORDER BY length(sh.name) DESC
      LIMIT 1;
      IF v_dest_lat IS NOT NULL AND v_dest_lng IS NOT NULL THEN
        v_dist_km := public._v42m_haversine_km(v_dest_lat, v_dest_lng, p_custom_dropoff_lat, p_custom_dropoff_lng);
        IF v_dist_km > v_route.custom_dropoff_radius_km THEN
          RAISE EXCEPTION 'Selected drop-off pin is %.1f km away, outside the % km home drop-off radius.', v_dist_km, v_route.custom_dropoff_radius_km USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  -- Build canonical ordered stops: [origin (0), ...waypoints (1..N), destination (N+1)]
  v_ordered_stops := jsonb_build_array(jsonb_build_object(
    'stop_name', v_route.origin_city,
    'boarding_allowed', true,
    'dropping_allowed', false
  ));
  IF v_route.waypoints IS NOT NULL AND jsonb_typeof(v_route.waypoints) = 'array' THEN
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_route.waypoints) LOOP
      v_stop_name := trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', ''));
      CONTINUE WHEN v_stop_name = '';
      v_ordered_stops := v_ordered_stops || jsonb_build_array(v_wp);
    END LOOP;
  END IF;
  v_ordered_stops := v_ordered_stops || jsonb_build_array(jsonb_build_object(
    'stop_name', v_route.destination_city,
    'boarding_allowed', false,
    'dropping_allowed', true
  ));
  v_last_idx := jsonb_array_length(v_ordered_stops) - 1;

  -- Resolve boarding_stop_index & dropping_stop_index (prefer explicit positive/passed indices, else match stop names)
  IF p_boarding_stop_index IS NOT NULL AND p_boarding_stop_index > 0 THEN
    v_b_idx := p_boarding_stop_index;
  ELSIF v_b_norm <> '' THEN
    v_idx := 0;
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_ordered_stops) LOOP
      v_stop_name := lower(trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', '')));
      IF v_stop_name = v_b_norm OR v_b_norm LIKE '%' || v_stop_name || '%' OR v_stop_name LIKE '%' || v_b_norm || '%' THEN
        v_b_idx := v_idx;
        EXIT;
      END IF;
      v_idx := v_idx + 1;
    END LOOP;
  END IF;
  v_b_idx := coalesce(v_b_idx, GREATEST(0, coalesce(p_boarding_stop_index, 0)));

  IF p_dropping_stop_index IS NOT NULL THEN
    v_d_idx := p_dropping_stop_index;
  ELSIF v_d_norm <> '' THEN
    v_idx := 0;
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_ordered_stops) LOOP
      v_stop_name := lower(trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', '')));
      IF v_idx >= v_b_idx AND (v_stop_name = v_d_norm OR v_d_norm LIKE '%' || v_stop_name || '%' OR v_stop_name LIKE '%' || v_d_norm || '%') THEN
        v_d_idx := v_idx;
        EXIT;
      END IF;
      v_idx := v_idx + 1;
    END LOOP;
  END IF;
  v_d_idx := coalesce(v_d_idx, v_last_idx);

  IF v_b_idx < 0 OR v_d_idx > v_last_idx OR v_b_idx >= v_d_idx THEN
    RAISE EXCEPTION 'Dropping station must come after the boarding station along this route.' USING ERRCODE = '22023';
  END IF;

  IF v_pickup_mode = 'standard_stop' AND coalesce(((v_ordered_stops -> v_b_idx) ->> 'boarding_allowed')::boolean, true) = false THEN
    RAISE EXCEPTION 'Boarding is not permitted at %.', coalesce((v_ordered_stops -> v_b_idx) ->> 'stop_name', 'selected stop') USING ERRCODE = '22023';
  END IF;
  IF v_dropoff_mode = 'standard_stop' AND coalesce(((v_ordered_stops -> v_d_idx) ->> 'dropping_allowed')::boolean, true) = false THEN
    RAISE EXCEPTION 'Dropping is not permitted at %.', coalesce((v_ordered_stops -> v_d_idx) ->> 'stop_name', 'selected stop') USING ERRCODE = '22023';
  END IF;

  v_resolved_board_name := CASE
    WHEN v_pickup_mode = 'custom_home' THEN COALESCE(NULLIF(trim(coalesce(p_custom_pickup_address, '')), ''), NULLIF(trim(coalesce(p_boarding_point, '')), ''), 'Home Pickup')
    ELSE COALESCE(NULLIF(trim(coalesce(p_boarding_point, '')), ''), (v_ordered_stops -> v_b_idx) ->> 'stop_name', v_route.origin_city)
  END;
  v_resolved_drop_name := CASE
    WHEN v_dropoff_mode = 'custom_home' THEN COALESCE(NULLIF(trim(coalesce(p_custom_dropoff_address, '')), ''), NULLIF(trim(coalesce(p_dropping_point, '')), ''), 'Home Drop-Off')
    ELSE COALESCE(NULLIF(trim(coalesce(p_dropping_point, '')), ''), (v_ordered_stops -> v_d_idx) ->> 'stop_name', v_route.destination_city)
  END;

  v_is_full_route := (v_b_idx = 0 AND v_d_idx = v_last_idx);
  v_segment_base_fare := public._v43f_resolve_segment_fare(v_route.id, v_b_idx, v_d_idx, v_schedule.fare_inr);

  v_hub_id := COALESCE(v_schedule.hub_id, v_route.hub_id);
  IF v_hub_id IS NULL AND v_vehicle_listing_id IS NOT NULL THEN
    SELECT origin_hub_id INTO v_hub_id FROM public.vehicle_listings WHERE id = v_vehicle_listing_id;
  END IF;

  v_pricing_mode := COALESCE(NULLIF(trim(v_schedule.seat_pricing_mode), ''), NULLIF(trim(v_route.seat_pricing_mode), ''), 'per_seat');
  v_matrix := CASE
    WHEN jsonb_typeof(v_schedule.seat_matrix_snapshot) = 'array' AND jsonb_array_length(v_schedule.seat_matrix_snapshot) > 0 THEN v_schedule.seat_matrix_snapshot
    WHEN jsonb_typeof(v_route.seat_matrix_json) = 'array' AND jsonb_array_length(v_route.seat_matrix_json) > 0 THEN v_route.seat_matrix_json
    ELSE '[]'::jsonb
  END;

  BEGIN
    v_matrix_base := coalesce(NULLIF((v_route.tier_fares_json ->> 'standard')::numeric, 0), v_schedule.fare_inr);
  EXCEPTION WHEN OTHERS THEN
    v_matrix_base := v_schedule.fare_inr;
  END;

  v_code_suffix := upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_booking_code := 'DD-BUS-' || v_code_suffix;
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  IF v_pricing_mode = 'per_person' THEN
    v_seat_count := COALESCE(NULLIF(p_seat_count, 0), NULLIF(cardinality(COALESCE(p_seat_numbers, '{}'::text[])), 0), 1);
    IF v_seat_count < 1 THEN
      RAISE EXCEPTION 'Please select at least 1 passenger.' USING ERRCODE = '22023';
    END IF;
    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 passengers per online transaction.' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(sum(btb.seat_count), 0)::integer INTO v_booked_count
    FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id))
      )
      AND (
        NOT v_allow_reuse
        OR (btb.boarding_stop_index < v_d_idx AND v_b_idx < COALESCE(btb.dropping_stop_index, 999))
      );
    v_blocked_count := coalesce(cardinality(v_schedule.blocked_seats), 0);
    v_remaining := greatest(0, v_schedule.total_seats - v_booked_count - v_blocked_count);
    IF v_seat_count > v_remaining THEN
      RAISE EXCEPTION 'Only % seat(s) remaining on this trip segment.', v_remaining USING ERRCODE = 'P0001';
    END IF;
    SELECT array_agg('PAX-' || v_code_suffix || '-' || g::text ORDER BY g) INTO v_clean_seats FROM generate_series(1, v_seat_count) AS g;
    v_unit_fare := v_segment_base_fare;
    v_total_fare := round((v_segment_base_fare * v_seat_count)::numeric, 2);
  ELSE
    SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[]) INTO v_clean_seats
    FROM unnest(coalesce(p_seat_numbers, '{}'::text[])) AS s
    WHERE length(trim(coalesce(s, ''))) > 0;
    v_seat_count := coalesce(cardinality(v_clean_seats), 0);
    IF v_seat_count < 1 THEN
      RAISE EXCEPTION 'Please select at least one seat.' USING ERRCODE = '22023';
    END IF;
    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 seats per online transaction.' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(s), '{}'::text[]) INTO v_conflict_seats
    FROM unnest(v_clean_seats) AS s
    WHERE s = ANY(coalesce(v_schedule.blocked_seats, '{}'::text[]));
    IF cardinality(v_conflict_seats) > 0 THEN
      RAISE EXCEPTION 'Seat(s) % are currently held at the counter.', array_to_string(v_conflict_seats, ', ') USING ERRCODE = 'P0001';
    END IF;

    -- Segment-overlap seat conflict check
    SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[]) INTO v_taken_seats
    FROM public.bus_ticket_bookings btb,
         unnest(btb.seat_numbers) AS seat_no
    WHERE btb.schedule_id = p_schedule_id
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id))
      )
      AND (
        NOT v_allow_reuse
        OR (btb.boarding_stop_index < v_d_idx AND v_b_idx < COALESCE(btb.dropping_stop_index, 999))
      );

    SELECT coalesce(array_agg(s), '{}'::text[]) INTO v_conflict_seats
    FROM unnest(v_clean_seats) AS s
    WHERE s = ANY(v_taken_seats);
    IF cardinality(v_conflict_seats) > 0 THEN
      RAISE EXCEPTION 'Seat(s) % are already booked for this trip segment. Please choose different seat(s).', array_to_string(v_conflict_seats, ', ') USING ERRCODE = 'P0001';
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
            RAISE EXCEPTION 'Cell % is marked as % and cannot be booked.', v_seat, v_cell_type USING ERRCODE = '22023';
          END IF;
          BEGIN
            v_cell_price := NULLIF(trim(coalesce(v_matched_cell ->> 'price_inr', '')), '')::numeric;
          EXCEPTION WHEN OTHERS THEN
            v_cell_price := NULL;
          END;
          IF v_is_full_route AND v_segment_base_fare = round(v_schedule.fare_inr::numeric, 2) THEN
            IF v_cell_price IS NOT NULL AND v_cell_price >= 0 THEN
              v_total_fare := v_total_fare + v_cell_price;
            ELSE
              v_total_fare := v_total_fare + v_segment_base_fare;
            END IF;
          ELSE
            v_tier_delta := CASE
              WHEN v_cell_price IS NOT NULL AND v_matrix_base > 0
                THEN GREATEST(0::numeric, v_cell_price - v_matrix_base)
              ELSE 0::numeric
            END;
            v_total_fare := v_total_fare + v_segment_base_fare + v_tier_delta;
          END IF;
        ELSE
          v_total_fare := v_total_fare + v_segment_base_fare;
        END IF;
      END LOOP;
      v_total_fare := round(v_total_fare::numeric, 2);
      v_unit_fare := round((v_total_fare / greatest(1, v_seat_count))::numeric, 2);
    ELSE
      v_unit_fare := v_segment_base_fare;
      v_total_fare := round((v_segment_base_fare * v_seat_count)::numeric, 2);
    END IF;
  END IF;

  IF v_pickup_mode = 'custom_home' THEN
    v_pickup_fee := greatest(0::numeric, coalesce(v_schedule.custom_pickup_fee_inr, 0));
    IF coalesce(v_schedule.custom_pickup_fee_mode, 'per_booking') = 'per_seat' THEN
      v_pickup_fee := v_pickup_fee * v_seat_count;
    END IF;
    v_pickup_fee := round(v_pickup_fee, 2);
  END IF;
  IF v_dropoff_mode = 'custom_home' THEN
    v_dropoff_fee := greatest(0::numeric, coalesce(v_schedule.custom_dropoff_fee_inr, 0));
    IF coalesce(v_schedule.custom_dropoff_fee_mode, 'per_booking') = 'per_seat' THEN
      v_dropoff_fee := v_dropoff_fee * v_seat_count;
    END IF;
    v_dropoff_fee := round(v_dropoff_fee, 2);
  END IF;
  v_total_fare := round((v_total_fare + v_pickup_fee + v_dropoff_fee)::numeric, 2);

  INSERT INTO public.bus_ticket_bookings (
    booking_code, schedule_id, route_id, listing_id, vehicle_listing_id, hub_id, user_id,
    passenger_name, passenger_phone, passenger_age, boarding_point, dropping_point,
    boarding_stop_index, dropping_stop_index,
    seat_numbers, seat_count, unit_fare_inr, total_fare_inr, booking_source, status, boarding_otp, notes,
    pickup_mode, custom_pickup_lat, custom_pickup_lng, custom_pickup_address, custom_pickup_landmark, custom_pickup_fee_inr, pickup_status,
    dropoff_mode, custom_dropoff_lat, custom_dropoff_lng, custom_dropoff_address, custom_dropoff_landmark, custom_dropoff_fee_inr, dropoff_status
  ) VALUES (
    v_booking_code, v_schedule.id, v_schedule.route_id, COALESCE(v_schedule.listing_id, v_route.listing_id),
    v_vehicle_listing_id, v_hub_id, CASE WHEN v_source = 'online' THEN v_caller_uid ELSE NULL END,
    trim(p_passenger_name), trim(p_passenger_phone), p_passenger_age,
    v_resolved_board_name, v_resolved_drop_name,
    v_b_idx, v_d_idx,
    v_clean_seats, v_seat_count, v_unit_fare, v_total_fare, v_source,
    CASE WHEN v_source = 'counter_walkin' OR v_total_fare <= 0 THEN 'confirmed' ELSE 'pending_payment' END,
    v_otp, nullif(trim(coalesce(p_notes, '')), ''),
    v_pickup_mode,
    CASE WHEN v_pickup_mode = 'custom_home' THEN p_custom_pickup_lat ELSE NULL END,
    CASE WHEN v_pickup_mode = 'custom_home' THEN p_custom_pickup_lng ELSE NULL END,
    CASE WHEN v_pickup_mode = 'custom_home' THEN nullif(trim(coalesce(p_custom_pickup_address, '')), '') ELSE NULL END,
    CASE WHEN v_pickup_mode = 'custom_home' THEN nullif(trim(coalesce(p_custom_pickup_landmark, '')), '') ELSE NULL END,
    v_pickup_fee, 'pending',
    v_dropoff_mode,
    CASE WHEN v_dropoff_mode = 'custom_home' THEN p_custom_dropoff_lat ELSE NULL END,
    CASE WHEN v_dropoff_mode = 'custom_home' THEN p_custom_dropoff_lng ELSE NULL END,
    CASE WHEN v_dropoff_mode = 'custom_home' THEN nullif(trim(coalesce(p_custom_dropoff_address, '')), '') ELSE NULL END,
    CASE WHEN v_dropoff_mode = 'custom_home' THEN nullif(trim(coalesce(p_custom_dropoff_landmark, '')), '') ELSE NULL END,
    v_dropoff_fee, 'pending'
  ) RETURNING * INTO v_booking;

  IF v_source = 'online' AND v_total_fare > 0 AND v_caller_uid IS NOT NULL THEN
    v_intent_code := 'DD-PAY-' || upper(substr(md5(gen_random_uuid()::text || v_booking.id::text), 1, 6));
    INSERT INTO public.payment_intents (
      intent_code, user_id, hub_id, purpose, reference_id, bus_ticket_booking_id,
      amount_inr, base_amount_inr, discount_inr, convenience_fee_inr, provider, status, expires_at
    ) VALUES (
      v_intent_code, v_caller_uid, v_hub_id, 'bus_ticket', v_booking.id, v_booking.id,
      v_total_fare, v_total_fare, 0, 0, 'manual_upi', 'awaiting_payment', now() + interval '15 minutes'
    ) RETURNING * INTO v_intent;
    v_has_intent := true;
    UPDATE public.bus_ticket_bookings
    SET payment_intent_id = v_intent.id, updated_at = now()
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'seat_pricing_mode', v_pricing_mode,
    'boarding_stop_index', v_b_idx,
    'dropping_stop_index', v_d_idx,
    'segment_base_fare_inr', v_segment_base_fare,
    'custom_pickup_fee_inr', v_pickup_fee,
    'custom_dropoff_fee_inr', v_dropoff_fee,
    'booking', to_jsonb(v_booking) || jsonb_build_object('boarding_otp', v_otp),
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.create_bus_ticket_booking(
  uuid, text[], text, text, text, text, integer, text, text, integer,
  text, double precision, double precision, text, text,
  text, double precision, double precision, text, text,
  integer, integer
) TO authenticated, service_role;

-- 7. Owner route duplication helper: public.duplicate_bus_route_variant
CREATE OR REPLACE FUNCTION public.duplicate_bus_route_variant(
  p_source_route_id uuid,
  p_new_title text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_src public.bus_routes%ROWTYPE;
  v_new public.bus_routes%ROWTYPE;
  v_title text;
  v_actor_name text := 'Operator';
  v_actor_role text := 'owner';
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to duplicate a route.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_src FROM public.bus_routes WHERE id = p_source_route_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source route not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT (
       v_src.owner_id = v_caller_uid
       OR coalesce(public.is_super_admin(), false)
       OR coalesce(public.can_manage_vehicle_or_bus_route(v_src.listing_id, v_src.vehicle_listing_id, v_src.id), false)
     ) THEN
    RAISE EXCEPTION 'Forbidden: Only the route owner or admin can duplicate this route.' USING ERRCODE = '42501';
  END IF;

  v_title := COALESCE(NULLIF(trim(coalesce(p_new_title, '')), ''), v_src.route_name || ' (Branch Variant)');

  INSERT INTO public.bus_routes (
    owner_id,
    listing_id,
    vehicle_listing_id,
    hub_id,
    route_name,
    origin_city,
    destination_city,
    boarding_points,
    dropping_points,
    waypoints,
    supports_reverse_leg,
    return_route_id,
    vehicle_category,
    seat_layout,
    seat_pricing_mode,
    seat_matrix_rows,
    seat_matrix_cols,
    seat_matrix_json,
    tier_fares_json,
    min_segment_fare_inr,
    stop_pair_fares_json,
    allow_segment_seat_reuse,
    origin_lat,
    origin_lng,
    destination_lat,
    destination_lng,
    route_polyline,
    route_distance_km,
    total_seats,
    base_fare_inr,
    estimated_duration_mins,
    default_departure_times,
    default_operating_weekdays,
    default_turnaround_mins,
    reporting_time_mins,
    origin_stand_id,
    origin_counter_listing_id,
    origin_counter_link_status,
    allow_origin_counter_staff_ops,
    counter_commission_type,
    counter_commission_value,
    custom_pickup_enabled,
    custom_pickup_fee_inr,
    custom_pickup_fee_mode,
    custom_pickup_radius_km,
    custom_pickup_area_note,
    custom_dropoff_enabled,
    custom_dropoff_fee_inr,
    custom_dropoff_fee_mode,
    custom_dropoff_radius_km,
    custom_dropoff_area_note,
    amenities,
    is_active
  ) VALUES (
    coalesce(v_caller_uid, v_src.owner_id),
    NULL,
    NULL,
    v_src.hub_id,
    v_title,
    v_src.origin_city,
    v_src.destination_city,
    v_src.boarding_points,
    v_src.dropping_points,
    v_src.waypoints,
    v_src.supports_reverse_leg,
    NULL,
    v_src.vehicle_category,
    v_src.seat_layout,
    v_src.seat_pricing_mode,
    v_src.seat_matrix_rows,
    v_src.seat_matrix_cols,
    v_src.seat_matrix_json,
    v_src.tier_fares_json,
    v_src.min_segment_fare_inr,
    v_src.stop_pair_fares_json,
    v_src.allow_segment_seat_reuse,
    v_src.origin_lat,
    v_src.origin_lng,
    v_src.destination_lat,
    v_src.destination_lng,
    v_src.route_polyline,
    v_src.route_distance_km,
    v_src.total_seats,
    v_src.base_fare_inr,
    v_src.estimated_duration_mins,
    v_src.default_departure_times,
    v_src.default_operating_weekdays,
    v_src.default_turnaround_mins,
    v_src.reporting_time_mins,
    v_src.origin_stand_id,
    NULL,
    'not_required',
    false,
    v_src.counter_commission_type,
    v_src.counter_commission_value,
    v_src.custom_pickup_enabled,
    v_src.custom_pickup_fee_inr,
    v_src.custom_pickup_fee_mode,
    v_src.custom_pickup_radius_km,
    v_src.custom_pickup_area_note,
    v_src.custom_dropoff_enabled,
    v_src.custom_dropoff_fee_inr,
    v_src.custom_dropoff_fee_mode,
    v_src.custom_dropoff_radius_km,
    v_src.custom_dropoff_area_note,
    v_src.amenities,
    true
  ) RETURNING * INTO v_new;

  IF v_caller_uid IS NOT NULL THEN
    SELECT coalesce(full_name, email, 'Operator'), coalesce(role, 'owner')
      INTO v_actor_name, v_actor_role
    FROM public.profiles
    WHERE id = v_caller_uid;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id, actor_name, actor_role, workspace, action,
    target_id, target_name, details, target_table, metadata
  ) VALUES (
    v_caller_uid,
    coalesce(v_actor_name, 'Operator'),
    coalesce(v_actor_role, 'owner'),
    'owner',
    'duplicate_bus_route_variant',
    v_new.id::text,
    v_new.route_name,
    'Cloned branch variant from route ' || v_src.route_name,
    'bus_routes',
    jsonb_build_object('source_route_id', v_src.id, 'new_route_id', v_new.id)
  );

  RETURN jsonb_build_object('ok', true, 'route', to_jsonb(v_new));
END;
$function$;

GRANT EXECUTE ON FUNCTION public.duplicate_bus_route_variant(uuid, text)
  TO authenticated, service_role;

COMMIT;
