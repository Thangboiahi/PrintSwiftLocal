-- =============================================================================
-- v43d: Vehicle Driver Assignment Cascade, Crew Roles, Route Default Seat Holds,
--       Staff Driver Trip Operational RPCs & Unbooked Departure Matrix Sync
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Columns & Indexes (Idempotent)
-- -----------------------------------------------------------------------------
ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS default_driver_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.vehicle_route_assignments
  ADD COLUMN IF NOT EXISTS assigned_driver_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS default_blocked_seats text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.bus_schedules
  ADD COLUMN IF NOT EXISTS driver_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_bus_schedules_driver_date_v43d
  ON public.bus_schedules (driver_user_id, travel_date)
  WHERE archived_at IS NULL;

ALTER TABLE public.staff_delegations
  ADD COLUMN IF NOT EXISTS vehicle_crew_role text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.staff_delegations'::regclass
      AND conname = 'staff_delegations_vehicle_crew_role_chk_v43d'
  ) THEN
    ALTER TABLE public.staff_delegations
      ADD CONSTRAINT staff_delegations_vehicle_crew_role_chk_v43d
      CHECK (
        vehicle_crew_role IS NULL
        OR vehicle_crew_role IN ('vehicle_driver', 'conductor', 'station_manager')
      );
  END IF;
END $$;

-- Backfill bus_schedules.driver_user_id
UPDATE public.bus_schedules bs
SET driver_user_id = COALESCE(vl.default_driver_user_id, vl.owner_id, br.owner_id)
FROM public.bus_routes br
LEFT JOIN public.vehicle_listings vl ON vl.id = br.vehicle_listing_id
WHERE bs.route_id = br.id
  AND bs.driver_user_id IS NULL
  AND COALESCE(vl.default_driver_user_id, vl.owner_id, br.owner_id) IS NOT NULL;

UPDATE public.bus_schedules bs
SET driver_user_id = COALESCE(vl.default_driver_user_id, vl.owner_id)
FROM public.vehicle_listings vl
WHERE bs.vehicle_listing_id = vl.id
  AND bs.driver_user_id IS NULL
  AND COALESCE(vl.default_driver_user_id, vl.owner_id) IS NOT NULL;

-- Backfill driver_name / driver_phone when missing from assigned profile
UPDATE public.bus_schedules bs
SET
  driver_name = COALESCE(NULLIF(btrim(bs.driver_name), ''), NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.name), '')),
  driver_phone = COALESCE(NULLIF(btrim(bs.driver_phone), ''), NULLIF(btrim(p.phone), ''))
FROM public.profiles p
WHERE p.id = bs.driver_user_id
  AND (NULLIF(btrim(bs.driver_name), '') IS NULL OR NULLIF(btrim(bs.driver_phone), '') IS NULL);

-- Backfill existing vehicle-scoped staff_delegations so they never display "Shop Cashier"
UPDATE public.staff_delegations
SET vehicle_crew_role = 'vehicle_driver'
WHERE vehicle_listing_id IS NOT NULL
  AND vehicle_crew_role IS NULL;

-- -----------------------------------------------------------------------------
-- 2. Helper: public.is_assigned_schedule_driver(p_schedule_id, p_uid)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_assigned_schedule_driver(
  p_schedule_id uuid,
  p_uid uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sched public.bus_schedules%ROWTYPE;
BEGIN
  IF p_schedule_id IS NULL OR p_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_sched FROM public.bus_schedules WHERE id = p_schedule_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_sched.driver_user_id = p_uid THEN
    RETURN true;
  END IF;

  IF v_sched.vehicle_listing_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.staff_delegations sd
    WHERE sd.staff_id = p_uid
      AND sd.vehicle_listing_id = v_sched.vehicle_listing_id
      AND sd.status = 'active'
      AND sd.vehicle_crew_role IN ('vehicle_driver', 'conductor', 'station_manager')
  ) THEN
    RETURN true;
  END IF;

  IF public.is_super_admin() THEN
    RETURN true;
  END IF;

  IF v_sched.hub_id IS NOT NULL AND public.is_hub_manager_for(v_sched.hub_id) THEN
    RETURN true;
  END IF;

  IF p_uid = auth.uid() THEN
    RETURN coalesce(
      public.can_manage_vehicle_or_bus_route(
        v_sched.listing_id,
        v_sched.vehicle_listing_id,
        v_sched.route_id
      ),
      false
    );
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.is_assigned_schedule_driver(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_assigned_schedule_driver(uuid, uuid) TO authenticated, service_role;

-- Read-only RLS policy extensions so assigned drivers can view their trips & manifest
DROP POLICY IF EXISTS "bus_schedules_assigned_driver_select_v43d" ON public.bus_schedules;
CREATE POLICY "bus_schedules_assigned_driver_select_v43d"
  ON public.bus_schedules FOR SELECT TO authenticated
  USING (public.is_assigned_schedule_driver(id, auth.uid()));

DROP POLICY IF EXISTS "bus_ticket_bookings_assigned_driver_select_v43d" ON public.bus_ticket_bookings;
CREATE POLICY "bus_ticket_bookings_assigned_driver_select_v43d"
  ON public.bus_ticket_bookings FOR SELECT TO authenticated
  USING (public.is_assigned_schedule_driver(schedule_id, auth.uid()));

-- -----------------------------------------------------------------------------
-- 3. Update Driver-Operational RPCs to authorize assigned schedule drivers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_live_trip_telemetry(
  p_entity_type text,
  p_entity_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_heading double precision DEFAULT NULL::double precision,
  p_speed_kmh double precision DEFAULT NULL::double precision,
  p_accuracy_m double precision DEFAULT NULL::double precision,
  p_active_stage text DEFAULT NULL::text,
  p_next_stop_name text DEFAULT NULL::text,
  p_eta_mins integer DEFAULT NULL::integer,
  p_distance_remaining_km numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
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

  SELECT coalesce((ps.value->>'enable_live_tracking')::boolean, true)
  INTO v_tracking_enabled
  FROM public.platform_settings ps
  WHERE ps.key = 'operations_config';

  IF NOT coalesce(v_tracking_enabled, true) AND NOT v_is_service THEN
    RETURN jsonb_build_object('ok', false, 'error', 'live_tracking_disabled');
  END IF;

  IF p_heading IS NOT NULL THEN
    v_heading := mod((p_heading::numeric + 3600)::numeric, 360)::double precision;
  END IF;
  IF p_speed_kmh IS NOT NULL AND p_speed_kmh >= 0 THEN
    v_speed := LEAST(p_speed_kmh, 250);
  END IF;
  IF p_accuracy_m IS NOT NULL AND p_accuracy_m >= 0 THEN
    v_acc := LEAST(p_accuracy_m, 10000);
  END IF;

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
           (
             v_is_service
             OR public.is_assigned_schedule_driver(bs.id, v_uid)
             OR public.can_manage_vehicle_or_bus_route(bs.listing_id, bs.vehicle_listing_id, bs.route_id)
           )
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
    entity_type, entity_id, hub_id, broadcaster_user_id,
    lat, lng, heading, speed_kmh, accuracy_m, active_stage,
    next_stop_name, eta_mins, distance_remaining_km, is_live, updated_at
  )
  VALUES (
    p_entity_type, p_entity_id, v_hub_id,
    coalesce(v_uid, (SELECT d.profile_id FROM public.drivers d WHERE d.id = p_entity_id LIMIT 1), '00000000-0000-0000-0000-000000000000'::uuid),
    p_lat, p_lng, v_heading, v_speed, v_acc, v_stage,
    nullif(btrim(coalesce(p_next_stop_name, '')), ''),
    CASE WHEN p_eta_mins IS NOT NULL AND p_eta_mins >= 0 THEN p_eta_mins ELSE NULL END,
    CASE WHEN p_distance_remaining_km IS NOT NULL AND p_distance_remaining_km >= 0 THEN round(p_distance_remaining_km, 2) ELSE NULL END,
    true, now()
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
$function$;

CREATE OR REPLACE FUNCTION public.stop_live_trip_telemetry(p_entity_type text, p_entity_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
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
    SELECT (
      public.is_assigned_schedule_driver(bs.id, v_uid)
      OR public.can_manage_vehicle_or_bus_route(bs.listing_id, bs.vehicle_listing_id, bs.route_id)
    )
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
$function$;

CREATE OR REPLACE FUNCTION public.get_schedule_custom_stops(p_schedule_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid(); v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_schedule public.bus_schedules%ROWTYPE; v_route public.bus_routes%ROWTYPE;
  v_anchor_lat double precision; v_anchor_lng double precision; v_anchor_label text;
  v_pickups jsonb := '[]'::jsonb; v_dropoffs jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_schedule FROM public.bus_schedules WHERE id = p_schedule_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedule not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_route FROM public.bus_routes WHERE id = v_schedule.route_id;
  IF v_jwt_role <> 'service_role'
     AND NOT public.is_assigned_schedule_driver(p_schedule_id, v_uid)
     AND NOT public.can_manage_vehicle_or_bus_route(COALESCE(v_schedule.listing_id, v_route.listing_id), COALESCE(v_schedule.vehicle_listing_id, v_route.vehicle_listing_id), v_route.id)
     AND NOT (COALESCE(v_schedule.hub_id, v_route.hub_id) IS NOT NULL AND public.is_hub_manager_for(COALESCE(v_schedule.hub_id, v_route.hub_id)))
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: You are not authorized to view passenger doorstep locations.' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(ts.lat, cl.lat, vl.lat, sh.center_lat), coalesce(ts.lng, cl.lng, vl.lng, sh.center_lng), coalesce(ts.name, cl.title, vl.stand_locality, v_route.origin_city)
    INTO v_anchor_lat, v_anchor_lng, v_anchor_label
  FROM public.bus_routes br
  LEFT JOIN public.vehicle_listings vl ON vl.id = COALESCE(v_schedule.vehicle_listing_id, br.vehicle_listing_id)
  LEFT JOIN public.transport_stands ts ON ts.id = coalesce(br.origin_stand_id, vl.transport_stand_id)
  LEFT JOIN public.listings cl ON cl.id = coalesce(br.origin_counter_listing_id, vl.counter_listing_id)
  LEFT JOIN public.service_hubs sh ON sh.id = coalesce(v_schedule.hub_id, br.hub_id, vl.origin_hub_id)
  WHERE br.id = v_route.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'booking_id', b.id, 'booking_code', b.booking_code, 'passenger_name', b.passenger_name,
    'passenger_phone', b.passenger_phone, 'seat_numbers', to_jsonb(b.seat_numbers), 'seat_count', b.seat_count,
    'status', b.status, 'total_fare_inr', b.total_fare_inr,
    'balance_due_inr', CASE WHEN b.booking_source = 'online' AND b.status IN ('confirmed', 'boarded') THEN 0 ELSE greatest(0, b.total_fare_inr - coalesce(b.offline_amount_paid_inr, 0)) END,
    'lat', b.custom_pickup_lat, 'lng', b.custom_pickup_lng, 'address', b.custom_pickup_address,
    'landmark', b.custom_pickup_landmark, 'fee_inr', b.custom_pickup_fee_inr, 'stop_status', b.pickup_status
  ) ORDER BY b.created_at), '[]'::jsonb) INTO v_pickups
  FROM public.bus_ticket_bookings b
  WHERE b.schedule_id = p_schedule_id AND b.status IN ('confirmed', 'boarded') AND b.pickup_mode = 'custom_home' AND b.custom_pickup_lat IS NOT NULL AND b.custom_pickup_lng IS NOT NULL;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'booking_id', b.id, 'booking_code', b.booking_code, 'passenger_name', b.passenger_name,
    'passenger_phone', b.passenger_phone, 'seat_numbers', to_jsonb(b.seat_numbers), 'seat_count', b.seat_count,
    'status', b.status, 'total_fare_inr', b.total_fare_inr,
    'balance_due_inr', CASE WHEN b.booking_source = 'online' AND b.status IN ('confirmed', 'boarded') THEN 0 ELSE greatest(0, b.total_fare_inr - coalesce(b.offline_amount_paid_inr, 0)) END,
    'lat', b.custom_dropoff_lat, 'lng', b.custom_dropoff_lng, 'address', b.custom_dropoff_address,
    'landmark', b.custom_dropoff_landmark, 'fee_inr', b.custom_dropoff_fee_inr, 'stop_status', b.dropoff_status
  ) ORDER BY b.created_at), '[]'::jsonb) INTO v_dropoffs
  FROM public.bus_ticket_bookings b
  WHERE b.schedule_id = p_schedule_id AND b.status IN ('confirmed', 'boarded') AND b.dropoff_mode = 'custom_home' AND b.custom_dropoff_lat IS NOT NULL AND b.custom_dropoff_lng IS NOT NULL;
  RETURN jsonb_build_object(
    'ok', true, 'schedule_id', p_schedule_id, 'route_name', v_route.route_name,
    'origin_city', v_route.origin_city, 'destination_city', v_route.destination_city,
    'travel_date', v_schedule.travel_date, 'departure_time', v_schedule.departure_time,
    'anchor', jsonb_build_object('lat', v_anchor_lat, 'lng', v_anchor_lng, 'label', v_anchor_label),
    'pickup_count', jsonb_array_length(v_pickups), 'dropoff_count', jsonb_array_length(v_dropoffs),
    'pickups', v_pickups, 'dropoffs', v_dropoffs
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_bus_ticket_stop_status(p_booking_id uuid, p_leg text, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid(); v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_booking public.bus_ticket_bookings%ROWTYPE;
  v_leg text := lower(trim(coalesce(p_leg, ''))); v_status text := lower(trim(coalesce(p_status, '')));
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_booking FROM public.bus_ticket_bookings WHERE id = p_booking_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_jwt_role <> 'service_role'
     AND NOT public.is_assigned_schedule_driver(v_booking.schedule_id, v_uid)
     AND NOT public.can_manage_vehicle_or_bus_route(v_booking.listing_id, v_booking.vehicle_listing_id, v_booking.route_id)
     AND NOT (v_booking.hub_id IS NOT NULL AND public.is_hub_manager_for(v_booking.hub_id))
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: You are not authorized to update this passenger stop status.' USING ERRCODE = '42501';
  END IF;
  IF v_leg = 'pickup' THEN
    IF v_status NOT IN ('pending', 'en_route', 'picked_up', 'skipped') THEN RAISE EXCEPTION 'Invalid pickup status: %', v_status USING ERRCODE = '22023'; END IF;
    UPDATE public.bus_ticket_bookings SET pickup_status = v_status, updated_at = now() WHERE id = p_booking_id RETURNING * INTO v_booking;
  ELSIF v_leg = 'dropoff' THEN
    IF v_status NOT IN ('pending', 'dropped_off') THEN RAISE EXCEPTION 'Invalid dropoff status: %', v_status USING ERRCODE = '22023'; END IF;
    UPDATE public.bus_ticket_bookings SET dropoff_status = v_status, updated_at = now() WHERE id = p_booking_id RETURNING * INTO v_booking;
  ELSE
    RAISE EXCEPTION 'Invalid leg: %. Expected pickup or dropoff.', v_leg USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('ok', true, 'booking_id', v_booking.id, 'leg', v_leg, 'pickup_status', v_booking.pickup_status, 'dropoff_status', v_booking.dropoff_status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.verify_bus_boarding_otp(p_booking_id uuid, p_otp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_booking public.bus_ticket_bookings%ROWTYPE;
  v_secret public.bus_ticket_boarding_secrets%ROWTYPE;
  v_otp text := trim(coalesce(p_otp, ''));
  v_otp_hash text;
  v_attempts integer;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_booking FROM public.bus_ticket_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus ticket booking not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.is_assigned_schedule_driver(v_booking.schedule_id, v_caller_uid)
     AND NOT public.can_manage_vehicle_or_bus_route(v_booking.listing_id, v_booking.vehicle_listing_id, v_booking.route_id) THEN
    RAISE EXCEPTION 'Forbidden: You cannot verify boarding for this bus or vehicle route.' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status = 'pending_payment' THEN
    RAISE EXCEPTION 'Payment not yet confirmed for this ticket — it cannot board until the payment is approved.' USING ERRCODE = 'P0001';
  END IF;
  IF v_booking.status = 'boarded' THEN
    RAISE EXCEPTION 'Ticket % has already been boarded.', v_booking.booking_code USING ERRCODE = 'P0001';
  END IF;
  IF v_booking.status <> 'confirmed' THEN
    RAISE EXCEPTION 'Ticket cannot be boarded in current status (%).', v_booking.status USING ERRCODE = 'P0001';
  END IF;
  IF v_otp = '' THEN
    RAISE EXCEPTION 'Please enter the 4-digit boarding OTP.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_secret FROM public.bus_ticket_boarding_secrets WHERE booking_id = v_booking.id FOR UPDATE;
  IF FOUND THEN
    IF v_secret.locked_until IS NOT NULL AND v_secret.locked_until > now() THEN
      RAISE EXCEPTION 'Too many failed boarding OTP attempts. Please try again after %.', to_char(v_secret.locked_until, 'HH24:MI') USING ERRCODE = '42501';
    END IF;
    v_otp_hash := encode(digest(convert_to(v_otp, 'UTF8'), 'sha256'), 'hex');
    IF v_otp_hash <> v_secret.otp_hash THEN
      v_attempts := COALESCE(v_secret.failed_attempts, 0) + 1;
      UPDATE public.bus_ticket_boarding_secrets
      SET failed_attempts = v_attempts,
          locked_until = CASE WHEN v_attempts >= 5 THEN now() + interval '15 minutes' ELSE NULL END,
          updated_at = now()
      WHERE booking_id = v_booking.id;
      IF v_attempts >= 5 THEN
        RAISE EXCEPTION 'Invalid 4-digit boarding OTP. Maximum attempts reached; verification locked for 15 minutes.' USING ERRCODE = '42501';
      END IF;
      RAISE EXCEPTION 'Invalid 4-digit boarding OTP (% of 5 attempts used).', v_attempts USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.bus_ticket_boarding_secrets
    SET failed_attempts = 0, locked_until = NULL, updated_at = now()
    WHERE booking_id = v_booking.id;
  ELSE
    IF v_otp <> trim(coalesce(v_booking.boarding_otp, '')) OR trim(coalesce(v_booking.boarding_otp, '')) = '' THEN
      RAISE EXCEPTION 'Invalid 4-digit boarding OTP.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.bus_ticket_bookings
  SET status = 'boarded', boarded_at = now(), updated_at = now()
  WHERE id = v_booking.id
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking) - 'boarding_otp');
END;
$function$;

-- -----------------------------------------------------------------------------
-- 4. New RPC: public.update_bus_schedule_driver_status
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_bus_schedule_driver_status(
  p_schedule_id uuid,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_sched public.bus_schedules%ROWTYPE;
  v_next text := lower(btrim(coalesce(p_status, '')));
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_next NOT IN ('scheduled', 'boarding', 'departed', 'completed') THEN
    RAISE EXCEPTION 'Invalid trip status: %', v_next USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sched FROM public.bus_schedules WHERE id = p_schedule_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Schedule not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role' AND NOT public.is_assigned_schedule_driver(p_schedule_id, v_uid) THEN
    RAISE EXCEPTION 'Forbidden: Only the assigned driver or operator can update trip status.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.bus_schedules
  SET status = v_next, updated_at = now()
  WHERE id = p_schedule_id
  RETURNING * INTO v_sched;

  IF v_next = 'completed' THEN
    UPDATE public.live_trip_telemetry
    SET is_live = false, updated_at = now()
    WHERE entity_type = 'bus_schedule' AND entity_id = p_schedule_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'schedule_id', v_sched.id, 'status', v_sched.status);
END;
$$;

REVOKE ALL ON FUNCTION public.update_bus_schedule_driver_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_bus_schedule_driver_status(uuid, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. New RPC: public.assign_bus_schedule_driver (Owner / Hub Mgr / Superadmin)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_bus_schedule_driver(
  p_schedule_id uuid,
  p_driver_user_id uuid,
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
  v_sched public.bus_schedules%ROWTYPE;
  v_veh public.vehicle_listings%ROWTYPE;
  v_is_owner_or_admin boolean := false;
  v_is_valid_driver boolean := false;
  v_dname text;
  v_dphone text;
  v_scope text := lower(btrim(coalesce(p_scope, 'single')));
  v_updated integer := 0;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;
  IF v_scope NOT IN ('single', 'future_series') THEN
    RAISE EXCEPTION 'Invalid scope: %', v_scope USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sched FROM public.bus_schedules WHERE id = p_schedule_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Schedule not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_sched.vehicle_listing_id IS NOT NULL THEN
    SELECT * INTO v_veh FROM public.vehicle_listings WHERE id = v_sched.vehicle_listing_id;
  END IF;

  IF v_jwt_role = 'service_role'
     OR public.is_super_admin()
     OR (v_veh.id IS NOT NULL AND v_veh.owner_id = v_uid)
     OR (v_sched.hub_id IS NOT NULL AND public.is_hub_manager_for(v_sched.hub_id)) THEN
    v_is_owner_or_admin := true;
  END IF;

  IF NOT v_is_owner_or_admin THEN
    RAISE EXCEPTION 'Forbidden: Only the vehicle owner or hub manager can assign trip drivers.' USING ERRCODE = '42501';
  END IF;

  IF p_driver_user_id IS NOT NULL THEN
    IF (v_veh.id IS NOT NULL AND p_driver_user_id = v_veh.owner_id)
       OR EXISTS (
         SELECT 1 FROM public.staff_delegations sd
         WHERE sd.staff_id = p_driver_user_id
           AND sd.status = 'active'
           AND (
             (v_veh.id IS NOT NULL AND sd.vehicle_listing_id = v_veh.id)
             OR (v_veh.id IS NOT NULL AND sd.owner_id = v_veh.owner_id)
           )
       ) THEN
      v_is_valid_driver := true;
    END IF;
    IF NOT v_is_valid_driver THEN
      RAISE EXCEPTION 'Selected user is not the vehicle owner or an active delegated crew member.' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.name), ''), p.email), NULLIF(btrim(p.phone), '')
    INTO v_dname, v_dphone
    FROM public.profiles p
    WHERE p.id = p_driver_user_id;
  END IF;

  IF v_scope = 'future_series' AND v_sched.schedule_group_id IS NOT NULL THEN
    UPDATE public.bus_schedules
    SET driver_user_id = p_driver_user_id,
        driver_name = v_dname,
        driver_phone = v_dphone,
        updated_at = now()
    WHERE schedule_group_id = v_sched.schedule_group_id
      AND route_id = v_sched.route_id
      AND archived_at IS NULL
      AND travel_date >= v_sched.travel_date
      AND status NOT IN ('completed', 'cancelled');
    GET DIAGNOSTICS v_updated = ROW_COUNT;
  ELSE
    UPDATE public.bus_schedules
    SET driver_user_id = p_driver_user_id,
        driver_name = v_dname,
        driver_phone = v_dphone,
        updated_at = now()
    WHERE id = p_schedule_id;
    v_updated := 1;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'schedule_id', p_schedule_id,
    'driver_user_id', p_driver_user_id,
    'driver_name', v_dname,
    'driver_phone', v_dphone,
    'updated_count', v_updated
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_bus_schedule_driver(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_bus_schedule_driver(uuid, uuid, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. New RPC: public.update_vehicle_crew_role (Owner-only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_vehicle_crew_role(
  p_delegation_id uuid,
  p_crew_role text,
  p_set_as_default_driver boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_del public.staff_delegations%ROWTYPE;
  v_veh public.vehicle_listings%ROWTYPE;
  v_role text := lower(btrim(coalesce(p_crew_role, '')));
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('vehicle_driver', 'conductor', 'station_manager') THEN
    RAISE EXCEPTION 'Invalid crew role: %', v_role USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_del FROM public.staff_delegations WHERE id = p_delegation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff delegation not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_del.vehicle_listing_id IS NOT NULL THEN
    SELECT * INTO v_veh FROM public.vehicle_listings WHERE id = v_del.vehicle_listing_id;
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.is_super_admin()
     AND v_del.owner_id <> v_uid
     AND NOT (v_veh.id IS NOT NULL AND v_veh.owner_id = v_uid) THEN
    RAISE EXCEPTION 'Forbidden: Only the vehicle owner can manage crew roles.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.staff_delegations
  SET vehicle_crew_role = v_role, updated_at = now()
  WHERE id = p_delegation_id
  RETURNING * INTO v_del;

  IF coalesce(p_set_as_default_driver, false) AND v_del.vehicle_listing_id IS NOT NULL THEN
    UPDATE public.vehicle_listings
    SET default_driver_user_id = v_del.staff_id, updated_at = now()
    WHERE id = v_del.vehicle_listing_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'delegation_id', v_del.id,
    'vehicle_crew_role', v_del.vehicle_crew_role,
    'set_as_default_driver', coalesce(p_set_as_default_driver, false)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_vehicle_crew_role(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_vehicle_crew_role(uuid, text, boolean) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. New RPC: public.sync_unbooked_schedules_to_vehicle_matrix
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_unbooked_schedules_to_vehicle_matrix(
  p_vehicle_listing_id uuid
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
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_rec record;
  v_route public.bus_routes%ROWTYPE;
  v_assign public.vehicle_route_assignments%ROWTYPE;
  v_has_active_bookings boolean;
  v_merged_matrix jsonb;
  v_seat_cnt integer;
  v_updated integer := 0;
  v_skipped integer := 0;
BEGIN
  IF v_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_veh FROM public.vehicle_listings WHERE id = p_vehicle_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.is_super_admin()
     AND v_veh.owner_id <> v_uid
     AND NOT (v_veh.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(v_veh.origin_hub_id)) THEN
    RAISE EXCEPTION 'Forbidden: Only the vehicle owner can sync departure seat matrices.' USING ERRCODE = '42501';
  END IF;

  FOR v_rec IN
    SELECT * FROM public.bus_schedules bs
    WHERE bs.vehicle_listing_id = p_vehicle_listing_id
      AND bs.archived_at IS NULL
      AND bs.status IN ('scheduled', 'boarding')
      AND bs.travel_date >= v_today_ist
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.bus_ticket_bookings b
      WHERE b.schedule_id = v_rec.id
        AND b.status IN ('pending_payment', 'confirmed', 'boarded')
    ) INTO v_has_active_bookings;

    IF v_has_active_bookings THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    SELECT * INTO v_route FROM public.bus_routes WHERE id = v_rec.route_id;
    SELECT * INTO v_assign FROM public.vehicle_route_assignments
    WHERE vehicle_listing_id = p_vehicle_listing_id
      AND route_id = v_rec.route_id
      AND is_active = true;

    v_merged_matrix := public._v43a_merge_vehicle_route_matrix(
      v_veh.seat_matrix_json,
      v_route.seat_matrix_json,
      coalesce(v_assign.fare_override_inr, v_route.base_fare_inr, v_rec.fare_inr, 0),
      coalesce(v_route.tier_fares_json, '{}'::jsonb),
      coalesce(v_assign.tier_fares_override_json, '{}'::jsonb),
      coalesce(v_assign.seat_price_overrides_json, '{}'::jsonb),
      coalesce(v_rec.fare_adjustment_mode, 'route_default'),
      coalesce(v_rec.fare_adjustment_value, 0)
    );

    IF jsonb_array_length(coalesce(v_merged_matrix, '[]'::jsonb)) > 0 THEN
      SELECT greatest(1, count(*)::integer) INTO v_seat_cnt
      FROM jsonb_array_elements(v_merged_matrix) el
      WHERE el->>'cell_type' = 'seat';
    ELSE
      v_seat_cnt := greatest(1, coalesce(v_veh.total_seats, v_rec.total_seats, 4));
    END IF;

    IF v_rec.total_seats IS DISTINCT FROM v_seat_cnt
       OR v_rec.seat_matrix_snapshot IS DISTINCT FROM v_merged_matrix
       OR (v_assign.id IS NOT NULL AND v_rec.blocked_seats IS DISTINCT FROM coalesce(v_assign.default_blocked_seats, '{}'::text[])) THEN
      UPDATE public.bus_schedules
      SET total_seats = v_seat_cnt,
          seat_matrix_snapshot = v_merged_matrix,
          blocked_seats = CASE WHEN v_assign.id IS NOT NULL THEN coalesce(v_assign.default_blocked_seats, '{}'::text[]) ELSE blocked_seats END,
          updated_at = now()
      WHERE id = v_rec.id;
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'updated_count', v_updated,
    'skipped_with_bookings_count', v_skipped
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_unbooked_schedules_to_vehicle_matrix(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_unbooked_schedules_to_vehicle_matrix(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Upgrade generate_recurring_bus_schedules (21-arg with p_driver_user_id)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean,
  time without time zone, text[], date[], integer, text, numeric, integer,
  text, text, text, boolean, boolean, uuid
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
  p_vehicle_listing_id uuid DEFAULT NULL::uuid,
  p_driver_user_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
  v_out_driver_uid uuid; v_ret_driver_uid uuid;
  v_clean_driver text := NULLIF(btrim(coalesce(p_driver_name, '')), '');
  v_clean_phone text := NULLIF(btrim(coalesce(p_driver_phone, '')), '');
  v_out_dname text; v_out_dphone text;
  v_ret_dname text; v_ret_dphone text;
  v_out_blocked text[] := '{}'::text[];
  v_ret_blocked text[] := '{}'::text[];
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
    IF FOUND THEN v_has_veh := true; END IF;
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_route.listing_id, v_target_veh_id, v_route.id) THEN
    RAISE EXCEPTION 'Forbidden: You do not have permission to schedule departures for this route.' USING ERRCODE = '42501';
  END IF;

  v_clean_reg := COALESCE(
    NULLIF(btrim(coalesce(p_vehicle_reg_no, '')), ''),
    CASE WHEN v_has_veh THEN NULLIF(btrim(coalesce(v_veh.vehicle_reg_no, '')), '') ELSE NULL END
  );

  IF v_has_veh THEN
    SELECT * INTO v_assign FROM public.vehicle_route_assignments
    WHERE vehicle_listing_id = v_veh.id AND route_id = v_route.id AND is_active = true;
  END IF;

  v_out_blocked := coalesce(v_assign.default_blocked_seats, '{}'::text[]);
  v_out_driver_uid := COALESCE(
    p_driver_user_id,
    v_assign.assigned_driver_user_id,
    CASE WHEN v_has_veh THEN v_veh.default_driver_user_id ELSE NULL END,
    CASE WHEN v_has_veh THEN v_veh.owner_id ELSE NULL END,
    v_route.owner_id
  );
  v_out_dname := v_clean_driver;
  v_out_dphone := v_clean_phone;
  IF v_out_driver_uid IS NOT NULL AND (v_out_dname IS NULL OR v_out_dphone IS NULL) THEN
    SELECT COALESCE(v_out_dname, NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.name), '')),
           COALESCE(v_out_dphone, NULLIF(btrim(p.phone), ''))
    INTO v_out_dname, v_out_dphone
    FROM public.profiles p WHERE p.id = v_out_driver_uid;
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
  v_out_base_fare := coalesce(p_fare_inr, v_assign.fare_override_inr, v_route.base_fare_inr, 0);
  IF v_fare_mode <> 'route_default' THEN
    v_out_base_fare := public._v42i_adjust_fare(v_out_base_fare, v_fare_mode, v_fare_val);
  ELSE
    v_out_base_fare := greatest(0::numeric, round(v_out_base_fare, 2));
  END IF;

  v_out_matrix := public._v43a_merge_vehicle_route_matrix(
    CASE WHEN v_has_veh THEN v_veh.seat_matrix_json ELSE NULL END,
    v_route.seat_matrix_json,
    coalesce(p_fare_inr, v_assign.fare_override_inr, v_route.base_fare_inr, 0),
    v_route.tier_fares_json, v_assign.tier_fares_override_json, v_assign.seat_price_overrides_json,
    v_fare_mode, v_fare_val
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
      v_ret_blocked := coalesce(v_ret_assign.default_blocked_seats, '{}'::text[]);
      v_ret_driver_uid := COALESCE(
        p_driver_user_id,
        v_ret_assign.assigned_driver_user_id,
        v_out_driver_uid
      );
      v_ret_dname := v_clean_driver;
      v_ret_dphone := v_clean_phone;
      IF v_ret_driver_uid IS NOT NULL AND (v_ret_dname IS NULL OR v_ret_dphone IS NULL) THEN
        SELECT COALESCE(v_ret_dname, NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.name), '')),
               COALESCE(v_ret_dphone, NULLIF(btrim(p.phone), ''))
        INTO v_ret_dname, v_ret_dphone
        FROM public.profiles p WHERE p.id = v_ret_driver_uid;
      END IF;

      v_ret_pickup_en := coalesce(p_custom_pickup_enabled, v_ret_route.custom_pickup_enabled, false);
      v_ret_dropoff_en := coalesce(p_custom_dropoff_enabled, v_ret_route.custom_dropoff_enabled, false);
      v_ret_dur := greatest(15, coalesce(v_ret_assign.duration_override_mins, v_ret_route.estimated_duration_mins, v_out_dur));
      v_ret_base_fare := coalesce(p_fare_inr, v_ret_assign.fare_override_inr, v_ret_route.base_fare_inr, v_out_base_fare);
      IF v_fare_mode <> 'route_default' THEN
        v_ret_base_fare := public._v42i_adjust_fare(v_ret_base_fare, v_fare_mode, v_fare_val);
      ELSE
        v_ret_base_fare := greatest(0::numeric, round(v_ret_base_fare, 2));
      END IF;
      v_ret_matrix := public._v43a_merge_vehicle_route_matrix(
        CASE WHEN v_has_veh THEN v_veh.seat_matrix_json ELSE NULL END,
        v_ret_route.seat_matrix_json,
        coalesce(p_fare_inr, v_ret_assign.fare_override_inr, v_ret_route.base_fare_inr, 0),
        v_ret_route.tier_fares_json, v_ret_assign.tier_fares_override_json, v_ret_assign.seat_price_overrides_json,
        v_fare_mode, v_fare_val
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
          WHERE bs.route_id = v_route.id AND bs.travel_date = v_d AND bs.departure_time = v_t
            AND (v_target_veh_id IS NULL OR bs.vehicle_listing_id = v_target_veh_id)
        ) THEN
          v_skipped_existing := v_skipped_existing + 1;
        ELSE
          v_arr_ts := (v_d + v_t) + make_interval(mins => greatest(0, v_out_dur + v_buf));
          v_out_stops := public._v42i_build_stops_snapshot(v_route, v_d, v_t, v_buf, v_fare_mode, v_fare_val);
          INSERT INTO public.bus_schedules (
            route_id, listing_id, vehicle_listing_id, hub_id, travel_date, departure_time, arrival_time,
            fare_inr, total_seats, seat_pricing_mode, seat_matrix_snapshot, blocked_seats,
            vehicle_reg_no, driver_user_id, driver_name, driver_phone, schedule_group_id, recurrence_rule, delay_buffer_mins,
            fare_adjustment_mode, fare_adjustment_value, stops_snapshot,
            custom_pickup_enabled, custom_pickup_fee_inr, custom_pickup_fee_mode,
            custom_dropoff_enabled, custom_dropoff_fee_inr, custom_dropoff_fee_mode,
            route_polyline_snapshot, status
          ) VALUES (
            v_route.id, v_route.listing_id, v_target_veh_id, v_route.hub_id, v_d, v_t, v_arr_ts::time,
            v_out_base_fare, v_out_seats, coalesce(v_route.seat_pricing_mode, 'per_seat'), v_out_matrix, v_out_blocked,
            v_clean_reg, v_out_driver_uid, v_out_dname, v_out_dphone, v_group_id, v_rec_rule, v_buf,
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
          WHERE bs.route_id = v_ret_route.id AND bs.travel_date = v_ret_d AND bs.departure_time = v_ret_t
            AND (v_target_veh_id IS NULL OR bs.vehicle_listing_id = v_target_veh_id)
        ) THEN
          v_ret_skipped_existing := v_ret_skipped_existing + 1;
        ELSE
          v_ret_arr_ts := (v_ret_d + v_ret_t) + make_interval(mins => greatest(0, v_ret_dur + v_buf));
          v_ret_stops := public._v42i_build_stops_snapshot(v_ret_route, v_ret_d, v_ret_t, v_buf, v_fare_mode, v_fare_val);
          INSERT INTO public.bus_schedules (
            route_id, listing_id, vehicle_listing_id, hub_id, travel_date, departure_time, arrival_time,
            fare_inr, total_seats, seat_pricing_mode, seat_matrix_snapshot, blocked_seats,
            vehicle_reg_no, driver_user_id, driver_name, driver_phone, schedule_group_id, recurrence_rule, delay_buffer_mins,
            fare_adjustment_mode, fare_adjustment_value, stops_snapshot,
            custom_pickup_enabled, custom_pickup_fee_inr, custom_pickup_fee_mode,
            custom_dropoff_enabled, custom_dropoff_fee_inr, custom_dropoff_fee_mode,
            route_polyline_snapshot, status
          ) VALUES (
            v_ret_route.id, v_ret_route.listing_id, v_target_veh_id, v_ret_route.hub_id, v_ret_d, v_ret_t, v_ret_arr_ts::time,
            v_ret_base_fare, v_ret_seats, coalesce(v_ret_route.seat_pricing_mode, 'per_seat'), v_ret_matrix, v_ret_blocked,
            v_clean_reg, v_ret_driver_uid, v_ret_dname, v_ret_dphone, v_group_id, v_rec_rule, v_buf,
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
  text, text, text, boolean, boolean, uuid, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_recurring_bus_schedules(
  uuid, date, date, integer[], time without time zone, numeric, boolean,
  time without time zone, text[], date[], integer, text, numeric, integer,
  text, text, text, boolean, boolean, uuid, uuid
) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. Harden public.bus_routes mutations to owner / hub manager / admins only
-- (Prevents delegated vehicle_driver / conductor crew from editing fares/routes)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS bus_routes_operator_manage_v33a ON public.bus_routes;
CREATE POLICY bus_routes_operator_manage_v43d ON public.bus_routes
  FOR ALL
  USING (
    public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, id)
    AND (
      coalesce(auth.jwt() ->> 'role', '') = 'service_role'
      OR public.is_super_admin()
      OR public.is_pnd_admin(auth.uid())
      OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
      OR owner_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = bus_routes.vehicle_listing_id AND vl.owner_id = auth.uid()
      )
      OR (
        listing_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.listings l
          WHERE l.id = bus_routes.listing_id AND l.owner_id = auth.uid()
        )
      )
    )
  )
  WITH CHECK (
    public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, id)
    AND (
      coalesce(auth.jwt() ->> 'role', '') = 'service_role'
      OR public.is_super_admin()
      OR public.is_pnd_admin(auth.uid())
      OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
      OR owner_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = bus_routes.vehicle_listing_id AND vl.owner_id = auth.uid()
      )
      OR (
        listing_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.listings l
          WHERE l.id = bus_routes.listing_id AND l.owner_id = auth.uid()
        )
      )
    )
  );

COMMIT;
