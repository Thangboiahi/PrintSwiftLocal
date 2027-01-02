-- =============================================================================
-- v43e: Real Road Polylines, Waypoint Cumulative Distance & Base-Relative (+/-)
--       Stop Pricing + Vehicle Seat-Count Sync
-- =============================================================================
BEGIN;

COMMENT ON COLUMN public.bus_routes.waypoints IS
  'Ordered intermediate stops JSONB array. v43e item shape: { stop_name, locality?, hub_id?, offset_mins, distance_km?, boarding_allowed, dropping_allowed, fare_mode?: "relative_delta"|"fixed", fare_delta_inr?: number, segment_fare_from_origin_inr?: number, lat?, lng? }. When fare_mode = "relative_delta", effective fare = GREATEST(0, base_fare_inr + fare_delta_inr).';

-- -----------------------------------------------------------------------------
-- 1. Helper: Resolve single waypoint effective fare against a base fare
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v43e_resolve_waypoint_fare(
  p_wp jsonb,
  p_base_fare numeric
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mode text := lower(btrim(coalesce(p_wp ->> 'fare_mode', '')));
  v_delta numeric;
  v_fixed numeric;
BEGIN
  IF p_wp IS NULL OR jsonb_typeof(p_wp) <> 'object' THEN
    RETURN NULL;
  END IF;

  IF v_mode = 'relative_delta' AND NULLIF(btrim(coalesce(p_wp ->> 'fare_delta_inr', '')), '') IS NOT NULL THEN
    BEGIN
      v_delta := (btrim(p_wp ->> 'fare_delta_inr'))::numeric;
      RETURN GREATEST(0::numeric, round(coalesce(p_base_fare, 0) + v_delta, 2));
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF NULLIF(btrim(coalesce(p_wp ->> 'segment_fare_from_origin_inr', '')), '') IS NOT NULL THEN
    BEGIN
      v_fixed := (btrim(p_wp ->> 'segment_fare_from_origin_inr'))::numeric;
      RETURN GREATEST(0::numeric, round(v_fixed, 2));
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END;
  END IF;

  RETURN NULL;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Update _v42i_build_stops_snapshot to resolve relative_delta + distance_km
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v42i_build_stops_snapshot(
  p_route public.bus_routes,
  p_travel_date date,
  p_departure_time time without time zone,
  p_buffer_mins integer DEFAULT 0,
  p_fare_mode text DEFAULT 'route_default'::text,
  p_fare_value numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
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
    'segment_fare_from_origin_inr', v_eff_base
  ));

  RETURN v_stops;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Update generate_recurring_bus_schedules so relative deltas track the
--    effective schedule/assignment base fare before snapshotting stops
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_recurring_bus_schedules(
  p_route_id uuid,
  p_start_date date,
  p_end_date date,
  p_weekdays integer[] DEFAULT ARRAY[0, 1, 2, 3, 4, 5, 6],
  p_departure_time time without time zone DEFAULT NULL::time without time zone,
  p_fare_inr numeric DEFAULT NULL::numeric,
  p_include_return_leg boolean DEFAULT false,
  p_return_departure_time time without time zone DEFAULT NULL::time without time zone,
  p_departure_times text[] DEFAULT NULL::text[],
  p_skip_dates date[] DEFAULT '{}'::date[],
  p_delay_buffer_mins integer DEFAULT 0,
  p_fare_adjustment_mode text DEFAULT 'route_default'::text,
  p_fare_adjustment_value numeric DEFAULT 0,
  p_return_day_offset integer DEFAULT 0,
  p_vehicle_reg_no text DEFAULT NULL::text,
  p_driver_name text DEFAULT NULL::text,
  p_driver_phone text DEFAULT NULL::text,
  p_custom_pickup_enabled boolean DEFAULT NULL::boolean,
  p_custom_dropoff_enabled boolean DEFAULT NULL::boolean,
  p_vehicle_listing_id uuid DEFAULT NULL::uuid,
  p_driver_user_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid(); v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_route public.bus_routes%ROWTYPE; v_ret_route public.bus_routes%ROWTYPE;
  v_route_snap public.bus_routes%ROWTYPE; v_ret_route_snap public.bus_routes%ROWTYPE;
  v_veh public.vehicle_listings%ROWTYPE; v_has_veh boolean := false;
  v_assign public.vehicle_route_assignments%ROWTYPE; v_ret_assign public.vehicle_route_assignments%ROWTYPE;
  v_target_veh_id uuid; v_has_return boolean := false; v_group_id uuid := gen_random_uuid();
  v_wd integer[]; v_dep_times time[]; v_skip_dates date[] := coalesce(p_skip_dates,'{}'::date[]);
  v_buf integer := greatest(-120, least(360, coalesce(p_delay_buffer_mins,0)));
  v_fare_mode text := coalesce(NULLIF(p_fare_adjustment_mode,''),'route_default'); v_fare_val numeric(10,2) := coalesce(p_fare_adjustment_value,0);
  v_ret_offset integer := greatest(0, least(2, coalesce(p_return_day_offset,0)));
  v_d date; v_t time; v_ret_d date; v_ret_t time; v_arr_ts timestamp; v_ret_arr_ts timestamp;
  v_out_base_fare numeric(10,2); v_ret_base_fare numeric(10,2); v_out_dur integer; v_ret_dur integer;
  v_out_seats integer; v_ret_seats integer; v_out_matrix jsonb; v_ret_matrix jsonb; v_out_stops jsonb; v_ret_stops jsonb; v_rec_rule jsonb;
  v_out_created integer := 0; v_ret_created integer := 0; v_skipped_existing integer := 0; v_ret_skipped_existing integer := 0; v_skipped_past integer := 0; v_ret_skipped_past integer := 0;
  v_clean_reg text; v_out_driver_uid uuid; v_ret_driver_uid uuid;
  v_clean_driver text := NULLIF(btrim(coalesce(p_driver_name,'')),''); v_clean_phone text := NULLIF(btrim(coalesce(p_driver_phone,'')),'');
  v_out_dname text; v_out_dphone text; v_ret_dname text; v_ret_dphone text;
  v_out_blocked text[] := '{}'::text[]; v_ret_blocked text[] := '{}'::text[];
  v_out_pickup_en boolean := false; v_out_dropoff_en boolean := false; v_ret_pickup_en boolean := false; v_ret_dropoff_en boolean := false;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  IF p_route_id IS NULL OR p_start_date IS NULL OR p_end_date IS NULL THEN RAISE EXCEPTION 'Route, start date, and end date are required.' USING ERRCODE = '22023'; END IF;
  IF p_end_date < p_start_date THEN RAISE EXCEPTION 'End date must be on or after start date.' USING ERRCODE = '22023'; END IF;
  IF (p_end_date - p_start_date) > 60 THEN RAISE EXCEPTION 'Bulk schedule generation is capped at 60 days per run.' USING ERRCODE = '22023'; END IF;
  IF v_fare_mode NOT IN ('route_default','flat_delta','percent_delta') THEN RAISE EXCEPTION 'Invalid fare adjustment mode.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002'; END IF;
  v_target_veh_id := coalesce(p_vehicle_listing_id, v_route.vehicle_listing_id);
  IF v_target_veh_id IS NOT NULL THEN SELECT * INTO v_veh FROM public.vehicle_listings WHERE id = v_target_veh_id; IF FOUND THEN v_has_veh := true; END IF; END IF;
  IF v_jwt_role <> 'service_role' AND NOT coalesce(public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_target_veh_id, v_route.id), false) THEN RAISE EXCEPTION 'Forbidden: You do not have permission to schedule departures for this route.' USING ERRCODE = '42501'; END IF;
  v_clean_reg := COALESCE(NULLIF(btrim(coalesce(p_vehicle_reg_no,'')),''), CASE WHEN v_has_veh THEN NULLIF(btrim(coalesce(v_veh.vehicle_reg_no,'')),'') ELSE NULL END);
  IF v_has_veh THEN SELECT * INTO v_assign FROM public.vehicle_route_assignments WHERE vehicle_listing_id = v_veh.id AND route_id = v_route.id AND is_active = true; END IF;
  v_out_blocked := coalesce(v_assign.default_blocked_seats,'{}'::text[]);
  v_out_driver_uid := COALESCE(p_driver_user_id, v_assign.assigned_driver_user_id, CASE WHEN v_has_veh THEN v_veh.default_driver_user_id ELSE NULL END, CASE WHEN v_has_veh THEN v_veh.owner_id ELSE NULL END, v_route.owner_id);
  v_out_dname := v_clean_driver; v_out_dphone := v_clean_phone;
  IF v_out_driver_uid IS NOT NULL AND (v_out_dname IS NULL OR v_out_dphone IS NULL) THEN
    SELECT COALESCE(v_out_dname,NULLIF(btrim(p.full_name),''),NULLIF(btrim(p.name),'')), COALESCE(v_out_dphone,NULLIF(btrim(p.phone),'')) INTO v_out_dname, v_out_dphone FROM public.profiles p WHERE p.id = v_out_driver_uid;
  END IF;
  v_out_pickup_en := coalesce(p_custom_pickup_enabled, v_route.custom_pickup_enabled, false);
  v_out_dropoff_en := coalesce(p_custom_dropoff_enabled, v_route.custom_dropoff_enabled, false);
  IF p_departure_times IS NOT NULL AND array_length(p_departure_times,1) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT (btrim(raw_t))::time ORDER BY (btrim(raw_t))::time), ARRAY[]::time[]) INTO v_dep_times FROM unnest(p_departure_times) AS raw_t WHERE btrim(coalesce(raw_t,'')) ~ '^\d{1,2}:\d{2}(:\d{2})?$';
  ELSIF p_departure_time IS NOT NULL THEN v_dep_times := ARRAY[p_departure_time];
  ELSIF coalesce(array_length(v_route.default_departure_times,1),0) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT (btrim(raw_t))::time ORDER BY (btrim(raw_t))::time), ARRAY[]::time[]) INTO v_dep_times FROM unnest(v_route.default_departure_times) AS raw_t WHERE btrim(coalesce(raw_t,'')) ~ '^\d{1,2}:\d{2}(:\d{2})?$';
  ELSE RAISE EXCEPTION 'At least one valid departure time is required.' USING ERRCODE = '22023'; END IF;
  IF coalesce(array_length(v_dep_times,1),0) = 0 THEN RAISE EXCEPTION 'At least one valid departure time is required.' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(array_agg(DISTINCT w ORDER BY w), ARRAY[0,1,2,3,4,5,6]) INTO v_wd FROM unnest(coalesce(p_weekdays,ARRAY[0,1,2,3,4,5,6])) AS w WHERE w BETWEEN 0 AND 6;
  v_out_dur := greatest(15, coalesce(v_assign.duration_override_mins, v_route.estimated_duration_mins, 120));
  v_out_base_fare := coalesce(p_fare_inr, v_assign.fare_override_inr, v_route.base_fare_inr, 0);
  v_route_snap := v_route;
  v_route_snap.base_fare_inr := v_out_base_fare;
  IF v_fare_mode <> 'route_default' THEN v_out_base_fare := public._v42i_adjust_fare(v_out_base_fare, v_fare_mode, v_fare_val); ELSE v_out_base_fare := greatest(0::numeric, round(v_out_base_fare,2)); END IF;
  v_out_matrix := public._v43a_merge_vehicle_route_matrix(CASE WHEN v_has_veh THEN v_veh.seat_matrix_json ELSE NULL END, v_route.seat_matrix_json, coalesce(p_fare_inr,v_assign.fare_override_inr,v_route.base_fare_inr,0), v_route.tier_fares_json, v_assign.tier_fares_override_json, v_assign.seat_price_overrides_json, v_fare_mode, v_fare_val);
  IF coalesce(v_route.seat_pricing_mode,'per_seat') = 'per_seat' AND jsonb_array_length(coalesce(v_out_matrix,'[]'::jsonb)) > 0 THEN SELECT greatest(1,count(*)::integer) INTO v_out_seats FROM jsonb_array_elements(v_out_matrix) el WHERE el->>'cell_type' = 'seat';
  ELSIF v_has_veh THEN v_out_seats := greatest(1, coalesce(v_veh.total_seats, v_route.total_seats, 12));
  ELSE v_out_seats := greatest(1, coalesce(v_route.total_seats, 12)); END IF;
  IF coalesce(p_include_return_leg,false) AND v_route.return_route_id IS NOT NULL THEN
    SELECT * INTO v_ret_route FROM public.bus_routes WHERE id = v_route.return_route_id;
    IF FOUND AND v_ret_route.archived_at IS NULL THEN
      v_has_return := true;
      IF v_has_veh THEN SELECT * INTO v_ret_assign FROM public.vehicle_route_assignments WHERE vehicle_listing_id = v_veh.id AND route_id = v_ret_route.id AND is_active = true; END IF;
      v_ret_blocked := coalesce(v_ret_assign.default_blocked_seats,'{}'::text[]);
      v_ret_driver_uid := COALESCE(p_driver_user_id, v_ret_assign.assigned_driver_user_id, v_out_driver_uid);
      v_ret_dname := v_clean_driver; v_ret_dphone := v_clean_phone;
      IF v_ret_driver_uid IS NOT NULL AND (v_ret_dname IS NULL OR v_ret_dphone IS NULL) THEN
        SELECT COALESCE(v_ret_dname,NULLIF(btrim(p.full_name),''),NULLIF(btrim(p.name),'')), COALESCE(v_ret_dphone,NULLIF(btrim(p.phone),'')) INTO v_ret_dname, v_ret_dphone FROM public.profiles p WHERE p.id = v_ret_driver_uid;
      END IF;
      v_ret_pickup_en := coalesce(p_custom_pickup_enabled, v_ret_route.custom_pickup_enabled, false);
      v_ret_dropoff_en := coalesce(p_custom_dropoff_enabled, v_ret_route.custom_dropoff_enabled, false);
      v_ret_dur := greatest(15, coalesce(v_ret_assign.duration_override_mins, v_ret_route.estimated_duration_mins, v_out_dur));
      v_ret_base_fare := coalesce(p_fare_inr, v_ret_assign.fare_override_inr, v_ret_route.base_fare_inr, v_out_base_fare);
      v_ret_route_snap := v_ret_route;
      v_ret_route_snap.base_fare_inr := v_ret_base_fare;
      IF v_fare_mode <> 'route_default' THEN v_ret_base_fare := public._v42i_adjust_fare(v_ret_base_fare, v_fare_mode, v_fare_val); ELSE v_ret_base_fare := greatest(0::numeric, round(v_ret_base_fare,2)); END IF;
      v_ret_matrix := public._v43a_merge_vehicle_route_matrix(CASE WHEN v_has_veh THEN v_veh.seat_matrix_json ELSE NULL END, v_ret_route.seat_matrix_json, coalesce(p_fare_inr,v_ret_assign.fare_override_inr,v_ret_route.base_fare_inr,0), v_ret_route.tier_fares_json, v_ret_assign.tier_fares_override_json, v_ret_assign.seat_price_overrides_json, v_fare_mode, v_fare_val);
      IF coalesce(v_ret_route.seat_pricing_mode,'per_seat') = 'per_seat' AND jsonb_array_length(coalesce(v_ret_matrix,'[]'::jsonb)) > 0 THEN SELECT greatest(1,count(*)::integer) INTO v_ret_seats FROM jsonb_array_elements(v_ret_matrix) el WHERE el->>'cell_type' = 'seat';
      ELSIF v_has_veh THEN v_ret_seats := greatest(1, coalesce(v_veh.total_seats, v_ret_route.total_seats, 12));
      ELSE v_ret_seats := greatest(1, coalesce(v_ret_route.total_seats, 12)); END IF;
    END IF;
  END IF;
  v_rec_rule := jsonb_build_object('start_date',p_start_date,'end_date',p_end_date,'weekdays',v_wd,'departure_times',(SELECT jsonb_agg(to_char(tt,'HH24:MI')) FROM unnest(v_dep_times) tt),'skip_dates',v_skip_dates,'delay_buffer_mins',v_buf,'fare_adjustment_mode',v_fare_mode,'fare_adjustment_value',v_fare_val,'include_return_leg',v_has_return,'return_departure_time',CASE WHEN v_has_return AND p_return_departure_time IS NOT NULL THEN to_char(p_return_departure_time,'HH24:MI') ELSE NULL END,'return_day_offset',v_ret_offset);
  FOR v_d IN SELECT generate_series(p_start_date, p_end_date, interval '1 day')::date LOOP
    IF (extract(dow FROM v_d)::integer = ANY (v_wd)) AND NOT (v_d = ANY (v_skip_dates)) THEN
      FOREACH v_t IN ARRAY v_dep_times LOOP
        IF ((v_d + v_t) AT TIME ZONE 'Asia/Kolkata') <= now() THEN v_skipped_past := v_skipped_past + 1;
        ELSIF EXISTS (SELECT 1 FROM public.bus_schedules bs WHERE bs.route_id = v_route.id AND bs.travel_date = v_d AND bs.departure_time = v_t AND (v_target_veh_id IS NULL OR bs.vehicle_listing_id = v_target_veh_id)) THEN v_skipped_existing := v_skipped_existing + 1;
        ELSE
          v_arr_ts := (v_d + v_t) + make_interval(mins => greatest(0, v_out_dur + v_buf));
          v_out_stops := public._v42i_build_stops_snapshot(v_route_snap, v_d, v_t, v_buf, v_fare_mode, v_fare_val);
          INSERT INTO public.bus_schedules (route_id,listing_id,vehicle_listing_id,hub_id,travel_date,departure_time,arrival_time,fare_inr,total_seats,seat_pricing_mode,seat_matrix_snapshot,blocked_seats,vehicle_reg_no,driver_user_id,driver_name,driver_phone,schedule_group_id,recurrence_rule,delay_buffer_mins,fare_adjustment_mode,fare_adjustment_value,stops_snapshot,custom_pickup_enabled,custom_pickup_fee_inr,custom_pickup_fee_mode,custom_dropoff_enabled,custom_dropoff_fee_inr,custom_dropoff_fee_mode,route_polyline_snapshot,status)
          VALUES (v_route.id,v_route.listing_id,v_target_veh_id,v_route.hub_id,v_d,v_t,v_arr_ts::time,v_out_base_fare,v_out_seats,coalesce(v_route.seat_pricing_mode,'per_seat'),v_out_matrix,v_out_blocked,v_clean_reg,v_out_driver_uid,v_out_dname,v_out_dphone,v_group_id,v_rec_rule,v_buf,v_fare_mode,v_fare_val,v_out_stops,v_out_pickup_en,coalesce(v_route.custom_pickup_fee_inr,0),coalesce(v_route.custom_pickup_fee_mode,'per_booking'),v_out_dropoff_en,coalesce(v_route.custom_dropoff_fee_inr,0),coalesce(v_route.custom_dropoff_fee_mode,'per_booking'),v_route.route_polyline,'scheduled');
          v_out_created := v_out_created + 1;
        END IF;
      END LOOP;
      IF v_has_return THEN
        v_ret_d := v_d + v_ret_offset;
        v_ret_t := coalesce(p_return_departure_time, ((v_d + v_dep_times[1]) + make_interval(mins => greatest(0, v_out_dur + v_buf + coalesce(v_route.default_turnaround_mins,120))))::time);
        IF ((v_ret_d + v_ret_t) AT TIME ZONE 'Asia/Kolkata') <= now() THEN v_ret_skipped_past := v_ret_skipped_past + 1;
        ELSIF EXISTS (SELECT 1 FROM public.bus_schedules bs WHERE bs.route_id = v_ret_route.id AND bs.travel_date = v_ret_d AND bs.departure_time = v_ret_t AND (v_target_veh_id IS NULL OR bs.vehicle_listing_id = v_target_veh_id)) THEN v_ret_skipped_existing := v_ret_skipped_existing + 1;
        ELSE
          v_ret_arr_ts := (v_ret_d + v_ret_t) + make_interval(mins => greatest(0, v_ret_dur + v_buf));
          v_ret_stops := public._v42i_build_stops_snapshot(v_ret_route_snap, v_ret_d, v_ret_t, v_buf, v_fare_mode, v_fare_val);
          INSERT INTO public.bus_schedules (route_id,listing_id,vehicle_listing_id,hub_id,travel_date,departure_time,arrival_time,fare_inr,total_seats,seat_pricing_mode,seat_matrix_snapshot,blocked_seats,vehicle_reg_no,driver_user_id,driver_name,driver_phone,schedule_group_id,recurrence_rule,delay_buffer_mins,fare_adjustment_mode,fare_adjustment_value,stops_snapshot,custom_pickup_enabled,custom_pickup_fee_inr,custom_pickup_fee_mode,custom_dropoff_enabled,custom_dropoff_fee_inr,custom_dropoff_fee_mode,route_polyline_snapshot,status)
          VALUES (v_ret_route.id,v_ret_route.listing_id,v_target_veh_id,v_ret_route.hub_id,v_ret_d,v_ret_t,v_ret_arr_ts::time,v_ret_base_fare,v_ret_seats,coalesce(v_ret_route.seat_pricing_mode,'per_seat'),v_ret_matrix,v_ret_blocked,v_clean_reg,v_ret_driver_uid,v_ret_dname,v_ret_dphone,v_group_id,v_rec_rule,v_buf,v_fare_mode,v_fare_val,v_ret_stops,v_ret_pickup_en,coalesce(v_ret_route.custom_pickup_fee_inr,0),coalesce(v_ret_route.custom_pickup_fee_mode,'per_booking'),v_ret_dropoff_en,coalesce(v_ret_route.custom_dropoff_fee_inr,0),coalesce(v_ret_route.custom_dropoff_fee_mode,'per_booking'),v_ret_route.route_polyline,'scheduled');
          v_ret_created := v_ret_created + 1;
        END IF;
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok',true,'route_id',v_route.id,'vehicle_listing_id',v_target_veh_id,'schedule_group_id',v_group_id,'outbound_created',v_out_created,'return_created',v_ret_created,'skipped_existing',v_skipped_existing+v_ret_skipped_existing,'skipped_past',v_skipped_past+v_ret_skipped_past,'created_count',v_out_created,'skipped_existing_count',v_skipped_existing,'return_created_count',v_ret_created,'return_skipped_existing_count',v_ret_skipped_existing,'total_created',v_out_created+v_ret_created,'total_skipped',v_skipped_existing+v_ret_skipped_existing+v_skipped_past+v_ret_skipped_past);
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Update create_bus_ticket_booking to resolve relative_delta waypoint fares
-- -----------------------------------------------------------------------------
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
  p_custom_dropoff_landmark text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_schedule public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_vehicle_listing_id uuid; v_hub_id uuid;
  v_pricing_mode text := 'per_seat'; v_matrix jsonb := '[]'::jsonb;
  v_clean_seats text[] := '{}'::text[]; v_taken_seats text[] := '{}'::text[]; v_conflict_seats text[] := '{}'::text[];
  v_seat_count integer := 0; v_booked_count integer := 0; v_blocked_count integer := 0; v_remaining integer := 0;
  v_total_fare numeric(10,2) := 0; v_unit_fare numeric(10,2) := 0; v_effective_base_fare numeric(10,2) := 0;
  v_seat text; v_matched_cell jsonb; v_cell_type text; v_cell_price numeric(10,2);
  v_source text := lower(trim(coalesce(p_booking_source, 'online')));
  v_booking_code text; v_code_suffix text; v_intent_code text; v_otp text;
  v_booking public.bus_ticket_bookings%ROWTYPE; v_intent public.payment_intents%ROWTYPE; v_has_intent boolean := false;
  v_ordered_stops jsonb := '[]'::jsonb; v_wp jsonb;
  v_b_idx integer := -1; v_d_idx integer := -1; v_idx integer := 0;
  v_b_norm text := lower(trim(coalesce(p_boarding_point, ''))); v_d_norm text := lower(trim(coalesce(p_dropping_point, '')));
  v_stop_name text; v_b_seg_fare numeric(10,2) := NULL; v_d_seg_fare numeric(10,2) := NULL; v_seg_fare numeric(10,2) := NULL;
  v_pickup_mode text := CASE WHEN lower(trim(coalesce(p_pickup_mode, ''))) = 'custom_home' THEN 'custom_home' ELSE 'standard_stop' END;
  v_dropoff_mode text := CASE WHEN lower(trim(coalesce(p_dropoff_mode, ''))) = 'custom_home' THEN 'custom_home' ELSE 'standard_stop' END;
  v_pickup_fee numeric(10,2) := 0; v_dropoff_fee numeric(10,2) := 0;
  v_anchor_lat double precision; v_anchor_lng double precision; v_dist_km double precision;
  v_dest_lat double precision; v_dest_lng double precision;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN RAISE EXCEPTION 'Authentication required to book a bus ticket.' USING ERRCODE = '42501'; END IF;
  IF p_schedule_id IS NULL THEN RAISE EXCEPTION 'Schedule ID is required.' USING ERRCODE = '22023'; END IF;
  IF length(trim(coalesce(p_passenger_name, ''))) < 2 THEN RAISE EXCEPTION 'Passenger name is required.' USING ERRCODE = '22023'; END IF;
  IF length(trim(coalesce(p_passenger_phone, ''))) < 7 THEN RAISE EXCEPTION 'Valid passenger phone number is required.' USING ERRCODE = '22023'; END IF;
  IF v_pickup_mode = 'standard_stop' AND length(trim(coalesce(p_boarding_point, ''))) < 2 THEN RAISE EXCEPTION 'Boarding point is required.' USING ERRCODE = '22023'; END IF;
  IF v_source NOT IN ('online', 'counter_walkin') THEN v_source := 'online'; END IF;
  SELECT * INTO v_schedule FROM public.bus_schedules WHERE id = p_schedule_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bus schedule not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_schedule.status NOT IN ('scheduled', 'boarding') THEN RAISE EXCEPTION 'This trip is no longer accepting bookings (status: %).', v_schedule.status USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v_route FROM public.bus_routes WHERE id = v_schedule.route_id;
  v_vehicle_listing_id := COALESCE(v_schedule.vehicle_listing_id, v_route.vehicle_listing_id);
  IF v_source = 'counter_walkin' AND v_jwt_role <> 'service_role'
     AND NOT coalesce(public.can_manage_vehicle_or_bus_route(COALESCE(v_schedule.listing_id, v_route.listing_id), v_vehicle_listing_id, v_route.id), false) THEN
    RAISE EXCEPTION 'Forbidden: Only the operator, delegated staff, Hub Manager, or super admin can issue counter walk-in tickets.' USING ERRCODE = '42501';
  END IF;

  IF v_pickup_mode = 'custom_home' THEN
    IF NOT coalesce(v_schedule.custom_pickup_enabled, false) THEN RAISE EXCEPTION 'Custom Home Pickup is not enabled for this departure.' USING ERRCODE = 'P0001'; END IF;
    IF p_custom_pickup_lat IS NULL OR p_custom_pickup_lng IS NULL OR p_custom_pickup_lat < -90 OR p_custom_pickup_lat > 90 OR p_custom_pickup_lng < -180 OR p_custom_pickup_lng > 180 THEN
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
    IF NOT coalesce(v_schedule.custom_dropoff_enabled, false) THEN RAISE EXCEPTION 'Custom Home Drop-Off is not enabled for this departure.' USING ERRCODE = 'P0001'; END IF;
    IF p_custom_dropoff_lat IS NULL OR p_custom_dropoff_lng IS NULL OR p_custom_dropoff_lat < -90 OR p_custom_dropoff_lat > 90 OR p_custom_dropoff_lng < -180 OR p_custom_dropoff_lng > 180 THEN
      RAISE EXCEPTION 'Please pin your exact drop-off location on the map.' USING ERRCODE = '22023';
    END IF;
    IF v_route.custom_dropoff_radius_km IS NOT NULL AND v_route.custom_dropoff_radius_km > 0 THEN
      SELECT sh.center_lat, sh.center_lng INTO v_dest_lat, v_dest_lng
      FROM public.service_hubs sh WHERE lower(v_route.destination_city) LIKE '%' || lower(sh.name) || '%' ORDER BY length(sh.name) DESC LIMIT 1;
      IF v_dest_lat IS NOT NULL AND v_dest_lng IS NOT NULL THEN
        v_dist_km := public._v42m_haversine_km(v_dest_lat, v_dest_lng, p_custom_dropoff_lat, p_custom_dropoff_lng);
        IF v_dist_km > v_route.custom_dropoff_radius_km THEN
          RAISE EXCEPTION 'Selected drop-off pin is %.1f km away, outside the % km home drop-off radius.', v_dist_km, v_route.custom_dropoff_radius_km USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  v_effective_base_fare := round(v_schedule.fare_inr::numeric, 2);
  IF v_pickup_mode = 'standard_stop' AND v_dropoff_mode = 'standard_stop'
     AND v_route.waypoints IS NOT NULL AND jsonb_typeof(v_route.waypoints) = 'array' AND jsonb_array_length(v_route.waypoints) > 0 THEN
    v_ordered_stops := jsonb_build_array(jsonb_build_object('stop_name', v_route.origin_city, 'segment_fare_from_origin_inr', 0));
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_route.waypoints) LOOP
      v_stop_name := trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', ''));
      CONTINUE WHEN v_stop_name = '';
      v_ordered_stops := v_ordered_stops || jsonb_build_array(v_wp);
    END LOOP;
    v_ordered_stops := v_ordered_stops || jsonb_build_array(jsonb_build_object('stop_name', v_route.destination_city, 'segment_fare_from_origin_inr', v_schedule.fare_inr));
    v_idx := 0;
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_ordered_stops) LOOP
      v_stop_name := lower(trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', '')));
      -- v43e: Resolve relative_delta waypoint fares dynamically against effective schedule base fare
      v_seg_fare := public._v43e_resolve_waypoint_fare(v_wp, v_schedule.fare_inr);
      IF v_b_idx < 0 AND v_b_norm <> '' AND (v_stop_name = v_b_norm OR v_b_norm LIKE '%' || v_stop_name || '%' OR v_stop_name LIKE '%' || v_b_norm || '%') THEN v_b_idx := v_idx; v_b_seg_fare := v_seg_fare; END IF;
      IF v_d_idx < 0 AND v_d_norm <> '' AND (v_stop_name = v_d_norm OR v_d_norm LIKE '%' || v_stop_name || '%' OR v_stop_name LIKE '%' || v_d_norm || '%') THEN v_d_idx := v_idx; v_d_seg_fare := v_seg_fare; END IF;
      v_idx := v_idx + 1;
    END LOOP;
    IF v_b_idx >= 0 AND v_d_idx >= 0 AND v_b_idx >= v_d_idx THEN RAISE EXCEPTION 'Dropping station must come after the boarding station along this route.' USING ERRCODE = '22023'; END IF;
    IF v_b_idx >= 0 AND v_d_idx > v_b_idx AND v_d_seg_fare IS NOT NULL THEN
      v_seg_fare := GREATEST(0, v_d_seg_fare - coalesce(v_b_seg_fare, 0));
      IF v_seg_fare > 0 THEN v_effective_base_fare := round(v_seg_fare::numeric, 2); END IF;
    END IF;
  END IF;

  v_hub_id := COALESCE(v_schedule.hub_id, v_route.hub_id);
  IF v_hub_id IS NULL AND v_vehicle_listing_id IS NOT NULL THEN SELECT origin_hub_id INTO v_hub_id FROM public.vehicle_listings WHERE id = v_vehicle_listing_id; END IF;
  v_pricing_mode := COALESCE(NULLIF(trim(v_schedule.seat_pricing_mode), ''), NULLIF(trim(v_route.seat_pricing_mode), ''), 'per_seat');
  v_matrix := CASE
    WHEN jsonb_typeof(v_schedule.seat_matrix_snapshot) = 'array' AND jsonb_array_length(v_schedule.seat_matrix_snapshot) > 0 THEN v_schedule.seat_matrix_snapshot
    WHEN jsonb_typeof(v_route.seat_matrix_json) = 'array' AND jsonb_array_length(v_route.seat_matrix_json) > 0 THEN v_route.seat_matrix_json
    ELSE '[]'::jsonb
  END;
  v_code_suffix := upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_booking_code := 'DD-BUS-' || v_code_suffix;
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  IF v_pricing_mode = 'per_person' THEN
    v_seat_count := COALESCE(NULLIF(p_seat_count, 0), NULLIF(cardinality(COALESCE(p_seat_numbers, '{}'::text[])), 0), 1);
    IF v_seat_count < 1 THEN RAISE EXCEPTION 'Please select at least 1 passenger.' USING ERRCODE = '22023'; END IF;
    IF v_seat_count > 6 AND v_source = 'online' THEN RAISE EXCEPTION 'You can book up to 6 passengers per online transaction.' USING ERRCODE = '22023'; END IF;
    SELECT coalesce(sum(btb.seat_count), 0)::integer INTO v_booked_count FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = p_schedule_id AND (btb.status IN ('confirmed', 'boarded') OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id)));
    v_blocked_count := coalesce(cardinality(v_schedule.blocked_seats), 0);
    v_remaining := greatest(0, v_schedule.total_seats - v_booked_count - v_blocked_count);
    IF v_seat_count > v_remaining THEN RAISE EXCEPTION 'Only % seat(s) remaining on this trip.', v_remaining USING ERRCODE = 'P0001'; END IF;
    SELECT array_agg('PAX-' || v_code_suffix || '-' || g::text ORDER BY g) INTO v_clean_seats FROM generate_series(1, v_seat_count) AS g;
    v_unit_fare := v_effective_base_fare;
    v_total_fare := round((v_effective_base_fare * v_seat_count)::numeric, 2);
  ELSE
    SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[]) INTO v_clean_seats
    FROM unnest(coalesce(p_seat_numbers, '{}'::text[])) AS s WHERE length(trim(coalesce(s, ''))) > 0;
    v_seat_count := coalesce(cardinality(v_clean_seats), 0);
    IF v_seat_count < 1 THEN RAISE EXCEPTION 'Please select at least one seat.' USING ERRCODE = '22023'; END IF;
    IF v_seat_count > 6 AND v_source = 'online' THEN RAISE EXCEPTION 'You can book up to 6 seats per online transaction.' USING ERRCODE = '22023'; END IF;
    SELECT coalesce(array_agg(s), '{}'::text[]) INTO v_conflict_seats FROM unnest(v_clean_seats) AS s WHERE s = ANY(coalesce(v_schedule.blocked_seats, '{}'::text[]));
    IF cardinality(v_conflict_seats) > 0 THEN RAISE EXCEPTION 'Seat(s) % are currently held at the counter.', array_to_string(v_conflict_seats, ', ') USING ERRCODE = 'P0001'; END IF;
    SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[]) INTO v_taken_seats FROM public.bus_ticket_bookings btb, unnest(btb.seat_numbers) AS seat_no
    WHERE btb.schedule_id = p_schedule_id AND (btb.status IN ('confirmed', 'boarded') OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id)));
    SELECT coalesce(array_agg(s), '{}'::text[]) INTO v_conflict_seats FROM unnest(v_clean_seats) AS s WHERE s = ANY(v_taken_seats);
    IF cardinality(v_conflict_seats) > 0 THEN RAISE EXCEPTION 'Seat(s) % were just booked by another passenger. Please choose different seat(s).', array_to_string(v_conflict_seats, ', ') USING ERRCODE = 'P0001'; END IF;
    IF v_effective_base_fare <> round(v_schedule.fare_inr::numeric, 2) THEN
      v_unit_fare := v_effective_base_fare;
      v_total_fare := round((v_effective_base_fare * v_seat_count)::numeric, 2);
    ELSIF jsonb_array_length(v_matrix) > 0 THEN
      v_total_fare := 0;
      FOREACH v_seat IN ARRAY v_clean_seats LOOP
        SELECT elem INTO v_matched_cell FROM jsonb_array_elements(v_matrix) AS elem WHERE upper(trim(coalesce(elem ->> 'seat_label', ''))) = v_seat LIMIT 1;
        IF v_matched_cell IS NOT NULL THEN
          v_cell_type := lower(trim(coalesce(v_matched_cell ->> 'cell_type', 'seat')));
          IF v_cell_type IN ('pathway', 'driver') THEN RAISE EXCEPTION 'Cell % is marked as % and cannot be booked.', v_seat, v_cell_type USING ERRCODE = '22023'; END IF;
          BEGIN v_cell_price := NULLIF(trim(coalesce(v_matched_cell ->> 'price_inr', '')), '')::numeric; EXCEPTION WHEN OTHERS THEN v_cell_price := NULL; END;
          IF v_cell_price IS NOT NULL AND v_cell_price >= 0 THEN v_total_fare := v_total_fare + v_cell_price; ELSE v_total_fare := v_total_fare + v_effective_base_fare; END IF;
        ELSE
          v_total_fare := v_total_fare + v_effective_base_fare;
        END IF;
      END LOOP;
      v_total_fare := round(v_total_fare::numeric, 2);
      v_unit_fare := round((v_total_fare / greatest(1, v_seat_count))::numeric, 2);
    ELSE
      v_unit_fare := v_effective_base_fare;
      v_total_fare := round((v_effective_base_fare * v_seat_count)::numeric, 2);
    END IF;
  END IF;

  IF v_pickup_mode = 'custom_home' THEN
    v_pickup_fee := greatest(0::numeric, coalesce(v_schedule.custom_pickup_fee_inr, 0));
    IF coalesce(v_schedule.custom_pickup_fee_mode, 'per_booking') = 'per_seat' THEN v_pickup_fee := v_pickup_fee * v_seat_count; END IF;
    v_pickup_fee := round(v_pickup_fee, 2);
  END IF;
  IF v_dropoff_mode = 'custom_home' THEN
    v_dropoff_fee := greatest(0::numeric, coalesce(v_schedule.custom_dropoff_fee_inr, 0));
    IF coalesce(v_schedule.custom_dropoff_fee_mode, 'per_booking') = 'per_seat' THEN v_dropoff_fee := v_dropoff_fee * v_seat_count; END IF;
    v_dropoff_fee := round(v_dropoff_fee, 2);
  END IF;
  v_total_fare := round((v_total_fare + v_pickup_fee + v_dropoff_fee)::numeric, 2);

  INSERT INTO public.bus_ticket_bookings (
    booking_code, schedule_id, route_id, listing_id, vehicle_listing_id, hub_id, user_id,
    passenger_name, passenger_phone, passenger_age, boarding_point, dropping_point,
    seat_numbers, seat_count, unit_fare_inr, total_fare_inr, booking_source, status, boarding_otp, notes,
    pickup_mode, custom_pickup_lat, custom_pickup_lng, custom_pickup_address, custom_pickup_landmark, custom_pickup_fee_inr, pickup_status,
    dropoff_mode, custom_dropoff_lat, custom_dropoff_lng, custom_dropoff_address, custom_dropoff_landmark, custom_dropoff_fee_inr, dropoff_status
  ) VALUES (
    v_booking_code, v_schedule.id, v_schedule.route_id, COALESCE(v_schedule.listing_id, v_route.listing_id),
    v_vehicle_listing_id, v_hub_id, CASE WHEN v_source = 'online' THEN v_caller_uid ELSE NULL END,
    trim(p_passenger_name), trim(p_passenger_phone), p_passenger_age,
    CASE WHEN v_pickup_mode = 'custom_home' THEN COALESCE(NULLIF(trim(coalesce(p_custom_pickup_address, '')), ''), NULLIF(trim(coalesce(p_boarding_point, '')), ''), 'Home Pickup') ELSE trim(p_boarding_point) END,
    CASE WHEN v_dropoff_mode = 'custom_home' THEN COALESCE(NULLIF(trim(coalesce(p_custom_dropoff_address, '')), ''), NULLIF(trim(coalesce(p_dropping_point, '')), ''), 'Home Drop-Off') ELSE nullif(trim(coalesce(p_dropping_point, '')), '') END,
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
    UPDATE public.bus_ticket_bookings SET payment_intent_id = v_intent.id, updated_at = now() WHERE id = v_booking.id RETURNING * INTO v_booking;
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'seat_pricing_mode', v_pricing_mode,
    'custom_pickup_fee_inr', v_pickup_fee, 'custom_dropoff_fee_inr', v_dropoff_fee,
    'booking', to_jsonb(v_booking) || jsonb_build_object('boarding_otp', v_otp),
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Sync bus_routes.total_seats with assigned vehicle's active seat matrix count
-- -----------------------------------------------------------------------------
UPDATE public.bus_routes br
SET total_seats = sub.active_seats,
    updated_at = now()
FROM (
  SELECT
    vl.id AS vehicle_id,
    GREATEST(
      1,
      COALESCE(
        NULLIF((
          SELECT count(*)::integer
          FROM jsonb_array_elements(COALESCE(vl.seat_matrix_json, '[]'::jsonb)) el
          WHERE el->>'cell_type' = 'seat'
        ), 0),
        vl.total_seats
      )
    ) AS active_seats
  FROM public.vehicle_listings vl
) sub
WHERE br.vehicle_listing_id = sub.vehicle_id
  AND br.total_seats IS DISTINCT FROM sub.active_seats;

COMMIT;
