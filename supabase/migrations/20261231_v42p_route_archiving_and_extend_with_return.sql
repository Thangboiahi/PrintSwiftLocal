-- =============================================================================
-- v42p: Route & Departure Auto-Archiving with Immutable Record Snapshots,
--       Ticket Stub Metadata Snapshots, and Extend-Route-With-Return RPC
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Archive Columns & Indexes on bus_schedules, bus_routes, bus_ticket_bookings
-- -----------------------------------------------------------------------------
ALTER TABLE public.bus_schedules
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archive_reason text,
  ADD COLUMN IF NOT EXISTS archive_summary jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bus_schedules_archive_reason_chk_v42p'
  ) THEN
    ALTER TABLE public.bus_schedules
      ADD CONSTRAINT bus_schedules_archive_reason_chk_v42p
      CHECK (
        archive_reason IS NULL
        OR archive_reason IN ('auto_completed', 'cancelled', 'manual_archive', 'route_archived')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bus_schedules_route_archived_date_v42p
  ON public.bus_schedules (route_id, archived_at, travel_date DESC);

CREATE INDEX IF NOT EXISTS idx_bus_schedules_unarchived_v42p
  ON public.bus_schedules (travel_date, departure_time)
  WHERE archived_at IS NULL;

ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archive_reason text,
  ADD COLUMN IF NOT EXISTS archive_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bus_routes_archive_reason_chk_v42p'
  ) THEN
    ALTER TABLE public.bus_routes
      ADD CONSTRAINT bus_routes_archive_reason_chk_v42p
      CHECK (
        archive_reason IS NULL
        OR archive_reason IN ('auto_legacy_inactive', 'owner_retired', 'vehicle_removed')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bus_routes_vehicle_archived_v42p
  ON public.bus_routes (vehicle_listing_id, archived_at);

ALTER TABLE public.bus_ticket_bookings
  ADD COLUMN IF NOT EXISTS travel_date_snapshot date,
  ADD COLUMN IF NOT EXISTS departure_time_snapshot text,
  ADD COLUMN IF NOT EXISTS route_name_snapshot text,
  ADD COLUMN IF NOT EXISTS vehicle_reg_no_snapshot text;

-- Backfill immutable ticket snapshots for all existing tickets (including DD-BUS-D360FA)
UPDATE public.bus_ticket_bookings b
SET
  travel_date_snapshot = COALESCE(b.travel_date_snapshot, s.travel_date),
  departure_time_snapshot = COALESCE(
    NULLIF(btrim(b.departure_time_snapshot), ''),
    CASE WHEN s.departure_time IS NOT NULL THEN to_char(s.departure_time, 'HH24:MI') ELSE NULL END
  ),
  route_name_snapshot = COALESCE(
    NULLIF(btrim(b.route_name_snapshot), ''),
    r.route_name,
    CASE
      WHEN NULLIF(btrim(coalesce(r.origin_city, '')), '') IS NOT NULL
           AND NULLIF(btrim(coalesce(r.destination_city, '')), '') IS NOT NULL
      THEN r.origin_city || ' → ' || r.destination_city
      ELSE vl.title
    END
  ),
  vehicle_reg_no_snapshot = COALESCE(
    NULLIF(btrim(b.vehicle_reg_no_snapshot), ''),
    NULLIF(btrim(s.vehicle_reg_no), '')
  )
FROM public.bus_schedules s
LEFT JOIN public.bus_routes r ON r.id = s.route_id
LEFT JOIN public.vehicle_listings vl ON vl.id = s.vehicle_listing_id
WHERE b.schedule_id = s.id
  AND (
    b.travel_date_snapshot IS NULL
    OR NULLIF(btrim(b.departure_time_snapshot), '') IS NULL
    OR NULLIF(btrim(b.route_name_snapshot), '') IS NULL
    OR NULLIF(btrim(b.vehicle_reg_no_snapshot), '') IS NULL
  );

-- Auto-populate immutable snapshots on every future ticket insert
CREATE OR REPLACE FUNCTION public._v42p_snapshot_bus_ticket_meta()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sched record;
BEGIN
  IF NEW.schedule_id IS NOT NULL THEN
    SELECT
      s.travel_date,
      s.departure_time,
      s.vehicle_reg_no,
      r.route_name,
      r.origin_city,
      r.destination_city,
      vl.title AS vehicle_title
    INTO v_sched
    FROM public.bus_schedules s
    LEFT JOIN public.bus_routes r ON r.id = s.route_id
    LEFT JOIN public.vehicle_listings vl ON vl.id = s.vehicle_listing_id
    WHERE s.id = NEW.schedule_id;

    IF FOUND THEN
      IF NEW.travel_date_snapshot IS NULL THEN
        NEW.travel_date_snapshot := v_sched.travel_date;
      END IF;
      IF NULLIF(btrim(coalesce(NEW.departure_time_snapshot, '')), '') IS NULL
         AND v_sched.departure_time IS NOT NULL THEN
        NEW.departure_time_snapshot := to_char(v_sched.departure_time, 'HH24:MI');
      END IF;
      IF NULLIF(btrim(coalesce(NEW.route_name_snapshot, '')), '') IS NULL THEN
        NEW.route_name_snapshot := COALESCE(
          NULLIF(btrim(v_sched.route_name), ''),
          CASE
            WHEN NULLIF(btrim(coalesce(v_sched.origin_city, '')), '') IS NOT NULL
                 AND NULLIF(btrim(coalesce(v_sched.destination_city, '')), '') IS NOT NULL
            THEN v_sched.origin_city || ' → ' || v_sched.destination_city
            ELSE v_sched.vehicle_title
          END
        );
      END IF;
      IF NULLIF(btrim(coalesce(NEW.vehicle_reg_no_snapshot, '')), '') IS NULL
         AND NULLIF(btrim(coalesce(v_sched.vehicle_reg_no, '')), '') IS NOT NULL THEN
        NEW.vehicle_reg_no_snapshot := btrim(v_sched.vehicle_reg_no);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_v42p_snapshot_bus_ticket_meta ON public.bus_ticket_bookings;
CREATE TRIGGER trg_v42p_snapshot_bus_ticket_meta
  BEFORE INSERT ON public.bus_ticket_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public._v42p_snapshot_bus_ticket_meta();

-- -----------------------------------------------------------------------------
-- 2. Internal Snapshot Builder Helpers (Zero Raw OTPs / Zero Customer PII)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v42p_build_schedule_archive_summary(p_schedule_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sched record;
  v_stats record;
BEGIN
  SELECT
    s.id,
    s.travel_date,
    s.departure_time,
    s.arrival_time,
    s.total_seats,
    s.vehicle_reg_no,
    s.driver_name,
    s.driver_phone,
    s.stops_snapshot,
    r.route_name,
    r.origin_city,
    r.destination_city,
    vl.title AS vehicle_title
  INTO v_sched
  FROM public.bus_schedules s
  LEFT JOIN public.bus_routes r ON r.id = s.route_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = s.vehicle_listing_id
  WHERE s.id = p_schedule_id;

  IF NOT FOUND THEN
    RETURN '{}'::jsonb;
  END IF;

  SELECT
    coalesce(sum(b.seat_count) FILTER (WHERE b.status IN ('confirmed', 'boarded')), 0)::integer AS booked_seats,
    coalesce(count(*) FILTER (WHERE b.status = 'boarded'), 0)::integer AS boarded_count,
    coalesce(count(*) FILTER (WHERE b.status = 'cancelled'), 0)::integer AS cancelled_count,
    coalesce(sum(
      CASE
        WHEN b.status IN ('confirmed', 'boarded')
             AND b.booking_source = 'online'
             AND (pi.status = 'succeeded' OR b.payment_intent_id IS NULL)
        THEN coalesce(pi.amount_inr, b.total_fare_inr, 0)
        ELSE 0
      END
    ), 0)::numeric(12,2) AS upi_revenue_inr,
    coalesce(sum(
      CASE
        WHEN b.status IN ('confirmed', 'boarded')
             AND b.booking_source <> 'online'
        THEN coalesce(b.offline_amount_paid_inr, b.total_fare_inr, 0)
        ELSE 0
      END
    ), 0)::numeric(12,2) AS offline_revenue_inr,
    coalesce(sum(b.counter_commission_inr) FILTER (WHERE b.status IN ('confirmed', 'boarded')), 0)::numeric(12,2) AS counter_commission_inr
  INTO v_stats
  FROM public.bus_ticket_bookings b
  LEFT JOIN public.payment_intents pi ON pi.id = b.payment_intent_id
  WHERE b.schedule_id = p_schedule_id;

  RETURN jsonb_build_object(
    'route_name', v_sched.route_name,
    'origin_city', v_sched.origin_city,
    'destination_city', v_sched.destination_city,
    'vehicle_title', v_sched.vehicle_title,
    'vehicle_reg_no', v_sched.vehicle_reg_no,
    'driver_name', v_sched.driver_name,
    'driver_phone', v_sched.driver_phone,
    'travel_date', v_sched.travel_date,
    'departure_time', CASE WHEN v_sched.departure_time IS NOT NULL THEN to_char(v_sched.departure_time, 'HH24:MI') ELSE NULL END,
    'arrival_time', CASE WHEN v_sched.arrival_time IS NOT NULL THEN to_char(v_sched.arrival_time, 'HH24:MI') ELSE NULL END,
    'total_seats', coalesce(v_sched.total_seats, 0),
    'booked_seats', coalesce(v_stats.booked_seats, 0),
    'boarded_count', coalesce(v_stats.boarded_count, 0),
    'cancelled_count', coalesce(v_stats.cancelled_count, 0),
    'upi_revenue_inr', coalesce(v_stats.upi_revenue_inr, 0),
    'offline_revenue_inr', coalesce(v_stats.offline_revenue_inr, 0),
    'counter_commission_inr', coalesce(v_stats.counter_commission_inr, 0),
    'stops_snapshot', coalesce(v_sched.stops_snapshot, '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public._v42p_build_route_archive_snapshot(p_route_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_route record;
  v_trip record;
  v_tkt record;
BEGIN
  SELECT
    r.*,
    vl.title AS vehicle_title
  INTO v_route
  FROM public.bus_routes r
  LEFT JOIN public.vehicle_listings vl ON vl.id = r.vehicle_listing_id
  WHERE r.id = p_route_id;

  IF NOT FOUND THEN
    RETURN '{}'::jsonb;
  END IF;

  SELECT
    count(*) FILTER (WHERE s.status <> 'cancelled')::integer AS total_trips_run,
    max(s.travel_date) AS last_departure_date,
    (
      SELECT NULLIF(btrim(s2.vehicle_reg_no), '')
      FROM public.bus_schedules s2
      WHERE s2.route_id = p_route_id AND NULLIF(btrim(s2.vehicle_reg_no), '') IS NOT NULL
      ORDER BY s2.travel_date DESC, s2.created_at DESC
      LIMIT 1
    ) AS last_reg_no
  INTO v_trip
  FROM public.bus_schedules s
  WHERE s.route_id = p_route_id;

  SELECT
    coalesce(count(*) FILTER (WHERE b.status IN ('confirmed', 'boarded')), 0)::integer AS total_tickets_sold,
    coalesce(count(*) FILTER (WHERE b.status = 'boarded'), 0)::integer AS total_boarded,
    coalesce(sum(b.total_fare_inr) FILTER (WHERE b.status IN ('confirmed', 'boarded')), 0)::numeric(12,2) AS total_revenue_inr
  INTO v_tkt
  FROM public.bus_ticket_bookings b
  WHERE b.route_id = p_route_id;

  RETURN jsonb_build_object(
    'route_name', v_route.route_name,
    'origin_city', v_route.origin_city,
    'destination_city', v_route.destination_city,
    'base_fare_inr', coalesce(v_route.base_fare_inr, 0),
    'estimated_duration_mins', v_route.estimated_duration_mins,
    'total_seats', coalesce(v_route.total_seats, 0),
    'vehicle_title', v_route.vehicle_title,
    'vehicle_reg_no', v_trip.last_reg_no,
    'waypoints', coalesce(v_route.waypoints, '[]'::jsonb),
    'boarding_points', coalesce(v_route.boarding_points, '[]'::jsonb),
    'dropping_points', coalesce(v_route.dropping_points, '[]'::jsonb),
    'total_trips_run', coalesce(v_trip.total_trips_run, 0),
    'total_tickets_sold', coalesce(v_tkt.total_tickets_sold, 0),
    'total_boarded', coalesce(v_tkt.total_boarded, 0),
    'total_revenue_inr', coalesce(v_tkt.total_revenue_inr, 0),
    'last_departure_date', v_trip.last_departure_date
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Automatic Legacy Archive RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.archive_legacy_bus_schedules_and_routes(
  p_vehicle_listing_id uuid DEFAULT NULL,
  p_inactive_route_days integer DEFAULT 90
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
  v_inactive_days integer := greatest(14, least(3650, coalesce(p_inactive_route_days, 90)));
  v_sched_row record;
  v_route_row record;
  v_arch_scheds integer := 0;
  v_arch_routes integer := 0;
  v_summary jsonb;
  v_snapshot jsonb;
BEGIN
  IF v_jwt_role <> 'service_role' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
    END IF;
    IF p_vehicle_listing_id IS NULL THEN
      IF NOT (public.is_super_admin() OR public.is_pnd_admin(v_uid)) THEN
        RAISE EXCEPTION 'Forbidden: Scoped vehicle_listing_id required.' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NOT public.can_manage_vehicle_or_bus_route(NULL, p_vehicle_listing_id, NULL) THEN
        RAISE EXCEPTION 'Forbidden: You do not have permission to archive schedules for this vehicle.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  -- Step A: Auto-archive past unarchived departures (or arrived > 2h ago)
  FOR v_sched_row IN
    SELECT
      s.id,
      s.status,
      s.archive_reason
    FROM public.bus_schedules s
    LEFT JOIN public.bus_routes r ON r.id = s.route_id
    WHERE s.archived_at IS NULL
      AND (p_vehicle_listing_id IS NULL OR s.vehicle_listing_id = p_vehicle_listing_id)
      AND (
        s.travel_date < v_today_ist
        OR (
          (
            (s.travel_date + s.departure_time)
            + make_interval(mins => greatest(30, coalesce(r.estimated_duration_mins, 120) + coalesce(s.delay_buffer_mins, 0)))
          ) AT TIME ZONE 'Asia/Kolkata'
        ) < (now() - interval '2 hours')
      )
    ORDER BY s.travel_date ASC, s.departure_time ASC
  LOOP
    v_summary := public._v42p_build_schedule_archive_summary(v_sched_row.id);

    UPDATE public.bus_schedules
    SET
      status = CASE WHEN status = 'cancelled' THEN 'cancelled' ELSE 'completed' END,
      archived_at = now(),
      archive_reason = COALESCE(
        archive_reason,
        CASE WHEN status = 'cancelled' THEN 'cancelled' ELSE 'auto_completed' END
      ),
      archive_summary = v_summary,
      updated_at = now()
    WHERE id = v_sched_row.id;

    UPDATE public.live_trip_telemetry
    SET is_live = false, updated_at = now()
    WHERE entity_type = 'bus_schedule'
      AND entity_id = v_sched_row.id
      AND is_live = true;

    v_arch_scheds := v_arch_scheds + 1;
  END LOOP;

  -- Step B: Auto-archive legacy inactive routes (never touch newly created routes < 14 days old)
  FOR v_route_row IN
    SELECT r.id
    FROM public.bus_routes r
    WHERE r.archived_at IS NULL
      AND (p_vehicle_listing_id IS NULL OR r.vehicle_listing_id = p_vehicle_listing_id)
      AND r.created_at < (now() - interval '14 days')
      AND NOT EXISTS (
        SELECT 1
        FROM public.bus_schedules s
        WHERE s.route_id = r.id
          AND s.archived_at IS NULL
          AND s.travel_date >= v_today_ist
          AND s.status NOT IN ('completed', 'cancelled')
      )
      AND (
        r.is_active = false
        OR COALESCE(
          (SELECT max(s2.travel_date) FROM public.bus_schedules s2 WHERE s2.route_id = r.id),
          r.updated_at::date
        ) < (v_today_ist - v_inactive_days)
      )
  LOOP
    v_snapshot := public._v42p_build_route_archive_snapshot(v_route_row.id);

    UPDATE public.bus_routes
    SET
      archived_at = now(),
      is_active = false,
      archive_reason = 'auto_legacy_inactive',
      archive_snapshot = v_snapshot,
      updated_at = now()
    WHERE id = v_route_row.id;

    v_arch_routes := v_arch_routes + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'archived_schedules_count', v_arch_scheds,
    'archived_routes_count', v_arch_routes,
    'ran_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.archive_legacy_bus_schedules_and_routes(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_legacy_bus_schedules_and_routes(uuid, integer) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Safe Owner Archive / Restore Route RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_bus_route_archive_state(
  p_route_id uuid,
  p_archive boolean,
  p_include_return boolean DEFAULT false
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
  v_route public.bus_routes%ROWTYPE;
  v_target_ids uuid[];
  v_tid uuid;
  v_troute public.bus_routes%ROWTYPE;
  v_active_booking_cnt integer := 0;
  v_sched_row record;
  v_snapshot jsonb;
  v_actor_name text;
  v_actor_role text;
  v_updated_routes integer := 0;
  v_archived_scheds integer := 0;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = p_route_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus route not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_route.vehicle_listing_id, v_route.id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to archive or restore this route.' USING ERRCODE = '42501';
  END IF;

  IF coalesce(p_include_return, false) AND v_route.return_route_id IS NOT NULL THEN
    v_target_ids := ARRAY[v_route.id, v_route.return_route_id];
  ELSE
    v_target_ids := ARRAY[v_route.id];
  END IF;

  IF coalesce(p_archive, true) THEN
    -- Block archive if any target route has active upcoming confirmed/boarded/pending bookings
    SELECT count(*)::integer INTO v_active_booking_cnt
    FROM public.bus_ticket_bookings b
    JOIN public.bus_schedules s ON s.id = b.schedule_id
    WHERE b.route_id = ANY (v_target_ids)
      AND s.archived_at IS NULL
      AND s.travel_date >= v_today_ist
      AND s.status NOT IN ('completed', 'cancelled')
      AND b.status IN ('confirmed', 'boarded', 'pending_payment');

    IF v_active_booking_cnt > 0 THEN
      RAISE EXCEPTION 'Cannot archive route: % active upcoming booking(s) exist. Complete or cancel them first.', v_active_booking_cnt
        USING ERRCODE = 'P0001';
    END IF;

    FOREACH v_tid IN ARRAY v_target_ids LOOP
      SELECT * INTO v_troute FROM public.bus_routes WHERE id = v_tid;
      IF NOT FOUND THEN CONTINUE; END IF;

      -- Archive any remaining unarchived schedules cleanly (past = completed, empty future = cancelled)
      FOR v_sched_row IN
        SELECT id, travel_date, status
        FROM public.bus_schedules
        WHERE route_id = v_tid AND archived_at IS NULL
      LOOP
        UPDATE public.bus_schedules
        SET
          status = CASE
            WHEN status = 'cancelled' THEN 'cancelled'
            WHEN v_sched_row.travel_date < v_today_ist THEN 'completed'
            ELSE 'cancelled'
          END,
          archived_at = now(),
          archive_reason = COALESCE(archive_reason, 'route_archived'),
          archive_summary = public._v42p_build_schedule_archive_summary(v_sched_row.id),
          updated_at = now()
        WHERE id = v_sched_row.id;

        UPDATE public.live_trip_telemetry
        SET is_live = false, updated_at = now()
        WHERE entity_type = 'bus_schedule' AND entity_id = v_sched_row.id AND is_live = true;

        v_archived_scheds := v_archived_scheds + 1;
      END LOOP;

      v_snapshot := public._v42p_build_route_archive_snapshot(v_tid);

      UPDATE public.bus_routes
      SET
        archived_at = now(),
        is_active = false,
        archive_reason = 'owner_retired',
        archive_snapshot = v_snapshot,
        updated_at = now()
      WHERE id = v_tid;

      v_updated_routes := v_updated_routes + 1;
    END LOOP;
  ELSE
    -- Restore route(s) cleanly so seasonal corridors can resume in 1 tap
    UPDATE public.bus_routes
    SET
      archived_at = NULL,
      archive_reason = NULL,
      is_active = true,
      updated_at = now()
    WHERE id = ANY (v_target_ids);
    GET DIAGNOSTICS v_updated_routes = ROW_COUNT;
  END IF;

  -- Append immutable audit log using exact 13-column contract
  SELECT coalesce(p.full_name, p.name, 'Operator'), coalesce(p.role, 'owner')
  INTO v_actor_name, v_actor_role
  FROM public.profiles p
  WHERE p.id = v_uid;

  INSERT INTO public.audit_logs (
    actor_id,
    actor_name,
    actor_role,
    workspace,
    action,
    target_id,
    target_name,
    details,
    target_table,
    metadata
  ) VALUES (
    v_uid,
    coalesce(v_actor_name, CASE WHEN v_jwt_role = 'service_role' THEN 'System' ELSE 'Operator' END),
    coalesce(v_actor_role, CASE WHEN v_jwt_role = 'service_role' THEN 'system' ELSE 'owner' END),
    'vehicles_fleet',
    CASE WHEN coalesce(p_archive, true) THEN 'archive_bus_route' ELSE 'restore_bus_route' END,
    v_route.id::text,
    v_route.route_name,
    CASE
      WHEN coalesce(p_archive, true) THEN format('Archived %s route leg(s) and %s schedule(s).', v_updated_routes, v_archived_scheds)
      ELSE format('Restored %s route leg(s).', v_updated_routes)
    END,
    'bus_routes',
    jsonb_build_object(
      'route_ids', v_target_ids,
      'include_return', coalesce(p_include_return, false),
      'archived_schedules', v_archived_scheds
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'archived', coalesce(p_archive, true),
    'routes_updated', v_updated_routes,
    'schedules_archived', v_archived_scheds
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_bus_route_archive_state(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_bus_route_archive_state(uuid, boolean, boolean) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Extend Route With Linked Return RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.extend_route_with_return(
  p_route_id uuid,
  p_extend_days integer DEFAULT 14,
  p_include_return boolean DEFAULT true,
  p_weekdays integer[] DEFAULT NULL,
  p_departure_times text[] DEFAULT NULL,
  p_return_departure_time text DEFAULT NULL,
  p_return_day_offset integer DEFAULT NULL,
  p_skip_dates date[] DEFAULT '{}'::date[]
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

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_route.vehicle_listing_id, v_route.id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to extend schedules for this route.' USING ERRCODE = '42501';
  END IF;

  IF v_route.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Restore this archived route before extending its schedule.' USING ERRCODE = 'P0001';
  END IF;

  -- Latest unarchived outbound schedule date & recurrence rule
  SELECT max(s.travel_date)
  INTO v_last_date
  FROM public.bus_schedules s
  WHERE s.route_id = v_route.id
    AND s.archived_at IS NULL
    AND s.status NOT IN ('cancelled');

  SELECT s.recurrence_rule
  INTO v_last_rule
  FROM public.bus_schedules s
  WHERE s.route_id = v_route.id
    AND s.recurrence_rule IS NOT NULL
  ORDER BY s.travel_date DESC, s.created_at DESC
  LIMIT 1;

  v_start_date := greatest(v_today_ist, coalesce(v_last_date + 1, v_today_ist));
  v_end_date := v_start_date + (v_days - 1);

  -- Resolve weekdays: explicit param -> latest recurrence_rule -> route default -> Mon-Sat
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

  -- Resolve departure times: explicit param -> latest recurrence_rule -> route default -> 06:30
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

  -- Resolve linked return parameters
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
    p_return_day_offset := v_ret_offset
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

REVOKE ALL ON FUNCTION public.extend_route_with_return(uuid, integer, boolean, integer[], text[], text, integer, date[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_route_with_return(uuid, integer, boolean, integer[], text[], text, integer, date[]) TO authenticated, service_role;

COMMIT;
