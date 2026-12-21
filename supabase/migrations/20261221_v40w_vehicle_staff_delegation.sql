-- =============================================================================
-- Migration: 20261221_v40w_vehicle_staff_delegation.sql
-- Purpose:
--   1. Bridge public.staff_delegations to standalone public.vehicle_listings via
--      vehicle_listing_id (listing_id nullable with CHECK either target set)
--      + partial unique index preventing duplicate active/pending vehicle invites.
--   2. Update RLS policies, enforce_and_audit_staff_delegation_v18a,
--      respond_to_staff_delegation, leave_staff_assignment,
--      trg_fn_v22a_billing_and_team, get_owner_workspace_summary, and
--      can_manage_vehicle_or_bus_route to support standalone vehicle_listing_id.
--   3. Extend Mediator visibility & verification RPC (mediator_verify_upi_payment)
--      + payment_intents SELECT policy to include 'bus_ticket' so Mediators can
--      approve/reject bus ticket Protected UPI proofs (e.g. DD-PAY-CF9BBB).
--
-- Security & Hosted-Supabase Guardrails:
--   - Zero current_user inside SECURITY DEFINER functions.
--   - All SECURITY DEFINER functions set search_path = public, pg_temp.
--   - Checks auth.uid() and coalesce(auth.jwt() ->> 'role', '').
--   - 100% idempotent; touches only project-owned objects.
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. EXTEND public.staff_delegations WITH vehicle_listing_id
-- =============================================================================

ALTER TABLE public.staff_delegations
  ADD COLUMN IF NOT EXISTS vehicle_listing_id uuid;

ALTER TABLE public.staff_delegations
  ALTER COLUMN listing_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_delegations_vehicle_listing_id_v40w_fkey'
  ) THEN
    ALTER TABLE public.staff_delegations
      ADD CONSTRAINT staff_delegations_vehicle_listing_id_v40w_fkey
      FOREIGN KEY (vehicle_listing_id) REFERENCES public.vehicle_listings(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_delegations_target_v40w_chk'
  ) THEN
    ALTER TABLE public.staff_delegations
      ADD CONSTRAINT staff_delegations_target_v40w_chk
      CHECK (listing_id IS NOT NULL OR vehicle_listing_id IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_delegations_vehicle_listing_id_v40w
  ON public.staff_delegations (vehicle_listing_id)
  WHERE vehicle_listing_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_delegations_unique_active_vehicle_v40w
  ON public.staff_delegations (staff_id, vehicle_listing_id)
  WHERE vehicle_listing_id IS NOT NULL
    AND staff_id IS NOT NULL
    AND status IN ('pending', 'pending_acceptance', 'active');

-- =============================================================================
-- §2. UPDATE RLS POLICIES ON public.staff_delegations
-- =============================================================================

DROP POLICY IF EXISTS staff_delegations_v18a_select ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_select
  ON public.staff_delegations
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      staff_id = auth.uid()
      OR owner_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = staff_delegations.listing_id
          AND l.owner_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = staff_delegations.vehicle_listing_id
          AND vl.owner_id = auth.uid()
      )
      OR public.is_pnd_admin(auth.uid())
    )
  );

DROP POLICY IF EXISTS staff_delegations_v18a_insert ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_insert
  ON public.staff_delegations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = staff_delegations.listing_id
          AND l.owner_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = staff_delegations.vehicle_listing_id
          AND vl.owner_id = auth.uid()
      )
      OR public.is_super_admin()
    )
  );

DROP POLICY IF EXISTS staff_delegations_v18a_update ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_update
  ON public.staff_delegations
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = staff_delegations.listing_id
          AND l.owner_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = staff_delegations.vehicle_listing_id
          AND vl.owner_id = auth.uid()
      )
      OR public.is_super_admin()
    )
  )
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = staff_delegations.listing_id
          AND l.owner_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = staff_delegations.vehicle_listing_id
          AND vl.owner_id = auth.uid()
      )
      OR public.is_super_admin()
    )
  );

DROP POLICY IF EXISTS staff_delegations_v18a_delete ON public.staff_delegations;
CREATE POLICY staff_delegations_v18a_delete
  ON public.staff_delegations
  FOR DELETE
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = staff_delegations.listing_id
          AND l.owner_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.vehicle_listings vl
        WHERE vl.id = staff_delegations.vehicle_listing_id
          AND vl.owner_id = auth.uid()
      )
      OR public.is_super_admin()
    )
  );

-- =============================================================================
-- §3. UPDATE enforce_and_audit_staff_delegation_v18a TRIGGER
-- =============================================================================

CREATE OR REPLACE FUNCTION public.enforce_and_audit_staff_delegation_v18a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_listing_id uuid := COALESCE(NEW.listing_id, OLD.listing_id);
  v_vehicle_listing_id uuid := COALESCE(NEW.vehicle_listing_id, OLD.vehicle_listing_id);
  v_owner_id uuid;
  v_target_title text;
  v_ent jsonb;
  v_staffing_enabled boolean := true;
  v_raw_limit text;
  v_max_staff integer := NULL;
  v_current_active_staff integer := 0;
  v_is_activating boolean := false;
  v_is_inviting boolean := false;
  v_actor_id uuid := auth.uid();
  v_actor_role text := 'owner';
BEGIN
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    IF NEW.listing_id IS NOT NULL THEN
      SELECT l.owner_id, l.title
        INTO v_owner_id, v_target_title
      FROM public.listings l
      WHERE l.id = NEW.listing_id;
    ELSIF NEW.vehicle_listing_id IS NOT NULL THEN
      SELECT vl.owner_id, vl.title
        INTO v_owner_id, v_target_title
      FROM public.vehicle_listings vl
      WHERE vl.id = NEW.vehicle_listing_id;
    END IF;

    IF v_owner_id IS NULL THEN
      RAISE EXCEPTION 'Cannot assign staff to a non-existent listing or vehicle.'
        USING ERRCODE = 'P0002';
    END IF;

    IF NEW.staff_id = v_owner_id THEN
      RAISE EXCEPTION 'The owner already has full access and cannot be added as delegated staff.'
        USING ERRCODE = '22023';
    END IF;

    NEW.owner_id := v_owner_id;
    NEW.granted_by_owner_id := COALESCE(NEW.granted_by_owner_id, v_actor_id, v_owner_id);
    NEW.updated_at := now();

    v_is_activating :=
      COALESCE(NEW.status, 'active') = 'active'
      AND (
        TG_OP = 'INSERT'
        OR COALESCE(OLD.status, '') <> 'active'
        OR OLD.staff_id IS DISTINCT FROM NEW.staff_id
        OR OLD.listing_id IS DISTINCT FROM NEW.listing_id
        OR OLD.vehicle_listing_id IS DISTINCT FROM NEW.vehicle_listing_id
      );

    v_is_inviting :=
      COALESCE(NEW.status, 'active') IN ('pending', 'pending_acceptance', 'invited')
      AND (
        TG_OP = 'INSERT'
        OR OLD.listing_id IS DISTINCT FROM NEW.listing_id
        OR OLD.vehicle_listing_id IS DISTINCT FROM NEW.vehicle_listing_id
        OR COALESCE(OLD.status, '') NOT IN ('pending', 'pending_acceptance', 'invited')
      );

    IF (v_is_activating OR v_is_inviting) AND NOT public.is_super_admin() THEN
      IF NEW.listing_id IS NOT NULL THEN
        v_ent := public._v40q1_staffing_entitlements_for_listing(v_owner_id, NEW.listing_id);
      ELSE
        v_ent := public.get_effective_entitlements(v_owner_id, NULL);
      END IF;

      v_staffing_enabled := COALESCE(
        (v_ent #>> '{staffing,enabled}')::boolean,
        (v_ent #>> '{features,staff_delegation}')::boolean,
        false
      );

      v_raw_limit := COALESCE(
        v_ent #>> '{staffing,max_staff}',
        v_ent #>> '{staffing,limit}',
        v_ent #>> '{limits,max_staff_members}'
      );

      IF v_raw_limit IS NOT NULL AND v_raw_limit ~ '^-?[0-9]+$' THEN
        v_max_staff := v_raw_limit::integer;
        IF v_max_staff < 0 OR v_max_staff >= 9999 THEN
          v_max_staff := NULL;
        END IF;
      END IF;

      IF NOT v_staffing_enabled OR (v_max_staff IS NOT NULL AND v_max_staff = 0) THEN
        RAISE EXCEPTION 'Delegated staff seats are not enabled for "%" on your current subscription plan. Upgrade your plan or stack the +3 Staff Seats Add-On to add team members.',
          COALESCE(v_target_title, 'this listing')
          USING ERRCODE = 'P0001';
      END IF;

      IF v_is_activating AND v_max_staff IS NOT NULL THEN
        SELECT COUNT(DISTINCT sd.staff_id)::integer
          INTO v_current_active_staff
        FROM public.staff_delegations sd
        LEFT JOIN public.listings l ON l.id = sd.listing_id
        LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
        WHERE COALESCE(sd.owner_id, l.owner_id, vl.owner_id) = v_owner_id
          AND COALESCE(sd.status, 'active') = 'active'
          AND sd.id IS DISTINCT FROM NEW.id
          AND sd.staff_id IS DISTINCT FROM NEW.staff_id;

        IF v_current_active_staff >= v_max_staff THEN
          RAISE EXCEPTION 'Staff seat quota reached (% / % active staff members across your account). Upgrade your subscription plan or stack the +3 Staff Seats Add-On to add more delegated staff.',
            v_current_active_staff,
            v_max_staff
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    IF public.is_super_admin() THEN
      v_actor_role := 'super_admin';
    END IF;

    INSERT INTO public.audit_logs (
      actor_id, actor_role, workspace, action, target_table, target_id, details, metadata
    )
    VALUES (
      v_actor_id,
      v_actor_role,
      'owner_workspace',
      CASE
        WHEN TG_OP = 'INSERT' THEN 'grant_staff_delegation'
        WHEN TG_OP = 'DELETE' THEN 'revoke_staff_delegation'
        WHEN COALESCE(NEW.status, 'active') <> 'active' THEN 'deactivate_staff_delegation'
        ELSE 'update_staff_delegation'
      END,
      'staff_delegations',
      COALESCE(NEW.id, OLD.id)::text,
      CASE
        WHEN TG_OP = 'INSERT' THEN 'Granted delegated staff access on ' || COALESCE(v_target_title, COALESCE(v_listing_id::text, v_vehicle_listing_id::text, ''))
        WHEN TG_OP = 'DELETE' THEN 'Removed delegated staff access on ' || COALESCE(v_listing_id::text, v_vehicle_listing_id::text, '')
        ELSE 'Updated delegated staff permissions/status on ' || COALESCE(v_target_title, COALESCE(v_listing_id::text, v_vehicle_listing_id::text, ''))
      END,
      jsonb_build_object(
        'listing_id', v_listing_id::text,
        'vehicle_listing_id', v_vehicle_listing_id::text,
        'staff_id', COALESCE(NEW.staff_id, OLD.staff_id)::text,
        'status', CASE WHEN TG_OP = 'DELETE' THEN 'deleted' ELSE COALESCE(NEW.status, 'active') END,
        'permissions', CASE WHEN TG_OP = 'DELETE' THEN COALESCE(OLD.permissions, '{}'::jsonb) ELSE COALESCE(NEW.permissions, '{}'::jsonb) END,
        'vertical_scopes', CASE WHEN TG_OP = 'DELETE' THEN COALESCE(OLD.vertical_scopes, '[]'::jsonb) ELSE COALESCE(NEW.vertical_scopes, '[]'::jsonb) END
      )
    );
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

-- =============================================================================
-- §4. UPDATE respond_to_staff_delegation, leave_staff_assignment & NOTIF TRIGGER
-- =============================================================================

CREATE OR REPLACE FUNCTION public.respond_to_staff_delegation(p_delegation_id uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_row public.staff_delegations%ROWTYPE;
  v_target_title text := 'your business';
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

  IF COALESCE(v_row.status, '') NOT IN ('pending', 'pending_acceptance') THEN
    RAISE EXCEPTION 'This invitation is no longer pending (current status: %).', COALESCE(v_row.status, 'unknown')
      USING ERRCODE = '22023';
  END IF;

  v_new_status := CASE WHEN v_action = 'accept' THEN 'active' ELSE 'declined' END;

  UPDATE public.staff_delegations
     SET status       = v_new_status,
         responded_at = now(),
         accepted_at  = CASE WHEN v_action = 'accept' THEN now() ELSE NULL END,
         updated_at   = now()
   WHERE id = p_delegation_id;

  IF v_row.listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id)
      INTO v_target_title, v_owner_id
      FROM public.listings l
     WHERE l.id = v_row.listing_id;
  ELSIF v_row.vehicle_listing_id IS NOT NULL THEN
    SELECT COALESCE(vl.title, 'your vehicle'), COALESCE(v_row.owner_id, vl.owner_id)
      INTO v_target_title, v_owner_id
      FROM public.vehicle_listings vl
     WHERE vl.id = v_row.vehicle_listing_id;
  END IF;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'Your invited team member')
    INTO v_staff_name
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_owner_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (
        user_id, recipient_id, title, message, type, category, is_read, action_url, metadata
      )
      VALUES (
        v_owner_id,
        v_owner_id,
        CASE
          WHEN v_action = 'accept' THEN 'Staff Invite Accepted: ' || v_target_title
          ELSE 'Staff Invite Declined: ' || v_target_title
        END,
        CASE
          WHEN v_action = 'accept' THEN COALESCE(v_staff_name, 'Your team member') || ' accepted your staff invitation and now has access to ' || v_target_title || '.'
          ELSE COALESCE(v_staff_name, 'Your team member') || ' declined your staff invitation for ' || v_target_title || '.'
        END,
        'team_staff',
        'team_staff',
        false,
        '/workspace/owner',
        jsonb_build_object(
          'table', 'staff_delegations',
          'entity_id', p_delegation_id::text,
          'listing_id', v_row.listing_id::text,
          'vehicle_listing_id', v_row.vehicle_listing_id::text,
          'status', v_new_status,
          'kind', 'staff_invite_response'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      'staff',
      CASE WHEN v_action = 'accept' THEN 'accept_staff_invite' ELSE 'decline_staff_invite' END,
      'staff_delegations',
      p_delegation_id::text,
      jsonb_build_object(
        'workspace', 'staff',
        'target_name', v_target_title,
        'details', 'Staff invitation ' || v_new_status || ' for ' || v_target_title,
        'listing_id', v_row.listing_id::text,
        'vehicle_listing_id', v_row.vehicle_listing_id::text,
        'owner_id', v_owner_id::text,
        'status', v_new_status
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'id', p_delegation_id,
    'status', v_new_status,
    'listing_id', v_row.listing_id,
    'vehicle_listing_id', v_row.vehicle_listing_id,
    'listing_title', v_target_title
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.leave_staff_assignment(p_delegation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.staff_delegations%ROWTYPE;
  v_target_title text := 'your business';
  v_owner_id uuid;
  v_staff_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to leave this assignment.'
      USING ERRCODE = '28000';
  END IF;

  IF p_delegation_id IS NULL THEN
    RAISE EXCEPTION 'Delegation ID is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM public.staff_delegations
   WHERE id = p_delegation_id
   FOR UPDATE;

  IF NOT FOUND OR v_row.staff_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Staff assignment not found for your account.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_row.status, '') IN ('left_by_staff', 'revoked', 'declined') THEN
    RETURN jsonb_build_object(
      'id', p_delegation_id,
      'listing_id', v_row.listing_id,
      'vehicle_listing_id', v_row.vehicle_listing_id,
      'status', v_row.status
    );
  END IF;

  UPDATE public.staff_delegations
     SET status       = 'left_by_staff',
         responded_at = now(),
         updated_at   = now()
   WHERE id = p_delegation_id;

  IF v_row.listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id)
      INTO v_target_title, v_owner_id
      FROM public.listings l
     WHERE l.id = v_row.listing_id;
  ELSIF v_row.vehicle_listing_id IS NOT NULL THEN
    SELECT COALESCE(vl.title, 'your vehicle'), COALESCE(v_row.owner_id, vl.owner_id)
      INTO v_target_title, v_owner_id
      FROM public.vehicle_listings vl
     WHERE vl.id = v_row.vehicle_listing_id;
  END IF;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'A team member')
    INTO v_staff_name
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_owner_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (
        user_id, recipient_id, title, message, type, category, is_read, action_url, metadata
      )
      VALUES (
        v_owner_id,
        v_owner_id,
        'Staff Member Left: ' || v_target_title,
        COALESCE(v_staff_name, 'A team member') || ' voluntarily left their delegated staff assignment for ' || v_target_title || '.',
        'team_staff',
        'team_staff',
        false,
        '/workspace/owner',
        jsonb_build_object(
          'table', 'staff_delegations',
          'entity_id', p_delegation_id::text,
          'listing_id', v_row.listing_id::text,
          'vehicle_listing_id', v_row.vehicle_listing_id::text,
          'status', 'left_by_staff',
          'kind', 'staff_left_business'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      'staff',
      'leave_staff_assignment',
      'staff_delegations',
      p_delegation_id::text,
      jsonb_build_object(
        'workspace', 'staff',
        'target_name', v_target_title,
        'details', 'Staff member voluntarily left ' || v_target_title,
        'listing_id', v_row.listing_id::text,
        'vehicle_listing_id', v_row.vehicle_listing_id::text,
        'owner_id', v_owner_id::text,
        'status', 'left_by_staff'
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'id', p_delegation_id,
    'listing_id', v_row.listing_id,
    'vehicle_listing_id', v_row.vehicle_listing_id,
    'listing_title', v_target_title,
    'status', 'left_by_staff'
  );
END;
$function$;

-- Update notification trigger for vehicle_listing_id
DO $$
DECLARE
  v_def text;
  v_old text := $q$    IF v_listing_id IS NOT NULL THEN
      SELECT COALESCE(l.title, 'Business Workspace')
        INTO v_listing_title
        FROM public.listings l
       WHERE l.id = v_listing_id;
    END IF;$q$;
  v_new text := $q$    IF v_listing_id IS NOT NULL THEN
      SELECT COALESCE(l.title, 'Business Workspace')
        INTO v_listing_title
        FROM public.listings l
       WHERE l.id = v_listing_id;
    ELSIF NULLIF(v_new ->> 'vehicle_listing_id', '') IS NOT NULL THEN
      SELECT COALESCE(vl.title, 'Fleet Vehicle')
        INTO v_listing_title
        FROM public.vehicle_listings vl
       WHERE vl.id = (v_new ->> 'vehicle_listing_id')::uuid;
    END IF;$q$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'trg_fn_v22a_billing_and_team';

  IF v_def IS NOT NULL AND position('ELSIF NULLIF(v_new ->> ''vehicle_listing_id''' IN v_def) = 0 THEN
    -- Normalize CRLF to LF for reliable match
    v_def := replace(v_def, E'\r\n', E'\n');
    IF position(v_old IN v_def) > 0 THEN
      v_def := replace(v_def, v_old, v_new);
      EXECUTE v_def;
    END IF;
  END IF;
END $$;

-- =============================================================================
-- §5. UPDATE can_manage_vehicle_or_bus_route & get_owner_workspace_summary
-- =============================================================================

CREATE OR REPLACE FUNCTION public.can_manage_vehicle_or_bus_route(
  p_listing_id uuid DEFAULT NULL,
  p_vehicle_listing_id uuid DEFAULT NULL
)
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
        OR public.is_pnd_admin(auth.uid())
        OR (
          p_listing_id IS NOT NULL
          AND (
            public.can_manage_bus_listing_v33a(p_listing_id)
            OR EXISTS (
              SELECT 1 FROM public.listings l
              WHERE l.id = p_listing_id
                AND l.hub_id IS NOT NULL
                AND public.is_hub_manager_for(l.hub_id)
            )
          )
        )
        OR (
          p_vehicle_listing_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.vehicle_listings vl
            LEFT JOIN public.drivers d ON d.id = vl.driver_id
            WHERE vl.id = p_vehicle_listing_id
              AND (
                vl.owner_id = auth.uid()
                OR d.profile_id = auth.uid()
                OR (vl.origin_hub_id IS NOT NULL AND public.is_hub_manager_for(vl.origin_hub_id))
                OR EXISTS (
                  SELECT 1 FROM public.staff_delegations sd
                  WHERE sd.vehicle_listing_id = vl.id
                    AND sd.staff_id = auth.uid()
                    AND coalesce(sd.status, 'active') = 'active'
                )
                OR (
                  vl.linked_listing_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1 FROM public.staff_delegations sd
                    WHERE sd.listing_id = vl.linked_listing_id
                      AND sd.staff_id = auth.uid()
                      AND coalesce(sd.status, 'active') = 'active'
                  )
                )
                OR EXISTS (
                  SELECT 1 FROM public.staff_delegations sd
                  WHERE sd.owner_id = vl.owner_id
                    AND sd.staff_id = auth.uid()
                    AND coalesce(sd.status, 'active') = 'active'
                    AND (
                      coalesce(sd.vertical_scopes, '[]'::jsonb) ?| ARRAY['bookings', 'booking_checkin', 'vehicles', 'vehicle_fleet', 'fleet']
                      OR coalesce((sd.permissions ->> 'booking_checkin')::boolean, false)
                      OR coalesce((sd.permissions ->> 'manage_bookings')::boolean, false)
                      OR coalesce((sd.permissions ->> 'manage_vehicles')::boolean, false)
                      OR coalesce((sd.permissions ->> 'check_in')::boolean, false)
                    )
                )
              )
          )
        )
      )
    );
$$;

-- Patch get_owner_workspace_summary to count & return standalone vehicle_listing_id delegations
DO $$
DECLARE
  v_def text;
  v_old_caller text := $q$    SELECT EXISTS (
      SELECT 1
      FROM public.staff_delegations sd
      JOIN public.listings l ON l.id = sd.listing_id
      WHERE l.owner_id = v_owner_id
        AND sd.staff_id = v_caller_id
        AND COALESCE(sd.status, 'active') = 'active'
        AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    ) INTO v_is_staff_caller;$q$;
  v_new_caller text := $q$    SELECT EXISTS (
      SELECT 1
      FROM public.staff_delegations sd
      LEFT JOIN public.listings l ON l.id = sd.listing_id
      LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
      WHERE COALESCE(sd.owner_id, l.owner_id, vl.owner_id) = v_owner_id
        AND sd.staff_id = v_caller_id
        AND COALESCE(sd.status, 'active') = 'active'
        AND (
          (l.id IS NOT NULL AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining'))
          OR (vl.id IS NOT NULL AND COALESCE(vl.is_active, true) = true)
        )
    ) INTO v_is_staff_caller;$q$;

  v_old_used text := $q$  SELECT COUNT(DISTINCT sd.staff_id)::integer INTO v_used_staff
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE l.owner_id = v_owner_id
    AND COALESCE(sd.status, 'active') = 'active';$q$;
  v_new_used text := $q$  SELECT COUNT(DISTINCT sd.staff_id)::integer INTO v_used_staff
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  WHERE COALESCE(sd.owner_id, l.owner_id, vl.owner_id) = v_owner_id
    AND COALESCE(sd.status, 'active') = 'active';$q$;

  v_old_assign text := $q$  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sd.id,
        'listing_id', sd.listing_id,
        'listing_title', l.title,
        'listing_vertical', COALESCE(l.listing_vertical, 'general'),
        'parent_owner_id', l.owner_id,
        'parent_lifecycle_status', COALESCE(l.lifecycle_status, 'active'),
        'staff_id', sd.staff_id,
        'status', COALESCE(sd.status, 'active'),
        'permissions', COALESCE(sd.permissions, '{}'::jsonb),
        'vertical_scopes', COALESCE(sd.vertical_scopes, '["enquiries"]'::jsonb)
      )
      ORDER BY sd.granted_at DESC NULLS LAST
    ),
    '[]'::jsonb
  ) INTO v_staff_assignments
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE l.owner_id = v_owner_id
    AND COALESCE(sd.status, 'active') = 'active'
    AND (NOT v_is_staff_caller OR sd.staff_id = v_caller_id);$q$;
  v_new_assign text := $q$  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sd.id,
        'listing_id', sd.listing_id,
        'vehicle_listing_id', sd.vehicle_listing_id,
        'listing_title', COALESCE(l.title, vl.title, 'Fleet Vehicle'),
        'listing_vertical', CASE WHEN vl.id IS NOT NULL AND l.id IS NULL THEN 'vehicle_fleet' ELSE COALESCE(l.listing_vertical, 'general') END,
        'parent_owner_id', COALESCE(sd.owner_id, l.owner_id, vl.owner_id),
        'parent_lifecycle_status', CASE WHEN vl.id IS NOT NULL AND l.id IS NULL THEN CASE WHEN COALESCE(vl.is_active, true) THEN 'active' ELSE 'paused' END ELSE COALESCE(l.lifecycle_status, 'active') END,
        'staff_id', sd.staff_id,
        'status', COALESCE(sd.status, 'active'),
        'permissions', COALESCE(sd.permissions, '{}'::jsonb),
        'vertical_scopes', COALESCE(sd.vertical_scopes, '["enquiries"]'::jsonb)
      )
      ORDER BY sd.granted_at DESC NULLS LAST
    ),
    '[]'::jsonb
  ) INTO v_staff_assignments
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  WHERE COALESCE(sd.owner_id, l.owner_id, vl.owner_id) = v_owner_id
    AND COALESCE(sd.status, 'active') = 'active'
    AND (NOT v_is_staff_caller OR sd.staff_id = v_caller_id);$q$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'get_owner_workspace_summary';

  IF v_def IS NOT NULL THEN
    v_def := replace(v_def, E'\r\n', E'\n');
    v_def := replace(v_def, v_old_caller, v_new_caller);
    v_def := replace(v_def, v_old_used, v_new_used);
    v_def := replace(v_def, v_old_assign, v_new_assign);
    EXECUTE v_def;
  END IF;
END $$;

-- =============================================================================
-- §6. MEDIATOR bus_ticket PAYMENT VISIBILITY & VERIFICATION
-- =============================================================================

DROP POLICY IF EXISTS "Users view own payment intents and admins view all" ON public.payment_intents;
CREATE POLICY "Users view own payment intents and admins view all"
  ON public.payment_intents
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR public.is_pnd_admin(auth.uid())
    OR (
      public.is_pnd_mediator(auth.uid())
      AND purpose = ANY (ARRAY['pick_n_drop'::text, 'vehicle_booking'::text, 'bus_ticket'::text])
    )
  );

CREATE OR REPLACE FUNCTION public.mediator_verify_upi_payment(
  p_booking_id uuid,
  p_decision text,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := lower(trim(COALESCE(p_decision, '')));
  v_notes text := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_order public.delivery_orders%ROWTYPE;
  v_booking public.vehicle_bookings%ROWTYPE;
  v_bus public.bus_ticket_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_utr_ref text;
  v_proof_path text;
  v_has_escrow_tx boolean := false;
  v_target_id uuid := p_booking_id;
  v_domain text := NULL;
BEGIN
  IF v_uid IS NULL OR NOT public.is_pnd_mediator(v_uid) THEN
    RAISE EXCEPTION 'Forbidden: Only authorized Dispatch Mediators, Hub Managers, or Admins may verify UPI payments.'
      USING ERRCODE = '42501';
  END IF;

  IF v_decision NOT IN ('verify', 'reject') THEN
    RAISE EXCEPTION 'Invalid decision "%". Expected verify or reject.', p_decision
      USING ERRCODE = '22023';
  END IF;

  IF v_decision = 'reject' AND (v_notes IS NULL OR length(v_notes) < 3) THEN
    RAISE EXCEPTION 'A rejection reason (at least 3 characters) is mandatory when rejecting a UPI payment.'
      USING ERRCODE = '22023';
  END IF;

  -- Resolve target domain: delivery_orders -> vehicle_bookings -> bus_ticket_bookings -> payment_intents
  SELECT * INTO v_order FROM public.delivery_orders WHERE id = v_target_id FOR UPDATE;
  IF FOUND THEN
    v_domain := 'delivery_orders';
  ELSE
    SELECT * INTO v_booking FROM public.vehicle_bookings WHERE id = v_target_id FOR UPDATE;
    IF FOUND THEN
      v_domain := 'vehicle_bookings';
    ELSE
      SELECT * INTO v_bus FROM public.bus_ticket_bookings WHERE id = v_target_id FOR UPDATE;
      IF FOUND THEN
        v_domain := 'bus_ticket_bookings';
      ELSE
        SELECT * INTO v_intent
        FROM public.payment_intents
        WHERE id = v_target_id
          AND purpose IN ('pick_n_drop', 'vehicle_booking', 'bus_ticket')
        FOR UPDATE;

        IF FOUND THEN
          IF v_intent.purpose = 'pick_n_drop' THEN
            SELECT * INTO v_order FROM public.delivery_orders WHERE id = v_intent.reference_id FOR UPDATE;
            IF FOUND THEN v_domain := 'delivery_orders'; v_target_id := v_order.id; END IF;
          ELSIF v_intent.purpose = 'vehicle_booking' THEN
            SELECT * INTO v_booking FROM public.vehicle_bookings WHERE id = v_intent.reference_id FOR UPDATE;
            IF FOUND THEN v_domain := 'vehicle_bookings'; v_target_id := v_booking.id; END IF;
          ELSIF v_intent.purpose = 'bus_ticket' THEN
            SELECT * INTO v_bus FROM public.bus_ticket_bookings WHERE id = COALESCE(v_intent.bus_ticket_booking_id, v_intent.reference_id) FOR UPDATE;
            IF FOUND THEN v_domain := 'bus_ticket_bookings'; v_target_id := v_bus.id; END IF;
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_domain IS NULL THEN
    RAISE EXCEPTION 'Booking or payment record not found.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM public._v21a_assert_dispatch_hub_scope(
    v_uid,
    CASE
      WHEN v_domain = 'delivery_orders' THEN v_order.hub_id
      WHEN v_domain = 'vehicle_bookings' THEN v_booking.hub_id
      ELSE v_bus.hub_id
    END
  );

  -- ---- BUS TICKET BOOKING (v40-W) ----
  IF v_domain = 'bus_ticket_bookings' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE (v_bus.payment_intent_id IS NOT NULL AND id = v_bus.payment_intent_id)
         OR (purpose = 'bus_ticket' AND (bus_ticket_booking_id = v_bus.id OR reference_id = v_bus.id))
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    END IF;

    v_utr_ref := v_intent.upi_utr_ref;

    IF v_decision = 'verify' THEN
      IF v_bus.status NOT IN ('pending_payment', 'confirmed') THEN
        RAISE EXCEPTION 'Bus ticket % cannot be verified from status "%".', v_bus.booking_code, v_bus.status
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.bus_ticket_bookings
      SET status = 'confirmed',
          payment_intent_id = COALESCE(payment_intent_id, v_intent.id),
          updated_at = now()
      WHERE id = v_bus.id;

      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded',
            verified_by = v_uid,
            provider_payment_id = COALESCE(provider_payment_id, v_utr_ref),
            updated_at = now()
        WHERE id = v_intent.id;
      END IF;

      PERFORM public._log_mediator_audit_v19a(
        v_uid,
        'mediator_verify_upi_payment',
        'bus_ticket_bookings',
        v_bus.id::text,
        v_bus.booking_code,
        'Verified Protected UPI payment and confirmed bus ticket ' || v_bus.booking_code,
        jsonb_build_object(
          'decision', 'verify',
          'domain', 'bus_ticket',
          'booking_code', v_bus.booking_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_bus.total_fare_inr),
          'utr_ref', v_utr_ref,
          'notes', v_notes
        )
      );

      RETURN jsonb_build_object(
        'ok', true,
        'domain', 'bus_ticket',
        'booking_id', v_bus.id,
        'code', v_bus.booking_code,
        'status', 'confirmed',
        'verified_at', now()
      );
    ELSE
      UPDATE public.bus_ticket_bookings
      SET status = 'cancelled',
          updated_at = now()
      WHERE id = v_bus.id
        AND status = 'pending_payment';

      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents
        SET status = 'rejected',
            verified_by = v_uid,
            refund_notes = v_notes,
            updated_at = now()
        WHERE id = v_intent.id;
      END IF;

      PERFORM public._log_mediator_audit_v19a(
        v_uid,
        'mediator_reject_upi_payment',
        'bus_ticket_bookings',
        v_bus.id::text,
        v_bus.booking_code,
        'Rejected Protected UPI payment for bus ticket ' || v_bus.booking_code || ': ' || v_notes,
        jsonb_build_object(
          'decision', 'reject',
          'domain', 'bus_ticket',
          'booking_code', v_bus.booking_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_bus.total_fare_inr),
          'utr_ref', v_utr_ref,
          'reason', v_notes
        )
      );

      RETURN jsonb_build_object(
        'ok', true,
        'domain', 'bus_ticket',
        'booking_id', v_bus.id,
        'code', v_bus.booking_code,
        'status', 'cancelled',
        'rejected', true
      );
    END IF;
  END IF;

  -- ---- PICK N DROP DELIVERY ORDER ----
  IF v_domain = 'delivery_orders' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE purpose = 'pick_n_drop' AND reference_id = v_order.id
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;

    SELECT dt.upi_utr_ref, dt.payment_proof_path
      INTO v_utr_ref, v_proof_path
    FROM public.delivery_transactions dt
    WHERE dt.order_id = v_order.id AND dt.tx_type = 'upi_payment' AND dt.status IN ('active', 'verified')
    ORDER BY dt.created_at DESC LIMIT 1;

    v_utr_ref := COALESCE(v_utr_ref, v_intent.upi_utr_ref);
    v_proof_path := COALESCE(v_proof_path, v_intent.payment_proof_path);

    IF v_decision = 'verify' THEN
      IF v_order.status NOT IN ('awaiting_payment', 'payment_submitted', 'escrow_held') THEN
        RAISE EXCEPTION 'Order % cannot be verified from status "%".', v_order.order_code, v_order.status USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.delivery_orders
      SET status = 'escrow_held', mediator_id = COALESCE(mediator_id, v_uid),
          payment_verified_by = v_uid, payment_verified_at = now(), updated_at = now()
      WHERE id = v_order.id;
      UPDATE public.delivery_transactions
      SET status = 'verified'
      WHERE order_id = v_order.id AND tx_type = 'upi_payment' AND status = 'active';
      SELECT EXISTS (SELECT 1 FROM public.delivery_transactions WHERE order_id = v_order.id AND tx_type = 'escrow_hold') INTO v_has_escrow_tx;
      IF NOT v_has_escrow_tx THEN
        INSERT INTO public.delivery_transactions (order_id, tx_type, amount_inr, upi_utr_ref, payment_proof_path, recorded_by, status, notes)
        VALUES (v_order.id, 'escrow_hold', v_order.quoted_fare_inr, v_utr_ref, v_proof_path, v_uid, 'verified',
                COALESCE(v_notes, 'UPI UTR verified and Protected UPI funded by Dispatch Mediator'));
      END IF;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now()
        WHERE id = v_intent.id;
      END IF;
      INSERT INTO public.delivery_order_events (order_id, actor_id, event_type, payload)
      VALUES (v_order.id, v_uid, 'escrow_held', jsonb_build_object('utr_ref', v_utr_ref, 'amount_inr', v_order.quoted_fare_inr, 'notes', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'delivery_orders', v_order.id::text, v_order.order_code,
        'Verified UPI payment and funded Protected UPI for ' || v_order.order_code,
        jsonb_build_object('decision', 'verify', 'domain', 'pick_n_drop', 'order_code', v_order.order_code, 'amount_inr', v_order.quoted_fare_inr, 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'pick_n_drop', 'booking_id', v_order.id, 'code', v_order.order_code, 'status', 'escrow_held', 'verified_at', now());
    ELSE
      UPDATE public.delivery_orders
      SET status = 'awaiting_payment', mediator_id = COALESCE(mediator_id, v_uid), dispute_reason = v_notes, updated_at = now()
      WHERE id = v_order.id AND status IN ('awaiting_payment', 'payment_submitted');
      UPDATE public.delivery_transactions
      SET status = 'rejected', notes = COALESCE(notes || ' | ', '') || 'Rejected by Mediator: ' || v_notes
      WHERE order_id = v_order.id AND tx_type = 'upi_payment' AND status = 'active';
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents
        SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now()
        WHERE id = v_intent.id;
      END IF;
      INSERT INTO public.delivery_order_events (order_id, actor_id, event_type, payload)
      VALUES (v_order.id, v_uid, 'upi_payment_rejected', jsonb_build_object('utr_ref', v_utr_ref, 'reason', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'delivery_orders', v_order.id::text, v_order.order_code,
        'Rejected UPI payment for ' || v_order.order_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'pick_n_drop', 'order_code', v_order.order_code, 'amount_inr', v_order.quoted_fare_inr, 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'pick_n_drop', 'booking_id', v_order.id, 'code', v_order.order_code, 'status', 'awaiting_payment', 'rejected', true);
    END IF;
  END IF;

  -- ---- SCHEDULED VEHICLE BOOKING ----
  IF v_intent.id IS NULL THEN
    SELECT * INTO v_intent
    FROM public.payment_intents
    WHERE (v_booking.payment_intent_id IS NOT NULL AND id = v_booking.payment_intent_id)
       OR (purpose = 'vehicle_booking' AND reference_id = v_booking.id)
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  END IF;

  v_utr_ref := v_intent.upi_utr_ref;

  IF v_decision = 'verify' THEN
    IF v_booking.status NOT IN ('soft_hold', 'pending_payment_confirm', 'confirmed') THEN
      RAISE EXCEPTION 'Vehicle booking % cannot be verified from status "%".', v_booking.booking_code, v_booking.status USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.vehicle_bookings
    SET status = 'confirmed', hold_expires_at = NULL, mediator_id = COALESCE(mediator_id, v_uid),
        payment_verified_by = v_uid, payment_verified_at = now(), escrow_status = 'escrow_held', updated_at = now()
    WHERE id = v_booking.id;
    IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
      UPDATE public.payment_intents
      SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now()
      WHERE id = v_intent.id;
    END IF;
    PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'vehicle_bookings', v_booking.id::text, v_booking.booking_code,
      'Verified UPI advance and confirmed vehicle booking ' || v_booking.booking_code,
      jsonb_build_object('decision', 'verify', 'domain', 'vehicle_booking', 'booking_code', v_booking.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_booking.advance_amount_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
    RETURN jsonb_build_object('ok', true, 'domain', 'vehicle_booking', 'booking_id', v_booking.id, 'code', v_booking.booking_code, 'status', 'confirmed', 'verified_at', now());
  ELSE
    UPDATE public.vehicle_bookings
    SET status = 'cancelled', hold_expires_at = NULL, mediator_id = COALESCE(mediator_id, v_uid),
        escrow_status = 'rejected', dispute_reason = v_notes, updated_at = now()
    WHERE id = v_booking.id AND status IN ('soft_hold', 'pending_payment_confirm');
    IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
      UPDATE public.payment_intents
      SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now()
      WHERE id = v_intent.id;
    END IF;
    PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'vehicle_bookings', v_booking.id::text, v_booking.booking_code,
      'Rejected UPI payment for vehicle booking ' || v_booking.booking_code || ': ' || v_notes,
      jsonb_build_object('decision', 'reject', 'domain', 'vehicle_booking', 'booking_code', v_booking.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_booking.advance_amount_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
    RETURN jsonb_build_object('ok', true, 'domain', 'vehicle_booking', 'booking_id', v_booking.id, 'code', v_booking.booking_code, 'status', 'cancelled', 'rejected', true);
  END IF;
END;
$function$;

-- Allow Dispatch Mediators / Hub Managers / Admins to read bus_ticket_bookings for UPI verification queue hydration
DROP POLICY IF EXISTS bus_ticket_bookings_passenger_select_v33a ON public.bus_ticket_bookings;
CREATE POLICY bus_ticket_bookings_passenger_select_v33a
  ON public.bus_ticket_bookings
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.can_manage_vehicle_or_bus_route(listing_id, vehicle_listing_id)
    OR public.is_pnd_mediator(auth.uid())
  );

-- Zero-trust vaulted boarding OTP verification (v37d/v40w)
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

  SELECT * INTO v_booking
  FROM public.bus_ticket_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus ticket booking not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(v_booking.listing_id, v_booking.vehicle_listing_id) THEN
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

  SELECT * INTO v_secret
  FROM public.bus_ticket_boarding_secrets
  WHERE booking_id = v_booking.id
  FOR UPDATE;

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
  SET status = 'boarded',
      boarded_at = now(),
      updated_at = now()
  WHERE id = v_booking.id
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking) - 'boarding_otp');
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_pending_staff_invites()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $function$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sd.id,
        'listing_id', sd.listing_id,
        'vehicle_listing_id', sd.vehicle_listing_id,
        'listing_title', COALESCE(l.title, vl.title, 'Fleet Vehicle'),
        'listing_vertical', CASE WHEN vl.id IS NOT NULL AND l.id IS NULL THEN 'vehicle_fleet' ELSE l.listing_vertical END,
        'owner_id', COALESCE(sd.owner_id, l.owner_id, vl.owner_id),
        'owner_name', COALESCE(NULLIF(btrim(op.full_name), ''), NULLIF(btrim(op.username), ''), 'Partner Owner'),
        'vertical_scopes', COALESCE(sd.vertical_scopes, '[]'::jsonb),
        'invited_at', COALESCE(sd.invited_at, sd.granted_at),
        'status', sd.status
      )
      ORDER BY COALESCE(sd.invited_at, sd.granted_at) DESC NULLS LAST
    ),
    '[]'::jsonb
  )
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  LEFT JOIN public.profiles op ON op.id = COALESCE(sd.owner_id, l.owner_id, vl.owner_id)
  WHERE auth.uid() IS NOT NULL
    AND sd.staff_id = auth.uid()
    AND sd.status IN ('pending', 'pending_acceptance')
    AND (
      (l.id IS NOT NULL AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining'))
      OR (vl.id IS NOT NULL AND COALESCE(vl.is_active, true) = true)
    );
$function$;

CREATE OR REPLACE FUNCTION public.get_user_operational_hats(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := COALESCE(p_user_id, auth.uid());
  v_role text := 'visitor';
  v_owned_listings integer := 0;
  v_owned_vehicles integer := 0;
  v_staff_assignments jsonb := '[]'::jsonb;
  v_pending_staff_invites integer := 0;
  v_driver_profile jsonb := NULL;
  v_managed_hubs jsonb := '[]'::jsonb;
BEGIN
  IF p_user_id IS NOT NULL
     AND p_user_id IS DISTINCT FROM auth.uid()
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: you may only load your own operational hats.'
      USING ERRCODE = '42501';
  END IF;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'platform_role', 'visitor',
      'owned_listings_count', 0,
      'owned_vehicles_count', 0,
      'active_staff_assignments', '[]'::jsonb,
      'pending_staff_invites_count', 0,
      'driver_profile', NULL,
      'managed_hubs', '[]'::jsonb
    );
  END IF;

  SELECT lower(COALESCE(role, 'visitor')) INTO v_role FROM public.profiles WHERE id = v_uid;
  SELECT COUNT(*)::integer INTO v_owned_listings FROM public.listings WHERE owner_id = v_uid AND COALESCE(lifecycle_status, 'active') <> 'archived_by_owner';
  SELECT COUNT(*)::integer INTO v_owned_vehicles FROM public.vehicle_listings WHERE owner_id = v_uid;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', sd.id,
      'listing_id', sd.listing_id,
      'vehicle_listing_id', sd.vehicle_listing_id,
      'listing_title', COALESCE(l.title, vl.title, 'Fleet Vehicle'),
      'listing_vertical', CASE WHEN vl.id IS NOT NULL AND l.id IS NULL THEN 'vehicle_fleet' ELSE COALESCE(l.listing_vertical, 'general') END,
      'vertical_scopes', sd.vertical_scopes,
      'status', sd.status
    )
  ), '[]'::jsonb)
    INTO v_staff_assignments
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, 'active') = 'active'
    AND ((l.id IS NOT NULL AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')) OR (vl.id IS NOT NULL AND COALESCE(vl.is_active, true) = true));

  SELECT COUNT(*)::integer INTO v_pending_staff_invites
  FROM public.staff_delegations sd
  LEFT JOIN public.listings l ON l.id = sd.listing_id
  LEFT JOIN public.vehicle_listings vl ON vl.id = sd.vehicle_listing_id
  WHERE sd.staff_id = v_uid
    AND COALESCE(sd.status, '') IN ('pending', 'pending_acceptance')
    AND ((l.id IS NOT NULL AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')) OR (vl.id IS NOT NULL AND COALESCE(vl.is_active, true) = true));

  SELECT jsonb_build_object('id', d.id, 'user_id', d.profile_id, 'profile_id', d.profile_id, 'hub_id', d.hub_id, 'vehicle_type', d.vehicle_type, 'vehicle_reg_no', d.vehicle_reg_no, 'kyc_status', d.kyc_status, 'kyc_verified', d.kyc_verified, 'is_online', d.is_online, 'is_active', d.is_active)
    INTO v_driver_profile FROM public.drivers d WHERE d.profile_id = v_uid AND d.is_active = true LIMIT 1;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('hub_id', hm.hub_id, 'hub_name', sh.name, 'hub_slug', sh.slug, 'can_confirm_manual_payments', hm.can_confirm_manual_payments, 'can_edit_rates', hm.can_edit_rates)), '[]'::jsonb)
    INTO v_managed_hubs FROM public.hub_managers hm JOIN public.service_hubs sh ON sh.id = hm.hub_id WHERE hm.profile_id = v_uid AND hm.is_active = true;

  RETURN jsonb_build_object(
    'platform_role', COALESCE(v_role, 'visitor'),
    'owned_listings_count', v_owned_listings,
    'owned_vehicles_count', v_owned_vehicles,
    'active_staff_assignments', v_staff_assignments,
    'pending_staff_invites_count', v_pending_staff_invites,
    'driver_profile', v_driver_profile,
    'managed_hubs', v_managed_hubs
  );
END;
$function$;

-- Resolve vehicle_listings.title for standalone bus_ticket_bookings notifications (v40-W)
DO $$
DECLARE
  v_def text;
  v_old text := $q$  IF v_listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'Local Business')
      INTO v_listing_title
      FROM public.listings l
     WHERE l.id = v_listing_id;
    v_listing_title := COALESCE(v_listing_title, 'Local Business');
  END IF;$q$;
  v_new text := $q$  IF v_listing_id IS NOT NULL THEN
    SELECT COALESCE(l.title, 'Local Business')
      INTO v_listing_title
      FROM public.listings l
     WHERE l.id = v_listing_id;
    v_listing_title := COALESCE(v_listing_title, 'Local Business');
  ELSIF NULLIF(v_new ->> 'vehicle_listing_id', '') IS NOT NULL THEN
    SELECT COALESCE(vl.title, 'Fleet Operator')
      INTO v_listing_title
      FROM public.vehicle_listings vl
     WHERE vl.id = (v_new ->> 'vehicle_listing_id')::uuid;
    v_listing_title := COALESCE(v_listing_title, 'Fleet Operator');
  END IF;$q$;
BEGIN
  SELECT pg_get_functiondef('public.trg_fn_v22a_orders_and_bookings()'::regprocedure) INTO v_def;
  IF v_def IS NOT NULL AND position('ELSIF NULLIF(v_new ->> ''vehicle_listing_id''' IN v_def) = 0 THEN
    v_def := replace(v_def, E'\r\n', E'\n');
    IF position(v_old IN v_def) > 0 THEN
      v_def := replace(v_def, v_old, v_new);
      EXECUTE v_def;
    END IF;
  END IF;
END $$;

COMMIT;
