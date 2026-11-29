-- =============================================================================
-- Sprint v26a — Critical Functional & DB Stabilization
-- =============================================================================
-- 1. Fixes the live checkout crash `column sd.staff_user_id does not exist`.
--    `public.staff_delegations` stores the delegated user in `staff_id`
--    (00002_create_full_schema.sql). Sprint v22a's notification helper
--    `_notify_listing_operators_v22a` (invoked by AFTER INSERT/UPDATE triggers on
--    shop_orders, restaurant_orders, resource_bookings, print_orders, enquiries,
--    reviews, property_visit_requests) referenced the nonexistent
--    `sd.staff_user_id`, aborting every order/booking/print insert.
--    `trg_fn_v22a_billing_and_team` also read `staff_user_id` from NEW (silently
--    null => staff never notified). Both are replaced below.
--    A full grep of supabase/migrations confirms these are the ONLY
--    `staff_user_id` references.
-- 2. Single hardcoded superadmin lock: `thangboiahi@gmail.com` ONLY.
--    Unconditionally demotes `homeautomation.dd@gmail.com` to `visitor`.
--    `profiles.is_super_admin` is a GENERATED column (role = 'super_admin') in
--    v21b, so it follows `role` automatically; it is only written directly when
--    it is a plain (non-generated) column.
-- Idempotent; safe to re-run.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- §1. FIX `staff_user_id` -> `staff_id`
-- -----------------------------------------------------------------------------
-- Helper to notify listing owner + active delegated staff
CREATE OR REPLACE FUNCTION public._notify_listing_operators_v22a(
  p_listing_id uuid,
  p_title text,
  p_message text,
  p_category text,
  p_priority text,
  p_owner_url text DEFAULT '/workspace?hat=owner',
  p_staff_url text DEFAULT '/workspace?hat=staff',
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
  v_staff_rec record;
BEGIN
  IF p_listing_id IS NULL THEN
    RETURN;
  END IF;

  SELECT l.owner_id INTO v_owner_id
    FROM public.listings l
   WHERE l.id = p_listing_id;

  IF v_owner_id IS NOT NULL THEN
    PERFORM public._dispatch_notification_v22a(
      p_user_id         => v_owner_id,
      p_title           => p_title,
      p_message         => p_message,
      p_category        => p_category,
      p_priority        => p_priority,
      p_role_scope      => 'owner',
      p_action_url      => p_owner_url,
      p_metadata        => p_metadata,
      p_link_listing_id => p_listing_id
    );
  END IF;

  IF to_regclass('public.staff_delegations') IS NOT NULL THEN
    FOR v_staff_rec IN
      SELECT DISTINCT sd.staff_id
        FROM public.staff_delegations sd
       WHERE sd.listing_id = p_listing_id
         AND COALESCE(sd.status, 'active') = 'active'
         AND sd.staff_id IS NOT NULL
         AND sd.staff_id IS DISTINCT FROM v_owner_id
    LOOP
      PERFORM public._dispatch_notification_v22a(
        p_user_id         => v_staff_rec.staff_id,
        p_title           => p_title,
        p_message         => p_message,
        p_category        => p_category,
        p_priority        => p_priority,
        p_role_scope      => 'staff',
        p_action_url      => p_staff_url,
        p_metadata        => p_metadata,
        p_link_listing_id => p_listing_id
      );
    END LOOP;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._notify_listing_operators_v22a(uuid, text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._notify_listing_operators_v22a(uuid, text, text, text, text, text, text, jsonb) TO service_role;


CREATE OR REPLACE FUNCTION public.trg_fn_v22a_billing_and_team()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_id text := v_new ->> 'id';
  v_target_user uuid;
  v_status text := COALESCE(v_new ->> 'status', '');
  v_old_status text := COALESCE(v_old ->> 'status', '');
  v_listing_id uuid := NULLIF(v_new ->> 'listing_id', '')::uuid;
  v_listing_title text := 'Business Workspace';
BEGIN
  IF TG_TABLE_NAME = 'pay_per_orders' THEN
    v_target_user := NULLIF(v_new ->> 'user_id', '')::uuid;
    IF TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status AND v_target_user IS NOT NULL THEN
      IF v_status IN ('verified', 'approved', 'active', 'succeeded', 'rejected') THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id    => v_target_user,
          p_title      => 'Pay-Per Order ' || initcap(replace(v_status, '_', ' ')),
          p_message    => 'Your pay-per promotion order is now "' || replace(v_status, '_', ' ') || '".',
          p_category   => 'billing_trials',
          p_priority   => 'high',
          p_role_scope => 'advertiser',
          p_action_url => '/workspace?hat=advertiser',
          p_metadata   => jsonb_build_object('table', 'pay_per_orders', 'entity_id', v_id, 'status', v_status)
        );
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'user_subscriptions' THEN
    v_target_user := NULLIF(v_new ->> 'user_id', '')::uuid;
    IF (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status))
       AND v_target_user IS NOT NULL
       AND v_status IN ('active', 'expired', 'rejected', 'cancelled')
    THEN
      PERFORM public._dispatch_notification_v22a(
        p_user_id    => v_target_user,
        p_title      => 'Subscription ' || initcap(replace(v_status, '_', ' ')),
        p_message    => 'Your subscription plan status is now "' || replace(v_status, '_', ' ') || '".',
        p_category   => 'billing_trials',
        p_priority   => 'high',
        p_role_scope => 'owner',
        p_action_url => '/profile',
        p_metadata   => jsonb_build_object('table', 'user_subscriptions', 'entity_id', v_id, 'status', v_status)
      );
    END IF;

  ELSIF TG_TABLE_NAME = 'staff_delegations' THEN
    v_target_user := NULLIF(COALESCE(v_new ->> 'staff_id', v_new ->> 'staff_user_id'), '')::uuid;
    IF v_listing_id IS NOT NULL THEN
      SELECT COALESCE(l.title, 'Business Workspace')
        INTO v_listing_title
        FROM public.listings l
       WHERE l.id = v_listing_id;
    END IF;

    IF (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND v_status IS DISTINCT FROM v_old_status))
       AND v_target_user IS NOT NULL
    THEN
      PERFORM public._dispatch_notification_v22a(
        p_user_id         => v_target_user,
        p_title           => CASE
          WHEN v_status = 'active' THEN 'Team Access Granted: ' || v_listing_title
          ELSE 'Team Access Updated (' || initcap(v_status) || '): ' || v_listing_title
        END,
        p_message         => CASE
          WHEN v_status = 'active' THEN 'You have been delegated as staff for ' || v_listing_title || '. Open Staff Operations to manage queues.'
          ELSE 'Your staff delegation status for ' || v_listing_title || ' is now "' || v_status || '".'
        END,
        p_category        => 'team_staff',
        p_priority        => 'high',
        p_role_scope      => 'staff',
        p_action_url      => '/workspace?hat=staff',
        p_metadata        => jsonb_build_object('table', 'staff_delegations', 'entity_id', v_id, 'status', v_status),
        p_link_listing_id => v_listing_id
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- §2. SINGLE HARDCODED SUPERADMIN (`thangboiahi@gmail.com` ONLY)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_hardcoded_super_admin_email(p_email text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT lower(trim(COALESCE(p_email, ''))) = 'thangboiahi@gmail.com';
$$;

-- 2B. Temporarily disable every non-internal, currently-enabled trigger on
--     public.profiles that calls enforce_profile_role_governance(), so the
--     trusted migration demotion below cannot be rewritten by the governance
--     trigger. The function itself is NOT modified. The exact trigger names are
--     recorded in a transaction-scoped temp table and re-enabled in 2D.
DO $$
DECLARE
  v_trg record;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _v26a_disabled_governance_triggers (
    tgname name PRIMARY KEY
  ) ON COMMIT DROP;

  FOR v_trg IN
    SELECT t.tgname
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    JOIN pg_namespace pn ON pn.oid = p.pronamespace
    WHERE t.tgrelid = 'public.profiles'::regclass
      AND NOT t.tgisinternal
      AND t.tgenabled <> 'D'
      AND pn.nspname = 'public'
      AND p.proname = 'enforce_profile_role_governance'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DISABLE TRIGGER %I', v_trg.tgname);
    INSERT INTO _v26a_disabled_governance_triggers (tgname)
    VALUES (v_trg.tgname)
    ON CONFLICT (tgname) DO NOTHING;
  END LOOP;
END;
$$;

-- 2C. Demote homeautomation.dd@gmail.com -> visitor
DO $$
DECLARE
  v_is_super_admin_writable boolean := false;
  v_has_admin_role boolean := false;
  v_target_rec RECORD;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_attribute a
    WHERE a.attrelid = 'public.profiles'::regclass
      AND a.attname = 'is_super_admin'
      AND NOT a.attisdropped
      AND a.attgenerated = ''
  ) INTO v_is_super_admin_writable;

  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'admin_role'
  ) INTO v_has_admin_role;

  FOR v_target_rec IN
    SELECT DISTINCT p.id, p.role
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    WHERE lower(trim(COALESCE(p.email, ''))) = 'homeautomation.dd@gmail.com'
       OR lower(trim(COALESCE(u.email, ''))) = 'homeautomation.dd@gmail.com'
  LOOP
    UPDATE public.profiles
       SET role = 'visitor',
           updated_at = now()
     WHERE id = v_target_rec.id
       AND role IS DISTINCT FROM 'visitor';

    IF v_has_admin_role THEN
      EXECUTE 'UPDATE public.profiles SET admin_role = NULL WHERE id = $1 AND admin_role IS NOT NULL'
        USING v_target_rec.id;
    END IF;

    IF v_is_super_admin_writable THEN
      EXECUTE 'UPDATE public.profiles SET is_super_admin = false WHERE id = $1 AND is_super_admin IS DISTINCT FROM false'
        USING v_target_rec.id;
    END IF;

    IF COALESCE(v_target_rec.role, '') IS DISTINCT FROM 'visitor' THEN
      PERFORM public.write_audit_log(
        NULL,
        'system',
        'v26a_demote_secondary_superadmin',
        'profiles',
        v_target_rec.id::text,
        jsonb_build_object(
          'workspace', 'super_admin',
          'target_name', 'homeautomation.dd@gmail.com',
          'details', format('Sprint v26a: demoted %s -> visitor (single superadmin lock)', COALESCE(v_target_rec.role, 'unknown')),
          'previous_role', v_target_rec.role,
          'new_role', 'visitor'
        )
      );
    END IF;
  END LOOP;
END;
$$;

-- 2D. Re-enable exactly the governance triggers disabled in 2B
DO $$
DECLARE
  v_trg record;
BEGIN
  FOR v_trg IN
    SELECT d.tgname FROM _v26a_disabled_governance_triggers d
  LOOP
    EXECUTE format('ALTER TABLE public.profiles ENABLE TRIGGER %I', v_trg.tgname);
  END LOOP;
  DELETE FROM _v26a_disabled_governance_triggers;
END;
$$;

COMMIT;
