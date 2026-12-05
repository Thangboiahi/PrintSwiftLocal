-- =============================================================================
-- DD oodle — Phase C-2: Business Claims, Ownership Transfer & Guarded Account
-- Deactivation (Hosted-Supabase Safe & 100% Idempotent)
-- =============================================================================
-- Covers:
--   1. `public.listings` claim metadata (`is_unclaimed`, `claim_status`) +
--      `public.listing_claim_requests` verification table & RLS policies.
--   2. `submit_listing_claim_request_c2`, `review_listing_claim_request_c2`, and
--      `transfer_listing_ownership_c2` SECURITY DEFINER RPCs with immutable
--      `audit_logs` tracking & guarded notifications.
--   3. `public.profiles` deactivation columns (`is_active`, `deactivated_at`,
--      `deactivation_reason`) + `request_account_deactivation` RPC with strict
--      in-flight order / booking / escrow / payout blockers & safe custody handoff.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. UNCLAIMED BUSINESS METADATA & CLAIM REQUESTS TABLE
-- =============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS is_unclaimed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS claim_status text NOT NULL DEFAULT 'claimed';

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
      AND t.relname = 'listings'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%claim_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.listings
    ADD CONSTRAINT listings_claim_status_check CHECK (
      claim_status IN ('unclaimed', 'claim_pending', 'claimed')
    );
END;
$$;

CREATE INDEX IF NOT EXISTS idx_listings_unclaimed_c2
  ON public.listings (hub_id, claim_status)
  WHERE is_unclaimed = true OR claim_status IN ('unclaimed', 'claim_pending');

CREATE TABLE IF NOT EXISTS public.listing_claim_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  claimant_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  claimant_name text NOT NULL,
  claimant_phone text NOT NULL,
  claimant_email text,
  claimant_role text NOT NULL DEFAULT 'owner',
  proof_note text,
  proof_document_url text,
  proof_storage_path text,
  status text NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_claim_requests_status_check CHECK (
    status IN ('pending', 'approved', 'rejected', 'cancelled')
  )
);

CREATE INDEX IF NOT EXISTS idx_listing_claim_requests_status_c2
  ON public.listing_claim_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_claim_requests_hub_status_c2
  ON public.listing_claim_requests (hub_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_claim_requests_claimant_c2
  ON public.listing_claim_requests (claimant_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_listing_claim_requests_one_pending_per_user_c2
  ON public.listing_claim_requests (listing_id, claimant_id)
  WHERE status = 'pending';

ALTER TABLE public.listing_claim_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS listing_claim_requests_select_c2 ON public.listing_claim_requests;
CREATE POLICY listing_claim_requests_select_c2
  ON public.listing_claim_requests
  FOR SELECT
  TO authenticated
  USING (
    claimant_id = auth.uid()
    OR public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

DROP POLICY IF EXISTS listing_claim_requests_insert_c2 ON public.listing_claim_requests;
CREATE POLICY listing_claim_requests_insert_c2
  ON public.listing_claim_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (claimant_id = auth.uid());

DROP POLICY IF EXISTS listing_claim_requests_update_c2 ON public.listing_claim_requests;
CREATE POLICY listing_claim_requests_update_c2
  ON public.listing_claim_requests
  FOR UPDATE
  TO authenticated
  USING (
    public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  )
  WITH CHECK (
    public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

-- =============================================================================
-- 2. CLAIM SUBMISSION, VERIFICATION & SUPERADMIN OWNERSHIP TRANSFER RPCS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.submit_listing_claim_request_c2(
  p_listing_id uuid,
  p_claimant_name text,
  p_claimant_phone text,
  p_claimant_email text DEFAULT NULL,
  p_claimant_role text DEFAULT 'owner',
  p_proof_note text DEFAULT NULL,
  p_proof_document_url text DEFAULT NULL,
  p_proof_storage_path text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_listing record;
  v_name text := NULLIF(left(btrim(COALESCE(p_claimant_name, '')), 120), '');
  v_phone text := NULLIF(left(btrim(COALESCE(p_claimant_phone, '')), 32), '');
  v_email text := NULLIF(left(btrim(COALESCE(p_claimant_email, '')), 160), '');
  v_role text := COALESCE(NULLIF(left(btrim(COALESCE(p_claimant_role, '')), 60), ''), 'owner');
  v_note text := NULLIF(left(btrim(COALESCE(p_proof_note, '')), 800), '');
  v_doc_url text := NULLIF(left(btrim(COALESCE(p_proof_document_url, '')), 600), '');
  v_doc_path text := NULLIF(left(btrim(COALESCE(p_proof_storage_path, '')), 500), '');
  v_claim_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to submit a business ownership claim.'
      USING ERRCODE = '28000';
  END IF;

  IF p_listing_id IS NULL THEN
    RAISE EXCEPTION 'Listing ID is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_name IS NULL OR v_phone IS NULL THEN
    RAISE EXCEPTION 'Your full name and contact phone are required to submit a claim.'
      USING ERRCODE = '22023';
  END IF;

  SELECT id, hub_id, title, owner_id, is_unclaimed, claim_status, is_civic_record, listing_vertical
    INTO v_listing
    FROM public.listings
   WHERE id = p_listing_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business listing not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_listing.is_civic_record, false)
     OR COALESCE(v_listing.listing_vertical, '') = 'public_civic' THEN
    RAISE EXCEPTION 'Public & civic directory records cannot be privately claimed.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT (
    COALESCE(v_listing.is_unclaimed, false)
    OR COALESCE(v_listing.claim_status, 'claimed') IN ('unclaimed', 'claim_pending')
    OR v_listing.owner_id IS NULL
  ) THEN
    RAISE EXCEPTION 'This business already has a verified owner.'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.listing_claim_requests
    WHERE listing_id = p_listing_id
      AND claimant_id = v_uid
      AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'You already have a pending ownership claim for this business.'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.listing_claim_requests (
    listing_id,
    hub_id,
    claimant_id,
    claimant_name,
    claimant_phone,
    claimant_email,
    claimant_role,
    proof_note,
    proof_document_url,
    proof_storage_path,
    status
  )
  VALUES (
    p_listing_id,
    v_listing.hub_id,
    v_uid,
    v_name,
    v_phone,
    v_email,
    v_role,
    v_note,
    v_doc_url,
    v_doc_path,
    'pending'
  )
  RETURNING id INTO v_claim_id;

  UPDATE public.listings
     SET claim_status = 'claim_pending',
         is_unclaimed = true,
         updated_at = now()
   WHERE id = p_listing_id;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      'visitor',
      'submit_listing_claim_request',
      'listing_claim_requests',
      v_claim_id::text,
      jsonb_build_object(
        'workspace', 'public',
        'target_name', COALESCE(v_listing.title, 'Business Listing'),
        'listing_id', p_listing_id::text,
        'hub_id', v_listing.hub_id::text,
        'claimant_role', v_role
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', v_claim_id,
    'listing_id', p_listing_id,
    'status', 'pending'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_listing_claim_request_c2(uuid, text, text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_listing_claim_request_c2(uuid, text, text, text, text, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.submit_listing_claim_request_c2(uuid, text, text, text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_listing_claim_request_c2(
  p_claim_id uuid,
  p_decision text,
  p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_note text := NULLIF(left(btrim(COALESCE(p_review_note, '')), 500), '');
  v_claim public.listing_claim_requests%ROWTYPE;
  v_listing record;
  v_is_allowed boolean := false;
  v_actor_role text := 'hub_manager';
  v_remaining_pending integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '28000';
  END IF;

  IF v_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Decision must be approve or reject.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_claim
    FROM public.listing_claim_requests
   WHERE id = p_claim_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business claim request not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_claim.status <> 'pending' THEN
    RAISE EXCEPTION 'This claim request has already been reviewed (%).', v_claim.status
      USING ERRCODE = '22023';
  END IF;

  IF public.is_super_admin() THEN
    v_is_allowed := true;
    v_actor_role := 'super_admin';
  ELSIF public.is_pnd_admin(v_uid) THEN
    v_is_allowed := true;
    v_actor_role := 'admin';
  ELSIF v_claim.hub_id IS NOT NULL AND public.is_hub_manager_for(v_claim.hub_id) THEN
    v_is_allowed := true;
    v_actor_role := 'hub_manager';
  END IF;

  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'You do not have permission to review claims for this hub.'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, title, owner_id, is_unclaimed, claim_status, lifecycle_status
    INTO v_listing
    FROM public.listings
   WHERE id = v_claim.listing_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced listing no longer exists.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_decision = 'approve' THEN
    UPDATE public.listing_claim_requests
       SET status = 'approved',
           reviewed_by = v_uid,
           reviewed_at = now(),
           review_note = v_note,
           updated_at = now()
     WHERE id = p_claim_id;

    -- Close any competing pending claims on the same listing
    UPDATE public.listing_claim_requests
       SET status = 'rejected',
           reviewed_by = v_uid,
           reviewed_at = now(),
           review_note = COALESCE(review_note, 'Another ownership claim for this business was verified and approved.'),
           updated_at = now()
     WHERE listing_id = v_claim.listing_id
       AND id <> p_claim_id
       AND status = 'pending';

    -- Prevent self-delegation conflict when claimant was previously staff on this listing
    IF to_regclass('public.staff_delegations') IS NOT NULL THEN
      DELETE FROM public.staff_delegations
       WHERE listing_id = v_claim.listing_id
         AND staff_id = v_claim.claimant_id;
    END IF;

    UPDATE public.listings
       SET owner_id = v_claim.claimant_id,
           owner_name = COALESCE(NULLIF(v_claim.claimant_name, ''), owner_name),
           is_unclaimed = false,
           claim_status = 'claimed',
           lifecycle_status = CASE
             WHEN COALESCE(lifecycle_status, 'active') = 'custody_admin' THEN 'active'
             ELSE lifecycle_status
           END,
           updated_at = now()
     WHERE id = v_claim.listing_id;

    -- Promote visitor account to owner so /workspace/owner unlocks cleanly (guarded against governance trigger)
    BEGIN
      UPDATE public.profiles
         SET role = 'owner',
             updated_at = now()
       WHERE id = v_claim.claimant_id
         AND COALESCE(role, 'visitor') = 'visitor';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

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
        v_claim.claimant_id,
        v_claim.claimant_id,
        'Business Claim Approved: ' || COALESCE(v_listing.title, 'Your Business'),
        'Ownership of ' || COALESCE(v_listing.title, 'your business') || ' has been verified and transferred to your account. Manage it anytime in your Owner Workspace.',
        'business_claim',
        'business_claim',
        false,
        '/workspace/owner',
        '/workspace/owner',
        jsonb_build_object(
          'table', 'listing_claim_requests',
          'entity_id', p_claim_id::text,
          'listing_id', v_claim.listing_id::text,
          'decision', 'approved'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  ELSE
    UPDATE public.listing_claim_requests
       SET status = 'rejected',
           reviewed_by = v_uid,
           reviewed_at = now(),
           review_note = v_note,
           updated_at = now()
     WHERE id = p_claim_id;

    SELECT count(*)::integer
      INTO v_remaining_pending
      FROM public.listing_claim_requests
     WHERE listing_id = v_claim.listing_id
       AND status = 'pending';

    IF v_remaining_pending = 0 AND COALESCE(v_listing.is_unclaimed, false) THEN
      UPDATE public.listings
         SET claim_status = 'unclaimed',
             updated_at = now()
       WHERE id = v_claim.listing_id;
    END IF;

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
        v_claim.claimant_id,
        v_claim.claimant_id,
        'Business Claim Update: ' || COALESCE(v_listing.title, 'Business Listing'),
        'Your ownership claim for ' || COALESCE(v_listing.title, 'this business') || ' could not be verified.' ||
          CASE WHEN v_note IS NOT NULL THEN ' Note: ' || v_note ELSE '' END,
        'business_claim',
        'business_claim',
        false,
        '/listing/' || v_claim.listing_id::text,
        '/listing/' || v_claim.listing_id::text,
        jsonb_build_object(
          'table', 'listing_claim_requests',
          'entity_id', p_claim_id::text,
          'listing_id', v_claim.listing_id::text,
          'decision', 'rejected'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      v_actor_role,
      CASE WHEN v_decision = 'approve' THEN 'approve_listing_claim' ELSE 'reject_listing_claim' END,
      'listing_claim_requests',
      p_claim_id::text,
      jsonb_build_object(
        'workspace', CASE WHEN v_actor_role = 'hub_manager' THEN 'hub_manager' ELSE 'super_admin' END,
        'target_name', COALESCE(v_listing.title, 'Business Listing'),
        'listing_id', v_claim.listing_id::text,
        'claimant_id', v_claim.claimant_id::text,
        'decision', v_decision,
        'review_note', v_note
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', p_claim_id,
    'listing_id', v_claim.listing_id,
    'status', CASE WHEN v_decision = 'approve' THEN 'approved' ELSE 'rejected' END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_listing_claim_request_c2(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_listing_claim_request_c2(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.review_listing_claim_request_c2(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.transfer_listing_ownership_c2(
  p_listing_id uuid,
  p_new_owner_id uuid,
  p_note text DEFAULT NULL,
  p_reanchor_staff boolean DEFAULT false,
  p_transfer_subscriptions boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_listing record;
  v_new_owner record;
  v_old_owner_id uuid;
  v_note text := NULLIF(left(btrim(COALESCE(p_note, '')), 500), '');
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only a verified Super-Admin can transfer business ownership.'
      USING ERRCODE = '42501';
  END IF;

  IF p_listing_id IS NULL OR p_new_owner_id IS NULL THEN
    RAISE EXCEPTION 'Listing ID and target owner ID are required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT id, title, owner_id, lifecycle_status
    INTO v_listing
    FROM public.listings
   WHERE id = p_listing_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT id, full_name, username, role, COALESCE(is_active, true) AS is_active
    INTO v_new_owner
    FROM public.profiles
   WHERE id = p_new_owner_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user account not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_new_owner.is_active THEN
    RAISE EXCEPTION 'Cannot transfer ownership to a deactivated account.'
      USING ERRCODE = '22023';
  END IF;

  v_old_owner_id := v_listing.owner_id;

  -- Prevent self-delegation conflict when new owner was previously staff on this listing
  IF to_regclass('public.staff_delegations') IS NOT NULL THEN
    DELETE FROM public.staff_delegations
     WHERE listing_id = p_listing_id
       AND staff_id = p_new_owner_id;
  END IF;

  UPDATE public.listings
     SET owner_id = p_new_owner_id,
         owner_name = COALESCE(
           NULLIF(btrim(v_new_owner.full_name), ''),
           NULLIF(btrim(v_new_owner.username), ''),
           owner_name
         ),
         is_unclaimed = false,
         claim_status = 'claimed',
         lifecycle_status = CASE
           WHEN COALESCE(lifecycle_status, 'active') = 'custody_admin' THEN 'active'
           ELSE lifecycle_status
         END,
         updated_at = now()
   WHERE id = p_listing_id;

  IF COALESCE(v_new_owner.role, 'visitor') = 'visitor' THEN
    BEGIN
      UPDATE public.profiles
         SET role = 'owner',
             updated_at = now()
       WHERE id = p_new_owner_id
         AND COALESCE(role, 'visitor') = 'visitor';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF to_regclass('public.staff_delegations') IS NOT NULL THEN
    IF p_reanchor_staff THEN
      UPDATE public.staff_delegations
         SET owner_id = p_new_owner_id,
             status = CASE
               WHEN status IN ('suspended_parent_closed', 'frozen_by_transfer') THEN 'active'
               ELSE status
             END,
             updated_at = now()
       WHERE listing_id = p_listing_id
         AND staff_id IS DISTINCT FROM p_new_owner_id
         AND status IN ('active', 'suspended_parent_closed', 'frozen_by_transfer');
    ELSE
      UPDATE public.staff_delegations
         SET status = 'frozen_by_transfer',
             updated_at = now()
       WHERE listing_id = p_listing_id
         AND staff_id IS DISTINCT FROM p_new_owner_id
         AND status = 'active';
    END IF;
  END IF;

  IF p_transfer_subscriptions AND to_regclass('public.user_subscriptions') IS NOT NULL THEN
    BEGIN
      UPDATE public.user_subscriptions
         SET user_id = p_new_owner_id,
             updated_at = now()
       WHERE listing_id = p_listing_id
         AND status = 'active';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- Notify new owner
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
      p_new_owner_id,
      p_new_owner_id,
      'Business Ownership Transferred: ' || COALESCE(v_listing.title, 'Listing'),
      'You are now the verified owner of ' || COALESCE(v_listing.title, 'this business') || ' on DD oodle.' ||
        CASE WHEN v_note IS NOT NULL THEN ' Note: ' || v_note ELSE '' END,
      'ownership_transfer',
      'ownership_transfer',
      false,
      '/workspace/owner',
      '/workspace/owner',
      jsonb_build_object(
        'table', 'listings',
        'entity_id', p_listing_id::text,
        'previous_owner_id', v_old_owner_id::text
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Notify previous owner (if distinct)
  IF v_old_owner_id IS NOT NULL AND v_old_owner_id IS DISTINCT FROM p_new_owner_id THEN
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
        v_old_owner_id,
        v_old_owner_id,
        'Ownership Transferred Out: ' || COALESCE(v_listing.title, 'Listing'),
        'Ownership of ' || COALESCE(v_listing.title, 'your listing') || ' has been transferred by a DD oodle Super-Admin.' ||
          CASE WHEN v_note IS NOT NULL THEN ' Note: ' || v_note ELSE '' END,
        'ownership_transfer',
        'ownership_transfer',
        false,
        '/workspace/owner',
        '/workspace/owner',
        jsonb_build_object(
          'table', 'listings',
          'entity_id', p_listing_id::text,
          'new_owner_id', p_new_owner_id::text
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      'super_admin',
      'transfer_listing_ownership',
      'listings',
      p_listing_id::text,
      jsonb_build_object(
        'workspace', 'super_admin',
        'target_name', COALESCE(v_listing.title, 'Listing'),
        'previous_owner_id', v_old_owner_id::text,
        'new_owner_id', p_new_owner_id::text,
        'reanchor_staff', p_reanchor_staff,
        'transfer_subscriptions', p_transfer_subscriptions,
        'note', v_note
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'listing_id', p_listing_id,
    'previous_owner_id', v_old_owner_id,
    'new_owner_id', p_new_owner_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_listing_ownership_c2(uuid, uuid, text, boolean, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transfer_listing_ownership_c2(uuid, uuid, text, boolean, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.transfer_listing_ownership_c2(uuid, uuid, text, boolean, boolean) TO authenticated;

-- =============================================================================
-- 3. SELF-SERVE ACCOUNT DEACTIVATION WITH STRICT FINANCIAL / ORDER GUARDRAILS
-- =============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deactivated_at timestamptz,
  ADD COLUMN IF NOT EXISTS deactivation_reason text;

CREATE OR REPLACE FUNCTION public.request_account_deactivation(
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile record;
  v_reason text := NULLIF(left(btrim(COALESCE(p_reason, '')), 400), '');
  v_blockers jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_owned_listing_ids uuid[] := ARRAY[]::uuid[];
  v_driver_id uuid := NULL;
  v_custody_count integer := 0;
  v_suspended_staff_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to deactivate your account.'
      USING ERRCODE = '28000';
  END IF;

  SELECT id, role, email, full_name, COALESCE(is_active, true) AS is_active
    INTO v_profile
    FROM public.profiles
   WHERE id = v_uid
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account profile not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_profile.role, '') = 'super_admin' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'blocked', true,
      'blockers', jsonb_build_array(
        jsonb_build_object(
          'code', 'super_admin_protected',
          'label', 'Protected Super-Admin Account',
          'count', 1,
          'detail', 'Super-Admin accounts cannot be self-deactivated to preserve platform governance.'
        )
      )
    );
  END IF;

  SELECT COALESCE(array_agg(id), ARRAY[]::uuid[])
    INTO v_owned_listing_ids
    FROM public.listings
   WHERE owner_id = v_uid;

  IF to_regclass('public.drivers') IS NOT NULL THEN
    BEGIN
      SELECT d.id
        INTO v_driver_id
        FROM public.drivers d
       WHERE d.profile_id = v_uid
       LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_driver_id := NULL;
    END;
  END IF;

  -- 1. In-flight Shop Orders (as customer or store owner)
  IF to_regclass('public.shop_orders') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.shop_orders
       WHERE (
         customer_id = v_uid
         OR (array_length(v_owned_listing_ids, 1) > 0 AND listing_id = ANY(v_owned_listing_ids))
       )
         AND order_status NOT IN ('completed', 'delivered', 'cancelled', 'rejected', 'refunded');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'active_shop_orders',
            'label', 'In-flight Shop Orders',
            'count', v_count,
            'detail', 'Complete or cancel all active shop orders before deactivating.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 2. In-flight Restaurant Orders (as customer or restaurant owner)
  IF to_regclass('public.restaurant_orders') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.restaurant_orders
       WHERE (
         customer_id = v_uid
         OR (array_length(v_owned_listing_ids, 1) > 0 AND listing_id = ANY(v_owned_listing_ids))
       )
         AND kitchen_status NOT IN ('completed', 'delivered', 'cancelled', 'rejected', 'refunded');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'active_restaurant_orders',
            'label', 'In-flight Food Orders',
            'count', v_count,
            'detail', 'Complete or cancel all active restaurant orders before deactivating.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 3. In-flight Print Orders (as customer or print shop owner)
  IF to_regclass('public.print_orders') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.print_orders
       WHERE (
         customer_id = v_uid
         OR (array_length(v_owned_listing_ids, 1) > 0 AND listing_id = ANY(v_owned_listing_ids))
       )
         AND fulfillment_status NOT IN ('draft', 'collected', 'completed', 'delivered', 'cancelled', 'rejected', 'expired', 'refunded');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'active_print_orders',
            'label', 'Active Print & Digital Orders',
            'count', v_count,
            'detail', 'Wait for active print jobs to finish or cancel them first.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 4. In-flight Pick N Drop Deliveries / Rides (as customer or driver)
  IF to_regclass('public.delivery_orders') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.delivery_orders
       WHERE (
         customer_id = v_uid
         OR driver_id = v_uid
         OR (v_driver_id IS NOT NULL AND driver_id = v_driver_id)
       )
         AND status NOT IN ('delivered', 'delivered_confirmed', 'completed', 'cancelled', 'expired', 'failed');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'active_delivery_orders',
            'label', 'Active Pick N Drop Trips',
            'count', v_count,
            'detail', 'Finish or cancel ongoing Pick N Drop deliveries or rides first.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 5. Upcoming Active Venue / Hotel Bookings
  IF to_regclass('public.resource_bookings') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.resource_bookings
       WHERE (
         customer_id = v_uid
         OR (array_length(v_owned_listing_ids, 1) > 0 AND listing_id = ANY(v_owned_listing_ids))
       )
         AND booking_status IN ('pending_payment', 'confirmed', 'checked_in')
         AND end_at >= now() - interval '6 hours';
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'active_resource_bookings',
            'label', 'Upcoming Venue or Stay Bookings',
            'count', v_count,
            'detail', 'Complete or cancel active venue/stay reservations before closing your account.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 6. Upcoming Vehicle / Charter Bookings (as customer or vehicle owner)
  IF to_regclass('public.vehicle_bookings') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.vehicle_bookings vb
       WHERE (
         vb.customer_id = v_uid
         OR (
           to_regclass('public.vehicle_listings') IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM public.vehicle_listings vl
             WHERE vl.id = vb.vehicle_listing_id
               AND vl.owner_id = v_uid
           )
         )
       )
         AND vb.status IN ('soft_hold', 'pending_payment', 'confirmed', 'in_progress')
         AND vb.end_time >= now() - interval '6 hours';
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'active_vehicle_bookings',
            'label', 'Active Vehicle Bookings',
            'count', v_count,
            'detail', 'Complete or cancel active scheduled vehicle reservations first.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 7. Upcoming Bus Ticket Bookings (as passenger or bus operator)
  IF to_regclass('public.bus_ticket_bookings') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.bus_ticket_bookings
       WHERE (
         user_id = v_uid
         OR (array_length(v_owned_listing_ids, 1) > 0 AND listing_id = ANY(v_owned_listing_ids))
       )
         AND status IN ('pending_payment', 'confirmed');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'active_bus_tickets',
            'label', 'Active Bus Ticket Passes',
            'count', v_count,
            'detail', 'Complete or cancel active inter-city bus tickets first.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 8. Open Escrow / Pending Payment Reviews (including Manual UPI intents)
  IF to_regclass('public.payment_intents') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.payment_intents
       WHERE user_id = v_uid
         AND status IN ('pending_manual', 'manual_review', 'pending_review', 'disputed', 'escrow_held');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'open_payment_escrows',
            'label', 'Pending Payments or Escrow Holds',
            'count', v_count,
            'detail', 'Wait for pending payment verifications or escrow holds to settle.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 9. Open Delivery Disputes
  IF to_regclass('public.delivery_disputes') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.delivery_disputes
       WHERE raised_by = v_uid
         AND status NOT IN ('resolved', 'closed', 'rejected');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'open_disputes',
            'label', 'Open Disputes',
            'count', v_count,
            'detail', 'Resolve all open support or delivery disputes before deactivating.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 10. Unsettled Merchant Settlements / Payouts
  IF to_regclass('public.merchant_settlements') IS NOT NULL AND array_length(v_owned_listing_ids, 1) > 0 THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.merchant_settlements
       WHERE listing_id = ANY(v_owned_listing_ids)
         AND status IN ('locked', 'eligible', 'pending', 'processing');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'unsettled_merchant_payouts',
            'label', 'Unsettled Merchant Settlements',
            'count', v_count,
            'detail', 'Wait for locked/pending merchant settlements to be disbursed first.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF to_regclass('public.merchant_payouts') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.merchant_payouts
       WHERE (owner_id = v_uid OR (array_length(v_owned_listing_ids, 1) > 0 AND listing_id = ANY(v_owned_listing_ids)))
         AND status IN ('pending', 'processing', 'locked', 'eligible');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'unsettled_merchant_payouts_ledger',
            'label', 'Pending Merchant Payouts',
            'count', v_count,
            'detail', 'Pending merchant payouts must finish settling before account deactivation.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF to_regclass('public.driver_payouts') IS NOT NULL THEN
    BEGIN
      SELECT count(*)::integer
        INTO v_count
        FROM public.driver_payouts
       WHERE (
         driver_id = v_uid
         OR (v_driver_id IS NOT NULL AND driver_id = v_driver_id)
       )
         AND status IN ('pending', 'processing', 'locked', 'eligible');
      IF v_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_array(
          jsonb_build_object(
            'code', 'unsettled_driver_payouts',
            'label', 'Pending Driver Payouts',
            'count', v_count,
            'detail', 'Pending driver payouts must finish settling before account deactivation.'
          )
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF jsonb_array_length(v_blockers) > 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'blocked', true,
      'blockers', v_blockers
    );
  END IF;

  -- All clear: safely deactivate account & move owned active listings into admin custody
  UPDATE public.profiles
     SET is_active = false,
         deactivated_at = now(),
         deactivation_reason = v_reason,
         updated_at = now()
   WHERE id = v_uid;

  IF array_length(v_owned_listing_ids, 1) > 0 THEN
    UPDATE public.listings
       SET lifecycle_status = 'custody_admin',
           status = 'archived',
           updated_at = now()
     WHERE id = ANY(v_owned_listing_ids)
       AND COALESCE(lifecycle_status, 'active') NOT IN ('archived_by_owner', 'custody_admin');
    GET DIAGNOSTICS v_custody_count = ROW_COUNT;

    IF to_regclass('public.staff_delegations') IS NOT NULL THEN
      UPDATE public.staff_delegations
         SET status = 'suspended_parent_closed',
             updated_at = now()
       WHERE listing_id = ANY(v_owned_listing_ids)
         AND status IN ('active', 'pending', 'pending_acceptance');
      GET DIAGNOSTICS v_suspended_staff_count = ROW_COUNT;
    END IF;
  END IF;

  -- Cleanly exit any staff delegations where this user was a staff member
  IF to_regclass('public.staff_delegations') IS NOT NULL THEN
    UPDATE public.staff_delegations
       SET status = 'left_by_staff',
           responded_at = now(),
           updated_at = now()
     WHERE staff_id = v_uid
       AND status IN ('active', 'pending', 'pending_acceptance');
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      COALESCE(v_profile.role, 'visitor'),
      'request_account_deactivation',
      'profiles',
      v_uid::text,
      jsonb_build_object(
        'workspace', 'settings',
        'target_name', COALESCE(v_profile.full_name, v_profile.email, 'User Account'),
        'reason', v_reason,
        'custody_listings_count', v_custody_count,
        'suspended_staff_count', v_suspended_staff_count
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'blocked', false,
    'custody_listings_count', v_custody_count,
    'suspended_staff_count', v_suspended_staff_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_account_deactivation(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.request_account_deactivation(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.request_account_deactivation(text) TO authenticated;

COMMIT;
