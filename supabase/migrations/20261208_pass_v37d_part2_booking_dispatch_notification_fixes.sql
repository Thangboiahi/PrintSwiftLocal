-- Pass v37d-part2: booking & dispatch notification fixes (idempotent)
--  1. trg_fn_v22a_orders_and_bookings read NEW.status, but resource_bookings only has
--     booking_status, so customers never received turf/venue status notifications.
--  2. trg_fn_v22a_logistics_and_escrow sent "Trip Assigned" to delivery_orders.driver_id
--     (drivers.id) instead of drivers.profile_id, so _dispatch_notification_v22a dropped it.
--  3. bus_ticket_bookings had no notification trigger: operators were never told about new
--     tickets and passengers never got status updates / activity-log rows.
-- Only functions created by our own migrations are replaced; no extension functions touched.

BEGIN;

CREATE OR REPLACE FUNCTION public.trg_fn_v22a_orders_and_bookings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_id text := v_new ->> 'id';
  v_customer_id uuid := COALESCE(
    NULLIF(v_new ->> 'customer_id', ''),
    CASE WHEN TG_TABLE_NAME = 'bus_ticket_bookings' THEN NULLIF(v_new ->> 'user_id', '') END
  )::uuid;
  v_listing_id uuid := NULLIF(v_new ->> 'listing_id', '')::uuid;
  -- v37d-part2: resource_bookings has booking_status (no status column)
  v_status text := COALESCE(v_new ->> 'status', v_new ->> 'booking_status', '');
  v_old_status text := COALESCE(v_old ->> 'status', v_old ->> 'booking_status', '');
  v_code text := COALESCE(
    NULLIF(v_new ->> 'order_code', ''),
    NULLIF(v_new ->> 'booking_code', ''),
    left(v_id, 8)
  );
  v_listing_title text := 'Local Business';
  v_label text;
  v_customer_url text;
  v_priority text := 'normal';
BEGIN
  IF v_listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'Local Business')
      INTO v_listing_title
      FROM public.listings l
     WHERE l.id = v_listing_id;
  END IF;

  IF TG_TABLE_NAME = 'shop_orders' THEN
    v_label := 'Shop Order';
    v_customer_url := '/activity?tab=commerce';
  ELSIF TG_TABLE_NAME = 'restaurant_orders' THEN
    v_label := 'Food Order';
    v_customer_url := '/activity?tab=commerce';
  ELSIF TG_TABLE_NAME = 'resource_bookings' THEN
    v_label := 'Venue / Stay Booking';
    v_customer_url := '/activity?tab=vehicles';
  ELSIF TG_TABLE_NAME = 'bus_ticket_bookings' THEN
    v_label := 'Bus Ticket';
    v_customer_url := '/bookings?tab=my_tickets';
  ELSE
    v_label := 'Print Order';
    v_customer_url := '/activity?tab=print';
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM public._notify_listing_operators_v22a(
      p_listing_id => v_listing_id,
      p_title      => 'New ' || v_label || ' (' || v_code || ')',
      p_message    => 'New ' || lower(v_label) || ' received for ' || v_listing_title || '. Review and update status in your workspace.',
      p_category   => 'orders_bookings',
      p_priority   => 'high',
      p_owner_url  => '/workspace?hat=owner',
      p_staff_url  => '/workspace?hat=staff',
      p_metadata   => jsonb_build_object(
        'table', TG_TABLE_NAME,
        'entity_id', v_id,
        'code', v_code,
        'status', v_status
      )
    );

    IF v_customer_id IS NOT NULL THEN
      PERFORM public._log_user_activity_v22a(
        p_user_id      => v_customer_id,
        p_action_type  => TG_TABLE_NAME || '_created',
        p_entity_id    => v_id,
        p_entity_title => v_label || ' ' || v_code || ' · ' || v_listing_title,
        p_metadata     => jsonb_build_object(
          'workspace', 'personal',
          'table', TG_TABLE_NAME,
          'code', v_code,
          'status', v_status,
          'action_url', v_customer_url
        )
      );
    END IF;

  ELSIF TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status THEN
    IF v_status IN ('ready_for_pickup', 'ready', 'confirmed', 'checked_in', 'boarded', 'quoted', 'awaiting_customer_approval') THEN
      v_priority := 'high';
    END IF;

    IF v_customer_id IS NOT NULL THEN
      PERFORM public._dispatch_notification_v22a(
        p_user_id         => v_customer_id,
        p_title           => v_label || ' ' || initcap(replace(v_status, '_', ' ')) || ' (' || v_code || ')',
        p_message         => v_listing_title || ' updated your ' || lower(v_label) || ' (' || v_code || ') to "' || replace(v_status, '_', ' ') || '".',
        p_category        => 'orders_bookings',
        p_priority        => v_priority,
        p_role_scope      => 'visitor',
        p_action_url      => v_customer_url,
        p_metadata        => jsonb_build_object(
          'table', TG_TABLE_NAME,
          'entity_id', v_id,
          'code', v_code,
          'status', v_status
        ),
        p_link_listing_id => v_listing_id
      );

      PERFORM public._log_user_activity_v22a(
        p_user_id      => v_customer_id,
        p_action_type  => TG_TABLE_NAME || '_' || v_status,
        p_entity_id    => v_id,
        p_entity_title => v_label || ' ' || v_code || ' · ' || initcap(replace(v_status, '_', ' ')),
        p_metadata     => jsonb_build_object(
          'workspace', 'personal',
          'table', TG_TABLE_NAME,
          'code', v_code,
          'status', v_status,
          'action_url', v_customer_url
        )
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


CREATE OR REPLACE FUNCTION public.trg_fn_v22a_logistics_and_escrow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_id text := v_new ->> 'id';
  v_customer_id uuid := NULLIF(v_new ->> 'customer_id', '')::uuid;
  v_driver_id uuid := NULLIF(v_new ->> 'driver_id', '')::uuid;
  v_old_driver_id uuid := NULLIF(v_old ->> 'driver_id', '')::uuid;
  v_status text := COALESCE(v_new ->> 'status', '');
  v_old_status text := COALESCE(v_old ->> 'status', '');
  v_code text := COALESCE(
    NULLIF(v_new ->> 'order_code', ''),
    NULLIF(v_new ->> 'booking_code', ''),
    left(v_id, 8)
  );
  v_vehicle_id uuid := NULLIF(v_new ->> 'vehicle_id', '')::uuid;
  v_vehicle_owner_id uuid;
  v_vehicle_title text := 'Scheduled Vehicle';
  v_priority text := 'normal';
  v_driver_profile_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'delivery_orders' THEN
    IF TG_OP = 'INSERT' AND v_customer_id IS NOT NULL THEN
      PERFORM public._log_user_activity_v22a(
        p_user_id      => v_customer_id,
        p_action_type  => 'delivery_order_created',
        p_entity_id    => v_id,
        p_entity_title => 'Pick N Drop ' || v_code,
        p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status)
      );
    END IF;

    -- Driver newly assigned (v37d-part2: delivery_orders.driver_id is drivers.id -> resolve profile_id)
    IF v_driver_id IS NOT NULL AND v_driver_id IS DISTINCT FROM v_old_driver_id THEN
      SELECT d.profile_id INTO v_driver_profile_id FROM public.drivers d WHERE d.id = v_driver_id;
      PERFORM public._dispatch_notification_v22a(
        p_user_id    => COALESCE(v_driver_profile_id, v_driver_id),
        p_title      => 'Trip Assigned (' || v_code || ')',
        p_message    => 'Pick N Drop trip ' || v_code || ' is assigned to you. Verify pickup & dropoff via handover OTP.',
        p_category   => 'logistics_escrow',
        p_priority   => 'urgent',
        p_role_scope => 'driver',
        p_action_url => '/workspace?hat=driver',
        p_metadata   => jsonb_build_object('table', 'delivery_orders', 'entity_id', v_id, 'code', v_code, 'status', v_status)
      );
    END IF;

    IF TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status THEN
      IF v_status IN ('driver_assigned', 'picked_up', 'delivered_pending_confirm', 'disputed', 'return_in_transit') THEN
        v_priority := 'urgent';
      ELSIF v_status IN ('payment_confirmed', 'in_transit', 'completed') THEN
        v_priority := 'high';
      END IF;

      IF v_customer_id IS NOT NULL THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id    => v_customer_id,
          p_title      => 'Pick N Drop ' || initcap(replace(v_status, '_', ' ')) || ' (' || v_code || ')',
          p_message    => 'Delivery ' || v_code || ' status updated to "' || replace(v_status, '_', ' ') || '".',
          p_category   => 'logistics_escrow',
          p_priority   => v_priority,
          p_role_scope => 'visitor',
          p_action_url => '/activity?tab=pick_n_drop',
          p_metadata   => jsonb_build_object('table', 'delivery_orders', 'entity_id', v_id, 'code', v_code, 'status', v_status)
        );

        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'delivery_' || v_status,
          p_entity_id    => v_id,
          p_entity_title => 'Pick N Drop ' || v_code || ' · ' || initcap(replace(v_status, '_', ' ')),
          p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status)
        );
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'vehicle_bookings' THEN
    IF v_vehicle_id IS NOT NULL AND to_regclass('public.vehicle_listings') IS NOT NULL THEN
      SELECT vl.owner_id, COALESCE(vl.title, 'Scheduled Vehicle')
        INTO v_vehicle_owner_id, v_vehicle_title
        FROM public.vehicle_listings vl
       WHERE vl.id = v_vehicle_id;
    END IF;

    IF TG_OP = 'INSERT' THEN
      IF v_vehicle_owner_id IS NOT NULL THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id    => v_vehicle_owner_id,
          p_title      => 'New Vehicle Booking (' || v_code || ')',
          p_message    => 'New seat/charter booking (' || v_code || ') received for ' || v_vehicle_title || '.',
          p_category   => 'logistics_escrow',
          p_priority   => 'high',
          p_role_scope => 'driver',
          p_action_url => '/workspace?hat=driver',
          p_metadata   => jsonb_build_object('table', 'vehicle_bookings', 'entity_id', v_id, 'code', v_code)
        );
      END IF;

      IF v_customer_id IS NOT NULL THEN
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'vehicle_booking_created',
          p_entity_id    => v_id,
          p_entity_title => 'Vehicle Booking ' || v_code || ' · ' || v_vehicle_title,
          p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status)
        );
      END IF;

    ELSIF TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status AND v_customer_id IS NOT NULL THEN
      PERFORM public._dispatch_notification_v22a(
        p_user_id    => v_customer_id,
        p_title      => 'Vehicle Booking ' || initcap(replace(v_status, '_', ' ')) || ' (' || v_code || ')',
        p_message    => v_vehicle_title || ' booking (' || v_code || ') is now "' || replace(v_status, '_', ' ') || '".',
        p_category   => 'logistics_escrow',
        p_priority   => CASE WHEN v_status IN ('confirmed', 'in_progress') THEN 'urgent' ELSE 'normal' END,
        p_role_scope => 'visitor',
        p_action_url => '/activity?tab=vehicles',
        p_metadata   => jsonb_build_object('table', 'vehicle_bookings', 'entity_id', v_id, 'code', v_code, 'status', v_status)
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


DO $$
BEGIN
  IF to_regclass('public.bus_ticket_bookings') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_v37d_notify_bus_ticket_bookings ON public.bus_ticket_bookings;
    CREATE TRIGGER trg_v37d_notify_bus_ticket_bookings
      AFTER INSERT OR UPDATE OF status ON public.bus_ticket_bookings
      FOR EACH ROW EXECUTE FUNCTION public.trg_fn_v22a_orders_and_bookings();
  END IF;
END;
$$;

COMMIT;
