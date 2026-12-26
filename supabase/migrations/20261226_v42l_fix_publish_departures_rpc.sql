-- Sprint v42l: Fix "Failed to publish departures." root cause
-- Root cause: v42j added a 3-arg overload public.can_manage_vehicle_or_bus_route(uuid, uuid, uuid DEFAULT NULL)
-- without dropping the legacy 2-arg overload public.can_manage_vehicle_or_bus_route(uuid, uuid).
-- Any 2-arg call (including inside generate_recurring_bus_schedules, manage_schedule_series,
-- create_bus_ticket_booking, verify_bus_boarding_otp, and live telemetry RPCs) failed with:
--   ERROR 42725: function public.can_manage_vehicle_or_bus_route(uuid, uuid) is not unique
--
-- This migration atomically re-points the 6 dependent RLS policies to the canonical 3-arg
-- overload (passing route id where available so return-leg origin counters work in RLS too)
-- and drops the stale 2-arg overload cleanly.

BEGIN;

-- 1. Temporarily drop the 6 RLS policies that reference the legacy 2-arg overload OID
DROP POLICY IF EXISTS bus_routes_operator_manage_v33a ON public.bus_routes;
DROP POLICY IF EXISTS bus_routes_public_select_v33a ON public.bus_routes;
DROP POLICY IF EXISTS bus_schedules_operator_manage_v33a ON public.bus_schedules;
DROP POLICY IF EXISTS bus_schedules_public_select_v33a ON public.bus_schedules;
DROP POLICY IF EXISTS bus_ticket_bookings_operator_manage_v33a ON public.bus_ticket_bookings;
DROP POLICY IF EXISTS bus_ticket_bookings_passenger_select_v33a ON public.bus_ticket_bookings;

-- 2. Drop the stale 2-arg overload so every 2-arg or 3-arg call resolves unambiguously
DROP FUNCTION IF EXISTS public.can_manage_vehicle_or_bus_route(uuid, uuid);

-- 3. Ensure canonical 3-arg function has proper EXECUTE grants for RLS evaluation
GRANT EXECUTE ON FUNCTION public.can_manage_vehicle_or_bus_route(uuid, uuid, uuid)
  TO anon, authenticated, service_role;

-- 4. Recreate the 6 RLS policies using the canonical 3-arg function (route-aware)
CREATE POLICY bus_routes_operator_manage_v33a
  ON public.bus_routes
  FOR ALL
  TO authenticated
  USING (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, id))
  WITH CHECK (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, id));

CREATE POLICY bus_routes_public_select_v33a
  ON public.bus_routes
  FOR SELECT
  USING ((is_active = true) OR public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, id));

CREATE POLICY bus_schedules_operator_manage_v33a
  ON public.bus_schedules
  FOR ALL
  TO authenticated
  USING (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, route_id))
  WITH CHECK (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, route_id));

CREATE POLICY bus_schedules_public_select_v33a
  ON public.bus_schedules
  FOR SELECT
  USING ((status <> 'cancelled'::text) OR public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, route_id));

CREATE POLICY bus_ticket_bookings_operator_manage_v33a
  ON public.bus_ticket_bookings
  FOR ALL
  TO authenticated
  USING (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, route_id))
  WITH CHECK (public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, route_id));

CREATE POLICY bus_ticket_bookings_passenger_select_v33a
  ON public.bus_ticket_bookings
  FOR SELECT
  TO authenticated
  USING (
    (user_id = auth.uid())
    OR public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id, route_id)
    OR public.is_pnd_mediator(auth.uid())
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
