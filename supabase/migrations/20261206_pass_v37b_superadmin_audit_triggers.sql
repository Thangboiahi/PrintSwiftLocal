-- Pass v37b: Complete Superadmin Config & Lamka Setup Audit Triggers
-- Ensures every Superadmin UI mutation across hubs, localities, fleet rates,
-- service modes, dynamic fields, promo codes, announcements, banners, FAQs,
-- and platform_settings records an immutable entry in public.audit_logs.

BEGIN;

CREATE OR REPLACE FUNCTION public.log_superadmin_config_audit_v37b()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row jsonb;
  v_actor_id uuid := auth.uid();
  v_actor_role text := 'system';
  v_actor_name text := NULL;
  v_target_id text;
  v_target_name text;
  v_action text;
  v_details text;
  v_workspace text := 'admin';
  v_hub_id uuid := NULL;
BEGIN
  IF TG_TABLE_NAME = 'app_banners' AND TG_OP = 'UPDATE' THEN
    IF (to_jsonb(OLD) - 'impressions_count' - 'clicks_count' - 'updated_at')
       = (to_jsonb(NEW) - 'impressions_count' - 'clicks_count' - 'updated_at') THEN
      RETURN NEW;
    END IF;
  END IF;

  IF v_actor_id IS NOT NULL THEN
    SELECT
      COALESCE(
        CASE WHEN p.is_super_admin = true THEN 'super_admin' ELSE NULL END,
        NULLIF(trim(p.admin_role), ''),
        NULLIF(trim(p.role), ''),
        'authenticated'
      ),
      COALESCE(NULLIF(trim(p.full_name), ''), NULLIF(trim(p.username), ''), p.email)
    INTO v_actor_role, v_actor_name
    FROM public.profiles p
    WHERE p.id = v_actor_id;

    IF v_actor_role = 'hub_manager' THEN
      v_workspace := 'hub_manager';
    END IF;
  END IF;

  v_row := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;

  v_target_id := COALESCE(
    NULLIF(v_row->>'id', ''),
    NULLIF(v_row->>'key', ''),
    NULLIF(v_row->>'mode', ''),
    NULLIF(v_row->>'scope_key', ''),
    'unknown'
  );

  v_target_name := COALESCE(
    NULLIF(trim(v_row->>'display_name'), ''),
    NULLIF(trim(v_row->>'name'), ''),
    NULLIF(trim(v_row->>'title'), ''),
    NULLIF(trim(v_row->>'label'), ''),
    NULLIF(trim(v_row->>'code'), ''),
    NULLIF(trim(v_row->>'question'), ''),
    NULLIF(trim(v_row->>'message'), ''),
    NULLIF(trim(v_row->>'key'), ''),
    v_target_id
  );

  IF length(COALESCE(v_target_name, '')) > 120 THEN
    v_target_name := left(v_target_name, 117) || '...';
  END IF;

  IF TG_TABLE_NAME = 'service_hubs' AND (v_row->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_hub_id := (v_row->>'id')::uuid;
  ELSIF TG_TABLE_NAME IN ('hub_localities', 'hub_vehicle_rates') AND (v_row->>'hub_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_hub_id := (v_row->>'hub_id')::uuid;
  END IF;

  v_action := TG_TABLE_NAME || '.' || lower(TG_OP);
  v_details := initcap(lower(TG_OP)) || ' on ' || TG_TABLE_NAME || COALESCE(' (' || v_target_name || ')', '');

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
    metadata,
    created_at,
    hub_id
  )
  VALUES (
    v_actor_id,
    v_actor_name,
    COALESCE(v_actor_role, 'system'),
    v_workspace,
    v_action,
    v_target_id,
    v_target_name,
    v_details,
    TG_TABLE_NAME,
    jsonb_build_object(
      'op', TG_OP,
      'table', TG_TABLE_NAME,
      'target_id', v_target_id,
      'target_name', v_target_name,
      'previous', CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) ELSE NULL END,
      'next', CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END
    ),
    now(),
    v_hub_id
  );

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER trg_audit_service_hubs_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.service_hubs
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_hub_localities_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.hub_localities
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_hub_vehicle_rates_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.hub_vehicle_rates
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_pnd_service_modes_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.pnd_service_modes
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_dynamic_field_definitions_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.dynamic_field_definitions
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_promo_codes_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.promo_codes
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_app_announcements_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.app_announcements
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_app_banners_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.app_banners
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_helpbot_faqs_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.helpbot_faqs
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

CREATE OR REPLACE TRIGGER trg_audit_platform_settings_v37b
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.log_superadmin_config_audit_v37b();

-- Restore unified role-scoped badges RPC if missing in target DB (from v24a)
CREATE OR REPLACE FUNCTION public.get_my_actionable_badges()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := 'visitor';
  v_is_super boolean := false;
  v_is_admin_or_super boolean := false;
  v_is_mediator boolean := false;
  v_is_hub_manager boolean := false;

  v_driver_id uuid := NULL;
  v_driver_hub_id uuid := NULL;
  v_driver_verified boolean := false;

  v_managed_hub_ids uuid[] := ARRAY[]::uuid[];
  v_owned_listing_ids uuid[] := ARRAY[]::uuid[];
  v_staff_all_listing_ids uuid[] := ARRAY[]::uuid[];
  v_staff_order_listing_ids uuid[] := ARRAY[]::uuid[];
  v_staff_booking_listing_ids uuid[] := ARRAY[]::uuid[];
  v_staff_print_listing_ids uuid[] := ARRAY[]::uuid[];
  v_staff_visit_listing_ids uuid[] := ARRAY[]::uuid[];

  v_order_scope_ids uuid[] := ARRAY[]::uuid[];
  v_booking_scope_ids uuid[] := ARRAY[]::uuid[];
  v_print_scope_ids uuid[] := ARRAY[]::uuid[];
  v_visit_scope_ids uuid[] := ARRAY[]::uuid[];
  v_enquiry_scope_ids uuid[] := ARRAY[]::uuid[];
  v_owned_vehicle_ids uuid[] := ARRAY[]::uuid[];

  c_notifications integer := 0;
  c_activity_active integer := 0;
  c_bookings_customer integer := 0;

  c_owner_orders integer := 0;
  c_owner_bookings integer := 0;
  c_owner_print integer := 0;
  c_owner_enquiries integer := 0;
  c_advertiser_actionable integer := 0;
  c_driver_actionable integer := 0;
  c_mediator_actionable integer := 0;
  c_hub_moderation integer := 0;
  c_admin_actionable integer := 0;

  a_listings integer := 0;
  a_partner_apps integer := 0;
  a_pay_per_orders integer := 0;
  a_featured_requests integer := 0;
  a_categories integer := 0;
  a_bulletin_reports integer := 0;
  a_civic_reports integer := 0;
  a_contact_messages integer := 0;
  a_payment_intents integer := 0;

  t_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'notifications', 0,
      'activity_active', 0,
      'bookings_customer', 0,
      'owner_orders', 0,
      'owner_bookings', 0,
      'owner_print', 0,
      'owner_enquiries', 0,
      'advertiser_actionable', 0,
      'driver_actionable', 0,
      'mediator_actionable', 0,
      'hub_moderation', 0,
      'admin_actionable', 0,
      'admin_breakdown', '{}'::jsonb
    );
  END IF;

  SELECT lower(trim(COALESCE(role, 'visitor')))
    INTO v_role
  FROM public.profiles
  WHERE id = v_uid;

  v_role := COALESCE(v_role, 'visitor');
  v_is_super := (v_role IN ('super_admin', 'superadmin')) OR public.is_super_admin();
  v_is_admin_or_super := v_is_super OR (v_role = 'admin');
  v_is_mediator := (v_role = 'mediator');

  SELECT COALESCE(array_agg(hm.hub_id), ARRAY[]::uuid[])
    INTO v_managed_hub_ids
  FROM public.hub_managers hm
  WHERE hm.profile_id = v_uid
    AND hm.is_active = true;

  v_is_hub_manager := (v_role = 'hub_manager') OR (COALESCE(array_length(v_managed_hub_ids, 1), 0) > 0);

  SELECT d.id, d.hub_id, COALESCE(d.kyc_verified, false)
    INTO v_driver_id, v_driver_hub_id, v_driver_verified
  FROM public.drivers d
  WHERE d.profile_id = v_uid
    AND d.is_active = true
  LIMIT 1;

  SELECT COALESCE(array_agg(l.id), ARRAY[]::uuid[])
    INTO v_owned_listing_ids
  FROM public.listings l
  WHERE l.owner_id = v_uid
    AND COALESCE(l.lifecycle_status, 'active') <> 'archived_by_owner';

  SELECT COALESCE(array_agg(vl.id), ARRAY[]::uuid[])
    INTO v_owned_vehicle_ids
  FROM public.vehicle_listings vl
  WHERE vl.owner_id = v_uid;

  SELECT COALESCE(array_agg(DISTINCT sd.listing_id), ARRAY[]::uuid[])
    INTO v_staff_all_listing_ids
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, 'active') = 'active'
    AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining');

  SELECT COALESCE(array_agg(DISTINCT sd.listing_id), ARRAY[]::uuid[])
    INTO v_staff_order_listing_ids
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, 'active') = 'active'
    AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    AND (sd.vertical_scopes IS NULL OR public._staff_scope_granted(sd.vertical_scopes, 'kitchen_shop_stock'));

  SELECT COALESCE(array_agg(DISTINCT sd.listing_id), ARRAY[]::uuid[])
    INTO v_staff_booking_listing_ids
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, 'active') = 'active'
    AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    AND (sd.vertical_scopes IS NULL OR public._staff_scope_granted(sd.vertical_scopes, 'booking_checkin'));

  SELECT COALESCE(array_agg(DISTINCT sd.listing_id), ARRAY[]::uuid[])
    INTO v_staff_print_listing_ids
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, 'active') = 'active'
    AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    AND (sd.vertical_scopes IS NULL OR public._staff_scope_granted(sd.vertical_scopes, 'print_queue'));

  SELECT COALESCE(array_agg(DISTINCT sd.listing_id), ARRAY[]::uuid[])
    INTO v_staff_visit_listing_ids
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, 'active') = 'active'
    AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    AND (sd.vertical_scopes IS NULL OR public._staff_scope_granted(sd.vertical_scopes, 'property_visits'));

  v_order_scope_ids := v_owned_listing_ids || v_staff_order_listing_ids;
  v_booking_scope_ids := v_owned_listing_ids || v_staff_booking_listing_ids;
  v_print_scope_ids := v_owned_listing_ids || v_staff_print_listing_ids;
  v_visit_scope_ids := v_owned_listing_ids || v_staff_visit_listing_ids;
  v_enquiry_scope_ids := v_owned_listing_ids || v_staff_all_listing_ids;

  SELECT COUNT(*)::integer INTO c_notifications
  FROM public.notifications
  WHERE user_id = v_uid AND COALESCE(is_read, false) = false;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.vehicle_bookings
  WHERE customer_id = v_uid AND status IN ('soft_hold', 'pending_payment_confirm', 'confirmed', 'in_progress');
  c_bookings_customer := c_bookings_customer + t_count;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.resource_bookings
  WHERE customer_id = v_uid AND booking_status IN ('pending_payment', 'confirmed', 'checked_in');
  c_bookings_customer := c_bookings_customer + t_count;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.restaurant_table_reservations
  WHERE customer_id = v_uid AND status IN ('requested', 'confirmed', 'seated');
  c_bookings_customer := c_bookings_customer + t_count;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.property_visit_requests
  WHERE requester_id = v_uid AND status IN ('requested', 'accepted', 'rescheduled');
  c_bookings_customer := c_bookings_customer + t_count;

  c_activity_active := c_bookings_customer;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.delivery_orders
  WHERE customer_id = v_uid
    AND status IN ('awaiting_payment', 'payment_submitted', 'escrow_held', 'driver_assigned', 'picked_up', 'in_transit', 'delivered_pending_confirm', 'return_in_transit', 'disputed');
  c_activity_active := c_activity_active + t_count;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.shop_orders
  WHERE customer_id = v_uid
    AND order_status IN ('pending_payment', 'confirmed', 'packing', 'ready_for_pickup', 'handed_to_rider');
  c_activity_active := c_activity_active + t_count;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.restaurant_orders
  WHERE customer_id = v_uid
    AND kitchen_status IN ('pending_payment', 'new_order', 'preparing', 'ready_for_pickup', 'handed_to_rider');
  c_activity_active := c_activity_active + t_count;

  SELECT COUNT(*)::integer INTO t_count
  FROM public.print_orders
  WHERE customer_id = v_uid
    AND fulfillment_status IN ('draft', 'confirmed', 'printing', 'ready_for_pickup', 'handed_to_rider');
  c_activity_active := c_activity_active + t_count;

  IF COALESCE(array_length(v_order_scope_ids, 1), 0) > 0 THEN
    SELECT COUNT(*)::integer INTO t_count FROM public.shop_orders WHERE listing_id = ANY(v_order_scope_ids) AND order_status IN ('pending_payment', 'confirmed', 'packing', 'ready_for_pickup');
    c_owner_orders := c_owner_orders + t_count;
    SELECT COUNT(*)::integer INTO t_count FROM public.restaurant_orders WHERE listing_id = ANY(v_order_scope_ids) AND kitchen_status IN ('pending_payment', 'new_order', 'preparing', 'ready_for_pickup');
    c_owner_orders := c_owner_orders + t_count;
  END IF;

  IF COALESCE(array_length(v_booking_scope_ids, 1), 0) > 0 THEN
    SELECT COUNT(*)::integer INTO t_count FROM public.resource_bookings WHERE listing_id = ANY(v_booking_scope_ids) AND booking_status IN ('pending_payment', 'confirmed');
    c_owner_bookings := c_owner_bookings + t_count;
    SELECT COUNT(*)::integer INTO t_count FROM public.restaurant_table_reservations WHERE listing_id = ANY(v_booking_scope_ids) AND status = 'requested';
    c_owner_bookings := c_owner_bookings + t_count;
  END IF;

  IF COALESCE(array_length(v_visit_scope_ids, 1), 0) > 0 THEN
    SELECT COUNT(*)::integer INTO t_count FROM public.property_visit_requests WHERE listing_id = ANY(v_visit_scope_ids) AND status = 'requested';
    c_owner_bookings := c_owner_bookings + t_count;
  END IF;

  IF COALESCE(array_length(v_owned_vehicle_ids, 1), 0) > 0 THEN
    SELECT COUNT(*)::integer INTO t_count FROM public.vehicle_bookings WHERE vehicle_listing_id = ANY(v_owned_vehicle_ids) AND status IN ('soft_hold', 'pending_payment_confirm', 'confirmed');
    c_owner_bookings := c_owner_bookings + t_count;
  END IF;

  IF COALESCE(array_length(v_print_scope_ids, 1), 0) > 0 THEN
    SELECT COUNT(*)::integer INTO c_owner_print FROM public.print_orders WHERE listing_id = ANY(v_print_scope_ids) AND fulfillment_status IN ('draft', 'confirmed', 'printing', 'ready_for_pickup');
  END IF;

  IF COALESCE(array_length(v_enquiry_scope_ids, 1), 0) > 0 THEN
    SELECT COUNT(*)::integer INTO t_count FROM public.enquiries WHERE listing_id = ANY(v_enquiry_scope_ids) AND NULLIF(TRIM(COALESCE(owner_reply, '')), '') IS NULL AND COALESCE(status, 'open') NOT IN ('replied', 'resolved', 'closed', 'archived');
    c_owner_enquiries := c_owner_enquiries + t_count;
    SELECT COUNT(*)::integer INTO t_count FROM public.reviews WHERE listing_id = ANY(v_enquiry_scope_ids) AND NULLIF(TRIM(COALESCE(owner_reply, '')), '') IS NULL;
    c_owner_enquiries := c_owner_enquiries + t_count;
  END IF;

  SELECT COUNT(*)::integer INTO t_count FROM public.pay_per_orders WHERE user_id = v_uid AND status = 'pending_verification';
  c_advertiser_actionable := c_advertiser_actionable + t_count;
  SELECT COUNT(*)::integer INTO t_count FROM public.featured_requests WHERE requester_id = v_uid AND status IN ('submitted', 'under_review');
  c_advertiser_actionable := c_advertiser_actionable + t_count;
  SELECT COUNT(*)::integer INTO t_count FROM public.bulletins WHERE author_id = v_uid AND status = 'published' AND paid_until IS NOT NULL AND paid_until > now() AND paid_until <= now() + interval '72 hours';
  c_advertiser_actionable := c_advertiser_actionable + t_count;

  IF v_driver_id IS NOT NULL THEN
    SELECT COUNT(*)::integer INTO t_count FROM public.delivery_orders WHERE driver_id = v_driver_id AND status IN ('driver_assigned', 'picked_up', 'in_transit', 'delivered_pending_confirm', 'return_in_transit');
    c_driver_actionable := c_driver_actionable + t_count;
    IF v_driver_verified THEN
      SELECT COUNT(*)::integer INTO t_count FROM public.delivery_orders WHERE driver_id IS NULL AND status = 'escrow_held' AND (v_driver_hub_id IS NULL OR hub_id = v_driver_hub_id);
      c_driver_actionable := c_driver_actionable + t_count;
    END IF;
  END IF;

  IF v_is_mediator OR v_is_hub_manager OR v_is_admin_or_super THEN
    IF v_is_admin_or_super OR COALESCE(array_length(v_managed_hub_ids, 1), 0) = 0 THEN
      SELECT COUNT(*)::integer INTO t_count FROM public.delivery_orders WHERE status IN ('payment_submitted', 'disputed') OR (status = 'escrow_held' AND driver_id IS NULL);
      c_mediator_actionable := c_mediator_actionable + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.payment_intents WHERE status = 'pending_manual';
      c_mediator_actionable := c_mediator_actionable + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.drivers WHERE kyc_status = 'pending' AND is_active = true;
      c_mediator_actionable := c_mediator_actionable + t_count;
    ELSE
      SELECT COUNT(*)::integer INTO t_count FROM public.delivery_orders WHERE hub_id = ANY(v_managed_hub_ids) AND (status IN ('payment_submitted', 'disputed') OR (status = 'escrow_held' AND driver_id IS NULL));
      c_mediator_actionable := c_mediator_actionable + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.payment_intents WHERE status = 'pending_manual';
      c_mediator_actionable := c_mediator_actionable + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.drivers WHERE hub_id = ANY(v_managed_hub_ids) AND kyc_status = 'pending' AND is_active = true;
      c_mediator_actionable := c_mediator_actionable + t_count;
    END IF;
  END IF;

  IF v_is_hub_manager OR v_is_admin_or_super THEN
    IF v_is_admin_or_super OR COALESCE(array_length(v_managed_hub_ids, 1), 0) = 0 THEN
      SELECT COUNT(*)::integer INTO t_count FROM public.listings WHERE status = 'pending';
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.partner_applications WHERE status IN ('submitted', 'under_review');
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.bulletin_reports WHERE status = 'open';
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.civic_correction_reports WHERE status = 'open';
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.featured_requests WHERE status IN ('submitted', 'under_review');
      c_hub_moderation := c_hub_moderation + t_count;
    ELSE
      SELECT COUNT(*)::integer INTO t_count FROM public.listings WHERE status = 'pending' AND hub_id = ANY(v_managed_hub_ids);
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.partner_applications WHERE status IN ('submitted', 'under_review') AND hub_id = ANY(v_managed_hub_ids);
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.bulletin_reports br JOIN public.bulletins b ON b.id = br.bulletin_id WHERE br.status = 'open' AND b.hub_id = ANY(v_managed_hub_ids);
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.civic_correction_reports ccr JOIN public.listings l ON l.id = ccr.listing_id WHERE ccr.status = 'open' AND l.hub_id = ANY(v_managed_hub_ids);
      c_hub_moderation := c_hub_moderation + t_count;
      SELECT COUNT(*)::integer INTO t_count FROM public.featured_requests WHERE status IN ('submitted', 'under_review') AND hub_id = ANY(v_managed_hub_ids);
      c_hub_moderation := c_hub_moderation + t_count;
    END IF;
  END IF;

  IF v_is_admin_or_super THEN
    SELECT COUNT(*)::integer INTO a_listings FROM public.listings WHERE status = 'pending';
    SELECT COUNT(*)::integer INTO a_partner_apps FROM public.partner_applications WHERE status IN ('submitted', 'under_review');
    SELECT COUNT(*)::integer INTO a_pay_per_orders FROM public.pay_per_orders WHERE status = 'pending_verification';
    SELECT COUNT(*)::integer INTO a_featured_requests FROM public.featured_requests WHERE status IN ('submitted', 'under_review');
    SELECT COUNT(*)::integer INTO a_categories FROM public.categories WHERE review_status = 'pending_review';
    SELECT COUNT(*)::integer INTO a_bulletin_reports FROM public.bulletin_reports WHERE status = 'open';
    SELECT COUNT(*)::integer INTO a_civic_reports FROM public.civic_correction_reports WHERE status = 'open';
    SELECT COUNT(*)::integer INTO a_contact_messages FROM public.contact_messages WHERE status = 'new';
    SELECT COUNT(*)::integer INTO a_payment_intents FROM public.payment_intents WHERE status = 'pending_manual';

    c_admin_actionable :=
      a_listings + a_partner_apps + a_pay_per_orders + a_featured_requests +
      a_categories + a_bulletin_reports + a_civic_reports + a_contact_messages + a_payment_intents;
  END IF;

  RETURN jsonb_build_object(
    'notifications', c_notifications,
    'activity_active', c_activity_active,
    'bookings_customer', c_bookings_customer,
    'owner_orders', c_owner_orders,
    'owner_bookings', c_owner_bookings,
    'owner_print', c_owner_print,
    'owner_enquiries', c_owner_enquiries,
    'advertiser_actionable', c_advertiser_actionable,
    'driver_actionable', c_driver_actionable,
    'mediator_actionable', c_mediator_actionable,
    'hub_moderation', c_hub_moderation,
    'admin_actionable', c_admin_actionable,
    'admin_breakdown', CASE
      WHEN v_is_admin_or_super THEN jsonb_build_object(
        'listings', a_listings,
        'partner_applications', a_partner_apps,
        'pay_per_orders', a_pay_per_orders,
        'featured_requests', a_featured_requests,
        'categories', a_categories,
        'bulletin_reports', a_bulletin_reports,
        'civic_reports', a_civic_reports,
        'contact_messages', a_contact_messages,
        'payment_intents', a_payment_intents
      )
      ELSE '{}'::jsonb
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_actionable_badges() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_actionable_badges() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_actionable_badges() TO authenticated;

COMMIT;
