-- =============================================================================
-- Sprint v42i: Taxonomy Leak Fix, Offset-Based Route Schedule Templates,
-- Multi-Time Recurring Series RPC & Schedule Series Management
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Fix Vehicle Category Leak & Overlapping Unused Booking Categories
-- -----------------------------------------------------------------------------
UPDATE public.categories c
SET
  is_active = false,
  merged_into_category_id = COALESCE(
    (SELECT target.id FROM public.categories target WHERE target.slug = 'interstate-inter-hub-bus' LIMIT 1),
    c.merged_into_category_id
  ),
  review_notes = 'Deprecated in v42i: inter-city transport is owned exclusively by vehicle_fleet (interstate-inter-hub-bus).',
  updated_at = now()
WHERE c.slug = 'inter-city-bus-transport'
  AND NOT EXISTS (SELECT 1 FROM public.listings l WHERE l.category_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.categories ch WHERE ch.parent_id = c.id);

-- Safely deactivate zero-usage duplicate L2/L3 booking categories (preserving FK integrity)
UPDATE public.categories c
SET
  is_active = false,
  merged_into_category_id = COALESCE(
    (SELECT target.id FROM public.categories target WHERE target.slug = 'sports_turfs_arenas' LIMIT 1),
    c.merged_into_category_id
  ),
  review_notes = 'Deprecated in v42i: duplicate L2 category consolidated into L3 sports_turfs_arenas.',
  updated_at = now()
WHERE c.slug = 'futsal_turfs'
  AND NOT EXISTS (SELECT 1 FROM public.listings l WHERE l.category_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.categories ch WHERE ch.parent_id = c.id);

UPDATE public.categories c
SET
  is_active = false,
  merged_into_category_id = COALESCE(
    (SELECT target.id FROM public.categories target WHERE target.slug = 'badminton_indoor_courts' LIMIT 1),
    c.merged_into_category_id
  ),
  review_notes = 'Deprecated in v42i: duplicate L2 category consolidated into L3 badminton_indoor_courts.',
  updated_at = now()
WHERE c.slug = 'indoor_courts_gyms'
  AND NOT EXISTS (SELECT 1 FROM public.listings l WHERE l.category_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.categories ch WHERE ch.parent_id = c.id);

UPDATE public.categories c
SET
  is_active = false,
  merged_into_category_id = COALESCE(
    (SELECT target.id FROM public.categories target WHERE target.slug = 'event_banquet_halls' LIMIT 1),
    c.merged_into_category_id
  ),
  review_notes = 'Deprecated in v42i: duplicate L3 category consolidated into active event_banquet_halls.',
  updated_at = now()
WHERE c.slug = 'event_community_halls'
  AND NOT EXISTS (SELECT 1 FROM public.listings l WHERE l.category_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.categories ch WHERE ch.parent_id = c.id);

-- -----------------------------------------------------------------------------
-- 2. Route Default Schedule Template Columns (`public.bus_routes`)
-- -----------------------------------------------------------------------------
ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS default_departure_times text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS default_operating_weekdays integer[] NOT NULL DEFAULT '{1,2,3,4,5,6}'::integer[],
  ADD COLUMN IF NOT EXISTS default_turnaround_mins integer NOT NULL DEFAULT 120,
  ADD COLUMN IF NOT EXISTS reporting_time_mins integer NOT NULL DEFAULT 30;

UPDATE public.bus_routes
SET default_departure_times = ARRAY['06:30']::text[]
WHERE coalesce(array_length(default_departure_times, 1), 0) = 0;

-- Keep bus_routes.total_seats aligned with active matrix seat count for per_seat routes
UPDATE public.bus_routes br
SET total_seats = seat_cnt.cnt
FROM (
  SELECT id,
         (
           SELECT count(*)::integer
           FROM jsonb_array_elements(coalesce(b.seat_matrix_json, '[]'::jsonb)) el
           WHERE el->>'cell_type' = 'seat'
         ) AS cnt
  FROM public.bus_routes b
  WHERE coalesce(b.seat_pricing_mode, 'per_seat') = 'per_seat'
    AND jsonb_array_length(coalesce(b.seat_matrix_json, '[]'::jsonb)) > 0
) seat_cnt
WHERE br.id = seat_cnt.id
  AND seat_cnt.cnt > 0
  AND br.total_seats IS DISTINCT FROM seat_cnt.cnt;

-- -----------------------------------------------------------------------------
-- 3. Schedule Series & Snapshot Columns (`public.bus_schedules`)
-- -----------------------------------------------------------------------------
ALTER TABLE public.bus_schedules
  ADD COLUMN IF NOT EXISTS schedule_group_id uuid,
  ADD COLUMN IF NOT EXISTS recurrence_rule jsonb,
  ADD COLUMN IF NOT EXISTS delay_buffer_mins integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fare_adjustment_mode text NOT NULL DEFAULT 'route_default',
  ADD COLUMN IF NOT EXISTS fare_adjustment_value numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stops_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS driver_phone text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'bus_schedules_fare_adjustment_mode_check'
      AND conrelid = 'public.bus_schedules'::regclass
  ) THEN
    ALTER TABLE public.bus_schedules
      ADD CONSTRAINT bus_schedules_fare_adjustment_mode_check
      CHECK (fare_adjustment_mode IN ('route_default', 'flat_delta', 'percent_delta'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bus_schedules_group_date
  ON public.bus_schedules (schedule_group_id, travel_date)
  WHERE schedule_group_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. Pure Helper Functions for Fare Adjustment & Immutable Snapshots
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v42i_adjust_fare(
  p_amount numeric,
  p_mode text DEFAULT 'route_default',
  p_value numeric DEFAULT 0
)
RETURNS numeric(10,2)
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT greatest(
    0::numeric,
    round(
      CASE coalesce(p_mode, 'route_default')
        WHEN 'flat_delta' THEN coalesce(p_amount, 0) + coalesce(p_value, 0)
        WHEN 'percent_delta' THEN coalesce(p_amount, 0) * (1 + coalesce(p_value, 0) / 100.0)
        ELSE coalesce(p_amount, 0)
      END,
      2
    )
  )::numeric(10,2);
$$;

CREATE OR REPLACE FUNCTION public._v42i_adjust_seat_matrix(
  p_matrix jsonb,
  p_mode text DEFAULT 'route_default',
  p_value numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_matrix IS NULL OR jsonb_typeof(p_matrix) <> 'array' THEN '[]'::jsonb
    WHEN coalesce(p_mode, 'route_default') = 'route_default' OR coalesce(p_value, 0) = 0 THEN p_matrix
    ELSE coalesce(
      (
        SELECT jsonb_agg(
          CASE
            WHEN el->>'cell_type' = 'seat' AND (el ? 'price_inr') THEN
              jsonb_set(
                el,
                '{price_inr}',
                to_jsonb(public._v42i_adjust_fare((el->>'price_inr')::numeric, p_mode, p_value))
              )
            ELSE el
          END
        )
        FROM jsonb_array_elements(p_matrix) AS el
      ),
      '[]'::jsonb
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public._v42i_build_stops_snapshot(
  p_route public.bus_routes,
  p_travel_date date,
  p_departure_time time,
  p_buffer_mins integer DEFAULT 0,
  p_fare_mode text DEFAULT 'route_default',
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
  v_seg numeric;
BEGIN
  -- Origin stop
  v_stops := v_stops || jsonb_build_array(jsonb_build_object(
    'stop_name', p_route.origin_city,
    'kind', 'origin',
    'offset_mins', 0,
    'eta_date', to_char(v_dep_ts, 'YYYY-MM-DD'),
    'eta_time', to_char(v_dep_ts, 'HH24:MI'),
    'day_offset', 0,
    'boarding_allowed', true,
    'dropping_allowed', false,
    'segment_fare_from_origin_inr', 0
  ));

  -- Intermediate waypoints with offset + delay buffer
  IF p_route.waypoints IS NOT NULL AND jsonb_typeof(p_route.waypoints) = 'array' THEN
    FOR v_wp IN SELECT elem FROM jsonb_array_elements(p_route.waypoints) AS elem LOOP
      v_off := greatest(0, coalesce(NULLIF(v_wp->>'offset_mins', '')::integer, 0)) + v_buf;
      v_ts := v_dep_ts + make_interval(mins => greatest(0, v_off));
      v_seg := CASE
        WHEN NULLIF(v_wp->>'segment_fare_from_origin_inr', '') IS NOT NULL
          THEN public._v42i_adjust_fare((v_wp->>'segment_fare_from_origin_inr')::numeric, p_fare_mode, p_fare_value)
        ELSE NULL
      END;
      v_stops := v_stops || jsonb_build_array(jsonb_build_object(
        'stop_name', coalesce(v_wp->>'stop_name', ''),
        'locality', v_wp->>'locality',
        'kind', 'waypoint',
        'offset_mins', v_off,
        'eta_date', to_char(v_ts, 'YYYY-MM-DD'),
        'eta_time', to_char(v_ts, 'HH24:MI'),
        'day_offset', (v_ts::date - p_travel_date),
        'boarding_allowed', coalesce((v_wp->>'boarding_allowed')::boolean, true),
        'dropping_allowed', coalesce((v_wp->>'dropping_allowed')::boolean, true),
        'segment_fare_from_origin_inr', v_seg
      ));
    END LOOP;
  END IF;

  -- Destination stop
  v_off := greatest(0, v_dur + v_buf);
  v_ts := v_dep_ts + make_interval(mins => v_off);
  v_stops := v_stops || jsonb_build_array(jsonb_build_object(
    'stop_name', p_route.destination_city,
    'kind', 'destination',
    'offset_mins', v_off,
    'eta_date', to_char(v_ts, 'YYYY-MM-DD'),
    'eta_time', to_char(v_ts, 'HH24:MI'),
    'day_offset', (v_ts::date - p_travel_date),
    'boarding_allowed', false,
    'dropping_allowed', true,
    'segment_fare_from_origin_inr', public._v42i_adjust_fare(coalesce(p_route.base_fare_inr, 0), p_fare_mode, p_fare_value)
  ));

  RETURN v_stops;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Upgraded `public.generate_recurring_bus_schedules(...)`
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean, time without time zone
);

CREATE OR REPLACE FUNCTION public.generate_recurring_bus_schedules(
  p_route_id uuid,
  p_start_date date,
  p_end_date date,
  p_weekdays integer[] DEFAULT ARRAY[0,1,2,3,4,5,6],
  p_departure_time time without time zone DEFAULT NULL,
  p_fare_inr numeric DEFAULT NULL,
  p_include_return_leg boolean DEFAULT false,
  p_return_departure_time time without time zone DEFAULT NULL,
  p_departure_times text[] DEFAULT NULL,
  p_skip_dates date[] DEFAULT '{}'::date[],
  p_delay_buffer_mins integer DEFAULT 0,
  p_fare_adjustment_mode text DEFAULT 'route_default',
  p_fare_adjustment_value numeric DEFAULT 0,
  p_return_day_offset integer DEFAULT 0,
  p_vehicle_reg_no text DEFAULT NULL,
  p_driver_name text DEFAULT NULL,
  p_driver_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_route public.bus_routes%ROWTYPE;
  v_ret_route public.bus_routes%ROWTYPE;
  v_has_return boolean := false;
  v_group_id uuid := gen_random_uuid();
  v_wd integer[];
  v_dep_times time[];
  v_skip_dates date[] := coalesce(p_skip_dates, '{}'::date[]);
  v_buf integer := greatest(-120, least(360, coalesce(p_delay_buffer_mins, 0)));
  v_fare_mode text := coalesce(NULLIF(p_fare_adjustment_mode, ''), 'route_default');
  v_fare_val numeric(10,2) := coalesce(p_fare_adjustment_value, 0);
  v_ret_offset integer := greatest(0, least(2, coalesce(p_return_day_offset, 0)));
  v_d date;
  v_t time;
  v_ret_d date;
  v_ret_t time;
  v_arr_ts timestamp;
  v_ret_arr_ts timestamp;
  v_out_base_fare numeric(10,2);
  v_ret_base_fare numeric(10,2);
  v_out_seats integer;
  v_ret_seats integer;
  v_out_matrix jsonb;
  v_ret_matrix jsonb;
  v_out_stops jsonb;
  v_ret_stops jsonb;
  v_rec_rule jsonb;
  v_out_created integer := 0;
  v_ret_created integer := 0;
  v_skipped_existing integer := 0;
  v_ret_skipped_existing integer := 0;
  v_skipped_past integer := 0;
  v_ret_skipped_past integer := 0;
  v_clean_reg text := NULLIF(btrim(coalesce(p_vehicle_reg_no, '')), '');
  v_clean_driver text := NULLIF(btrim(coalesce(p_driver_name, '')), '');
  v_clean_phone text := NULLIF(btrim(coalesce(p_driver_phone, '')), '');
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_route_id IS NULL OR p_start_date IS NULL OR p_end_date IS NULL THEN
    RAISE EXCEPTION 'Route, start date, and end date are required.' USING ERRCODE = '22023';
  END IF;

  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date.' USING ERRCODE = '22023';
  END IF;

  IF (p_end_date - p_start_date) > 60 THEN
    RAISE EXCEPTION 'Bulk schedule generation is capped at 60 days per run.' USING ERRCODE = '22023';
  END IF;

  IF v_fare_mode NOT IN ('route_default', 'flat_delta', 'percent_delta') THEN
    RAISE EXCEPTION 'Invalid fare adjustment mode.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_route.vehicle_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to schedule departures for this route.' USING ERRCODE = '42501';
  END IF;

  -- Build deduplicated departure times array (multi-time first, single fallback)
  IF p_departure_times IS NOT NULL AND array_length(p_departure_times, 1) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT (btrim(raw_t))::time ORDER BY (btrim(raw_t))::time), ARRAY[]::time[])
    INTO v_dep_times
    FROM unnest(p_departure_times) AS raw_t
    WHERE btrim(coalesce(raw_t, '')) ~ '^\d{1,2}:\d{2}(:\d{2})?$';
  ELSIF p_departure_time IS NOT NULL THEN
    v_dep_times := ARRAY[p_departure_time];
  ELSIF coalesce(array_length(v_route.default_departure_times, 1), 0) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT (btrim(raw_t))::time ORDER BY (btrim(raw_t))::time), ARRAY[]::time[])
    INTO v_dep_times
    FROM unnest(v_route.default_departure_times) AS raw_t
    WHERE btrim(coalesce(raw_t, '')) ~ '^\d{1,2}:\d{2}(:\d{2})?$';
  ELSE
    RAISE EXCEPTION 'At least one valid departure time is required.' USING ERRCODE = '22023';
  END IF;

  IF coalesce(array_length(v_dep_times, 1), 0) = 0 THEN
    RAISE EXCEPTION 'At least one valid departure time is required.' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT w ORDER BY w), ARRAY[0,1,2,3,4,5,6])
  INTO v_wd
  FROM unnest(coalesce(p_weekdays, ARRAY[0,1,2,3,4,5,6])) AS w
  WHERE w BETWEEN 0 AND 6;

  -- Compute true seat counts (from matrix when per_seat)
  IF coalesce(v_route.seat_pricing_mode, 'per_seat') = 'per_seat'
     AND jsonb_array_length(coalesce(v_route.seat_matrix_json, '[]'::jsonb)) > 0 THEN
    SELECT greatest(1, count(*)::integer)
    INTO v_out_seats
    FROM jsonb_array_elements(v_route.seat_matrix_json) el
    WHERE el->>'cell_type' = 'seat';
  ELSE
    v_out_seats := greatest(1, coalesce(v_route.total_seats, 12));
  END IF;

  -- Fare calculation: explicit adjustment mode wins; else legacy p_fare_inr override; else route default
  IF v_fare_mode <> 'route_default' THEN
    v_out_base_fare := public._v42i_adjust_fare(coalesce(v_route.base_fare_inr, 0), v_fare_mode, v_fare_val);
    v_out_matrix := public._v42i_adjust_seat_matrix(coalesce(v_route.seat_matrix_json, '[]'::jsonb), v_fare_mode, v_fare_val);
  ELSIF p_fare_inr IS NOT NULL THEN
    v_out_base_fare := greatest(0::numeric, round(p_fare_inr, 2));
    v_out_matrix := coalesce(v_route.seat_matrix_json, '[]'::jsonb);
  ELSE
    v_out_base_fare := greatest(0::numeric, round(coalesce(v_route.base_fare_inr, 0), 2));
    v_out_matrix := coalesce(v_route.seat_matrix_json, '[]'::jsonb);
  END IF;

  IF coalesce(p_include_return_leg, false) AND v_route.return_route_id IS NOT NULL THEN
    SELECT * INTO v_ret_route FROM public.bus_routes WHERE id = v_route.return_route_id;
    IF FOUND THEN
      v_has_return := true;
      IF coalesce(v_ret_route.seat_pricing_mode, 'per_seat') = 'per_seat'
         AND jsonb_array_length(coalesce(v_ret_route.seat_matrix_json, '[]'::jsonb)) > 0 THEN
        SELECT greatest(1, count(*)::integer)
        INTO v_ret_seats
        FROM jsonb_array_elements(v_ret_route.seat_matrix_json) el
        WHERE el->>'cell_type' = 'seat';
      ELSE
        v_ret_seats := greatest(1, coalesce(v_ret_route.total_seats, 12));
      END IF;

      IF v_fare_mode <> 'route_default' THEN
        v_ret_base_fare := public._v42i_adjust_fare(coalesce(v_ret_route.base_fare_inr, v_out_base_fare), v_fare_mode, v_fare_val);
        v_ret_matrix := public._v42i_adjust_seat_matrix(coalesce(v_ret_route.seat_matrix_json, '[]'::jsonb), v_fare_mode, v_fare_val);
      ELSIF p_fare_inr IS NOT NULL THEN
        v_ret_base_fare := greatest(0::numeric, round(p_fare_inr, 2));
        v_ret_matrix := coalesce(v_ret_route.seat_matrix_json, '[]'::jsonb);
      ELSE
        v_ret_base_fare := greatest(0::numeric, round(coalesce(v_ret_route.base_fare_inr, v_out_base_fare), 2));
        v_ret_matrix := coalesce(v_ret_route.seat_matrix_json, '[]'::jsonb);
      END IF;
    END IF;
  END IF;

  v_rec_rule := jsonb_build_object(
    'start_date', p_start_date,
    'end_date', p_end_date,
    'weekdays', v_wd,
    'departure_times', (SELECT jsonb_agg(to_char(tt, 'HH24:MI')) FROM unnest(v_dep_times) tt),
    'skip_dates', v_skip_dates,
    'delay_buffer_mins', v_buf,
    'fare_adjustment_mode', v_fare_mode,
    'fare_adjustment_value', v_fare_val,
    'include_return_leg', v_has_return,
    'return_departure_time', CASE WHEN v_has_return AND p_return_departure_time IS NOT NULL THEN to_char(p_return_departure_time, 'HH24:MI') ELSE NULL END,
    'return_day_offset', v_ret_offset
  );

  FOR v_d IN SELECT generate_series(p_start_date, p_end_date, interval '1 day')::date LOOP
    IF (extract(dow FROM v_d)::integer = ANY (v_wd)) AND NOT (v_d = ANY (v_skip_dates)) THEN
      -- Outbound departures for every departure time chip
      FOREACH v_t IN ARRAY v_dep_times LOOP
        IF ((v_d + v_t) AT TIME ZONE 'Asia/Kolkata') <= now() THEN
          v_skipped_past := v_skipped_past + 1;
        ELSIF EXISTS (
          SELECT 1 FROM public.bus_schedules bs
          WHERE bs.route_id = v_route.id
            AND bs.travel_date = v_d
            AND bs.departure_time = v_t
        ) THEN
          v_skipped_existing := v_skipped_existing + 1;
        ELSE
          v_arr_ts := (v_d + v_t) + make_interval(mins => greatest(0, coalesce(v_route.estimated_duration_mins, 120) + v_buf));
          v_out_stops := public._v42i_build_stops_snapshot(v_route, v_d, v_t, v_buf, v_fare_mode, v_fare_val);

          INSERT INTO public.bus_schedules (
            route_id, listing_id, vehicle_listing_id, hub_id,
            travel_date, departure_time, arrival_time,
            fare_inr, total_seats, seat_pricing_mode, seat_matrix_snapshot,
            vehicle_reg_no, driver_name, driver_phone,
            schedule_group_id, recurrence_rule, delay_buffer_mins,
            fare_adjustment_mode, fare_adjustment_value, stops_snapshot,
            status
          ) VALUES (
            v_route.id, v_route.listing_id, v_route.vehicle_listing_id, v_route.hub_id,
            v_d, v_t, v_arr_ts::time,
            v_out_base_fare, v_out_seats, coalesce(v_route.seat_pricing_mode, 'per_seat'), v_out_matrix,
            v_clean_reg, v_clean_driver, v_clean_phone,
            v_group_id, v_rec_rule, v_buf,
            v_fare_mode, v_fare_val, v_out_stops,
            'scheduled'
          );
          v_out_created := v_out_created + 1;
        END IF;
      END LOOP;

      -- Optional paired return leg (respecting return_day_offset)
      IF v_has_return THEN
        v_ret_d := v_d + v_ret_offset;
        v_ret_t := coalesce(
          p_return_departure_time,
          ((v_d + v_dep_times[1]) + make_interval(mins => greatest(0, coalesce(v_route.estimated_duration_mins, 120) + v_buf + coalesce(v_route.default_turnaround_mins, 120))))::time
        );

        IF ((v_ret_d + v_ret_t) AT TIME ZONE 'Asia/Kolkata') <= now() THEN
          v_ret_skipped_past := v_ret_skipped_past + 1;
        ELSIF EXISTS (
          SELECT 1 FROM public.bus_schedules bs
          WHERE bs.route_id = v_ret_route.id
            AND bs.travel_date = v_ret_d
            AND bs.departure_time = v_ret_t
        ) THEN
          v_ret_skipped_existing := v_ret_skipped_existing + 1;
        ELSE
          v_ret_arr_ts := (v_ret_d + v_ret_t) + make_interval(mins => greatest(0, coalesce(v_ret_route.estimated_duration_mins, 120) + v_buf));
          v_ret_stops := public._v42i_build_stops_snapshot(v_ret_route, v_ret_d, v_ret_t, v_buf, v_fare_mode, v_fare_val);

          INSERT INTO public.bus_schedules (
            route_id, listing_id, vehicle_listing_id, hub_id,
            travel_date, departure_time, arrival_time,
            fare_inr, total_seats, seat_pricing_mode, seat_matrix_snapshot,
            vehicle_reg_no, driver_name, driver_phone,
            schedule_group_id, recurrence_rule, delay_buffer_mins,
            fare_adjustment_mode, fare_adjustment_value, stops_snapshot,
            status
          ) VALUES (
            v_ret_route.id, v_ret_route.listing_id, v_ret_route.vehicle_listing_id, v_ret_route.hub_id,
            v_ret_d, v_ret_t, v_ret_arr_ts::time,
            v_ret_base_fare, v_ret_seats, coalesce(v_ret_route.seat_pricing_mode, 'per_seat'), v_ret_matrix,
            v_clean_reg, v_clean_driver, v_clean_phone,
            v_group_id, v_rec_rule, v_buf,
            v_fare_mode, v_fare_val, v_ret_stops,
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
    'schedule_group_id', v_group_id,
    'outbound_created', v_out_created,
    'return_created', v_ret_created,
    'skipped_existing', v_skipped_existing + v_ret_skipped_existing,
    'skipped_past', v_skipped_past + v_ret_skipped_past,
    -- Backward-compatible aliases
    'created_count', v_out_created,
    'skipped_existing_count', v_skipped_existing,
    'return_created_count', v_ret_created,
    'return_skipped_existing_count', v_ret_skipped_existing,
    'total_created', v_out_created + v_ret_created,
    'total_skipped', v_skipped_existing + v_ret_skipped_existing + v_skipped_past + v_ret_skipped_past
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Google Calendar-Style Series Management RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.manage_schedule_series(
  p_schedule_id uuid,
  p_scope text,
  p_action text,
  p_patch jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_anchor public.bus_schedules%ROWTYPE;
  v_target public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_affected integer := 0;
  v_skipped_bookings integer := 0;
  v_skipped_past integer := 0;
  v_new_buffer integer;
  v_arr_ts timestamp;
  v_new_stops jsonb;
  v_has_bookings boolean;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_scope NOT IN ('single', 'future_series') THEN
    RAISE EXCEPTION 'Invalid scope. Must be single or future_series.' USING ERRCODE = '22023';
  END IF;

  IF p_action NOT IN ('cancel', 'swap_crew', 'shift_buffer') THEN
    RAISE EXCEPTION 'Invalid action. Must be cancel, swap_crew, or shift_buffer.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_anchor FROM public.bus_schedules WHERE id = p_schedule_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Schedule not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_anchor.listing_id, v_anchor.vehicle_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to manage this schedule.' USING ERRCODE = '42501';
  END IF;

  FOR v_target IN
    SELECT *
    FROM public.bus_schedules bs
    WHERE (
      (p_scope = 'single' AND bs.id = v_anchor.id)
      OR (
        p_scope = 'future_series'
        AND v_anchor.schedule_group_id IS NOT NULL
        AND bs.schedule_group_id = v_anchor.schedule_group_id
        AND (bs.travel_date, bs.departure_time) >= (v_anchor.travel_date, v_anchor.departure_time)
      )
      OR (
        p_scope = 'future_series'
        AND v_anchor.schedule_group_id IS NULL
        AND bs.id = v_anchor.id
      )
    )
    ORDER BY bs.travel_date, bs.departure_time
  LOOP
    -- Never modify past, departed, completed, or already cancelled rows
    IF v_target.status IN ('departed', 'completed', 'cancelled')
       OR ((v_target.travel_date + v_target.departure_time) AT TIME ZONE 'Asia/Kolkata') <= now() THEN
      v_skipped_past := v_skipped_past + 1;
      CONTINUE;
    END IF;

    IF p_action = 'cancel' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.bus_ticket_bookings bt
        WHERE bt.schedule_id = v_target.id
          AND bt.status IN ('confirmed', 'boarded', 'pending_payment')
      ) INTO v_has_bookings;

      IF v_has_bookings THEN
        v_skipped_bookings := v_skipped_bookings + 1;
        CONTINUE;
      END IF;

      UPDATE public.bus_schedules
      SET status = 'cancelled', updated_at = now()
      WHERE id = v_target.id;
      v_affected := v_affected + 1;

    ELSIF p_action = 'swap_crew' THEN
      UPDATE public.bus_schedules
      SET
        vehicle_reg_no = CASE
          WHEN p_patch ? 'vehicle_reg_no' THEN NULLIF(btrim(coalesce(p_patch->>'vehicle_reg_no', '')), '')
          ELSE vehicle_reg_no
        END,
        driver_name = CASE
          WHEN p_patch ? 'driver_name' THEN NULLIF(btrim(coalesce(p_patch->>'driver_name', '')), '')
          ELSE driver_name
        END,
        driver_phone = CASE
          WHEN p_patch ? 'driver_phone' THEN NULLIF(btrim(coalesce(p_patch->>'driver_phone', '')), '')
          ELSE driver_phone
        END,
        updated_at = now()
      WHERE id = v_target.id;
      v_affected := v_affected + 1;

    ELSIF p_action = 'shift_buffer' THEN
      v_new_buffer := greatest(-120, least(360, coalesce(NULLIF(p_patch->>'delay_buffer_mins', '')::integer, 0)));
      SELECT * INTO v_route FROM public.bus_routes WHERE id = v_target.route_id;
      IF FOUND THEN
        v_arr_ts := (v_target.travel_date + v_target.departure_time)
          + make_interval(mins => greatest(0, coalesce(v_route.estimated_duration_mins, 120) + v_new_buffer));
        v_new_stops := public._v42i_build_stops_snapshot(
          v_route,
          v_target.travel_date,
          v_target.departure_time,
          v_new_buffer,
          v_target.fare_adjustment_mode,
          v_target.fare_adjustment_value
        );
        UPDATE public.bus_schedules
        SET
          delay_buffer_mins = v_new_buffer,
          arrival_time = v_arr_ts::time,
          stops_snapshot = v_new_stops,
          updated_at = now()
        WHERE id = v_target.id;
        v_affected := v_affected + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'scope', p_scope,
    'action', p_action,
    'affected_count', v_affected,
    'skipped_active_bookings', v_skipped_bookings,
    'skipped_past', v_skipped_past
  );
END;
$$;

-- Strict grants on our own newly created functions only (never touch extension functions)
REVOKE ALL ON FUNCTION public._v42i_adjust_fare(numeric, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._v42i_adjust_seat_matrix(jsonb, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._v42i_build_stops_snapshot(public.bus_routes, date, time, integer, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean, time without time zone,
  text[], date[], integer, text, numeric, integer, text, text, text
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.manage_schedule_series(uuid, text, text, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean, time without time zone,
  text[], date[], integer, text, numeric, integer, text, text, text
) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_schedule_series(uuid, text, text, jsonb) TO authenticated, service_role;

COMMIT;
