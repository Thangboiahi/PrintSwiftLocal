-- =============================================================================
-- Migration: 20261129_pass_v27a_profile_fix_and_staff_invites.sql
-- Sprint v27a:
-- 1. Visitor profile save crash
--    ("Unauthorized: is_super_admin cannot be modified by the profile owner").
--    Root cause: `profiles.is_super_admin` is a STORED GENERATED column (v21b).
--    PostgreSQL does not compute generated columns until AFTER BEFORE-row
--    triggers run, so inside `guard_profile_sensitive_columns_v20b()` NEW.is_super_admin
--    is NULL while OLD.is_super_admin is false. The jsonb IS DISTINCT FROM check
--    therefore fired on EVERY non-admin profile update, even though the client
--    payload never contains `is_super_admin`.
--    Fix: the guard still compares with IS DISTINCT FROM, but skips the column
--    when it is generated (it can never be written by clients; it is derived from
--    `role`, which stays guarded). `enforce_profile_role_governance()` never
--    touches `is_super_admin` and is left unchanged.
-- 2. Staff delegation opt-in acceptance:
--    `staff_delegations.status` gains 'pending' + 'declined'; new client-created
--    delegations are ALWAYS 'pending' until the invited user accepts through
--    `respond_to_staff_delegation(uuid, text)`. Every existing access path
--    (`is_active_listing_staff`, `get_my_workspace_hats`, server helpers,
--    notification fan-out) already requires status = 'active', so pending /
--    declined rows grant nothing. Existing active rows are preserved.
--    Legacy self-delegation rows (staff_id = listing owner) are deleted first, with
--    the v18a audit/quota trigger temporarily disabled for the backfill (it raises
--    22023 on such rows) and re-enabled before COMMIT.
-- Idempotent; safe to re-run.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- §1. PROFILE SENSITIVE-COLUMN GUARD (generated-column aware)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_sensitive_columns_v20b()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_old_json jsonb := to_jsonb(OLD);
  v_new_json jsonb := to_jsonb(NEW);
  v_super_admin_is_generated boolean := false;
BEGIN
  -- Trusted contexts: service_role, postgres/migrations, SECURITY DEFINER RPCs & triggers
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND public.is_pnd_admin(auth.uid()) THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    -- Allowed only for the verified hardcoded super-admin self-sync
    IF NOT (
      lower(COALESCE(NEW.role, '')) = 'super_admin'
      AND public._v21a_is_hardcoded_super_admin_user(NEW.id)
    ) THEN
      RAISE EXCEPTION 'Unauthorized: role cannot be modified by the profile owner.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF (v_old_json ? 'roles') AND (v_new_json->'roles') IS DISTINCT FROM (v_old_json->'roles') THEN
    RAISE EXCEPTION 'Unauthorized: roles cannot be modified by the profile owner.'
      USING ERRCODE = '42501';
  END IF;

  -- `is_super_admin` is GENERATED ALWAYS AS (role = 'super_admin') STORED since v21b.
  -- In a BEFORE trigger its NEW value is not computed yet (NULL), so comparing it
  -- would reject every ordinary profile edit. A generated column cannot be written
  -- by any client and follows the guarded `role`, so it is only checked when it
  -- is a plain column.
  SELECT COALESCE(a.attgenerated <> '', false)
    INTO v_super_admin_is_generated
    FROM pg_attribute a
   WHERE a.attrelid = 'public.profiles'::regclass
     AND a.attname = 'is_super_admin'
     AND NOT a.attisdropped;

  IF NOT COALESCE(v_super_admin_is_generated, false)
     AND (v_old_json ? 'is_super_admin')
     AND (v_new_json->'is_super_admin') IS DISTINCT FROM (v_old_json->'is_super_admin') THEN
    RAISE EXCEPTION 'Unauthorized: is_super_admin cannot be modified by the profile owner.'
      USING ERRCODE = '42501';
  END IF;

  IF (v_old_json ? 'trial_used_at')
     AND (v_new_json->'trial_used_at') IS DISTINCT FROM (v_old_json->'trial_used_at') THEN
    RAISE EXCEPTION 'Unauthorized: trial_used_at is system-managed and cannot be modified.'
      USING ERRCODE = '42501';
  END IF;

  IF (v_old_json ? 'referral_code')
     AND (v_new_json->'referral_code') IS DISTINCT FROM (v_old_json->'referral_code')
     AND (v_old_json->>'referral_code') IS NOT NULL THEN
    RAISE EXCEPTION 'Unauthorized: referral_code is system-managed and cannot be modified.'
      USING ERRCODE = '42501';
  END IF;

  IF (v_old_json ? 'print_no_show_count')
     AND (v_new_json->'print_no_show_count') IS DISTINCT FROM (v_old_json->'print_no_show_count') THEN
    RAISE EXCEPTION 'Unauthorized: print_no_show_count is system-managed and cannot be modified.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- §2. STAFF DELEGATION OPT-IN ACCEPTANCE
-- -----------------------------------------------------------------------------
-- 2A. Columns
ALTER TABLE public.staff_delegations
  ADD COLUMN IF NOT EXISTS invited_at timestamptz,
  ADD COLUMN IF NOT EXISTS responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS accepted_at timestamptz;

-- 2B-i. Temporarily disable every non-internal, currently-enabled trigger on
--       public.staff_delegations that calls enforce_and_audit_staff_delegation_v18a().
--       That trigger re-validates every UPDATE and raises 22023 for legacy
--       self-delegation rows (staff_id = listing owner), aborting the backfill.
--       The exact trigger names are recorded so §2B-iv re-enables only those.
CREATE TEMP TABLE IF NOT EXISTS _v27a_disabled_staff_triggers (
  tgname name PRIMARY KEY
) ON COMMIT DROP;

DO $$
DECLARE
  v_trg record;
BEGIN
  FOR v_trg IN
    SELECT t.tgname
      FROM pg_trigger t
      JOIN pg_proc p ON p.oid = t.tgfoid
      JOIN pg_namespace pn ON pn.oid = p.pronamespace
     WHERE t.tgrelid = 'public.staff_delegations'::regclass
       AND NOT t.tgisinternal
       AND t.tgenabled <> 'D'
       AND pn.nspname = 'public'
       AND p.proname = 'enforce_and_audit_staff_delegation_v18a'
  LOOP
    EXECUTE format('ALTER TABLE public.staff_delegations DISABLE TRIGGER %I', v_trg.tgname);
    INSERT INTO _v27a_disabled_staff_triggers (tgname)
    VALUES (v_trg.tgname)
    ON CONFLICT (tgname) DO NOTHING;
  END LOOP;
END;
$$;

-- 2B-ii. Remove corrupt legacy self-delegations: the delegated staff user is the
--        listing's own owner (owners already have full access; v18a forbids these).
DO $$
DECLARE
  v_deleted integer := 0;
BEGIN
  DELETE FROM public.staff_delegations sd
   USING public.listings l
   WHERE l.id = sd.listing_id
     AND sd.staff_id IS NOT NULL
     AND sd.staff_id = l.owner_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  IF v_deleted > 0 THEN
    PERFORM public.write_audit_log(
      NULL,
      'system',
      'v27a_cleanup_self_staff_delegations',
      'staff_delegations',
      'v27a_bulk_cleanup',
      jsonb_build_object(
        'workspace', 'super_admin',
        'details', format('Sprint v27a: removed %s legacy self-delegation row(s) (staff_id = listing owner)', v_deleted),
        'deleted_count', v_deleted
      )
    );
  END IF;
END;
$$;

-- 2B-iii. Backfill: every pre-v27a row was owner-granted and already live, so treat
--         it as accepted (keeps existing active staff intact).
UPDATE public.staff_delegations
   SET invited_at   = COALESCE(invited_at, granted_at, now()),
       accepted_at  = COALESCE(accepted_at, granted_at, now()),
       responded_at = COALESCE(responded_at, granted_at, now())
 WHERE accepted_at IS NULL
   AND COALESCE(status, 'active') NOT IN ('pending', 'declined');

-- 2B-iv. Re-enable exactly the v18a triggers disabled in 2B-i
DO $$
DECLARE
  v_trg record;
BEGIN
  FOR v_trg IN SELECT tgname FROM _v27a_disabled_staff_triggers LOOP
    EXECUTE format('ALTER TABLE public.staff_delegations ENABLE TRIGGER %I', v_trg.tgname);
  END LOOP;
  DELETE FROM _v27a_disabled_staff_triggers;
END;
$$;

-- 2C. Status constraint (+ 'pending', 'declined')
DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'staff_delegations'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.staff_delegations DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.staff_delegations
    ADD CONSTRAINT staff_delegations_status_v27a_check CHECK (
      status IN (
        'pending',
        'active',
        'declined',
        'suspended',
        'suspended_parent_closed',
        'revoked',
        'frozen_by_transfer',
        'inactive'
      )
    );
END;
$$;

ALTER TABLE public.staff_delegations ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE public.staff_delegations ALTER COLUMN invited_at SET DEFAULT now();

-- 2D. Invite gate (BEFORE INSERT/UPDATE; fires before the v18a quota/audit trigger
--     because BEFORE triggers run in name order: trg_a00_* < trg_enforce_*).
--     SECURITY INVOKER so `current_user` reflects the real caller: client sessions
--     ('authenticated'/'anon') are gated; trusted SECURITY DEFINER RPCs
--     (respond_to_staff_delegation), service_role and migrations pass through.
CREATE OR REPLACE FUNCTION public.gate_staff_delegation_invite_v27a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.invited_at := COALESCE(NEW.invited_at, now());
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Owner-created delegations always start as an invitation
    NEW.status       := 'pending';
    NEW.invited_at   := now();
    NEW.responded_at := NULL;
    NEW.accepted_at  := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE from a client session (owners / admins via RLS; staff cannot UPDATE).
  -- Acceptance timestamps are system-managed.
  NEW.accepted_at  := OLD.accepted_at;
  NEW.responded_at := OLD.responded_at;
  NEW.invited_at   := OLD.invited_at;

  IF COALESCE(NEW.status, 'pending') = 'active'
     AND COALESCE(OLD.status, '') IS DISTINCT FROM 'active' THEN
    -- Only rows the staff member previously accepted (e.g. suspended -> active)
    -- may be re-activated by the owner. Everything else becomes a fresh invite.
    IF OLD.accepted_at IS NULL
       OR COALESCE(OLD.status, '') IN ('pending', 'declined', 'revoked') THEN
      NEW.status       := 'pending';
      NEW.invited_at   := now();
      NEW.responded_at := NULL;
      NEW.accepted_at  := NULL;
    END IF;
  END IF;

  -- Re-inviting a declined/revoked row explicitly
  IF COALESCE(NEW.status, '') = 'pending'
     AND COALESCE(OLD.status, '') IN ('declined', 'revoked') THEN
    NEW.invited_at   := now();
    NEW.responded_at := NULL;
    NEW.accepted_at  := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_a00_v27a_staff_invite_gate ON public.staff_delegations;
CREATE TRIGGER trg_a00_v27a_staff_invite_gate
  BEFORE INSERT OR UPDATE ON public.staff_delegations
  FOR EACH ROW
  EXECUTE FUNCTION public.gate_staff_delegation_invite_v27a();

CREATE INDEX IF NOT EXISTS idx_staff_delegations_staff_pending_v27a
  ON public.staff_delegations (staff_id)
  WHERE status = 'pending';

-- 2E. Invitee response RPC
CREATE OR REPLACE FUNCTION public.respond_to_staff_delegation(
  p_delegation_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_row public.staff_delegations%ROWTYPE;
  v_listing_title text := 'your business';
  v_owner_id uuid;
  v_staff_name text;
  v_new_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to respond to this invitation.'
      USING ERRCODE = '28000';
  END IF;

  IF v_action NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Invalid action "%". Use accept or decline.', p_action
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM public.staff_delegations
   WHERE id = p_delegation_id
   FOR UPDATE;

  IF NOT FOUND OR v_row.staff_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'This staff invitation was not found for your account.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_row.status, '') <> 'pending' THEN
    RAISE EXCEPTION 'This invitation is no longer pending (current status: %).', COALESCE(v_row.status, 'unknown')
      USING ERRCODE = '22023';
  END IF;

  v_new_status := CASE WHEN v_action = 'accept' THEN 'active' ELSE 'declined' END;

  -- Compatibility with enforce_and_audit_staff_delegation_v18a() (verified v27a):
  -- it has no owner/auth.uid() gate on UPDATE; it only raises for a missing listing,
  -- self-delegation (staff_id = owner) and, when a row becomes 'active' for a
  -- non-super-admin caller, plan staffing / max_staff seat limits. This UPDATE only
  -- changes status + response timestamps (never staff_id / listing_id / permissions),
  -- so 'decline' always passes and 'accept' passes unless the owner's seats are full
  -- (the intended P0001 "Staff seat quota reached" error is surfaced to the invitee).
  -- RLS is bypassed because this function is SECURITY DEFINER, and the v27a invite
  -- gate is a no-op here because current_user is the function owner.
  UPDATE public.staff_delegations
     SET status       = v_new_status,
         responded_at = now(),
         accepted_at  = CASE WHEN v_action = 'accept' THEN now() ELSE NULL END,
         updated_at   = now()
   WHERE id = p_delegation_id;

  SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id)
    INTO v_listing_title, v_owner_id
    FROM public.listings l
   WHERE l.id = v_row.listing_id;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'Your invited team member')
    INTO v_staff_name
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_owner_id IS NOT NULL THEN
    PERFORM public._dispatch_notification_v22a(
      p_user_id         => v_owner_id,
      p_title           => CASE
        WHEN v_action = 'accept' THEN 'Staff Invite Accepted: ' || v_listing_title
        ELSE 'Staff Invite Declined: ' || v_listing_title
      END,
      p_message         => CASE
        WHEN v_action = 'accept' THEN COALESCE(v_staff_name, 'Your team member') || ' accepted your staff invitation and now has access to ' || v_listing_title || '.'
        ELSE COALESCE(v_staff_name, 'Your team member') || ' declined your staff invitation for ' || v_listing_title || '.'
      END,
      p_category        => 'team_staff',
      p_priority        => 'normal',
      p_role_scope      => 'owner',
      p_action_url      => '/workspace/owner',
      p_metadata        => jsonb_build_object(
        'table', 'staff_delegations',
        'entity_id', p_delegation_id::text,
        'status', v_new_status,
        'kind', 'staff_invite_response'
      ),
      p_link_listing_id => v_row.listing_id
    );
  END IF;

  PERFORM public.write_audit_log(
    v_uid,
    'staff',
    CASE WHEN v_action = 'accept' THEN 'accept_staff_invite' ELSE 'decline_staff_invite' END,
    'staff_delegations',
    p_delegation_id::text,
    jsonb_build_object(
      'workspace', 'staff',
      'target_name', v_listing_title,
      'details', 'Staff invitation ' || v_new_status || ' for ' || v_listing_title,
      'listing_id', v_row.listing_id::text,
      'owner_id', v_owner_id::text,
      'status', v_new_status
    )
  );

  RETURN jsonb_build_object(
    'id', p_delegation_id,
    'status', v_new_status,
    'listing_id', v_row.listing_id,
    'listing_title', v_listing_title
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_staff_delegation(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.respond_to_staff_delegation(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.respond_to_staff_delegation(uuid, text) TO authenticated;

-- 2F. Invitee's pending invitations (listing title + inviter name)
CREATE OR REPLACE FUNCTION public.get_my_pending_staff_invites()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sd.id,
        'listing_id', sd.listing_id,
        'listing_title', COALESCE(l.title, 'Business Listing'),
        'listing_vertical', l.listing_vertical,
        'owner_id', COALESCE(sd.owner_id, l.owner_id),
        'owner_name', COALESCE(NULLIF(btrim(op.full_name), ''), NULLIF(btrim(op.username), ''), 'Business Owner'),
        'vertical_scopes', COALESCE(sd.vertical_scopes, '[]'::jsonb),
        'invited_at', COALESCE(sd.invited_at, sd.granted_at)
      )
      ORDER BY COALESCE(sd.invited_at, sd.granted_at) DESC NULLS LAST
    ),
    '[]'::jsonb
  )
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.profiles op ON op.id = COALESCE(sd.owner_id, l.owner_id)
  WHERE auth.uid() IS NOT NULL
    AND sd.staff_id = auth.uid()
    AND sd.status = 'pending'
    AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining');
$$;

REVOKE ALL ON FUNCTION public.get_my_pending_staff_invites() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_pending_staff_invites() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_pending_staff_invites() TO authenticated;

-- 2G. Notification fan-out: invitation copy for 'pending'; no self-notification
--     when the staff member answers (the RPC notifies the owner instead).
--     Body is identical to v26a apart from the staff_delegations branch.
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
       -- The invitee's own accept/decline: the owner is notified by the RPC
       AND v_target_user IS DISTINCT FROM auth.uid()
    THEN
      IF v_status = 'pending' THEN
        PERFORM public._dispatch_notification_v22a(
          p_user_id         => v_target_user,
          p_title           => 'You''ve been invited as staff at ' || v_listing_title,
          p_message         => 'Accept the invitation to get access to the Staff Desk for ' || v_listing_title || '. You can also decline it.',
          p_category        => 'team_staff',
          p_priority        => 'high',
          p_role_scope      => 'staff',
          p_action_url      => '/workspace?invites=1',
          p_metadata        => jsonb_build_object(
            'table', 'staff_delegations',
            'entity_id', v_id,
            'delegation_id', v_id,
            'status', v_status,
            'kind', 'staff_invite'
          ),
          p_link_listing_id => v_listing_id
        );
      ELSE
        PERFORM public._dispatch_notification_v22a(
          p_user_id         => v_target_user,
          p_title           => CASE
            WHEN v_status = 'active' THEN 'Team Access Granted: ' || v_listing_title
            ELSE 'Team Access Updated (' || initcap(v_status) || '): ' || v_listing_title
          END,
          p_message         => CASE
            WHEN v_status = 'active' THEN 'Your staff access for ' || v_listing_title || ' is active. Open Staff Operations to manage queues.'
            WHEN v_old_status = 'pending' AND v_status = 'revoked' THEN 'The staff invitation for ' || v_listing_title || ' was cancelled by the owner.'
            ELSE 'Your staff delegation status for ' || v_listing_title || ' is now "' || v_status || '".'
          END,
          p_category        => 'team_staff',
          p_priority        => 'high',
          p_role_scope      => 'staff',
          p_action_url      => CASE WHEN v_status = 'active' THEN '/workspace?hat=staff' ELSE '/workspace' END,
          p_metadata        => jsonb_build_object('table', 'staff_delegations', 'entity_id', v_id, 'status', v_status),
          p_link_listing_id => v_listing_id
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
