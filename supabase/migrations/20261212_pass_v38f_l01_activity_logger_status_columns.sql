-- =============================================================================
-- Pass v38f — L-01 follow-up: activity logger vs. live status columns
--
-- Investigation (live DB, 2026-12-04):
--   * activity_logs = 0 rows. The logger itself works since v38a (L-02): a
--     rollback probe on shop_orders wrote shop_orders_ready_for_pickup and
--     shop_orders_created rows. The 0 count is because (a) every historic
--     order predates the v38a logger fix (writes were swallowed by 42804) and
--     (b) run-v38a-multirole-sim.mjs tears down its own activity rows.
--   * Remaining partial matches fixed here:
--     1. trg_fn_v22a_orders_and_bookings only logged on the primary status
--        column (order_status / kitchen_status / booking_status /
--        fulfillment_status|quote_status / status). payment_status-only
--        transitions written by fulfill_payment_intent and
--        sync_booking_on_payment_intent_status_v33a (e.g. confirmed booking ->
--        advance_escrow_held, print quote quoted->accepted + escrow_held) were
--        never recorded. Now logged as <table>_payment_<payment_status>
--        (activity only; no extra bell) whenever no other customer activity
--        row was written by the same trigger invocation.
--     2. trg_fn_v22a_logistics_and_escrow notified vehicle_bookings status
--        changes but never wrote activity_logs, ignored escrow_status, and
--        resolved the vehicle from a nonexistent vehicle_id column (live
--        column is vehicle_listing_id), so owners were never notified of new
--        vehicle bookings.
-- Signatures unchanged (CREATE OR REPLACE only). Idempotent.
-- =============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Orders & bookings: payment-only transitions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_v22a_orders_and_bookings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_id text := v_new ->> 'id';
  v_customer_id uuid := COALESCE(
    NULLIF(v_new ->> 'customer_id', ''),
    CASE WHEN TG_TABLE_NAME = 'bus_ticket_bookings' THEN NULLIF(v_new ->> 'user_id', '') END
  )::uuid;
  v_listing_id uuid := NULLIF(v_new ->> 'listing_id', '')::uuid;
  v_status text := '';
  v_old_status text := '';
  v_status_field text := 'status';
  v_code text := COALESCE(
    NULLIF(v_new ->> 'order_code', ''),
    NULLIF(v_new ->> 'booking_code', ''),
    left(v_id, 8)
  );
  v_listing_title text := 'Local Business';
  v_label text;
  v_status_label text;
  v_customer_url text;
  v_owner_url text := '/workspace?hat=owner';
  v_staff_url text := '/workspace?hat=staff';
  v_priority text := 'normal';
  -- print_orders specifics
  v_new_fulfil text := COALESCE(v_new ->> 'fulfillment_status', '');
  v_old_fulfil text := COALESCE(v_old ->> 'fulfillment_status', '');
  v_new_quote text := COALESCE(v_new ->> 'quote_status', '');
  v_old_quote text := COALESCE(v_old ->> 'quote_status', '');
  v_notify_operators boolean := false;
  v_notify_customer boolean := false;
  -- v38f L-01: payment-column tracking
  v_new_pay text := COALESCE(v_new ->> 'payment_status', '');
  v_old_pay text := COALESCE(v_old ->> 'payment_status', '');
  v_activity_logged boolean := false;
BEGIN
  -- Resolve the table-specific status column (v38a: L-01)
  IF TG_TABLE_NAME = 'shop_orders' THEN
    v_status_field := 'order_status';
    v_status := COALESCE(v_new ->> 'order_status', '');
    v_old_status := COALESCE(v_old ->> 'order_status', '');
  ELSIF TG_TABLE_NAME = 'restaurant_orders' THEN
    v_status_field := 'kitchen_status';
    v_status := COALESCE(v_new ->> 'kitchen_status', '');
    v_old_status := COALESCE(v_old ->> 'kitchen_status', '');
  ELSIF TG_TABLE_NAME = 'resource_bookings' THEN
    v_status_field := 'booking_status';
    v_status := COALESCE(v_new ->> 'booking_status', '');
    v_old_status := COALESCE(v_old ->> 'booking_status', '');
  ELSIF TG_TABLE_NAME = 'print_orders' THEN
    -- A fulfillment transition takes precedence; otherwise a quote transition.
    IF TG_OP = 'UPDATE' AND v_new_fulfil IS NOT DISTINCT FROM v_old_fulfil
       AND v_new_quote IS DISTINCT FROM v_old_quote THEN
      v_status_field := 'quote_status';
      v_status := v_new_quote;
      v_old_status := v_old_quote;
    ELSE
      v_status_field := 'fulfillment_status';
      v_status := v_new_fulfil;
      v_old_status := v_old_fulfil;
    END IF;
  ELSE
    v_status := COALESCE(v_new ->> 'status', v_new ->> 'booking_status', '');
    v_old_status := COALESCE(v_old ->> 'status', v_old ->> 'booking_status', '');
  END IF;

  IF v_listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'Local Business')
      INTO v_listing_title
      FROM public.listings l
     WHERE l.id = v_listing_id;
    v_listing_title := COALESCE(v_listing_title, 'Local Business');
  END IF;

  IF TG_TABLE_NAME = 'shop_orders' THEN
    v_label := 'Shop Order';
    v_customer_url := '/activity?tab=commerce';
    v_owner_url := '/workspace/owner?tab=shop_kitchen';
    v_staff_url := '/workspace/staff?tab=shop_kitchen';
  ELSIF TG_TABLE_NAME = 'restaurant_orders' THEN
    v_label := 'Food Order';
    v_customer_url := '/activity?tab=commerce';
    v_owner_url := '/workspace/owner?tab=shop_kitchen';
    v_staff_url := '/workspace/staff?tab=shop_kitchen';
  ELSIF TG_TABLE_NAME = 'resource_bookings' THEN
    v_label := 'Venue / Stay Booking';
    v_customer_url := '/activity?tab=vehicles';
    v_owner_url := '/workspace/owner?tab=bookings';
  ELSIF TG_TABLE_NAME = 'bus_ticket_bookings' THEN
    v_label := 'Bus Ticket';
    v_customer_url := '/bookings?tab=my_tickets';
  ELSE
    v_label := 'Print Order';
    v_customer_url := '/activity?tab=print';
  END IF;

  v_status_label := public._humanize_order_status_v38a(v_status);

  -- Decide who gets notified
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'print_orders' THEN
      -- Eager file uploads create unquoted drafts; only real requests alert the shop.
      v_notify_operators := (v_new_fulfil <> 'draft' OR v_new_quote = 'awaiting_shop_quote');
    ELSE
      v_notify_operators := true;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'print_orders' THEN
      -- Draft becomes a real order (instant print submitted / paid) or a custom
      -- request is submitted from an existing draft -> alert the shop once.
      -- Custom requests were already alerted on entering awaiting_shop_quote,
      -- so their later accept/confirm does not re-alert.
      v_notify_operators :=
        (v_old_fulfil = 'draft' AND v_new_fulfil NOT IN ('draft', 'cancelled')
           AND COALESCE(v_new ->> 'job_mode', '') <> 'custom_digital')
        OR (v_new_quote = 'awaiting_shop_quote' AND v_old_quote IS DISTINCT FROM 'awaiting_shop_quote'
           AND v_old_fulfil = 'draft');

      IF v_status IS DISTINCT FROM v_old_status THEN
        IF v_status_field = 'quote_status' THEN
          -- Only shop-driven quote events (not the server's instant-print auto-quote).
          v_notify_customer := (v_status = 'quoted' AND v_old_status = 'awaiting_shop_quote')
                               OR v_status = 'expired';
        ELSIF v_old_status = 'draft' AND v_status = 'confirmed' THEN
          -- Customer's own submission is silent; a payment verification is not.
          v_notify_customer := COALESCE(v_new ->> 'payment_status', '') IN ('escrow_held', 'paid_direct_confirmed')
                               AND (v_new ->> 'payment_status') IS DISTINCT FROM (v_old ->> 'payment_status');
        ELSIF v_old_status = 'draft' AND v_status = 'cancelled' THEN
          -- Abandoned eager uploads (never quoted) are purged silently.
          v_notify_customer := v_new_quote <> 'unquoted';
        ELSE
          v_notify_customer := v_status <> 'draft';
        END IF;
      END IF;
    ELSE
      v_notify_customer := v_status IS DISTINCT FROM v_old_status AND v_status <> '';
    END IF;
  END IF;

  IF v_notify_operators THEN
    PERFORM public._notify_listing_operators_v22a(
      p_listing_id => v_listing_id,
      p_title      => 'New ' || v_label || ' (' || v_code || ')',
      p_message    => 'New ' || lower(v_label) || ' received for ' || v_listing_title || '. Review and update status in your workspace.',
      p_category   => 'orders_bookings',
      p_priority   => 'high',
      p_owner_url  => v_owner_url,
      p_staff_url  => v_staff_url,
      p_metadata   => jsonb_build_object(
        'table', TG_TABLE_NAME,
        'entity_id', v_id,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field
      )
    );
  END IF;

  IF v_customer_id IS NOT NULL
     AND ( (TG_OP = 'INSERT' AND NOT (TG_TABLE_NAME = 'print_orders' AND NOT v_notify_operators))
        OR (TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'print_orders' AND v_notify_operators) ) THEN
    PERFORM public._log_user_activity_v22a(
      p_user_id      => v_customer_id,
      p_action_type  => TG_TABLE_NAME || CASE WHEN TG_OP = 'INSERT' THEN '_created' ELSE '_submitted' END,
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
    v_activity_logged := true;
  END IF;

  IF v_notify_customer AND v_customer_id IS NOT NULL THEN
    IF v_status IN ('ready_for_pickup', 'ready', 'confirmed', 'checked_in', 'boarded',
                    'quoted', 'awaiting_customer_approval', 'handed_to_rider', 'rejected', 'cancelled') THEN
      v_priority := 'high';
    END IF;

    PERFORM public._dispatch_notification_v22a(
      p_user_id         => v_customer_id,
      p_title           => v_label || ' ' || v_status_label || ' (' || v_code || ')',
      p_message         => v_listing_title || ' updated your ' || lower(v_label) || ' (' || v_code || '): ' || v_status_label || '.',
      p_category        => 'orders_bookings',
      p_priority        => v_priority,
      p_role_scope      => 'visitor',
      p_action_url      => v_customer_url,
      p_metadata        => jsonb_build_object(
        'table', TG_TABLE_NAME,
        'entity_id', v_id,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field
      ),
      p_link_listing_id => v_listing_id
    );

    PERFORM public._log_user_activity_v22a(
      p_user_id      => v_customer_id,
      p_action_type  => TG_TABLE_NAME || '_' || v_status,
      p_entity_id    => v_id,
      p_entity_title => v_label || ' ' || v_code || ' · ' || v_status_label,
      p_metadata     => jsonb_build_object(
        'workspace', 'personal',
        'table', TG_TABLE_NAME,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field,
        'action_url', v_customer_url
      )
    );
    v_activity_logged := true;
  END IF;

  -- v38f L-01: payment-only transitions (payment_status moved while the primary
  -- status column did not, or the status move was not customer-logged above).
  -- fulfill_payment_intent / sync_booking_on_payment_intent_status_v33a flip
  -- payment_status on already-confirmed orders/bookings; these were never
  -- recorded. Activity feed only (payment bells come from the payment rail).
  IF TG_OP = 'UPDATE'
     AND v_customer_id IS NOT NULL
     AND NOT v_activity_logged
     AND v_new_pay <> ''
     AND v_new_pay IS DISTINCT FROM v_old_pay THEN
    PERFORM public._log_user_activity_v22a(
      p_user_id      => v_customer_id,
      p_action_type  => TG_TABLE_NAME || '_payment_' || v_new_pay,
      p_entity_id    => v_id,
      p_entity_title => v_label || ' ' || v_code || ' · Payment ' || public._humanize_order_status_v38a(v_new_pay),
      p_metadata     => jsonb_build_object(
        'workspace', 'personal',
        'table', TG_TABLE_NAME,
        'code', v_code,
        'status', v_status,
        'status_field', v_status_field,
        'payment_status', v_new_pay,
        'previous_payment_status', NULLIF(v_old_pay, ''),
        'action_url', v_customer_url
      )
    );
    v_activity_logged := true;
  END IF;

  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Logistics & escrow: vehicle_bookings activity + vehicle_listing_id
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_v22a_logistics_and_escrow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  -- v38f L-01: vehicle_bookings uses vehicle_listing_id (vehicle_id kept as legacy fallback)
  v_vehicle_id uuid := COALESCE(
    NULLIF(v_new ->> 'vehicle_listing_id', ''),
    NULLIF(v_new ->> 'vehicle_id', '')
  )::uuid;
  v_vehicle_owner_id uuid;
  v_vehicle_title text := 'Scheduled Vehicle';
  v_priority text := 'normal';
  v_driver_profile_id uuid;
  -- v38f L-01: vehicle escrow column
  v_escrow text := COALESCE(v_new ->> 'escrow_status', '');
  v_old_escrow text := COALESCE(v_old ->> 'escrow_status', '');
BEGIN
  IF TG_TABLE_NAME = 'delivery_orders' THEN
    IF TG_OP = 'INSERT' AND v_customer_id IS NOT NULL THEN
      PERFORM public._log_user_activity_v22a(
        p_user_id      => v_customer_id,
        p_action_type  => 'delivery_order_created',
        p_entity_id    => v_id,
        p_entity_title => 'Pick N Drop ' || v_code,
        p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status, 'action_url', '/activity?tab=pick_n_drop')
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
          p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status, 'action_url', '/activity?tab=pick_n_drop')
        );
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'vehicle_bookings' THEN
    IF v_vehicle_id IS NOT NULL AND to_regclass('public.vehicle_listings') IS NOT NULL THEN
      SELECT vl.owner_id, COALESCE(vl.title, 'Scheduled Vehicle')
        INTO v_vehicle_owner_id, v_vehicle_title
        FROM public.vehicle_listings vl
       WHERE vl.id = v_vehicle_id;
      v_vehicle_title := COALESCE(v_vehicle_title, 'Scheduled Vehicle');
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
          p_metadata     => jsonb_build_object('workspace', 'personal', 'code', v_code, 'status', v_status, 'action_url', '/activity?tab=vehicles')
        );
      END IF;

    ELSIF TG_OP = 'UPDATE' AND v_customer_id IS NOT NULL THEN
      IF v_status IS DISTINCT FROM v_old_status THEN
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

        -- v38f L-01: status transitions were notified but never written to activity_logs
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'vehicle_booking_' || v_status,
          p_entity_id    => v_id,
          p_entity_title => 'Vehicle Booking ' || v_code || ' · ' || initcap(replace(v_status, '_', ' ')),
          p_metadata     => jsonb_build_object(
            'workspace', 'personal', 'table', 'vehicle_bookings', 'code', v_code,
            'status', v_status, 'escrow_status', NULLIF(v_escrow, ''), 'action_url', '/activity?tab=vehicles'
          )
        );
      ELSIF v_escrow <> '' AND v_escrow IS DISTINCT FROM v_old_escrow THEN
        -- v38f L-01: escrow-only transitions (verified / released / refunded)
        PERFORM public._log_user_activity_v22a(
          p_user_id      => v_customer_id,
          p_action_type  => 'vehicle_booking_escrow_' || v_escrow,
          p_entity_id    => v_id,
          p_entity_title => 'Vehicle Booking ' || v_code || ' · Payment ' || initcap(replace(v_escrow, '_', ' ')),
          p_metadata     => jsonb_build_object(
            'workspace', 'personal', 'table', 'vehicle_bookings', 'code', v_code,
            'status', v_status, 'escrow_status', v_escrow,
            'previous_escrow_status', NULLIF(v_old_escrow, ''), 'action_url', '/activity?tab=vehicles'
          )
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

COMMIT;
