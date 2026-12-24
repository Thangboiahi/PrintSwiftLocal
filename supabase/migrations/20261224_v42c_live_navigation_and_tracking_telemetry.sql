-- =============================================================================
-- v42c — Google Maps Live Navigation & Uber-Style Multi-Role Live Tracking
-- =============================================================================
-- Idempotent, atomic migration adding:
--   1. public.live_trip_telemetry (unified ephemeral live location table)
--      + Realtime publication registration
--   2. public.delivery_orders.tracking_share_token / tracking_share_expires_at
--      (expiring zero-PII read-only recipient share links)
--   3. Auto-stop triggers on terminal status transitions for delivery_orders,
--      bus_schedules, and vehicle_bookings
--   4. Zero-trust helper + RLS SELECT policy matching active-participant rules
--   5. SECURITY DEFINER RPCs:
--      - upsert_live_trip_telemetry
--      - stop_live_trip_telemetry
--      - issue_delivery_tracking_share_token
--      - get_live_trip_tracking
--      - get_hub_live_fleet_positions
--      - get_live_status_for_schedules (lightweight live badge check for boards)
--   6. operations_config flags: enable_live_navigation & enable_live_tracking
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Share token columns on public.delivery_orders (recipient parcel ETA)
-- -----------------------------------------------------------------------------
ALTER TABLE public.delivery_orders
  ADD COLUMN IF NOT EXISTS tracking_share_token text,
  ADD COLUMN IF NOT EXISTS tracking_share_expires_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'delivery_orders'
      AND indexname = 'idx_delivery_orders_tracking_share_token_uniq'
  ) THEN
    CREATE UNIQUE INDEX idx_delivery_orders_tracking_share_token_uniq
      ON public.delivery_orders (tracking_share_token)
      WHERE tracking_share_token IS NOT NULL;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Unified Ephemeral Live Trip Telemetry Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.live_trip_telemetry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('pnd_delivery', 'bus_schedule', 'vehicle_booking', 'driver_shift')),
  entity_id uuid NOT NULL,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  broadcaster_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lat double precision NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng double precision NOT NULL CHECK (lng >= -180 AND lng <= 180),
  heading double precision CHECK (heading IS NULL OR (heading >= 0 AND heading <= 360)),
  speed_kmh double precision CHECK (speed_kmh IS NULL OR speed_kmh >= 0),
  accuracy_m double precision CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  active_stage text,
  next_stop_name text,
  eta_mins integer CHECK (eta_mins IS NULL OR eta_mins >= 0),
  distance_remaining_km numeric(8,2) CHECK (distance_remaining_km IS NULL OR distance_remaining_km >= 0),
  is_live boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT live_trip_telemetry_entity_uniq UNIQUE (entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_live_trip_telemetry_hub_live
  ON public.live_trip_telemetry (hub_id, entity_type, is_live, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_live_trip_telemetry_broadcaster_live
  ON public.live_trip_telemetry (broadcaster_user_id, is_live);

-- Register with supabase_realtime publication idempotently
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'live_trip_telemetry'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.live_trip_telemetry;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Authorization Helpers (STRICT: auth.uid() / auth.jwt(), NEVER current_user)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_hub_mediator_or_manager(p_hub_id uuid)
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
        OR (p_hub_id IS NOT NULL AND public.is_hub_manager_for(p_hub_id))
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND lower(coalesce(p.role, '')) = 'mediator'
            AND (
              p_hub_id IS NULL
              OR p.default_hub_id IS NULL
              OR p.default_hub_id = p_hub_id
            )
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.is_hub_mediator_or_manager(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_hub_mediator_or_manager(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_view_live_trip_telemetry(
  p_entity_type text,
  p_entity_id uuid,
  p_hub_id uuid,
  p_broadcaster_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
BEGIN
  IF v_is_service THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_super_admin() THEN
    RETURN true;
  END IF;

  IF p_entity_type = 'pnd_delivery' THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.delivery_orders d
      LEFT JOIN public.drivers dr ON dr.id = d.driver_id
      WHERE d.id = p_entity_id
        AND d.status IN ('driver_assigned', 'picked_up', 'in_transit', 'return_in_transit')
        AND (
          d.customer_id = v_uid
          OR dr.profile_id = v_uid
          OR d.mediator_id = v_uid
          OR (d.hub_id IS NOT NULL AND public.is_hub_mediator_or_manager(d.hub_id))
        )
    );
  ELSIF p_entity_type = 'bus_schedule' THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.bus_schedules bs
      WHERE bs.id = p_entity_id
        AND bs.status IN ('scheduled', 'boarding', 'departed')
        AND (
          bs.id IS NOT NULL AND (
            p_broadcaster_user_id = v_uid
            OR public.can_manage_vehicle_or_bus_route(bs.listing_id, bs.vehicle_listing_id)
            OR (bs.hub_id IS NOT NULL AND public.is_hub_mediator_or_manager(bs.hub_id))
            OR EXISTS (
              SELECT 1
              FROM public.bus_ticket_bookings btb
              WHERE btb.schedule_id = bs.id
                AND btb.user_id = v_uid
                AND btb.status IN ('confirmed', 'boarded')
            )
          )
        )
    );
  ELSIF p_entity_type = 'vehicle_booking' THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.vehicle_bookings vb
      LEFT JOIN public.drivers dr ON dr.id = vb.assigned_driver_id
      WHERE vb.id = p_entity_id
        AND vb.status IN ('confirmed', 'in_progress')
        AND (
          vb.customer_id = v_uid
          OR dr.profile_id = v_uid
          OR vb.mediator_id = v_uid
          OR public.can_manage_vehicle_or_bus_route(NULL, vb.vehicle_listing_id)
          OR (vb.hub_id IS NOT NULL AND public.is_hub_mediator_or_manager(vb.hub_id))
        )
    );
  ELSIF p_entity_type = 'driver_shift' THEN
    RETURN (
      p_broadcaster_user_id = v_uid
      OR EXISTS (
        SELECT 1
        FROM public.drivers dr
        WHERE dr.id = p_entity_id
          AND (
            dr.profile_id = v_uid
            OR (dr.hub_id IS NOT NULL AND public.is_hub_mediator_or_manager(dr.hub_id))
          )
      )
      OR (p_hub_id IS NOT NULL AND public.is_hub_mediator_or_manager(p_hub_id))
    );
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.can_view_live_trip_telemetry(text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_live_trip_telemetry(text, uuid, uuid, uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Zero-Trust RLS (deny all by default; SELECT matches participant rules;
--    all writes go exclusively through SECURITY DEFINER RPCs)
-- -----------------------------------------------------------------------------
ALTER TABLE public.live_trip_telemetry ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.live_trip_telemetry FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.live_trip_telemetry TO authenticated;
GRANT ALL ON TABLE public.live_trip_telemetry TO service_role;

DROP POLICY IF EXISTS "live_trip_telemetry_select_authorized" ON public.live_trip_telemetry;
CREATE POLICY "live_trip_telemetry_select_authorized"
  ON public.live_trip_telemetry
  FOR SELECT
  TO authenticated
  USING (
    is_live = true
    AND public.can_view_live_trip_telemetry(entity_type, entity_id, hub_id, broadcaster_user_id)
  );

-- -----------------------------------------------------------------------------
-- 5. Auto-stop Triggers on Terminal Trip Transitions
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_auto_stop_delivery_live_telemetry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IN ('delivered_pending_confirm', 'completed', 'cancelled', 'disputed')
     AND (OLD.status IS DISTINCT FROM NEW.status) THEN
    UPDATE public.live_trip_telemetry
    SET is_live = false, updated_at = now()
    WHERE entity_type = 'pnd_delivery'
      AND entity_id = NEW.id
      AND is_live = true;
    -- Expire any active share token immediately on completion/cancel
    NEW.tracking_share_expires_at := LEAST(coalesce(NEW.tracking_share_expires_at, now()), now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_stop_delivery_live_telemetry ON public.delivery_orders;
CREATE TRIGGER trg_auto_stop_delivery_live_telemetry
  BEFORE UPDATE OF status ON public.delivery_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_auto_stop_delivery_live_telemetry();

CREATE OR REPLACE FUNCTION public.fn_auto_stop_bus_schedule_live_telemetry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IN ('completed', 'cancelled')
     AND (OLD.status IS DISTINCT FROM NEW.status) THEN
    UPDATE public.live_trip_telemetry
    SET is_live = false, updated_at = now()
    WHERE entity_type = 'bus_schedule'
      AND entity_id = NEW.id
      AND is_live = true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_stop_bus_schedule_live_telemetry ON public.bus_schedules;
CREATE TRIGGER trg_auto_stop_bus_schedule_live_telemetry
  AFTER UPDATE OF status ON public.bus_schedules
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_auto_stop_bus_schedule_live_telemetry();

CREATE OR REPLACE FUNCTION public.fn_auto_stop_vehicle_booking_live_telemetry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IN ('completed', 'cancelled', 'expired', 'disputed')
     AND (OLD.status IS DISTINCT FROM NEW.status) THEN
    UPDATE public.live_trip_telemetry
    SET is_live = false, updated_at = now()
    WHERE entity_type = 'vehicle_booking'
      AND entity_id = NEW.id
      AND is_live = true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_stop_vehicle_booking_live_telemetry ON public.vehicle_bookings;
CREATE TRIGGER trg_auto_stop_vehicle_booking_live_telemetry
  AFTER UPDATE OF status ON public.vehicle_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_auto_stop_vehicle_booking_live_telemetry();

-- Also stop driver_shift telemetry when driver goes offline
CREATE OR REPLACE FUNCTION public.fn_auto_stop_driver_shift_live_telemetry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_online = false AND OLD.is_online = true THEN
    UPDATE public.live_trip_telemetry
    SET is_live = false, updated_at = now()
    WHERE entity_type = 'driver_shift'
      AND entity_id = NEW.id
      AND is_live = true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_stop_driver_shift_live_telemetry ON public.drivers;
CREATE TRIGGER trg_auto_stop_driver_shift_live_telemetry
  AFTER UPDATE OF is_online ON public.drivers
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_auto_stop_driver_shift_live_telemetry();

-- -----------------------------------------------------------------------------
-- 6. SECURITY DEFINER RPC: upsert_live_trip_telemetry
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_live_trip_telemetry(
  p_entity_type text,
  p_entity_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_heading double precision DEFAULT NULL,
  p_speed_kmh double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL,
  p_active_stage text DEFAULT NULL,
  p_next_stop_name text DEFAULT NULL,
  p_eta_mins integer DEFAULT NULL,
  p_distance_remaining_km numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
  v_hub_id uuid;
  v_authorized boolean := false;
  v_stage text := p_active_stage;
  v_tracking_enabled boolean := true;
  v_heading double precision := NULL;
  v_speed double precision := NULL;
  v_acc double precision := NULL;
  v_row public.live_trip_telemetry%ROWTYPE;
BEGIN
  IF NOT v_is_service AND v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_entity_type NOT IN ('pnd_delivery', 'bus_schedule', 'vehicle_booking', 'driver_shift') THEN
    RAISE EXCEPTION 'Invalid entity_type: %', p_entity_type USING ERRCODE = '22023';
  END IF;

  IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'Invalid coordinates' USING ERRCODE = '22023';
  END IF;

  -- Check platform kill-switch (default true)
  SELECT coalesce((ps.value->>'enable_live_tracking')::boolean, true)
  INTO v_tracking_enabled
  FROM public.platform_settings ps
  WHERE ps.key = 'operations_config';

  IF NOT coalesce(v_tracking_enabled, true) AND NOT v_is_service THEN
    RETURN jsonb_build_object('ok', false, 'error', 'live_tracking_disabled');
  END IF;

  -- Normalize heading / speed / accuracy
  IF p_heading IS NOT NULL THEN
    v_heading := mod((p_heading::numeric + 3600)::numeric, 360)::double precision;
  END IF;
  IF p_speed_kmh IS NOT NULL AND p_speed_kmh >= 0 THEN
    v_speed := LEAST(p_speed_kmh, 250);
  END IF;
  IF p_accuracy_m IS NOT NULL AND p_accuracy_m >= 0 THEN
    v_acc := LEAST(p_accuracy_m, 10000);
  END IF;

  -- Strict authorization by entity_type
  IF p_entity_type = 'pnd_delivery' THEN
    SELECT d.hub_id,
           CASE
             WHEN d.status = 'driver_assigned' THEN 'to_pickup'
             WHEN d.status = 'picked_up' THEN 'to_dropoff'
             WHEN d.status = 'in_transit' THEN 'to_dropoff'
             WHEN d.status = 'return_in_transit' THEN 'returning'
             ELSE v_stage
           END,
           (v_is_service OR dr.profile_id = v_uid)
    INTO v_hub_id, v_stage, v_authorized
    FROM public.delivery_orders d
    LEFT JOIN public.drivers dr ON dr.id = d.driver_id
    WHERE d.id = p_entity_id
      AND d.status IN ('driver_assigned', 'picked_up', 'in_transit', 'return_in_transit');

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Delivery is not active for live tracking' USING ERRCODE = 'P0001';
    END IF;
    IF NOT coalesce(v_authorized, false) THEN
      RAISE EXCEPTION 'Only the assigned driver can broadcast delivery location' USING ERRCODE = '42501';
    END IF;

  ELSIF p_entity_type = 'driver_shift' THEN
    SELECT dr.hub_id,
           coalesce(nullif(p_active_stage, ''), 'online_idle'),
           (v_is_service OR dr.profile_id = v_uid)
    INTO v_hub_id, v_stage, v_authorized
    FROM public.drivers dr
    WHERE dr.id = p_entity_id
      AND coalesce(dr.is_active, true) = true
      AND coalesce(dr.is_online, false) = true
      AND (coalesce(dr.kyc_verified, false) = true OR dr.kyc_status = 'verified');

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Driver must be approved and online to broadcast shift telemetry' USING ERRCODE = 'P0001';
    END IF;
    IF NOT coalesce(v_authorized, false) THEN
      RAISE EXCEPTION 'Cannot broadcast another driver shift' USING ERRCODE = '42501';
    END IF;

  ELSIF p_entity_type = 'bus_schedule' THEN
    SELECT coalesce(bs.hub_id, vl.origin_hub_id),
           coalesce(nullif(p_active_stage, ''), CASE WHEN bs.status = 'boarding' THEN 'at_stop' ELSE 'en_route' END),
           (v_is_service OR public.can_manage_vehicle_or_bus_route(bs.listing_id, bs.vehicle_listing_id))
    INTO v_hub_id, v_stage, v_authorized
    FROM public.bus_schedules bs
    LEFT JOIN public.vehicle_listings vl ON vl.id = bs.vehicle_listing_id
    WHERE bs.id = p_entity_id
      AND bs.status IN ('scheduled', 'boarding', 'departed');

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bus schedule is not active for live tracking' USING ERRCODE = 'P0001';
    END IF;
    IF NOT coalesce(v_authorized, false) THEN
      RAISE EXCEPTION 'Not authorized to broadcast this bus schedule' USING ERRCODE = '42501';
    END IF;

  ELSIF p_entity_type = 'vehicle_booking' THEN
    SELECT coalesce(vb.hub_id, vl.origin_hub_id),
           coalesce(nullif(p_active_stage, ''), CASE WHEN vb.status = 'in_progress' THEN 'en_route' ELSE 'to_pickup' END),
           (
             v_is_service
             OR dr.profile_id = v_uid
             OR vl.owner_id = v_uid
             OR public.can_manage_vehicle_or_bus_route(NULL, vb.vehicle_listing_id)
           )
    INTO v_hub_id, v_stage, v_authorized
    FROM public.vehicle_bookings vb
    LEFT JOIN public.vehicle_listings vl ON vl.id = vb.vehicle_listing_id
    LEFT JOIN public.drivers dr ON dr.id = vb.assigned_driver_id
    WHERE vb.id = p_entity_id
      AND vb.status IN ('confirmed', 'in_progress');

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Vehicle booking is not active for live tracking' USING ERRCODE = 'P0001';
    END IF;
    IF NOT coalesce(v_authorized, false) THEN
      RAISE EXCEPTION 'Not authorized to broadcast this vehicle booking' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.live_trip_telemetry (
    entity_type,
    entity_id,
    hub_id,
    broadcaster_user_id,
    lat,
    lng,
    heading,
    speed_kmh,
    accuracy_m,
    active_stage,
    next_stop_name,
    eta_mins,
    distance_remaining_km,
    is_live,
    updated_at
  )
  VALUES (
    p_entity_type,
    p_entity_id,
    v_hub_id,
    coalesce(v_uid, (SELECT d.profile_id FROM public.drivers d WHERE d.id = p_entity_id LIMIT 1), '00000000-0000-0000-0000-000000000000'::uuid),
    p_lat,
    p_lng,
    v_heading,
    v_speed,
    v_acc,
    v_stage,
    nullif(btrim(coalesce(p_next_stop_name, '')), ''),
    CASE WHEN p_eta_mins IS NOT NULL AND p_eta_mins >= 0 THEN p_eta_mins ELSE NULL END,
    CASE WHEN p_distance_remaining_km IS NOT NULL AND p_distance_remaining_km >= 0 THEN round(p_distance_remaining_km, 2) ELSE NULL END,
    true,
    now()
  )
  ON CONFLICT (entity_type, entity_id)
  DO UPDATE SET
    hub_id = COALESCE(EXCLUDED.hub_id, public.live_trip_telemetry.hub_id),
    broadcaster_user_id = EXCLUDED.broadcaster_user_id,
    lat = EXCLUDED.lat,
    lng = EXCLUDED.lng,
    heading = COALESCE(EXCLUDED.heading, public.live_trip_telemetry.heading),
    speed_kmh = COALESCE(EXCLUDED.speed_kmh, public.live_trip_telemetry.speed_kmh),
    accuracy_m = COALESCE(EXCLUDED.accuracy_m, public.live_trip_telemetry.accuracy_m),
    active_stage = COALESCE(EXCLUDED.active_stage, public.live_trip_telemetry.active_stage),
    next_stop_name = COALESCE(EXCLUDED.next_stop_name, public.live_trip_telemetry.next_stop_name),
    eta_mins = COALESCE(EXCLUDED.eta_mins, public.live_trip_telemetry.eta_mins),
    distance_remaining_km = COALESCE(EXCLUDED.distance_remaining_km, public.live_trip_telemetry.distance_remaining_km),
    is_live = true,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'entity_type', v_row.entity_type,
    'entity_id', v_row.entity_id,
    'is_live', v_row.is_live,
    'active_stage', v_row.active_stage,
    'updated_at', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_live_trip_telemetry(text, uuid, double precision, double precision, double precision, double precision, double precision, text, text, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_live_trip_telemetry(text, uuid, double precision, double precision, double precision, double precision, double precision, text, text, integer, numeric) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. SECURITY DEFINER RPC: stop_live_trip_telemetry
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stop_live_trip_telemetry(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
  v_allowed boolean := false;
BEGIN
  IF NOT v_is_service AND v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF v_is_service OR public.is_super_admin() THEN
    v_allowed := true;
  ELSIF EXISTS (
    SELECT 1 FROM public.live_trip_telemetry t
    WHERE t.entity_type = p_entity_type
      AND t.entity_id = p_entity_id
      AND (t.broadcaster_user_id = v_uid OR (t.hub_id IS NOT NULL AND public.is_hub_mediator_or_manager(t.hub_id)))
  ) THEN
    v_allowed := true;
  ELSIF p_entity_type = 'bus_schedule' THEN
    SELECT public.can_manage_vehicle_or_bus_route(bs.listing_id, bs.vehicle_listing_id)
    INTO v_allowed
    FROM public.bus_schedules bs WHERE bs.id = p_entity_id;
  ELSIF p_entity_type = 'vehicle_booking' THEN
    SELECT public.can_manage_vehicle_or_bus_route(NULL, vb.vehicle_listing_id)
    INTO v_allowed
    FROM public.vehicle_bookings vb WHERE vb.id = p_entity_id;
  ELSIF p_entity_type = 'pnd_delivery' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.delivery_orders d
      LEFT JOIN public.drivers dr ON dr.id = d.driver_id
      WHERE d.id = p_entity_id AND dr.profile_id = v_uid
    ) INTO v_allowed;
  ELSIF p_entity_type = 'driver_shift' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.drivers dr WHERE dr.id = p_entity_id AND dr.profile_id = v_uid
    ) INTO v_allowed;
  END IF;

  IF NOT coalesce(v_allowed, false) THEN
    RAISE EXCEPTION 'Not authorized to stop this live broadcast' USING ERRCODE = '42501';
  END IF;

  UPDATE public.live_trip_telemetry
  SET is_live = false, updated_at = now()
  WHERE entity_type = p_entity_type
    AND entity_id = p_entity_id;

  RETURN jsonb_build_object('ok', true, 'is_live', false);
END;
$$;

REVOKE ALL ON FUNCTION public.stop_live_trip_telemetry(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stop_live_trip_telemetry(text, uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. SECURITY DEFINER RPC: issue_delivery_tracking_share_token
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_delivery_tracking_share_token(
  p_order_id uuid,
  p_ttl_hours integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
  v_order public.delivery_orders%ROWTYPE;
  v_driver_uid uuid;
  v_token text;
  v_expires timestamptz;
BEGIN
  IF NOT v_is_service AND v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.delivery_orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery order not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT profile_id INTO v_driver_uid FROM public.drivers WHERE id = v_order.driver_id;

  IF NOT (
    v_is_service
    OR coalesce(public.is_super_admin(), false)
    OR coalesce(v_order.customer_id = v_uid, false)
    OR coalesce(v_driver_uid = v_uid, false)
    OR coalesce(v_order.mediator_id = v_uid, false)
    OR (v_order.hub_id IS NOT NULL AND coalesce(public.is_hub_mediator_or_manager(v_order.hub_id), false))
  ) THEN
    RAISE EXCEPTION 'Not authorized to share tracking link for this order' USING ERRCODE = '42501';
  END IF;

  IF v_order.status NOT IN ('awaiting_payment', 'payment_submitted', 'escrow_held', 'driver_assigned', 'picked_up', 'in_transit', 'return_in_transit') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_ended');
  END IF;

  IF v_order.tracking_share_token IS NOT NULL
     AND v_order.tracking_share_expires_at IS NOT NULL
     AND v_order.tracking_share_expires_at > now() + interval '15 minutes' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'token', v_order.tracking_share_token,
      'expires_at', v_order.tracking_share_expires_at
    );
  END IF;

  v_token := encode(extensions.gen_random_bytes(18), 'hex');
  v_expires := now() + make_interval(hours => GREATEST(1, LEAST(coalesce(p_ttl_hours, 12), 48)));

  UPDATE public.delivery_orders
  SET tracking_share_token = v_token,
      tracking_share_expires_at = v_expires
  WHERE id = p_order_id;

  RETURN jsonb_build_object('ok', true, 'token', v_token, 'expires_at', v_expires);
END;
$$;

REVOKE ALL ON FUNCTION public.issue_delivery_tracking_share_token(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_delivery_tracking_share_token(uuid, integer) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. SECURITY DEFINER RPC: get_live_trip_tracking (ZERO PII / ZERO OTPs)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_live_trip_tracking(
  p_entity_type text,
  p_entity_id uuid DEFAULT NULL,
  p_share_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
  v_entity_id uuid := p_entity_id;
  v_via_token boolean := false;
  v_tel public.live_trip_telemetry%ROWTYPE;
  v_has_tel boolean := false;
  v_stale_seconds integer := NULL;
  v_meta jsonb := '{}'::jsonb;
  v_is_terminal boolean := false;
  v_status text := NULL;
  -- delivery_orders locals
  v_do record;
  -- bus_schedules locals
  v_bs record;
  -- vehicle_bookings locals
  v_vb record;
  -- driver_shift locals
  v_dr record;
  v_waypoints jsonb := '[]'::jsonb;
BEGIN
  IF p_entity_type NOT IN ('pnd_delivery', 'bus_schedule', 'vehicle_booking', 'driver_shift') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_entity_type');
  END IF;

  -- Resolve share token strictly for pnd_delivery
  IF p_entity_type = 'pnd_delivery' AND nullif(btrim(coalesce(p_share_token, '')), '') IS NOT NULL THEN
    SELECT d.id, d.status, d.tracking_share_expires_at
    INTO v_do
    FROM public.delivery_orders d
    WHERE d.tracking_share_token = btrim(p_share_token);

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_share_token');
    END IF;

    IF v_do.status NOT IN ('driver_assigned', 'picked_up', 'in_transit', 'return_in_transit') THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'tracking_ended',
        'ended', true,
        'is_live', false,
        'telemetry', NULL
      );
    END IF;

    IF v_do.tracking_share_expires_at IS NULL OR v_do.tracking_share_expires_at <= now() THEN
      RETURN jsonb_build_object('ok', false, 'error', 'share_token_expired', 'ended', true, 'is_live', false);
    END IF;

    v_entity_id := v_do.id;
    v_via_token := true;
  END IF;

  IF v_entity_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'missing_entity_id');
  END IF;

  -- Entity-specific auth + route metadata (ZERO phone numbers, ZERO OTPs!)
  IF p_entity_type = 'pnd_delivery' THEN
    SELECT d.id,
           d.order_code,
           d.status,
           d.service_mode,
           d.pickup_address,
           d.pickup_landmark,
           ST_Y(d.pickup_point::geometry) AS pickup_lat,
           ST_X(d.pickup_point::geometry) AS pickup_lng,
           d.dropoff_address,
           d.dropoff_landmark,
           ST_Y(d.dropoff_point::geometry) AS dropoff_lat,
           ST_X(d.dropoff_point::geometry) AS dropoff_lng,
           d.distance_km,
           d.customer_id,
           d.mediator_id,
           d.hub_id,
           dr.profile_id AS driver_uid,
           dr.full_name AS driver_name,
           dr.vehicle_type AS driver_vehicle_type,
           dr.vehicle_reg_no AS driver_vehicle_reg_no
    INTO v_do
    FROM public.delivery_orders d
    LEFT JOIN public.drivers dr ON dr.id = d.driver_id
    WHERE d.id = v_entity_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    v_status := v_do.status;
    v_is_terminal := v_do.status NOT IN ('driver_assigned', 'picked_up', 'in_transit', 'return_in_transit');

    IF NOT v_via_token AND NOT coalesce(
      v_is_service
      OR coalesce(public.is_super_admin(), false)
      OR (v_uid IS NOT NULL AND (
        coalesce(v_do.customer_id = v_uid, false)
        OR coalesce(v_do.driver_uid = v_uid, false)
        OR coalesce(v_do.mediator_id = v_uid, false)
        OR (v_do.hub_id IS NOT NULL AND coalesce(public.is_hub_mediator_or_manager(v_do.hub_id), false))
      ))
    , false) THEN
      RAISE EXCEPTION 'Not authorized to view this delivery tracking' USING ERRCODE = '42501';
    END IF;

    -- Close telemetry strictly once completed/cancelled/disputed
    v_meta := jsonb_build_object(
      'label', 'Order ' || coalesce(v_do.order_code, ''),
      'order_code', v_do.order_code,
      'stage', v_do.status,
      'service_mode', v_do.service_mode,
      'origin', jsonb_build_object(
        'label', coalesce(nullif(v_do.pickup_landmark, ''), v_do.pickup_address, 'Pickup'),
        'lat', v_do.pickup_lat,
        'lng', v_do.pickup_lng
      ),
      'destination', jsonb_build_object(
        'label', coalesce(nullif(v_do.dropoff_landmark, ''), v_do.dropoff_address, 'Dropoff'),
        'lat', v_do.dropoff_lat,
        'lng', v_do.dropoff_lng
      ),
      'waypoints', '[]'::jsonb,
      'vehicle_label', coalesce(nullif(v_do.driver_vehicle_reg_no, ''), initcap(replace(coalesce(v_do.driver_vehicle_type, 'rider'), '_', ' '))),
      'vehicle_type', coalesce(v_do.driver_vehicle_type, 'two_wheeler'),
      'operator_label', CASE WHEN v_do.driver_name IS NOT NULL THEN split_part(v_do.driver_name, ' ', 1) ELSE 'Assigned Rider' END,
      'distance_km', v_do.distance_km
    );

  ELSIF p_entity_type = 'bus_schedule' THEN
    SELECT bs.id,
           bs.status,
           bs.travel_date,
           bs.departure_time,
           bs.arrival_time,
           bs.vehicle_reg_no,
           bs.driver_name,
           bs.listing_id,
           bs.vehicle_listing_id,
           bs.hub_id,
           br.route_name,
           br.origin_city,
           br.destination_city,
           br.vehicle_category,
           br.waypoints,
           br.boarding_points,
           br.dropping_points,
           br.estimated_duration_mins,
           vl.title AS vehicle_title,
           vl.lat AS origin_lat,
           vl.lng AS origin_lng,
           l.title AS counter_title
    INTO v_bs
    FROM public.bus_schedules bs
    JOIN public.bus_routes br ON br.id = bs.route_id
    LEFT JOIN public.vehicle_listings vl ON vl.id = bs.vehicle_listing_id
    LEFT JOIN public.listings l ON l.id = bs.listing_id
    WHERE bs.id = v_entity_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    v_status := v_bs.status;
    v_is_terminal := v_bs.status IN ('completed', 'cancelled');

    IF NOT coalesce(
      v_is_service
      OR coalesce(public.is_super_admin(), false)
      OR (v_uid IS NOT NULL AND (
        coalesce(public.can_manage_vehicle_or_bus_route(v_bs.listing_id, v_bs.vehicle_listing_id), false)
        OR (v_bs.hub_id IS NOT NULL AND coalesce(public.is_hub_mediator_or_manager(v_bs.hub_id), false))
        OR EXISTS (
          SELECT 1
          FROM public.bus_ticket_bookings btb
          WHERE btb.schedule_id = v_bs.id
            AND btb.user_id = v_uid
            AND btb.status IN ('confirmed', 'boarded')
        )
      ))
    , false) THEN
      RAISE EXCEPTION 'Not authorized to view this bus live tracking' USING ERRCODE = '42501';
    END IF;

    -- Build clean ordered waypoints list (origin -> intermediate waypoints -> destination)
    v_waypoints := jsonb_build_array(
      jsonb_build_object('name', v_bs.origin_city, 'kind', 'origin', 'offset_mins', 0)
    );
    IF jsonb_typeof(coalesce(v_bs.waypoints, '[]'::jsonb)) = 'array' THEN
      SELECT v_waypoints || coalesce(jsonb_agg(
        jsonb_build_object(
          'name', coalesce(wp->>'stop_name', wp->>'name', 'Stop'),
          'kind', 'stop',
          'offset_mins', CASE WHEN (wp->>'offset_mins') ~ '^\d+$' THEN (wp->>'offset_mins')::int ELSE NULL END,
          'lat', CASE WHEN (wp->>'lat') ~ '^-?\d+(\.\d+)?$' THEN (wp->>'lat')::double precision ELSE NULL END,
          'lng', CASE WHEN (wp->>'lng') ~ '^-?\d+(\.\d+)?$' THEN (wp->>'lng')::double precision ELSE NULL END
        )
      ), '[]'::jsonb)
      INTO v_waypoints
      FROM jsonb_array_elements(coalesce(v_bs.waypoints, '[]'::jsonb)) wp;
    END IF;
    v_waypoints := v_waypoints || jsonb_build_array(
      jsonb_build_object('name', v_bs.destination_city, 'kind', 'destination', 'offset_mins', v_bs.estimated_duration_mins)
    );

    v_meta := jsonb_build_object(
      'label', coalesce(v_bs.route_name, v_bs.origin_city || ' → ' || v_bs.destination_city),
      'stage', v_bs.status,
      'travel_date', v_bs.travel_date,
      'departure_time', v_bs.departure_time,
      'origin', jsonb_build_object('label', v_bs.origin_city, 'lat', v_bs.origin_lat, 'lng', v_bs.origin_lng),
      'destination', jsonb_build_object('label', v_bs.destination_city, 'lat', NULL, 'lng', NULL),
      'waypoints', v_waypoints,
      'vehicle_label', coalesce(nullif(v_bs.vehicle_reg_no, ''), v_bs.vehicle_title, 'Intercity Bus'),
      'vehicle_type', coalesce(v_bs.vehicle_category, 'bus'),
      'operator_label', coalesce(nullif(v_bs.counter_title, ''), nullif(split_part(coalesce(v_bs.driver_name, ''), ' ', 1), ''), 'Operator'),
      'estimated_duration_mins', v_bs.estimated_duration_mins
    );

  ELSIF p_entity_type = 'vehicle_booking' THEN
    SELECT vb.id,
           vb.booking_code,
           vb.status,
           vb.customer_id,
           vb.mediator_id,
           vb.hub_id,
           vb.vehicle_listing_id,
           vb.pickup_location,
           vb.dropoff_location,
           vl.title AS vehicle_title,
           vl.vehicle_reg_no,
           vl.vehicle_category,
           vl.lat AS stand_lat,
           vl.lng AS stand_lng,
           dr.profile_id AS driver_uid,
           dr.full_name AS driver_name
    INTO v_vb
    FROM public.vehicle_bookings vb
    LEFT JOIN public.vehicle_listings vl ON vl.id = vb.vehicle_listing_id
    LEFT JOIN public.drivers dr ON dr.id = vb.assigned_driver_id
    WHERE vb.id = v_entity_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    v_status := v_vb.status;
    v_is_terminal := v_vb.status IN ('completed', 'cancelled', 'expired', 'disputed');

    IF NOT coalesce(
      v_is_service
      OR coalesce(public.is_super_admin(), false)
      OR (v_uid IS NOT NULL AND (
        coalesce(v_vb.customer_id = v_uid, false)
        OR coalesce(v_vb.driver_uid = v_uid, false)
        OR coalesce(v_vb.mediator_id = v_uid, false)
        OR coalesce(public.can_manage_vehicle_or_bus_route(NULL, v_vb.vehicle_listing_id), false)
        OR (v_vb.hub_id IS NOT NULL AND coalesce(public.is_hub_mediator_or_manager(v_vb.hub_id), false))
      ))
    , false) THEN
      RAISE EXCEPTION 'Not authorized to view this vehicle booking tracking' USING ERRCODE = '42501';
    END IF;

    v_meta := jsonb_build_object(
      'label', coalesce(v_vb.vehicle_title, 'Charter Trip'),
      'booking_code', v_vb.booking_code,
      'stage', v_vb.status,
      'origin', jsonb_build_object('label', coalesce(v_vb.pickup_location, 'Pickup'), 'lat', v_vb.stand_lat, 'lng', v_vb.stand_lng),
      'destination', jsonb_build_object('label', coalesce(v_vb.dropoff_location, 'Destination'), 'lat', NULL, 'lng', NULL),
      'waypoints', '[]'::jsonb,
      'vehicle_label', coalesce(nullif(v_vb.vehicle_reg_no, ''), v_vb.vehicle_title, 'Vehicle'),
      'vehicle_type', coalesce(v_vb.vehicle_category, 'car'),
      'operator_label', coalesce(nullif(split_part(coalesce(v_vb.driver_name, ''), ' ', 1), ''), 'Assigned Driver')
    );

  ELSIF p_entity_type = 'driver_shift' THEN
    SELECT dr.id, dr.full_name, dr.profile_id, dr.hub_id, dr.vehicle_type, dr.vehicle_reg_no, dr.is_online
    INTO v_dr
    FROM public.drivers dr
    WHERE dr.id = v_entity_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF NOT coalesce(
      v_is_service
      OR coalesce(public.is_super_admin(), false)
      OR (v_uid IS NOT NULL AND (
        coalesce(v_dr.profile_id = v_uid, false)
        OR (v_dr.hub_id IS NOT NULL AND coalesce(public.is_hub_mediator_or_manager(v_dr.hub_id), false))
      ))
    , false) THEN
      RAISE EXCEPTION 'Driver shift location is restricted to dispatch staff' USING ERRCODE = '42501';
    END IF;

    v_status := CASE WHEN v_dr.is_online THEN 'online_idle' ELSE 'offline' END;
    v_is_terminal := NOT coalesce(v_dr.is_online, false);
    v_meta := jsonb_build_object(
      'label', coalesce(v_dr.full_name, 'Driver Shift'),
      'stage', v_status,
      'origin', NULL,
      'destination', NULL,
      'waypoints', '[]'::jsonb,
      'vehicle_label', coalesce(nullif(v_dr.vehicle_reg_no, ''), initcap(replace(coalesce(v_dr.vehicle_type, 'rider'), '_', ' '))),
      'vehicle_type', coalesce(v_dr.vehicle_type, 'two_wheeler'),
      'operator_label', coalesce(split_part(v_dr.full_name, ' ', 1), 'Driver')
    );
  END IF;

  -- Never expose post-delivery/post-trip coordinates
  IF v_is_terminal THEN
    RETURN jsonb_build_object(
      'ok', true,
      'is_live', false,
      'ended', true,
      'status', v_status,
      'stale_seconds', NULL,
      'telemetry', NULL,
      'route_meta', v_meta
    );
  END IF;

  SELECT * INTO v_tel
  FROM public.live_trip_telemetry
  WHERE entity_type = p_entity_type
    AND entity_id = v_entity_id;

  v_has_tel := FOUND AND v_tel.is_live = true;
  IF v_has_tel THEN
    v_stale_seconds := GREATEST(0, floor(extract(epoch FROM (now() - v_tel.updated_at)))::integer);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'is_live', v_has_tel,
    'ended', false,
    'status', v_status,
    'stale_seconds', v_stale_seconds,
    'telemetry', CASE
      WHEN v_has_tel THEN jsonb_build_object(
        'lat', v_tel.lat,
        'lng', v_tel.lng,
        'heading', v_tel.heading,
        'speed_kmh', v_tel.speed_kmh,
        'accuracy_m', v_tel.accuracy_m,
        'active_stage', v_tel.active_stage,
        'next_stop_name', v_tel.next_stop_name,
        'eta_mins', v_tel.eta_mins,
        'distance_remaining_km', v_tel.distance_remaining_km,
        'updated_at', v_tel.updated_at
      )
      ELSE NULL
    END,
    'route_meta', v_meta
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_live_trip_tracking(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_live_trip_tracking(text, uuid, text) TO anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. SECURITY DEFINER RPC: get_hub_live_fleet_positions (Mediator/Hub Mgr/SA)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_hub_live_fleet_positions(p_hub_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
  v_is_sa boolean := public.is_super_admin();
  v_scoped_hub_id uuid := p_hub_id;
  v_mediator_hub_id uuid;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF NOT v_is_service AND v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT (v_is_service OR v_is_sa) THEN
    IF p_hub_id IS NOT NULL AND public.is_hub_manager_for(p_hub_id) THEN
      v_scoped_hub_id := p_hub_id;
    ELSE
      SELECT p.default_hub_id INTO v_mediator_hub_id
      FROM public.profiles p
      WHERE p.id = v_uid
        AND lower(coalesce(p.role, '')) = 'mediator';
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Hub dispatch access required' USING ERRCODE = '42501';
      END IF;
      IF p_hub_id IS NOT NULL AND v_mediator_hub_id IS NOT NULL AND p_hub_id <> v_mediator_hub_id THEN
        RAISE EXCEPTION 'Cross-hub dispatch access denied' USING ERRCODE = '42501';
      END IF;
      v_scoped_hub_id := coalesce(p_hub_id, v_mediator_hub_id);
    END IF;
  END IF;

  SELECT coalesce(jsonb_agg(row_json ORDER BY updated_at DESC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      t.updated_at,
      jsonb_build_object(
        'entity_type', t.entity_type,
        'entity_id', t.entity_id,
        'lat', t.lat,
        'lng', t.lng,
        'heading', t.heading,
        'speed_kmh', t.speed_kmh,
        'active_stage', t.active_stage,
        'next_stop_name', t.next_stop_name,
        'eta_mins', t.eta_mins,
        'distance_remaining_km', t.distance_remaining_km,
        'stale_seconds', GREATEST(0, floor(extract(epoch FROM (now() - t.updated_at)))::integer),
        'updated_at', t.updated_at,
        'label', CASE
          WHEN t.entity_type = 'driver_shift' THEN coalesce(dr.full_name, 'Rider')
          WHEN t.entity_type = 'pnd_delivery' THEN coalesce('Order ' || dord.order_code, 'Delivery')
          WHEN t.entity_type = 'bus_schedule' THEN coalesce(br.route_name, 'Bus Departure')
          WHEN t.entity_type = 'vehicle_booking' THEN coalesce('Charter ' || vb.booking_code, 'Charter')
          ELSE 'Unit'
        END,
        'vehicle_type', CASE
          WHEN t.entity_type = 'driver_shift' THEN coalesce(dr.vehicle_type, 'two_wheeler')
          WHEN t.entity_type = 'pnd_delivery' THEN coalesce(dord_dr.vehicle_type, 'two_wheeler')
          WHEN t.entity_type = 'bus_schedule' THEN coalesce(br.vehicle_category, 'bus')
          ELSE 'car'
        END,
        'status', CASE
          WHEN t.entity_type = 'driver_shift' THEN 'online_idle'
          WHEN t.entity_type = 'pnd_delivery' THEN dord.status
          WHEN t.entity_type = 'bus_schedule' THEN bs.status
          WHEN t.entity_type = 'vehicle_booking' THEN vb.status
          ELSE 'active'
        END
      ) AS row_json
    FROM public.live_trip_telemetry t
    LEFT JOIN public.drivers dr ON t.entity_type = 'driver_shift' AND dr.id = t.entity_id
    LEFT JOIN public.delivery_orders dord ON t.entity_type = 'pnd_delivery' AND dord.id = t.entity_id
    LEFT JOIN public.drivers dord_dr ON dord.driver_id = dord_dr.id
    LEFT JOIN public.bus_schedules bs ON t.entity_type = 'bus_schedule' AND bs.id = t.entity_id
    LEFT JOIN public.bus_routes br ON bs.route_id = br.id
    LEFT JOIN public.vehicle_bookings vb ON t.entity_type = 'vehicle_booking' AND vb.id = t.entity_id
    WHERE t.is_live = true
      AND t.updated_at > now() - interval '15 minutes'
      AND (v_scoped_hub_id IS NULL OR t.hub_id = v_scoped_hub_id)
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'hub_id', v_scoped_hub_id,
    'count', jsonb_array_length(v_items),
    'units', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_hub_live_fleet_positions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hub_live_fleet_positions(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 11. Lightweight live badge lookup for Shared Counter Boards (no coords!)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_live_status_for_schedules(p_schedule_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'schedule_id', t.entity_id,
    'is_live', t.is_live,
    'active_stage', t.active_stage,
    'next_stop_name', t.next_stop_name,
    'eta_mins', t.eta_mins,
    'stale_seconds', GREATEST(0, floor(extract(epoch FROM (now() - t.updated_at)))::integer),
    'updated_at', t.updated_at
  )), '[]'::jsonb)
  FROM public.live_trip_telemetry t
  JOIN public.bus_schedules bs ON bs.id = t.entity_id
  WHERE t.entity_type = 'bus_schedule'
    AND t.entity_id = ANY(coalesce(p_schedule_ids, '{}'::uuid[]))
    AND t.is_live = true
    AND t.updated_at > now() - interval '15 minutes'
    AND bs.status IN ('scheduled', 'boarding', 'departed')
    AND (
      coalesce(auth.jwt() ->> 'role', '') = 'service_role'
      OR public.is_super_admin()
      OR public.can_manage_vehicle_or_bus_route(bs.listing_id, bs.vehicle_listing_id)
      OR (bs.hub_id IS NOT NULL AND public.is_hub_mediator_or_manager(bs.hub_id))
      OR EXISTS (
        SELECT 1 FROM public.bus_ticket_bookings btb
        WHERE btb.schedule_id = bs.id
          AND btb.user_id = auth.uid()
          AND btb.status IN ('confirmed', 'boarded')
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_live_status_for_schedules(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_live_status_for_schedules(uuid[]) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 12. Operations Kill-Switches in platform_settings (operations_config)
-- -----------------------------------------------------------------------------
UPDATE public.platform_settings
SET value = jsonb_set(
      jsonb_set(
        COALESCE(value, '{}'::jsonb),
        '{enable_live_navigation}',
        COALESCE(value->'enable_live_navigation', 'true'::jsonb),
        true
      ),
      '{enable_live_tracking}',
      COALESCE(value->'enable_live_tracking', 'true'::jsonb),
      true
    ),
    updated_at = now()
WHERE key = 'operations_config';

COMMIT;
