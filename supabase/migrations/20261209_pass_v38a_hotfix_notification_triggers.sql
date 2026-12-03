-- pass_v38a_hotfix_notification_triggers
-- Fixes (v38a audit):
--   L-01  customer status-change notifications never fired for shop_orders (order_status),
--         restaurant_orders (kitchen_status) and print_orders (quote_status / fulfillment_status)
--         because trg_fn_v22a_orders_and_bookings only read status / booking_status.
--   L-02  _log_user_activity_v22a inserted text p_entity_id into uuid activity_logs.entity_id
--         -> 42804 swallowed by EXCEPTION WHEN OTHERS -> activity_logs never written.
--   N1    notification titles showed raw snake_case statuses.
--   M2    eager print uploads (unquoted draft print_orders) notified the print shop on INSERT
--         even when the customer abandoned the upload; operators are now notified when the
--         order leaves draft (instant print) or enters awaiting_shop_quote (custom request).
-- Signatures of existing functions are unchanged (CREATE OR REPLACE only). Idempotent.

BEGIN;

-- ---------------------------------------------------------------------------
-- Helper: customer-facing status label
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._humanize_order_status_v38a(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE lower(COALESCE(p_status, ''))
    WHEN ''                            THEN 'Updated'
    WHEN 'pending_payment'             THEN 'Awaiting Payment'
    WHEN 'new_order'                   THEN 'Received'
    WHEN 'confirmed'                   THEN 'Confirmed'
    WHEN 'packing'                     THEN 'Being Packed'
    WHEN 'preparing'                   THEN 'Being Prepared'
    WHEN 'printing'                    THEN 'Printing'
    WHEN 'ready_for_pickup'            THEN 'Ready for Pickup'
    WHEN 'ready'                       THEN 'Ready'
    WHEN 'handed_to_rider'             THEN 'Out for Delivery'
    WHEN 'collected'                   THEN 'Collected'
    WHEN 'completed'                   THEN 'Completed'
    WHEN 'cancelled'                   THEN 'Cancelled'
    WHEN 'rejected'                    THEN 'Declined'
    WHEN 'checked_in'                  THEN 'Checked In'
    WHEN 'boarded'                     THEN 'Boarded'
    WHEN 'no_show'                     THEN 'Marked No-Show'
    WHEN 'awaiting_shop_quote'         THEN 'Awaiting Quote'
    WHEN 'quoted'                      THEN 'Quote Ready'
    WHEN 'accepted'                    THEN 'Quote Accepted'
    WHEN 'expired'                     THEN 'Quote Expired'
    ELSE initcap(replace(p_status, '_', ' '))
  END;
$$;

REVOKE ALL ON FUNCTION public._humanize_order_status_v38a(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._humanize_order_status_v38a(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- L-02: activity logger — safe uuid cast, original id kept in metadata
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._log_user_activity_v22a(
  p_user_id uuid,
  p_action_type text,
  p_entity_id text DEFAULT NULL::text,
  p_entity_title text DEFAULT NULL::text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_clean_action text := COALESCE(NULLIF(btrim(p_action_type), ''), 'activity');
  v_raw_entity text := NULLIF(btrim(COALESCE(p_entity_id, '')), '');
  v_entity_uuid uuid := NULL;
  v_meta jsonb := COALESCE(p_metadata, '{}'::jsonb);
BEGIN
  IF p_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RETURN NULL;
  END IF;

  IF v_raw_entity IS NOT NULL THEN
    IF v_raw_entity ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_entity_uuid := v_raw_entity::uuid;
    ELSE
      v_meta := v_meta || jsonb_build_object('entity_ref', v_raw_entity);
    END IF;
  END IF;

  INSERT INTO public.activity_logs (
    user_id,
    action_type,
    entity_id,
    entity_title,
    metadata,
    created_at
  ) VALUES (
    p_user_id,
    left(v_clean_action, 120),
    v_entity_uuid,
    CASE WHEN p_entity_title IS NOT NULL THEN left(btrim(p_entity_title), 240) ELSE NULL END,
    v_meta,
    now()
  )
  RETURNING id INTO v_id;

  RETURN v_id;
EXCEPTION
  WHEN OTHERS THEN
    -- Never block the parent business write, but stop failing silently.
    RAISE WARNING '_log_user_activity_v22a failed (%): %', SQLSTATE, SQLERRM;
    RETURN NULL;
END;
$function$;

-- ---------------------------------------------------------------------------
-- L-01 / N1 / M2: orders & bookings notification trigger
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
  END IF;

  RETURN NEW;
END;
$function$;

COMMIT;
