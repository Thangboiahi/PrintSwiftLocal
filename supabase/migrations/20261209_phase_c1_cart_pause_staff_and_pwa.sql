-- =============================================================================
-- DD oodle — Phase C-1: Master Open/Temporarily Closed Switch, Staff Two-Way
-- Consent & Clean Exit RPCs (Hosted-Supabase Safe & 100% Idempotent)
-- =============================================================================
-- Covers:
--   1. `public.listings` temporary-closed columns + `set_listing_availability_status_c1`
--      RPC syncing `listings` and child vertical pause flags (`listing_shop_profiles`,
--      `listing_restaurant_profiles`, `listing_print_profiles`, `listing_hotel_profiles`).
--   2. `public.staff_delegations` widened status CHECK constraint adding
--      `'pending_acceptance'` and `'left_by_staff'` while preserving all live statuses.
--   3. Updated `gate_staff_delegation_invite_v27a()`, `get_my_pending_staff_invites()`,
--      `respond_to_staff_delegation()`, `respond_staff_invite()`, and new
--      `leave_staff_assignment(p_delegation_id uuid)` notifying the business owner.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. MASTER OPEN / TEMPORARILY CLOSED STATUS ON LISTINGS + CHILD SYNC RPC
-- =============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS is_temporarily_closed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS temporary_closed_until timestamptz,
  ADD COLUMN IF NOT EXISTS temporary_closed_reason text;

CREATE INDEX IF NOT EXISTS idx_listings_temp_closed_until_c1
  ON public.listings (temporary_closed_until)
  WHERE is_temporarily_closed = true;

-- Ensure child vertical pause columns exist before set_listing_availability_status_c1 references them
DO $$
BEGIN
  IF to_regclass('public.listing_shop_profiles') IS NOT NULL THEN
    ALTER TABLE public.listing_shop_profiles
      ADD COLUMN IF NOT EXISTS is_accepting_orders boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS busy_until timestamptz,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
  END IF;

  IF to_regclass('public.listing_print_profiles') IS NOT NULL THEN
    ALTER TABLE public.listing_print_profiles
      ADD COLUMN IF NOT EXISTS is_accepting_orders boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS busy_until timestamptz,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
  END IF;

  IF to_regclass('public.listing_restaurant_profiles') IS NOT NULL THEN
    ALTER TABLE public.listing_restaurant_profiles
      ADD COLUMN IF NOT EXISTS is_kitchen_open boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS kitchen_paused_until timestamptz,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_listing_availability_status_c1(
  p_listing_id uuid,
  p_mode text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_mode text := lower(btrim(COALESCE(p_mode, 'open')));
  v_reason text := NULLIF(left(btrim(COALESCE(p_reason, '')), 180), '');
  v_listing record;
  v_is_allowed boolean := false;
  v_is_closed boolean := false;
  v_until timestamptz := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to update business availability.'
      USING ERRCODE = '28000';
  END IF;

  IF p_listing_id IS NULL THEN
    RAISE EXCEPTION 'Listing ID is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_mode NOT IN ('open', 'pause_1h', 'closed_today', 'closed_indefinite') THEN
    RAISE EXCEPTION 'Invalid availability mode "%". Use open, pause_1h, closed_today, or closed_indefinite.', p_mode
      USING ERRCODE = '22023';
  END IF;

  SELECT id, title, owner_id
  INTO v_listing
  FROM public.listings
  WHERE id = p_listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Authorize: listing owner, active delegated staff on this listing, or admin
  IF v_listing.owner_id = v_uid THEN
    v_is_allowed := true;
  ELSIF public.is_pnd_admin(v_uid) THEN
    v_is_allowed := true;
  ELSE
    v_is_allowed := public.staff_has_listing_grant(p_listing_id, NULL, NULL, v_uid);
  END IF;

  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'You do not have permission to change availability for this business.'
      USING ERRCODE = '42501';
  END IF;

  IF v_mode = 'open' THEN
    v_is_closed := false;
    v_until := NULL;
    v_reason := NULL;
  ELSIF v_mode = 'pause_1h' THEN
    v_is_closed := true;
    v_until := now() + interval '1 hour';
  ELSIF v_mode = 'closed_today' THEN
    v_is_closed := true;
    -- End of current calendar day in IST (Asia/Kolkata)
    v_until := (((now() AT TIME ZONE 'Asia/Kolkata')::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
  ELSE
    -- closed_indefinite
    v_is_closed := true;
    v_until := NULL;
  END IF;

  UPDATE public.listings
  SET
    is_temporarily_closed = v_is_closed,
    temporary_closed_until = v_until,
    temporary_closed_reason = v_reason,
    updated_at = now()
  WHERE id = p_listing_id;

  -- Sync child vertical pause flags so existing server-side order/booking checks honor the switch
  IF to_regclass('public.listing_shop_profiles') IS NOT NULL THEN
    BEGIN
      UPDATE public.listing_shop_profiles
      SET
        is_accepting_orders = CASE
          WHEN v_mode = 'open' THEN true
          WHEN v_mode = 'pause_1h' THEN true
          ELSE false
        END,
        busy_until = CASE
          WHEN v_is_closed THEN v_until
          ELSE NULL
        END,
        updated_at = now()
      WHERE listing_id = p_listing_id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF to_regclass('public.listing_restaurant_profiles') IS NOT NULL THEN
    BEGIN
      UPDATE public.listing_restaurant_profiles
      SET
        is_kitchen_open = CASE
          WHEN v_mode = 'open' THEN true
          WHEN v_mode = 'pause_1h' THEN true
          ELSE false
        END,
        kitchen_paused_until = CASE
          WHEN v_is_closed THEN v_until
          ELSE NULL
        END,
        updated_at = now()
      WHERE listing_id = p_listing_id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF to_regclass('public.listing_print_profiles') IS NOT NULL THEN
    BEGIN
      UPDATE public.listing_print_profiles
      SET
        is_accepting_orders = CASE
          WHEN v_mode = 'open' THEN true
          WHEN v_mode = 'pause_1h' THEN true
          ELSE false
        END,
        busy_until = CASE
          WHEN v_is_closed THEN v_until
          ELSE NULL
        END,
        updated_at = now()
      WHERE listing_id = p_listing_id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF to_regclass('public.listing_hotel_profiles') IS NOT NULL THEN
    BEGIN
      UPDATE public.listing_hotel_profiles
      SET
        is_accepting_bookings = NOT v_is_closed,
        updated_at = now()
      WHERE listing_id = p_listing_id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      CASE WHEN v_listing.owner_id = v_uid THEN 'owner' ELSE 'staff' END,
      'set_listing_availability_status',
      'listings',
      p_listing_id::text,
      jsonb_build_object(
        'workspace', CASE WHEN v_listing.owner_id = v_uid THEN 'owner' ELSE 'staff' END,
        'target_name', COALESCE(v_listing.title, 'Listing'),
        'mode', v_mode,
        'is_temporarily_closed', v_is_closed,
        'temporary_closed_until', v_until,
        'reason', v_reason
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'listing_id', p_listing_id,
    'mode', v_mode,
    'is_temporarily_closed', v_is_closed,
    'temporary_closed_until', v_until,
    'temporary_closed_reason', v_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_listing_availability_status_c1(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_listing_availability_status_c1(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_listing_availability_status_c1(uuid, text, text) TO authenticated;

-- =============================================================================
-- 2. STAFF TWO-WAY CONSENT & CLEAN EXIT ("LEAVE THIS BUSINESS")
-- =============================================================================

DO $$
DECLARE
  v_conname text;
BEGIN
  IF to_regclass('public.staff_delegations') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE public.staff_delegations
    ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS invited_at timestamptz,
    ADD COLUMN IF NOT EXISTS responded_at timestamptz,
    ADD COLUMN IF NOT EXISTS accepted_at timestamptz,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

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
    ADD CONSTRAINT staff_delegations_status_check CHECK (
      status IN (
        'pending',
        'pending_acceptance',
        'active',
        'declined',
        'left_by_staff',
        'suspended',
        'suspended_parent_closed',
        'paused_plan_expired',
        'revoked',
        'frozen_by_transfer',
        'inactive'
      )
    );
END;
$$;

-- Update v27a invite gate so 'left_by_staff' and 'pending_acceptance' always require fresh staff consent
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
    NEW.status       := 'pending';
    NEW.invited_at   := now();
    NEW.responded_at := NULL;
    NEW.accepted_at  := NULL;
    RETURN NEW;
  END IF;

  NEW.accepted_at  := OLD.accepted_at;
  NEW.responded_at := OLD.responded_at;
  NEW.invited_at   := OLD.invited_at;

  IF COALESCE(NEW.status, 'pending') = 'active'
     AND COALESCE(OLD.status, '') IS DISTINCT FROM 'active' THEN
    IF OLD.accepted_at IS NULL
       OR COALESCE(OLD.status, '') IN ('pending', 'pending_acceptance', 'declined', 'revoked', 'left_by_staff') THEN
      NEW.status       := 'pending';
      NEW.invited_at   := now();
      NEW.responded_at := NULL;
      NEW.accepted_at  := NULL;
    END IF;
  END IF;

  IF COALESCE(NEW.status, '') IN ('pending', 'pending_acceptance')
     AND COALESCE(OLD.status, '') IN ('declined', 'revoked', 'left_by_staff') THEN
    NEW.status       := 'pending';
    NEW.invited_at   := now();
    NEW.responded_at := NULL;
    NEW.accepted_at  := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP INDEX IF EXISTS public.idx_staff_delegations_staff_pending_v27a;
CREATE INDEX IF NOT EXISTS idx_staff_delegations_staff_pending_v27a
  ON public.staff_delegations (staff_id)
  WHERE status IN ('pending', 'pending_acceptance');

-- Update pending invites list RPC to recognize both 'pending' and 'pending_acceptance'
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
    AND sd.status IN ('pending', 'pending_acceptance')
    AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining');
$$;

REVOKE ALL ON FUNCTION public.get_my_pending_staff_invites() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_pending_staff_invites() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_pending_staff_invites() TO authenticated;

-- Update respond_to_staff_delegation to accept both 'pending' and 'pending_acceptance'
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

  SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id)
    INTO v_listing_title, v_owner_id
    FROM public.listings l
   WHERE l.id = v_row.listing_id;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'Your invited team member')
    INTO v_staff_name
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_owner_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (
        user_id,
        recipient_id,
        title,
        message,
        type,
        category,
        is_read,
        action_link,
        action_url,
        metadata
      )
      VALUES (
        v_owner_id,
        v_owner_id,
        CASE
          WHEN v_action = 'accept' THEN 'Staff Invite Accepted: ' || v_listing_title
          ELSE 'Staff Invite Declined: ' || v_listing_title
        END,
        CASE
          WHEN v_action = 'accept' THEN COALESCE(v_staff_name, 'Your team member') || ' accepted your staff invitation and now has access to ' || v_listing_title || '.'
          ELSE COALESCE(v_staff_name, 'Your team member') || ' declined your staff invitation for ' || v_listing_title || '.'
        END,
        'team_staff',
        'team_staff',
        false,
        '/workspace/owner',
        '/workspace/owner',
        jsonb_build_object(
          'table', 'staff_delegations',
          'entity_id', p_delegation_id::text,
          'listing_id', v_row.listing_id::text,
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
        'target_name', v_listing_title,
        'details', 'Staff invitation ' || v_new_status || ' for ' || v_listing_title,
        'listing_id', v_row.listing_id::text,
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
    'listing_title', v_listing_title
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_staff_delegation(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.respond_to_staff_delegation(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.respond_to_staff_delegation(uuid, text) TO authenticated;

-- Canonical Phase C-1 alias RPC (`respond_staff_invite`)
CREATE OR REPLACE FUNCTION public.respond_staff_invite(
  p_delegation_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public.respond_to_staff_delegation(p_delegation_id, p_action);
END;
$$;

REVOKE ALL ON FUNCTION public.respond_staff_invite(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.respond_staff_invite(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.respond_staff_invite(uuid, text) TO authenticated;

-- Clean Exit RPC: delegated staff member voluntarily leaves an assigned business
CREATE OR REPLACE FUNCTION public.leave_staff_assignment(
  p_delegation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.staff_delegations%ROWTYPE;
  v_listing_title text := 'your business';
  v_owner_id uuid;
  v_staff_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to leave this business.'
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
      'status', v_row.status
    );
  END IF;

  UPDATE public.staff_delegations
     SET status       = 'left_by_staff',
         responded_at = now(),
         updated_at   = now()
   WHERE id = p_delegation_id;

  SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id)
    INTO v_listing_title, v_owner_id
    FROM public.listings l
   WHERE l.id = v_row.listing_id;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'A team member')
    INTO v_staff_name
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_owner_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications (
        user_id,
        recipient_id,
        title,
        message,
        type,
        category,
        is_read,
        action_link,
        action_url,
        metadata
      )
      VALUES (
        v_owner_id,
        v_owner_id,
        'Staff Member Left: ' || v_listing_title,
        COALESCE(v_staff_name, 'A team member') || ' voluntarily left their delegated staff assignment for ' || v_listing_title || '.',
        'team_staff',
        'team_staff',
        false,
        '/workspace/owner',
        '/workspace/owner',
        jsonb_build_object(
          'table', 'staff_delegations',
          'entity_id', p_delegation_id::text,
          'listing_id', v_row.listing_id::text,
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
        'target_name', v_listing_title,
        'details', 'Staff member voluntarily left ' || v_listing_title,
        'listing_id', v_row.listing_id::text,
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
    'listing_title', v_listing_title,
    'status', 'left_by_staff'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.leave_staff_assignment(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.leave_staff_assignment(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.leave_staff_assignment(uuid) TO authenticated;

COMMIT;
