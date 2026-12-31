-- =============================================================================
-- v43a: M:N Vehicle <-> Route Library Engine, Vehicle Seat Tiers vs Route
--       Pricing, Cached Route Geometry & Safe Backup Vehicle Swap
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Decouple bus_routes into Owner-Scoped Route Library + Map Geometry
-- -----------------------------------------------------------------------------
ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS tier_fares_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS origin_lat double precision,
  ADD COLUMN IF NOT EXISTS origin_lng double precision,
  ADD COLUMN IF NOT EXISTS destination_lat double precision,
  ADD COLUMN IF NOT EXISTS destination_lng double precision,
  ADD COLUMN IF NOT EXISTS route_polyline text,
  ADD COLUMN IF NOT EXISTS route_distance_km numeric(8,2);

-- Backfill owner_id from linked vehicle_listings or listings
UPDATE public.bus_routes br
SET owner_id = vl.owner_id
FROM public.vehicle_listings vl
WHERE br.owner_id IS NULL
  AND br.vehicle_listing_id = vl.id;

UPDATE public.bus_routes br
SET owner_id = l.owner_id
FROM public.listings l
WHERE br.owner_id IS NULL
  AND br.listing_id = l.id;

CREATE INDEX IF NOT EXISTS idx_bus_routes_owner_archived_v43a
  ON public.bus_routes (owner_id, archived_at);

-- -----------------------------------------------------------------------------
-- 2. Vehicle-Owned Seat Matrix Columns (physical geometry + tier, no price)
-- -----------------------------------------------------------------------------
ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS seat_matrix_rows integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS seat_matrix_cols integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS seat_matrix_json jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Backfill vehicle_listings.seat_matrix_* from existing seat_layout_json (Coach etc.)
UPDATE public.vehicle_listings vl
SET
  seat_matrix_rows = COALESCE(NULLIF((vl.seat_layout_json->>'rows')::integer, 0), 0),
  seat_matrix_cols = COALESCE(NULLIF((vl.seat_layout_json->>'cols')::integer, 0), 0),
  seat_matrix_json = COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'row', coalesce((c->>'r')::integer, 0),
          'col', coalesce((c->>'c')::integer, 0),
          'cell_type', CASE
            WHEN c->>'kind' = 'driver' THEN 'driver'
            WHEN c->>'kind' = 'seat' THEN 'seat'
            ELSE 'pathway'
          END,
          'seat_label', CASE WHEN c->>'kind' = 'seat' THEN coalesce(c->>'label', '') ELSE '' END,
          'tier', CASE
            WHEN c->>'kind' = 'seat' THEN coalesce(
              NULLIF(c->>'tier', ''),
              CASE WHEN coalesce((c->>'r')::integer, 99) = 0 THEN 'front' ELSE 'standard' END
            )
            ELSE NULL
          END
        )
        ORDER BY coalesce((c->>'r')::integer, 0), coalesce((c->>'c')::integer, 0)
      )
      FROM jsonb_array_elements(vl.seat_layout_json->'cells') AS c
    ),
    '[]'::jsonb
  )
WHERE vl.seat_layout_json IS NOT NULL
  AND jsonb_typeof(vl.seat_layout_json->'cells') = 'array'
  AND jsonb_array_length(vl.seat_layout_json->'cells') > 0
  AND jsonb_array_length(coalesce(vl.seat_matrix_json, '[]'::jsonb)) = 0;

-- Backfill remaining per_seat vehicles (e.g. Sumo) from their primary bus_routes.seat_matrix_json
UPDATE public.vehicle_listings vl
SET
  seat_matrix_rows = br.seat_matrix_rows,
  seat_matrix_cols = br.seat_matrix_cols,
  seat_matrix_json = COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'row', coalesce((el->>'row')::integer, 0),
          'col', coalesce((el->>'col')::integer, 0),
          'cell_type', coalesce(el->>'cell_type', 'pathway'),
          'seat_label', CASE WHEN el->>'cell_type' = 'seat' THEN coalesce(el->>'seat_label', '') ELSE '' END,
          'tier', CASE
            WHEN el->>'cell_type' = 'seat' THEN coalesce(
              NULLIF(el->>'tier', ''),
              CASE WHEN coalesce((el->>'row')::integer, 99) = 0 THEN 'front' ELSE 'standard' END
            )
            ELSE NULL
          END
        )
        ORDER BY coalesce((el->>'row')::integer, 0), coalesce((el->>'col')::integer, 0)
      )
      FROM jsonb_array_elements(br.seat_matrix_json) AS el
    ),
    '[]'::jsonb
  )
FROM (
  SELECT DISTINCT ON (vehicle_listing_id)
    vehicle_listing_id, seat_matrix_rows, seat_matrix_cols, seat_matrix_json
  FROM public.bus_routes
  WHERE vehicle_listing_id IS NOT NULL
    AND jsonb_array_length(coalesce(seat_matrix_json, '[]'::jsonb)) > 0
  ORDER BY vehicle_listing_id, created_at ASC
) br
WHERE vl.id = br.vehicle_listing_id
  AND jsonb_array_length(coalesce(vl.seat_matrix_json, '[]'::jsonb)) = 0;

-- -----------------------------------------------------------------------------
-- 3. Cached Polyline Snapshot on bus_schedules + Backfill vehicle_listing_id
-- -----------------------------------------------------------------------------
ALTER TABLE public.bus_schedules
  ADD COLUMN IF NOT EXISTS vehicle_listing_id uuid REFERENCES public.vehicle_listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS route_polyline_snapshot text;

UPDATE public.bus_schedules bs
SET vehicle_listing_id = br.vehicle_listing_id
FROM public.bus_routes br
WHERE bs.vehicle_listing_id IS NULL
  AND bs.route_id = br.id
  AND br.vehicle_listing_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. Create M:N Join Table public.vehicle_route_assignments
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vehicle_route_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_listing_id uuid NOT NULL REFERENCES public.vehicle_listings(id) ON DELETE CASCADE,
  route_id uuid NOT NULL REFERENCES public.bus_routes(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  fare_override_inr numeric(10,2) CHECK (fare_override_inr IS NULL OR fare_override_inr >= 0),
  tier_fares_override_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  seat_price_overrides_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  duration_override_mins integer CHECK (duration_override_mins IS NULL OR duration_override_mins > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vehicle_listing_id, route_id)
);

CREATE INDEX IF NOT EXISTS idx_vra_vehicle_active_v43a
  ON public.vehicle_route_assignments (vehicle_listing_id, is_active);

CREATE INDEX IF NOT EXISTS idx_vra_route_active_v43a
  ON public.vehicle_route_assignments (route_id, is_active);

-- Idempotent backfill for every existing bus_routes row with vehicle_listing_id
INSERT INTO public.vehicle_route_assignments (vehicle_listing_id, route_id, owner_id, is_active)
SELECT
  br.vehicle_listing_id,
  br.id,
  coalesce(br.owner_id, vl.owner_id),
  br.is_active AND br.archived_at IS NULL
FROM public.bus_routes br
JOIN public.vehicle_listings vl ON vl.id = br.vehicle_listing_id
WHERE br.vehicle_listing_id IS NOT NULL
  AND coalesce(br.owner_id, vl.owner_id) IS NOT NULL
ON CONFLICT (vehicle_listing_id, route_id) DO NOTHING;

-- Enable RLS
ALTER TABLE public.vehicle_route_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vra_public_select_v43a ON public.vehicle_route_assignments;
CREATE POLICY vra_public_select_v43a
  ON public.vehicle_route_assignments
  FOR SELECT
  USING (
    (
      is_active = true
      AND EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = vehicle_route_assignments.vehicle_listing_id
          AND coalesce(vl.is_active, false) = true
      )
      AND EXISTS (
        SELECT 1 FROM public.bus_routes br
        WHERE br.id = vehicle_route_assignments.route_id
          AND br.is_active = true
          AND br.archived_at IS NULL
      )
    )
    OR coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (
      auth.uid() IS NOT NULL AND (
        owner_id = auth.uid()
        OR public.is_super_admin()
        OR public.is_pnd_admin(auth.uid())
        OR public.can_manage_vehicle_or_bus_route(NULL, vehicle_listing_id, route_id)
      )
    )
  );

DROP POLICY IF EXISTS vra_owner_insert_v43a ON public.vehicle_route_assignments;
CREATE POLICY vra_owner_insert_v43a
  ON public.vehicle_route_assignments
  FOR INSERT
  WITH CHECK (
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (
      auth.uid() IS NOT NULL AND (
        owner_id = auth.uid()
        OR public.is_super_admin()
        OR public.is_pnd_admin(auth.uid())
        OR public.can_manage_vehicle_or_bus_route(NULL, vehicle_listing_id, route_id)
      )
    )
  );

DROP POLICY IF EXISTS vra_owner_update_v43a ON public.vehicle_route_assignments;
CREATE POLICY vra_owner_update_v43a
  ON public.vehicle_route_assignments
  FOR UPDATE
  USING (
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (
      auth.uid() IS NOT NULL AND (
        owner_id = auth.uid()
        OR public.is_super_admin()
        OR public.is_pnd_admin(auth.uid())
        OR public.can_manage_vehicle_or_bus_route(NULL, vehicle_listing_id, route_id)
      )
    )
  )
  WITH CHECK (
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (
      auth.uid() IS NOT NULL AND (
        owner_id = auth.uid()
        OR public.is_super_admin()
        OR public.is_pnd_admin(auth.uid())
        OR public.can_manage_vehicle_or_bus_route(NULL, vehicle_listing_id, route_id)
      )
    )
  );

DROP POLICY IF EXISTS vra_owner_delete_v43a ON public.vehicle_route_assignments;
CREATE POLICY vra_owner_delete_v43a
  ON public.vehicle_route_assignments
  FOR DELETE
  USING (
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (
      auth.uid() IS NOT NULL AND (
        owner_id = auth.uid()
        OR public.is_super_admin()
        OR public.is_pnd_admin(auth.uid())
        OR public.can_manage_vehicle_or_bus_route(NULL, vehicle_listing_id, route_id)
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 5. Update can_manage_vehicle_or_bus_route to include route owners & M:N staff
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_manage_vehicle_or_bus_route(
  p_listing_id uuid DEFAULT NULL::uuid,
  p_vehicle_listing_id uuid DEFAULT NULL::uuid,
  p_route_id uuid DEFAULT NULL::uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR (auth.uid() IS NOT NULL AND (
      public.is_super_admin() OR public.is_pnd_admin(auth.uid())
      OR (p_listing_id IS NOT NULL AND (
        public.can_manage_bus_listing_v33a(p_listing_id)
        OR EXISTS (
          SELECT 1 FROM public.listings l
          WHERE l.id = p_listing_id AND l.hub_id IS NOT NULL AND public.is_hub_manager_for(l.hub_id)
        )
      ))
      OR (p_vehicle_listing_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        LEFT JOIN public.drivers d ON d.id = vl.driver_id
        WHERE vl.id = p_vehicle_listing_id AND (
          vl.owner_id = auth.uid()
          OR d.profile_id = auth.uid()
          OR (vl.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(vl.origin_hub_id))
          OR EXISTS (
            SELECT 1 FROM public.staff_delegations sd
            WHERE sd.vehicle_listing_id = vl.id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
          )
          OR (vl.linked_listing_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.staff_delegations sd
            WHERE sd.listing_id = vl.linked_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
          ))
          OR (vl.counter_listing_id IS NOT NULL
              AND vl.counter_link_status = 'confirmed_by_counter'
              AND coalesce(vl.allow_counter_staff_ops, false) = true
              AND (
                EXISTS (SELECT 1 FROM public.listings cl WHERE cl.id = vl.counter_listing_id AND cl.owner_id = auth.uid())
                OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.listing_id = vl.counter_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active')
              ))
          OR EXISTS (
            SELECT 1 FROM public.staff_delegations sd
            WHERE sd.owner_id = vl.owner_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
              AND (
                coalesce(sd.vertical_scopes, '[]'::jsonb) ?| ARRAY['bookings', 'booking_checkin', 'vehicles', 'vehicle_fleet', 'fleet']
                OR coalesce((sd.permissions->>'booking_checkin')::boolean, false)
                OR coalesce((sd.permissions->>'manage_bookings')::boolean, false)
                OR coalesce((sd.permissions->>'manage_vehicles')::boolean, false)
                OR coalesce((sd.permissions->>'check_in')::boolean, false)
              )
          )
        )
      ))
      OR (p_route_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.bus_routes br
        WHERE br.id = p_route_id
          AND (
            br.owner_id = auth.uid()
            OR (br.hub_id IS NOT NULL AND public.is_hub_manager_for(br.hub_id))
            OR (
              br.origin_counter_listing_id IS NOT NULL
              AND br.origin_counter_link_status = 'confirmed_by_counter'
              AND coalesce(br.allow_origin_counter_staff_ops, false) = true
              AND (
                EXISTS (SELECT 1 FROM public.listings rcl WHERE rcl.id = br.origin_counter_listing_id AND rcl.owner_id = auth.uid())
                OR EXISTS (SELECT 1 FROM public.staff_delegations sd WHERE sd.listing_id = br.origin_counter_listing_id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active')
              )
            )
            OR EXISTS (
              SELECT 1
              FROM public.vehicle_route_assignments vra
              JOIN public.vehicle_listings vl ON vl.id = vra.vehicle_listing_id
              LEFT JOIN public.drivers d ON d.id = vl.driver_id
              WHERE vra.route_id = br.id
                AND (
                  vl.owner_id = auth.uid()
                  OR d.profile_id = auth.uid()
                  OR EXISTS (
                    SELECT 1 FROM public.staff_delegations sd
                    WHERE sd.vehicle_listing_id = vl.id AND sd.staff_id = auth.uid() AND coalesce(sd.status, 'active') = 'active'
                  )
                )
            )
          )
      ))
    ));
$function$;

-- -----------------------------------------------------------------------------
-- 6. Helper: Merge Vehicle Physical Seat Matrix + Route/Assignment Tier Fares
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v43a_merge_vehicle_route_matrix(
  p_vehicle_matrix jsonb,
  p_route_matrix jsonb,
  p_base_fare numeric,
  p_route_tier_fares jsonb DEFAULT '{}'::jsonb,
  p_assign_tier_fares jsonb DEFAULT '{}'::jsonb,
  p_seat_overrides jsonb DEFAULT '{}'::jsonb,
  p_fare_mode text DEFAULT 'route_default'::text,
  p_fare_value numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_src jsonb;
  v_el jsonb;
  v_out jsonb := '[]'::jsonb;
  v_cell_type text;
  v_label text;
  v_tier text;
  v_price numeric(10,2);
  v_rt_tiers jsonb := coalesce(p_route_tier_fares, '{}'::jsonb);
  v_as_tiers jsonb := coalesce(p_assign_tier_fares, '{}'::jsonb);
  v_seat_ov jsonb := coalesce(p_seat_overrides, '{}'::jsonb);
BEGIN
  IF p_vehicle_matrix IS NOT NULL AND jsonb_typeof(p_vehicle_matrix) = 'array' AND jsonb_array_length(p_vehicle_matrix) > 0 THEN
    v_src := p_vehicle_matrix;
  ELSIF p_route_matrix IS NOT NULL AND jsonb_typeof(p_route_matrix) = 'array' AND jsonb_array_length(p_route_matrix) > 0 THEN
    v_src := p_route_matrix;
  ELSE
    RETURN '[]'::jsonb;
  END IF;

  FOR v_el IN SELECT elem FROM jsonb_array_elements(v_src) AS elem LOOP
    v_cell_type := coalesce(v_el->>'cell_type', 'pathway');
    IF v_cell_type = 'seat' THEN
      v_label := coalesce(v_el->>'seat_label', '');
      v_tier := coalesce(NULLIF(v_el->>'tier', ''), 'standard');
      IF v_tier NOT IN ('standard', 'front', 'window', 'sleeper', 'vip') THEN
        v_tier := 'standard';
      END IF;

      -- Priority: seat override -> assignment tier override -> route tier fare -> base fare
      IF v_label <> '' AND (v_seat_ov ? v_label) AND NULLIF(v_seat_ov->>v_label, '') IS NOT NULL THEN
        v_price := (v_seat_ov->>v_label)::numeric;
      ELSIF (v_as_tiers ? v_tier) AND NULLIF(v_as_tiers->>v_tier, '') IS NOT NULL THEN
        v_price := (v_as_tiers->>v_tier)::numeric;
      ELSIF (v_rt_tiers ? v_tier) AND NULLIF(v_rt_tiers->>v_tier, '') IS NOT NULL THEN
        v_price := (v_rt_tiers->>v_tier)::numeric;
      ELSE
        v_price := coalesce(p_base_fare, 0);
      END IF;

      v_price := public._v42i_adjust_fare(v_price, p_fare_mode, p_fare_value);

      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'row', coalesce((v_el->>'row')::integer, 0),
        'col', coalesce((v_el->>'col')::integer, 0),
        'cell_type', 'seat',
        'seat_label', v_label,
        'tier', v_tier,
        'price_inr', v_price
      ));
    ELSE
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'row', coalesce((v_el->>'row')::integer, 0),
        'col', coalesce((v_el->>'col')::integer, 0),
        'cell_type', v_cell_type,
        'seat_label', '',
        'price_inr', 0
      ));
    END IF;
  END LOOP;

  RETURN v_out;
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. RPC: assign_route_to_vehicle (Atomic Outbound + Linked Return Assignment)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_route_to_vehicle(
  p_vehicle_listing_id uuid,
  p_route_id uuid,
  p_include_return boolean DEFAULT true,
  p_overrides jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_veh public.vehicle_listings%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_fare_ov numeric(10,2);
  v_dur_ov integer;
  v_tier_ov jsonb;
  v_seat_ov jsonb;
  v_assigned_ids uuid[] := ARRAY[]::uuid[];
  v_target_ids uuid[];
  v_tid uuid;
  v_aid uuid;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_veh FROM public.vehicle_listings WHERE id = p_vehicle_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle listing not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT public.can_manage_vehicle_or_bus_route(NULL, v_veh.id, NULL)
       OR NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_route.vehicle_listing_id, v_route.id) THEN
      RAISE EXCEPTION 'Forbidden: You must own or manage both the vehicle and the route.' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_fare_ov := CASE
    WHEN p_overrides ? 'fare_override_inr' AND NULLIF(btrim(coalesce(p_overrides->>'fare_override_inr', '')), '') IS NOT NULL
    THEN greatest(0::numeric, (p_overrides->>'fare_override_inr')::numeric)::numeric(10,2)
    ELSE NULL
  END;
  v_dur_ov := CASE
    WHEN p_overrides ? 'duration_override_mins' AND NULLIF(btrim(coalesce(p_overrides->>'duration_override_mins', '')), '') IS NOT NULL
    THEN greatest(15, (p_overrides->>'duration_override_mins')::integer)
    ELSE NULL
  END;
  v_tier_ov := CASE
    WHEN p_overrides ? 'tier_fares_override_json' AND jsonb_typeof(p_overrides->'tier_fares_override_json') = 'object'
    THEN p_overrides->'tier_fares_override_json'
    ELSE '{}'::jsonb
  END;
  v_seat_ov := CASE
    WHEN p_overrides ? 'seat_price_overrides_json' AND jsonb_typeof(p_overrides->'seat_price_overrides_json') = 'object'
    THEN p_overrides->'seat_price_overrides_json'
    ELSE '{}'::jsonb
  END;

  IF coalesce(p_include_return, true) AND v_route.return_route_id IS NOT NULL THEN
    v_target_ids := ARRAY[v_route.id, v_route.return_route_id];
  ELSE
    v_target_ids := ARRAY[v_route.id];
  END IF;

  FOREACH v_tid IN ARRAY v_target_ids LOOP
    INSERT INTO public.vehicle_route_assignments (
      vehicle_listing_id, route_id, owner_id,
      fare_override_inr, tier_fares_override_json, seat_price_overrides_json,
      duration_override_mins, is_active, updated_at
    ) VALUES (
      v_veh.id, v_tid, coalesce(v_veh.owner_id, v_route.owner_id, v_uid),
      v_fare_ov, v_tier_ov, v_seat_ov,
      v_dur_ov, true, now()
    )
    ON CONFLICT (vehicle_listing_id, route_id)
    DO UPDATE SET
      fare_override_inr = CASE WHEN p_overrides ? 'fare_override_inr' THEN EXCLUDED.fare_override_inr ELSE vehicle_route_assignments.fare_override_inr END,
      duration_override_mins = CASE WHEN p_overrides ? 'duration_override_mins' THEN EXCLUDED.duration_override_mins ELSE vehicle_route_assignments.duration_override_mins END,
      tier_fares_override_json = CASE WHEN p_overrides ? 'tier_fares_override_json' THEN EXCLUDED.tier_fares_override_json ELSE vehicle_route_assignments.tier_fares_override_json END,
      seat_price_overrides_json = CASE WHEN p_overrides ? 'seat_price_overrides_json' THEN EXCLUDED.seat_price_overrides_json ELSE vehicle_route_assignments.seat_price_overrides_json END,
      is_active = true,
      updated_at = now()
    RETURNING id INTO v_aid;

    v_assigned_ids := array_append(v_assigned_ids, v_aid);
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'vehicle_listing_id', v_veh.id,
    'route_ids', v_target_ids,
    'assignment_ids', v_assigned_ids,
    'include_return', coalesce(p_include_return, true) AND v_route.return_route_id IS NOT NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_route_to_vehicle(uuid, uuid, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_route_to_vehicle(uuid, uuid, boolean, jsonb) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Upgrade generate_recurring_bus_schedules (20-arg, Vehicle Seat Tiers + Polyline)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean,
  time without time zone, text[], date[], integer, text, numeric, integer,
  text, text, text, boolean, boolean
);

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
  p_vehicle_listing_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_route public.bus_routes%ROWTYPE;
  v_ret_route public.bus_routes%ROWTYPE;
  v_veh public.vehicle_listings%ROWTYPE;
  v_has_veh boolean := false;
  v_assign public.vehicle_route_assignments%ROWTYPE;
  v_ret_assign public.vehicle_route_assignments%ROWTYPE;
  v_target_veh_id uuid;
  v_has_return boolean := false;
  v_group_id uuid := gen_random_uuid();
  v_wd integer[];
  v_dep_times time[];
  v_skip_dates date[] := coalesce(p_skip_dates, '{}'::date[]);
  v_buf integer := greatest(-120, least(360, coalesce(p_delay_buffer_mins, 0)));
  v_fare_mode text := coalesce(NULLIF(p_fare_adjustment_mode, ''), 'route_default');
  v_fare_val numeric(10,2) := coalesce(p_fare_adjustment_value, 0);
  v_ret_offset integer := greatest(0, least(2, coalesce(p_return_day_offset, 0)));
  v_d date; v_t time; v_ret_d date; v_ret_t time;
  v_arr_ts timestamp; v_ret_arr_ts timestamp;
  v_out_base_fare numeric(10,2); v_ret_base_fare numeric(10,2);
  v_out_dur integer; v_ret_dur integer;
  v_out_seats integer; v_ret_seats integer;
  v_out_matrix jsonb; v_ret_matrix jsonb;
  v_out_stops jsonb; v_ret_stops jsonb;
  v_rec_rule jsonb;
  v_out_created integer := 0; v_ret_created integer := 0;
  v_skipped_existing integer := 0; v_ret_skipped_existing integer := 0;
  v_skipped_past integer := 0; v_ret_skipped_past integer := 0;
  v_clean_reg text;
  v_clean_driver text := NULLIF(btrim(coalesce(p_driver_name, '')), '');
  v_clean_phone text := NULLIF(btrim(coalesce(p_driver_phone, '')), '');
  v_out_pickup_en boolean := false; v_out_dropoff_en boolean := false;
  v_ret_pickup_en boolean := false; v_ret_dropoff_en boolean := false;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  IF p_route_id IS NULL OR p_start_date IS NULL OR p_end_date IS NULL THEN RAISE EXCEPTION 'Route, start date, and end date are required.' USING ERRCODE = '22023'; END IF;
  IF p_end_date < p_start_date THEN RAISE EXCEPTION 'End date must be on or after start date.' USING ERRCODE = '22023'; END IF;
  IF (p_end_date - p_start_date) > 60 THEN RAISE EXCEPTION 'Bulk schedule generation is capped at 60 days per run.' USING ERRCODE = '22023'; END IF;
  IF v_fare_mode NOT IN ('route_default', 'flat_delta', 'percent_delta') THEN RAISE EXCEPTION 'Invalid fare adjustment mode.' USING ERRCODE = '22023'; END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002'; END IF;

  v_target_veh_id := coalesce(p_vehicle_listing_id, v_route.vehicle_listing_id);
  IF v_target_veh_id IS NOT NULL THEN
    SELECT * INTO v_veh FROM public.vehicle_listings WHERE id = v_target_veh_id;
    IF FOUND THEN
      v_has_veh := true;
    END IF;
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_target_veh_id, v_route.id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to schedule departures for this route.' USING ERRCODE = '42501';
  END IF;

  v_clean_reg := COALESCE(
    NULLIF(btrim(coalesce(p_vehicle_reg_no, '')), ''),
    CASE WHEN v_has_veh THEN NULLIF(btrim(coalesce(v_veh.vehicle_reg_no, '')), '') ELSE NULL END
  );

  -- Load M:N assignment overrides if present
  IF v_has_veh THEN
    SELECT * INTO v_assign FROM public.vehicle_route_assignments
    WHERE vehicle_listing_id = v_veh.id AND route_id = v_route.id AND is_active = true;
  END IF;

  v_out_pickup_en := coalesce(p_custom_pickup_enabled, v_route.custom_pickup_enabled, false);
  v_out_dropoff_en := coalesce(p_custom_dropoff_enabled, v_route.custom_dropoff_enabled, false);

  IF p_departure_times IS NOT NULL AND array_length(p_departure_times, 1) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT (btrim(raw_t))::time ORDER BY (btrim(raw_t))::time), ARRAY[]::time[]) INTO v_dep_times
    FROM unnest(p_departure_times) AS raw_t WHERE btrim(coalesce(raw_t, '')) ~ '^\d{1,2}:\d{2}(:\d{2})?$';
  ELSIF p_departure_time IS NOT NULL THEN
    v_dep_times := ARRAY[p_departure_time];
  ELSIF coalesce(array_length(v_route.default_departure_times, 1), 0) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT (btrim(raw_t))::time ORDER BY (btrim(raw_t))::time), ARRAY[]::time[]) INTO v_dep_times
    FROM unnest(v_route.default_departure_times) AS raw_t WHERE btrim(coalesce(raw_t, '')) ~ '^\d{1,2}:\d{2}(:\d{2})?$';
  ELSE
    RAISE EXCEPTION 'At least one valid departure time is required.' USING ERRCODE = '22023';
  END IF;
  IF coalesce(array_length(v_dep_times, 1), 0) = 0 THEN RAISE EXCEPTION 'At least one valid departure time is required.' USING ERRCODE = '22023'; END IF;

  SELECT coalesce(array_agg(DISTINCT w ORDER BY w), ARRAY[0,1,2,3,4,5,6]) INTO v_wd
  FROM unnest(coalesce(p_weekdays, ARRAY[0,1,2,3,4,5,6])) AS w WHERE w BETWEEN 0 AND 6;

  v_out_dur := greatest(15, coalesce(v_assign.duration_override_mins, v_route.estimated_duration_mins, 120));
  v_out_base_fare := coalesce(
    p_fare_inr,
    v_assign.fare_override_inr,
    v_route.base_fare_inr,
    0
  );
  IF v_fare_mode <> 'route_default' THEN
    v_out_base_fare := public._v42i_adjust_fare(v_out_base_fare, v_fare_mode, v_fare_val);
  ELSE
    v_out_base_fare := greatest(0::numeric, round(v_out_base_fare, 2));
  END IF;

  -- Resolve physical seat matrix from assigned Vehicle first, then fallback to route
  v_out_matrix := public._v43a_merge_vehicle_route_matrix(
    CASE WHEN v_has_veh THEN v_veh.seat_matrix_json ELSE NULL END,
    v_route.seat_matrix_json,
    coalesce(p_fare_inr, v_assign.fare_override_inr, v_route.base_fare_inr, 0),
    v_route.tier_fares_json,
    v_assign.tier_fares_override_json,
    v_assign.seat_price_overrides_json,
    v_fare_mode,
    v_fare_val
  );

  IF coalesce(v_route.seat_pricing_mode, 'per_seat') = 'per_seat' AND jsonb_array_length(coalesce(v_out_matrix, '[]'::jsonb)) > 0 THEN
    SELECT greatest(1, count(*)::integer) INTO v_out_seats FROM jsonb_array_elements(v_out_matrix) el WHERE el->>'cell_type' = 'seat';
  ELSIF v_has_veh THEN
    v_out_seats := greatest(1, coalesce(v_veh.total_seats, v_route.total_seats, 12));
  ELSE
    v_out_seats := greatest(1, coalesce(v_route.total_seats, 12));
  END IF;

  IF coalesce(p_include_return_leg, false) AND v_route.return_route_id IS NOT NULL THEN
    SELECT * INTO v_ret_route FROM public.bus_routes WHERE id = v_route.return_route_id;
    IF FOUND AND v_ret_route.archived_at IS NULL THEN
      v_has_return := true;
      IF v_has_veh THEN
        SELECT * INTO v_ret_assign FROM public.vehicle_route_assignments
        WHERE vehicle_listing_id = v_veh.id AND route_id = v_ret_route.id AND is_active = true;
      END IF;
      v_ret_pickup_en := coalesce(p_custom_pickup_enabled, v_ret_route.custom_pickup_enabled, false);
      v_ret_dropoff_en := coalesce(p_custom_dropoff_enabled, v_ret_route.custom_dropoff_enabled, false);
      v_ret_dur := greatest(15, coalesce(v_ret_assign.duration_override_mins, v_ret_route.estimated_duration_mins, v_out_dur));
      v_ret_base_fare := coalesce(
        p_fare_inr,
        v_ret_assign.fare_override_inr,
        v_ret_route.base_fare_inr,
        v_out_base_fare
      );
      IF v_fare_mode <> 'route_default' THEN
        v_ret_base_fare := public._v42i_adjust_fare(v_ret_base_fare, v_fare_mode, v_fare_val);
      ELSE
        v_ret_base_fare := greatest(0::numeric, round(v_ret_base_fare, 2));
      END IF;

      v_ret_matrix := public._v43a_merge_vehicle_route_matrix(
        CASE WHEN v_has_veh THEN v_veh.seat_matrix_json ELSE NULL END,
        v_ret_route.seat_matrix_json,
        coalesce(p_fare_inr, v_ret_assign.fare_override_inr, v_ret_route.base_fare_inr, 0),
        v_ret_route.tier_fares_json,
        v_ret_assign.tier_fares_override_json,
        v_ret_assign.seat_price_overrides_json,
        v_fare_mode,
        v_fare_val
      );

      IF coalesce(v_ret_route.seat_pricing_mode, 'per_seat') = 'per_seat' AND jsonb_array_length(coalesce(v_ret_matrix, '[]'::jsonb)) > 0 THEN
        SELECT greatest(1, count(*)::integer) INTO v_ret_seats FROM jsonb_array_elements(v_ret_matrix) el WHERE el->>'cell_type' = 'seat';
      ELSIF v_has_veh THEN
        v_ret_seats := greatest(1, coalesce(v_veh.total_seats, v_ret_route.total_seats, 12));
      ELSE
        v_ret_seats := greatest(1, coalesce(v_ret_route.total_seats, 12));
      END IF;
    END IF;
  END IF;

  v_rec_rule := jsonb_build_object(
    'start_date', p_start_date, 'end_date', p_end_date, 'weekdays', v_wd,
    'departure_times', (SELECT jsonb_agg(to_char(tt, 'HH24:MI')) FROM unnest(v_dep_times) tt),
    'skip_dates', v_skip_dates, 'delay_buffer_mins', v_buf,
    'fare_adjustment_mode', v_fare_mode, 'fare_adjustment_value', v_fare_val,
    'include_return_leg', v_has_return,
    'return_departure_time', CASE WHEN v_has_return AND p_return_departure_time IS NOT NULL THEN to_char(p_return_departure_time, 'HH24:MI') ELSE NULL END,
    'return_day_offset', v_ret_offset
  );

  FOR v_d IN SELECT generate_series(p_start_date, p_end_date, interval '1 day')::date LOOP
    IF (extract(dow FROM v_d)::integer = ANY (v_wd)) AND NOT (v_d = ANY (v_skip_dates)) THEN
      FOREACH v_t IN ARRAY v_dep_times LOOP
        IF ((v_d + v_t) AT TIME ZONE 'Asia/Kolkata') <= now() THEN
          v_skipped_past := v_skipped_past + 1;
        ELSIF EXISTS (
          SELECT 1 FROM public.bus_schedules bs
          WHERE bs.route_id = v_route.id
            AND bs.travel_date = v_d
            AND bs.departure_time = v_t
            AND (v_target_veh_id IS NULL OR bs.vehicle_listing_id = v_target_veh_id)
        ) THEN
          v_skipped_existing := v_skipped_existing + 1;
        ELSE
          v_arr_ts := (v_d + v_t) + make_interval(mins => greatest(0, v_out_dur + v_buf));
          v_out_stops := public._v42i_build_stops_snapshot(v_route, v_d, v_t, v_buf, v_fare_mode, v_fare_val);
          INSERT INTO public.bus_schedules (
            route_id, listing_id, vehicle_listing_id, hub_id, travel_date, departure_time, arrival_time,
            fare_inr, total_seats, seat_pricing_mode, seat_matrix_snapshot,
            vehicle_reg_no, driver_name, driver_phone, schedule_group_id, recurrence_rule, delay_buffer_mins,
            fare_adjustment_mode, fare_adjustment_value, stops_snapshot,
            custom_pickup_enabled, custom_pickup_fee_inr, custom_pickup_fee_mode,
            custom_dropoff_enabled, custom_dropoff_fee_inr, custom_dropoff_fee_mode,
            route_polyline_snapshot, status
          ) VALUES (
            v_route.id, v_route.listing_id, v_target_veh_id, v_route.hub_id, v_d, v_t, v_arr_ts::time,
            v_out_base_fare, v_out_seats, coalesce(v_route.seat_pricing_mode, 'per_seat'), v_out_matrix,
            v_clean_reg, v_clean_driver, v_clean_phone, v_group_id, v_rec_rule, v_buf,
            v_fare_mode, v_fare_val, v_out_stops,
            v_out_pickup_en, coalesce(v_route.custom_pickup_fee_inr, 0), coalesce(v_route.custom_pickup_fee_mode, 'per_booking'),
            v_out_dropoff_en, coalesce(v_route.custom_dropoff_fee_inr, 0), coalesce(v_route.custom_dropoff_fee_mode, 'per_booking'),
            v_route.route_polyline, 'scheduled'
          );
          v_out_created := v_out_created + 1;
        END IF;
      END LOOP;

      IF v_has_return THEN
        v_ret_d := v_d + v_ret_offset;
        v_ret_t := coalesce(
          p_return_departure_time,
          ((v_d + v_dep_times[1]) + make_interval(mins => greatest(0, v_out_dur + v_buf + coalesce(v_route.default_turnaround_mins, 120))))::time
        );
        IF ((v_ret_d + v_ret_t) AT TIME ZONE 'Asia/Kolkata') <= now() THEN
          v_ret_skipped_past := v_ret_skipped_past + 1;
        ELSIF EXISTS (
          SELECT 1 FROM public.bus_schedules bs
          WHERE bs.route_id = v_ret_route.id
            AND bs.travel_date = v_ret_d
            AND bs.departure_time = v_ret_t
            AND (v_target_veh_id IS NULL OR bs.vehicle_listing_id = v_target_veh_id)
        ) THEN
          v_ret_skipped_existing := v_ret_skipped_existing + 1;
        ELSE
          v_ret_arr_ts := (v_ret_d + v_ret_t) + make_interval(mins => greatest(0, v_ret_dur + v_buf));
          v_ret_stops := public._v42i_build_stops_snapshot(v_ret_route, v_ret_d, v_ret_t, v_buf, v_fare_mode, v_fare_val);
          INSERT INTO public.bus_schedules (
            route_id, listing_id, vehicle_listing_id, hub_id, travel_date, departure_time, arrival_time,
            fare_inr, total_seats, seat_pricing_mode, seat_matrix_snapshot,
            vehicle_reg_no, driver_name, driver_phone, schedule_group_id, recurrence_rule, delay_buffer_mins,
            fare_adjustment_mode, fare_adjustment_value, stops_snapshot,
            custom_pickup_enabled, custom_pickup_fee_inr, custom_pickup_fee_mode,
            custom_dropoff_enabled, custom_dropoff_fee_inr, custom_dropoff_fee_mode,
            route_polyline_snapshot, status
          ) VALUES (
            v_ret_route.id, v_ret_route.listing_id, v_target_veh_id, v_ret_route.hub_id, v_ret_d, v_ret_t, v_ret_arr_ts::time,
            v_ret_base_fare, v_ret_seats, coalesce(v_ret_route.seat_pricing_mode, 'per_seat'), v_ret_matrix,
            v_clean_reg, v_clean_driver, v_clean_phone, v_group_id, v_rec_rule, v_buf,
            v_fare_mode, v_fare_val, v_ret_stops,
            v_ret_pickup_en, coalesce(v_ret_route.custom_pickup_fee_inr, 0), coalesce(v_ret_route.custom_pickup_fee_mode, 'per_booking'),
            v_ret_dropoff_en, coalesce(v_ret_route.custom_dropoff_fee_inr, 0), coalesce(v_ret_route.custom_dropoff_fee_mode, 'per_booking'),
            v_ret_route.route_polyline, 'scheduled'
          );
          v_ret_created := v_ret_created + 1;
        END IF;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true, 'route_id', v_route.id, 'vehicle_listing_id', v_target_veh_id,
    'schedule_group_id', v_group_id,
    'outbound_created', v_out_created, 'return_created', v_ret_created,
    'skipped_existing', v_skipped_existing + v_ret_skipped_existing,
    'skipped_past', v_skipped_past + v_ret_skipped_past,
    'created_count', v_out_created, 'skipped_existing_count', v_skipped_existing,
    'return_created_count', v_ret_created, 'return_skipped_existing_count', v_ret_skipped_existing,
    'total_created', v_out_created + v_ret_created,
    'total_skipped', v_skipped_existing + v_ret_skipped_existing + v_skipped_past + v_ret_skipped_past
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean,
  time without time zone, text[], date[], integer, text, numeric, integer,
  text, text, text, boolean, boolean, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean,
  time without time zone, text[], date[], integer, text, numeric, integer,
  text, text, text, boolean, boolean, uuid
) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. Upgrade extend_route_with_return (9-arg, supports p_vehicle_listing_id)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.extend_route_with_return(
  uuid, integer, boolean, integer[], text[], text, integer, date[]
);

CREATE OR REPLACE FUNCTION public.extend_route_with_return(
  p_route_id uuid,
  p_extend_days integer DEFAULT 14,
  p_include_return boolean DEFAULT true,
  p_weekdays integer[] DEFAULT NULL,
  p_departure_times text[] DEFAULT NULL,
  p_return_departure_time text DEFAULT NULL,
  p_return_day_offset integer DEFAULT NULL,
  p_skip_dates date[] DEFAULT '{}'::date[],
  p_vehicle_listing_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_days integer := greatest(1, least(60, coalesce(p_extend_days, 14)));
  v_route public.bus_routes%ROWTYPE;
  v_ret_route public.bus_routes%ROWTYPE;
  v_target_veh_id uuid;
  v_last_date date;
  v_last_rule jsonb;
  v_start_date date;
  v_end_date date;
  v_wd integer[];
  v_dep_times text[];
  v_ret_time time;
  v_ret_offset integer;
  v_include_ret boolean := false;
  v_res jsonb;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002';
  END IF;

  v_target_veh_id := coalesce(p_vehicle_listing_id, v_route.vehicle_listing_id);

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_target_veh_id, v_route.id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to extend schedules for this route.' USING ERRCODE = '42501';
  END IF;

  IF v_route.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Restore this archived route before extending its schedule.' USING ERRCODE = 'P0001';
  END IF;

  SELECT max(s.travel_date)
  INTO v_last_date
  FROM public.bus_schedules s
  WHERE s.route_id = v_route.id
    AND (v_target_veh_id IS NULL OR s.vehicle_listing_id = v_target_veh_id)
    AND s.archived_at IS NULL
    AND s.status NOT IN ('cancelled');

  SELECT s.recurrence_rule
  INTO v_last_rule
  FROM public.bus_schedules s
  WHERE s.route_id = v_route.id
    AND (v_target_veh_id IS NULL OR s.vehicle_listing_id = v_target_veh_id)
    AND s.recurrence_rule IS NOT NULL
  ORDER BY s.travel_date DESC, s.created_at DESC
  LIMIT 1;

  v_start_date := greatest(v_today_ist, coalesce(v_last_date + 1, v_today_ist));
  v_end_date := v_start_date + (v_days - 1);

  IF p_weekdays IS NOT NULL AND array_length(p_weekdays, 1) > 0 THEN
    v_wd := p_weekdays;
  ELSIF v_last_rule IS NOT NULL AND jsonb_typeof(v_last_rule->'weekdays') = 'array'
        AND jsonb_array_length(v_last_rule->'weekdays') > 0 THEN
    SELECT array_agg(val::integer ORDER BY val::integer)
    INTO v_wd
    FROM jsonb_array_elements_text(v_last_rule->'weekdays') AS val
    WHERE val ~ '^[0-6]$';
  ELSIF coalesce(array_length(v_route.default_operating_weekdays, 1), 0) > 0 THEN
    v_wd := v_route.default_operating_weekdays;
  ELSE
    v_wd := ARRAY[1,2,3,4,5,6];
  END IF;

  IF p_departure_times IS NOT NULL AND array_length(p_departure_times, 1) > 0 THEN
    v_dep_times := p_departure_times;
  ELSIF v_last_rule IS NOT NULL AND jsonb_typeof(v_last_rule->'departure_times') = 'array'
        AND jsonb_array_length(v_last_rule->'departure_times') > 0 THEN
    SELECT array_agg(val ORDER BY val)
    INTO v_dep_times
    FROM jsonb_array_elements_text(v_last_rule->'departure_times') AS val
    WHERE btrim(val) ~ '^\d{1,2}:\d{2}(:\d{2})?$';
  ELSIF coalesce(array_length(v_route.default_departure_times, 1), 0) > 0 THEN
    v_dep_times := v_route.default_departure_times;
  ELSE
    v_dep_times := ARRAY['06:30'];
  END IF;

  v_include_ret := coalesce(p_include_return, true) AND (v_route.return_route_id IS NOT NULL);
  IF v_include_ret THEN
    SELECT * INTO v_ret_route FROM public.bus_routes WHERE id = v_route.return_route_id;
    IF NOT FOUND OR v_ret_route.archived_at IS NOT NULL THEN
      v_include_ret := false;
    END IF;
  END IF;

  IF NULLIF(btrim(coalesce(p_return_departure_time, '')), '') IS NOT NULL
     AND btrim(p_return_departure_time) ~ '^\d{1,2}:\d{2}(:\d{2})?$' THEN
    v_ret_time := btrim(p_return_departure_time)::time;
  ELSIF v_last_rule IS NOT NULL
        AND NULLIF(btrim(coalesce(v_last_rule->>'return_departure_time', '')), '') IS NOT NULL
        AND btrim(v_last_rule->>'return_departure_time') ~ '^\d{1,2}:\d{2}(:\d{2})?$' THEN
    v_ret_time := btrim(v_last_rule->>'return_departure_time')::time;
  ELSIF v_include_ret AND coalesce(array_length(v_ret_route.default_departure_times, 1), 0) > 0 THEN
    v_ret_time := btrim(v_ret_route.default_departure_times[1])::time;
  ELSE
    v_ret_time := NULL;
  END IF;

  IF p_return_day_offset IS NOT NULL THEN
    v_ret_offset := greatest(0, least(2, p_return_day_offset));
  ELSIF v_last_rule IS NOT NULL AND NULLIF(v_last_rule->>'return_day_offset', '') ~ '^\d+$' THEN
    v_ret_offset := greatest(0, least(2, (v_last_rule->>'return_day_offset')::integer));
  ELSE
    v_ret_offset := 0;
  END IF;

  v_res := public.generate_recurring_bus_schedules(
    p_route_id := v_route.id,
    p_start_date := v_start_date,
    p_end_date := v_end_date,
    p_weekdays := v_wd,
    p_departure_time := NULL,
    p_fare_inr := NULL,
    p_include_return_leg := v_include_ret,
    p_return_departure_time := v_ret_time,
    p_departure_times := v_dep_times,
    p_skip_dates := coalesce(p_skip_dates, '{}'::date[]),
    p_delay_buffer_mins := 0,
    p_fare_adjustment_mode := 'route_default',
    p_fare_adjustment_value := 0,
    p_return_day_offset := v_ret_offset,
    p_vehicle_listing_id := v_target_veh_id
  );

  RETURN v_res || jsonb_build_object(
    'start_date', v_start_date,
    'end_date', v_end_date,
    'extend_days', v_days,
    'include_return_leg', v_include_ret,
    'weekdays', v_wd,
    'departure_times', v_dep_times,
    'return_departure_time', CASE WHEN v_ret_time IS NOT NULL THEN to_char(v_ret_time, 'HH24:MI') ELSE NULL END,
    'return_day_offset', v_ret_offset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.extend_route_with_return(uuid, integer, boolean, integer[], text[], text, integer, date[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_route_with_return(uuid, integer, boolean, integer[], text[], text, integer, date[], uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. RPC: swap_bus_schedule_vehicle (Safe Backup Vehicle Swap)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.swap_bus_schedule_vehicle(
  p_schedule_id uuid,
  p_new_vehicle_listing_id uuid,
  p_scope text DEFAULT 'single'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_anchor public.bus_schedules%ROWTYPE;
  v_new_veh public.vehicle_listings%ROWTYPE;
  v_new_seat_count integer;
  v_new_seat_labels text[];
  v_target public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_assign public.vehicle_route_assignments%ROWTYPE;
  v_booked_count integer;
  v_booked_labels text[];
  v_missing_label text;
  v_merged_matrix jsonb;
  v_swapped integer := 0;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_scope NOT IN ('single', 'future_series') THEN
    RAISE EXCEPTION 'Invalid scope. Must be single or future_series.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_anchor FROM public.bus_schedules WHERE id = p_schedule_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Schedule not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_new_veh FROM public.vehicle_listings WHERE id = p_new_vehicle_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Replacement vehicle not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT public.can_manage_vehicle_or_bus_route(v_anchor.listing_id, v_anchor.vehicle_listing_id, v_anchor.route_id)
       OR NOT public.can_manage_vehicle_or_bus_route(NULL, v_new_veh.id, NULL) THEN
      RAISE EXCEPTION 'Forbidden: You do not have permission to swap onto this vehicle.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF jsonb_array_length(coalesce(v_new_veh.seat_matrix_json, '[]'::jsonb)) > 0 THEN
    SELECT
      count(*)::integer,
      coalesce(array_agg(el->>'seat_label'), ARRAY[]::text[])
    INTO v_new_seat_count, v_new_seat_labels
    FROM jsonb_array_elements(v_new_veh.seat_matrix_json) AS el
    WHERE el->>'cell_type' = 'seat';
  ELSE
    v_new_seat_count := greatest(1, coalesce(v_new_veh.total_seats, 1));
    v_new_seat_labels := ARRAY(SELECT g::text FROM generate_series(1, v_new_seat_count) AS g);
  END IF;

  FOR v_target IN
    SELECT *
    FROM public.bus_schedules bs
    WHERE bs.archived_at IS NULL
      AND bs.travel_date >= v_today_ist
      AND bs.status NOT IN ('completed', 'cancelled')
      AND (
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
    SELECT
      coalesce(sum(b.seat_count), 0)::integer,
      coalesce(array_agg(DISTINCT lbl), ARRAY[]::text[])
    INTO v_booked_count, v_booked_labels
    FROM public.bus_ticket_bookings b
    LEFT JOIN LATERAL unnest(coalesce(b.seat_numbers, ARRAY[]::text[])) AS lbl ON true
    WHERE b.schedule_id = v_target.id
      AND b.status IN ('pending_payment', 'confirmed', 'boarded');

    IF v_booked_count > v_new_seat_count THEN
      RAISE EXCEPTION 'Cannot swap to % (% seats): % on % already has % booked seat(s).',
        v_new_veh.title, v_new_seat_count, coalesce(v_new_veh.vehicle_reg_no, 'vehicle'), v_target.travel_date, v_booked_count
        USING ERRCODE = 'P0001';
    END IF;

    IF v_booked_count > 0 AND coalesce(v_target.seat_pricing_mode, 'per_seat') = 'per_seat' THEN
      SELECT lbl INTO v_missing_label
      FROM unnest(v_booked_labels) AS lbl
      WHERE lbl IS NOT NULL AND lbl <> '' AND NOT (lbl = ANY (v_new_seat_labels))
      LIMIT 1;

      IF v_missing_label IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot swap to %: already-booked seat "%" does not exist in its seat map.',
          v_new_veh.title, v_missing_label
          USING ERRCODE = 'P0001';
      END IF;
    END IF;

    SELECT * INTO v_route FROM public.bus_routes WHERE id = v_target.route_id;
    SELECT * INTO v_assign FROM public.vehicle_route_assignments
    WHERE vehicle_listing_id = v_new_veh.id AND route_id = v_target.route_id AND is_active = true;

    v_merged_matrix := public._v43a_merge_vehicle_route_matrix(
      v_new_veh.seat_matrix_json,
      v_route.seat_matrix_json,
      coalesce(v_assign.fare_override_inr, v_target.fare_inr, v_route.base_fare_inr, 0),
      v_route.tier_fares_json,
      v_assign.tier_fares_override_json,
      v_assign.seat_price_overrides_json,
      coalesce(v_target.fare_adjustment_mode, 'route_default'),
      coalesce(v_target.fare_adjustment_value, 0)
    );

    UPDATE public.bus_schedules
    SET
      vehicle_listing_id = v_new_veh.id,
      vehicle_reg_no = NULLIF(btrim(coalesce(v_new_veh.vehicle_reg_no, '')), ''),
      total_seats = v_new_seat_count,
      seat_matrix_snapshot = v_merged_matrix,
      updated_at = now()
    WHERE id = v_target.id;

    v_swapped := v_swapped + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'swapped_count', v_swapped,
    'new_vehicle_listing_id', v_new_veh.id,
    'new_vehicle_title', v_new_veh.title,
    'new_vehicle_reg_no', v_new_veh.vehicle_reg_no,
    'new_total_seats', v_new_seat_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.swap_bus_schedule_vehicle(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.swap_bus_schedule_vehicle(uuid, uuid, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 11. Seed Real Coordinates, Waypoint Pins, Polylines & Tier Fares on Demo Routes
-- -----------------------------------------------------------------------------
-- Lamka <-> Aizawl Express AC (Outbound)
UPDATE public.bus_routes
SET
  origin_lat = 24.3335,
  origin_lng = 93.6978,
  destination_lat = 23.8406,
  destination_lng = 92.6197,
  route_polyline = 'ksosCgj{zPbeTfmT~iZ~pYvk`@na]n|Rfud@npIfcc@riDzqf@s|LrqJgpFjnF',
  route_distance_km = 185.96,
  tier_fares_json = '{"standard": 950, "front": 1100, "window": 1000}'::jsonb,
  waypoints = '[
    {"stop_name": "Sinzawl Checkpost", "offset_mins": 165, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 400, "lat": 23.9140, "lng": 93.2980},
    {"stop_name": "Aizawl Zarkawt", "offset_mins": 330, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 750, "lat": 23.7307, "lng": 92.7173},
    {"stop_name": "Sairang Railway Station", "offset_mins": 375, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 800, "lat": 23.8020, "lng": 92.6580}
  ]'::jsonb
WHERE id = '79dc2928-ea8b-4a90-9718-132c172317a7';

-- Lengpui Airport -> Lamka Bus Stand (Return)
UPDATE public.bus_routes
SET
  origin_lat = 23.8406,
  origin_lng = 92.6197,
  destination_lat = 24.3335,
  destination_lng = 93.6978,
  route_polyline = 'wjopCcxhtPfpFknFr|LsqJsiD{qf@opIgcc@o|Rgud@wk`@oa]_jZ_qYceTgmT',
  route_distance_km = 185.96,
  tier_fares_json = '{"standard": 950, "front": 1100, "window": 1000}'::jsonb,
  waypoints = '[
    {"stop_name": "Sairang Railway Station", "offset_mins": 35, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 150, "lat": 23.8020, "lng": 92.6580},
    {"stop_name": "Aizawl Zarkawt", "offset_mins": 80, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 200, "lat": 23.7307, "lng": 92.7173},
    {"stop_name": "Sinzawl Checkpost", "offset_mins": 265, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 550, "lat": 23.9140, "lng": 93.2980}
  ]'::jsonb
WHERE id = '11ab4f18-5831-4dcf-9306-74638b38197b';

-- Lamka <-> Imphal Morning Sumo
UPDATE public.bus_routes
SET
  origin_lat = 24.3335,
  origin_lng = 93.6978,
  destination_lat = 24.8081,
  destination_lng = 93.9200,
  route_polyline = 'ksosCgj{zPssIoqAopIwcAghJ_sIovKv`@{kKfTknPgdLcrPgrO',
  route_distance_km = 79.68,
  tier_fares_json = '{"standard": 350, "front": 400}'::jsonb,
  waypoints = '[
    {"stop_name": "Kangvai", "offset_mins": 25, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 80, "lat": 24.4420, "lng": 93.7220},
    {"stop_name": "Moirang", "offset_mins": 65, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 160, "lat": 24.4998, "lng": 93.7764},
    {"stop_name": "Bishnupur", "offset_mins": 90, "boarding_allowed": true, "dropping_allowed": true, "segment_fare_from_origin_inr": 220, "lat": 24.6285, "lng": 93.7676}
  ]'::jsonb
WHERE id = 'af7a5d07-79ed-4ceb-a2ec-230ed0257f4f';

-- Snapshot cached polyline onto existing upcoming schedules
UPDATE public.bus_schedules bs
SET route_polyline_snapshot = br.route_polyline
FROM public.bus_routes br
WHERE bs.route_id = br.id
  AND bs.route_polyline_snapshot IS NULL
  AND br.route_polyline IS NOT NULL;

COMMIT;
