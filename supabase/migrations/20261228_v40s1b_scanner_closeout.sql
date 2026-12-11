-- =============================================================================
-- v40-S1b — Scanner closeout (S1-F1, S1-F3)
--
-- Idempotent: safe to replay.
--
-- S1-F1: create_staff_qr_invite refuses to mint an invite when the owner has no
--        free staff seat (active + pending delegated staff >= effective
--        max_staff). get_staff_seat_state exposes the same numbers to the UI.
--
-- S1-F3: trg_fn_reviews_guard_and_stamp_i4 is SECURITY DEFINER, so its
--        `current_user IN ('authenticated','anon')` checks never matched and the
--        client field guards were dead code. They now read the JWT role.
--        Because the JWT role is also 'authenticated' inside definer RPCs, the
--        two RPCs that legitimately write flag columns mark their write with the
--        transaction-local GUC app.dd_review_trusted_write.
--        (trg_fn_guard_reviews_moderation_v39b is SECURITY INVOKER, where
--        current_user is correct; it is intentionally unchanged.)
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Staff seat state (shared by the invite RPC and the Team tab)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v40s1b_staff_seat_state(p_owner_id uuid, p_listing_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ent jsonb;
  v_enabled boolean;
  v_raw text;
  v_max integer := NULL;
  v_used integer := 0;
BEGIN
  -- Same entitlement resolution and limit parsing as
  -- enforce_and_audit_staff_delegation_v18a, so invite and claim agree.
  v_ent := public._v40q1_staffing_entitlements_for_listing(p_owner_id, p_listing_id);
  v_enabled := COALESCE(
    (v_ent #>> '{staffing,enabled}')::boolean,
    (v_ent #>> '{features,staff_delegation}')::boolean,
    false);
  v_raw := COALESCE(
    v_ent #>> '{staffing,max_staff}',
    v_ent #>> '{staffing,limit}',
    v_ent #>> '{limits,max_staff_members}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max := v_raw::integer;
    IF v_max < 0 OR v_max >= 9999 THEN
      v_max := NULL;
    END IF;
  END IF;

  SELECT count(DISTINCT sd.staff_id)::integer INTO v_used
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE l.owner_id = p_owner_id
    AND COALESCE(sd.status, 'active') IN ('active', 'pending', 'invited');

  IF NOT v_enabled THEN
    v_max := 0;
  END IF;

  RETURN jsonb_build_object(
    'enabled', v_enabled AND (v_max IS NULL OR v_max > 0),
    'used', v_used,
    'limit', v_max,
    'has_free_seat', v_enabled AND (v_max IS NULL OR v_used < v_max));
END;
$$;

REVOKE ALL ON FUNCTION public._v40s1b_staff_seat_state(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40s1b_staff_seat_state(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_staff_seat_state(p_listing_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_state jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to view staff seats.' USING ERRCODE = '42501';
  END IF;
  SELECT owner_id INTO v_owner FROM public.listings WHERE id = p_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner IS DISTINCT FROM v_uid AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only the listing owner can view staff seats.' USING ERRCODE = '42501';
  END IF;

  v_state := public._v40s1b_staff_seat_state(v_owner, p_listing_id);
  IF public.is_super_admin() THEN
    v_state := v_state || jsonb_build_object('enabled', true, 'has_free_seat', true);
  END IF;
  RETURN v_state;
END;
$$;

REVOKE ALL ON FUNCTION public.get_staff_seat_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_seat_state(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. create_staff_qr_invite: v40-S1 body + seat check at creation time
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_staff_qr_invite(
  p_listing_id uuid,
  p_vertical_scopes text[],
  p_permissions text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  c_allowed constant text[] := ARRAY[
    'pos_counter', 'kitchen_shop', 'kitchen_shop_stock', 'orders', 'catalogue_stock', 'enquiries',
    'booking_desk', 'booking_checkin', 'print_ops', 'print_queue', 'visit_desk', 'property_visits',
    'event_gate_scanner'];
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_title text;
  v_scopes jsonb := '{}'::jsonb;
  v_scope text;
  v_token text;
  v_row public.staff_qr_invites%ROWTYPE;
  v_open integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to invite staff.' USING ERRCODE = '42501';
  END IF;

  SELECT owner_id, title INTO v_owner, v_title FROM public.listings WHERE id = p_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner IS DISTINCT FROM v_uid AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only the listing owner can create staff invites.' USING ERRCODE = '42501';
  END IF;

  FOREACH v_scope IN ARRAY COALESCE(p_vertical_scopes, '{}'::text[]) LOOP
    IF NOT (v_scope = ANY (c_allowed)) THEN
      RAISE EXCEPTION 'Unknown staff scope "%".', v_scope USING ERRCODE = '22023';
    END IF;
    v_scopes := v_scopes || jsonb_build_object(v_scope, true);
  END LOOP;
  IF v_scopes = '{}'::jsonb THEN
    RAISE EXCEPTION 'Choose at least one desk for the new staff member.' USING ERRCODE = '22023';
  END IF;

  IF NOT public.is_super_admin()
     AND NOT COALESCE((public._v40s1b_staff_seat_state(v_owner, p_listing_id) ->> 'has_free_seat')::boolean, false) THEN
    RAISE EXCEPTION 'No free staff seats left on your current plan. Upgrade or add a Staff Seats pack first.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_open FROM public.staff_qr_invites
  WHERE listing_id = p_listing_id AND claimed_at IS NULL AND revoked_at IS NULL AND expires_at > now();
  IF v_open >= 10 THEN
    RAISE EXCEPTION 'Too many open invite QRs. Wait 15 minutes or revoke one.' USING ERRCODE = 'P0001';
  END IF;

  v_token := encode(gen_random_bytes(18), 'hex');
  INSERT INTO public.staff_qr_invites (listing_id, owner_id, created_by, token_hash, vertical_scopes, permissions)
  VALUES (p_listing_id, v_owner, v_uid, encode(digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
          v_scopes, to_jsonb(COALESCE(p_permissions, '{}'::text[])))
  RETURNING * INTO v_row;

  PERFORM public._v40s1_audit('staff_qr_invite_created', 'staff_qr_invites', v_row.id::text, v_title,
    'Staff invite QR created', jsonb_build_object('listing_id', p_listing_id, 'scopes', v_scopes));

  RETURN jsonb_build_object('ok', true, 'invite_id', v_row.id, 'token', v_token,
    'claim_path', '/q/staff/' || v_token, 'expires_at', v_row.expires_at, 'listing_title', v_title);
END;
$$;

REVOKE ALL ON FUNCTION public.create_staff_qr_invite(uuid, text[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_staff_qr_invite(uuid, text[], text[]) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Reviews guard: JWT role instead of current_user
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_fn_reviews_guard_and_stamp_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_listing record;
  v_uid uuid := auth.uid();
  v_is_admin boolean := false;
  v_jwt_role text := COALESCE(
    NULLIF(auth.jwt() ->> 'role', ''),
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    '');
  v_client_write boolean;
BEGIN
  v_client_write := v_jwt_role IN ('authenticated', 'anon')
    AND COALESCE(current_setting('app.dd_review_trusted_write', true), '') <> 'on';

  SELECT id, owner_id, listing_vertical, COALESCE(is_civic_record, false) AS is_civic_record
  INTO v_listing
  FROM public.listings
  WHERE id = NEW.listing_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_listing.listing_vertical = 'public_civic' OR v_listing.is_civic_record THEN
    RAISE EXCEPTION 'Reviews are disabled on public and civic listings.' USING ERRCODE = '42501';
  END IF;

  NEW.target_owner_id := v_listing.owner_id;
  NEW.updated_at := now();

  IF v_uid IS NOT NULL THEN
    v_is_admin := public.is_pnd_admin(v_uid);
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS NULL AND v_uid IS NOT NULL THEN
      NEW.user_id := v_uid;
    END IF;
    NEW.reviewer_name := COALESCE(NULLIF(trim(NEW.reviewer_name), ''), NULLIF(trim(NEW.author_name), ''), 'DD oodle Member');
    NEW.author_name := NEW.reviewer_name;
    NEW.is_verified_customer := public.check_is_verified_customer_i4(NEW.user_id, NEW.listing_id, v_listing.owner_id);
    IF v_client_write AND NOT v_is_admin THEN
      NEW.owner_reply := NULL;
      NEW.owner_reply_updated_at := NULL;
      NEW.moderation_status := 'approved';
    END IF;
    RETURN NEW;
  END IF;

  NEW.user_id := OLD.user_id;
  NEW.listing_id := OLD.listing_id;
  NEW.is_verified_customer := public.check_is_verified_customer_i4(OLD.user_id, OLD.listing_id, v_listing.owner_id);

  -- Strict field boundaries on client-originated UPDATEs (direct or via RPC).
  IF v_client_write AND NOT v_is_admin THEN
    IF OLD.user_id = v_uid THEN
      NEW.owner_reply := OLD.owner_reply;
      NEW.owner_reply_updated_at := OLD.owner_reply_updated_at;
      NEW.moderation_status := OLD.moderation_status;
      NEW.is_flagged := OLD.is_flagged;
      NEW.flag_reason := OLD.flag_reason;
      NEW.flagged_by := OLD.flagged_by;
      NEW.flagged_at := OLD.flagged_at;
      NEW.reviewer_name := COALESCE(NULLIF(trim(NEW.reviewer_name), ''), NULLIF(trim(NEW.author_name), ''), OLD.reviewer_name);
      NEW.author_name := NEW.reviewer_name;
    ELSE
      NEW.rating := OLD.rating;
      NEW.comment := OLD.comment;
      NEW.reviewer_name := OLD.reviewer_name;
      NEW.author_name := OLD.author_name;
      NEW.moderation_status := OLD.moderation_status;
      NEW.is_flagged := OLD.is_flagged;
      NEW.flag_reason := OLD.flag_reason;
      NEW.flagged_by := OLD.flagged_by;
      NEW.flagged_at := OLD.flagged_at;
      IF NEW.owner_reply IS DISTINCT FROM OLD.owner_reply THEN
        NEW.owner_reply_updated_at := now();
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Trusted flag writers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_review_i4(p_review_id uuid, p_reason text, p_details text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := lower(trim(COALESCE(p_reason, '')));
  v_details text := NULLIF(trim(COALESCE(p_details, '')), '');
  v_rev record;
  v_hub_id uuid;
  v_report_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to report a review.' USING ERRCODE = '42501';
  END IF;

  IF v_reason NOT IN ('spam_fake', 'abusive_language', 'wrong_business') THEN
    RAISE EXCEPTION 'Please select a valid report reason.' USING ERRCODE = '22023';
  END IF;

  IF v_details IS NOT NULL AND char_length(v_details) > 500 THEN
    RAISE EXCEPTION 'Report note must be 500 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT r.id, r.listing_id, l.hub_id
  INTO v_rev
  FROM public.reviews r
  LEFT JOIN public.listings l ON l.id = r.listing_id
  WHERE r.id = p_review_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review not found.' USING ERRCODE = 'P0002';
  END IF;

  v_hub_id := v_rev.hub_id;

  INSERT INTO public.review_reports (review_id, listing_id, hub_id, reporter_id, reason, details, status)
  VALUES (p_review_id, v_rev.listing_id, v_hub_id, v_uid, v_reason, v_details, 'pending')
  ON CONFLICT (review_id, reporter_id)
  DO UPDATE SET
    reason = EXCLUDED.reason,
    details = COALESCE(EXCLUDED.details, public.review_reports.details),
    status = 'pending',
    updated_at = now()
  RETURNING id INTO v_report_id;

  PERFORM set_config('app.dd_review_trusted_write', 'on', true);
  UPDATE public.reviews
  SET is_flagged = true, flag_reason = v_reason, flagged_by = v_uid, flagged_at = now()
  WHERE id = p_review_id;
  PERFORM set_config('app.dd_review_trusted_write', '', true);

  RETURN jsonb_build_object('ok', true, 'report_id', v_report_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.flag_listing_review(p_review_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := trim(COALESCE(p_reason, ''));
  v_rev record;
  v_listing record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_reason) < 4 THEN
    RAISE EXCEPTION 'Please provide a brief reason (at least 4 characters) when flagging a review.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_rev FROM public.reviews WHERE id = p_review_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT id, owner_id, hub_id INTO v_listing FROM public.listings WHERE id = v_rev.listing_id;

  IF v_listing.owner_id IS DISTINCT FROM v_uid
     AND NOT public.staff_has_listing_grant(v_listing.id, 'can_reply_reviews', NULL, v_uid)
     AND NOT public.is_pnd_admin(v_uid)
     AND NOT public.is_hub_manager_for(v_listing.hub_id) THEN
    RAISE EXCEPTION 'Forbidden: only the business owner, authorized staff, or Hub Manager may flag this review.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.dd_review_trusted_write', 'on', true);
  UPDATE public.reviews
  SET is_flagged = true, reported = true, flag_reason = v_reason, report_reason = v_reason,
      flagged_by = v_uid, flagged_at = now()
  WHERE id = p_review_id;
  PERFORM set_config('app.dd_review_trusted_write', '', true);

  RETURN jsonb_build_object('ok', true, 'review_id', p_review_id, 'is_flagged', true);
END;
$$;

COMMIT;
