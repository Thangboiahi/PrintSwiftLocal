-- =============================================================================
-- v40-S1c — A repeat staff QR invite adds desks instead of replacing them
--
-- Idempotent: safe to replay.
--
-- claim_staff_qr_invite, when the claimer is already ACTIVE staff on the listing:
--   * vertical_scopes = existing ∪ invite   (keeps the stored shape: list or map)
--   * permissions     = existing ∪ invite   (same)
--   * no extra seat: the row stays active, so the seat trigger does not count it.
-- A revoked / declined / left / pending row takes exactly what the new invite
-- grants, so desks removed by the owner never come back on rejoin.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.claim_staff_qr_invite(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inv public.staff_qr_invites%ROWTYPE;
  v_del public.staff_delegations%ROWTYPE;
  v_title text;
  v_name text;
  v_email text;
  v_del_id uuid;
  v_scopes jsonb;
  v_perms jsonb;
  v_new_scopes text[];
  v_new_perms text[];
  v_key text;
  v_variant text;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in, then scan the invite QR again.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv FROM public.staff_qr_invites
  WHERE token_hash = encode(digest(convert_to(trim(COALESCE(p_token, '')), 'UTF8'), 'sha256'), 'hex')
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This staff invite QR is not valid.' USING ERRCODE = 'P0002';
  END IF;
  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This staff invite was cancelled by the owner.' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.claimed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This staff invite QR has already been used.' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.expires_at <= v_now THEN
    RAISE EXCEPTION 'This staff invite QR has expired. Ask the owner for a new one.' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.owner_id = v_uid THEN
    RAISE EXCEPTION 'You own this listing — staff invites are for your team members.' USING ERRCODE = 'P0001';
  END IF;

  SELECT title INTO v_title FROM public.listings WHERE id = v_inv.listing_id;
  SELECT COALESCE(NULLIF(trim(full_name), ''), 'Staff member') INTO v_name FROM public.profiles WHERE id = v_uid;
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  SELECT * INTO v_del FROM public.staff_delegations
  WHERE listing_id = v_inv.listing_id AND staff_id = v_uid
  ORDER BY (COALESCE(status, 'active') = 'active') DESC, updated_at DESC NULLS LAST
  LIMIT 1
  FOR UPDATE;
  v_del_id := v_del.id;

  IF v_del_id IS NULL THEN
    INSERT INTO public.staff_delegations (
      listing_id, staff_id, owner_id, granted_by_owner_id, staff_name, staff_email,
      assigned_listing_ids, permissions, vertical_scopes, status,
      invited_at, responded_at, accepted_at, assigned_at, updated_at)
    VALUES (
      v_inv.listing_id, v_uid, v_inv.owner_id, v_inv.created_by, v_name, v_email,
      jsonb_build_array(v_inv.listing_id::text), v_inv.permissions, v_inv.vertical_scopes, 'active',
      v_inv.created_at, v_now, v_now, v_now, v_now)
    RETURNING id INTO v_del_id;
  ELSE
    v_scopes := v_inv.vertical_scopes;
    v_perms := v_inv.permissions;

    IF COALESCE(v_del.status, 'active') = 'active' THEN
      SELECT COALESCE(array_agg(k), '{}'::text[]) INTO v_new_scopes
      FROM jsonb_object_keys(v_inv.vertical_scopes) AS k;
      SELECT COALESCE(array_agg(k), '{}'::text[]) INTO v_new_perms
      FROM jsonb_array_elements_text(v_inv.permissions) AS k;

      IF jsonb_typeof(v_del.vertical_scopes) = 'array' THEN
        SELECT COALESCE(jsonb_agg(s ORDER BY first_seen), '[]'::jsonb) INTO v_scopes
        FROM (
          SELECT s, min(n) AS first_seen
          FROM unnest(
            ARRAY(SELECT jsonb_array_elements_text(v_del.vertical_scopes)) || v_new_scopes
          ) WITH ORDINALITY AS u(s, n)
          GROUP BY s
        ) d;
      ELSIF jsonb_typeof(v_del.vertical_scopes) = 'object' THEN
        v_scopes := v_del.vertical_scopes || v_inv.vertical_scopes;
      END IF;

      IF cardinality(v_new_perms) = 0 THEN
        v_perms := v_del.permissions;
      ELSIF jsonb_typeof(v_del.permissions) = 'array' THEN
        SELECT COALESCE(jsonb_agg(s ORDER BY first_seen), '[]'::jsonb) INTO v_perms
        FROM (
          SELECT s, min(n) AS first_seen
          FROM unnest(
            ARRAY(SELECT jsonb_array_elements_text(v_del.permissions)) || v_new_perms
          ) WITH ORDINALITY AS u(s, n)
          GROUP BY s
        ) d;
      ELSIF jsonb_typeof(v_del.permissions) = 'object' THEN
        v_perms := v_del.permissions;
        FOREACH v_key IN ARRAY v_new_perms LOOP
          v_perms := v_perms || jsonb_build_object(v_key, true);
          -- `can_x: false` would otherwise shadow a newly granted `x` (and vice versa).
          v_variant := CASE WHEN v_key LIKE 'can\_%' THEN substr(v_key, 5) ELSE 'can_' || v_key END;
          IF v_perms ? v_variant THEN
            v_perms := v_perms || jsonb_build_object(v_variant, true);
          END IF;
        END LOOP;
      END IF;
    END IF;

    UPDATE public.staff_delegations
    SET status = 'active',
        vertical_scopes = v_scopes,
        permissions = v_perms,
        responded_at = v_now, accepted_at = COALESCE(accepted_at, v_now), updated_at = v_now
    WHERE id = v_del_id;
  END IF;

  UPDATE public.staff_qr_invites
  SET claimed_by = v_uid, claimed_at = v_now, delegation_id = v_del_id
  WHERE id = v_inv.id;

  PERFORM public._v40s1_audit('staff_qr_invite_claimed', 'staff_delegations', v_del_id::text, v_title,
    'Staff joined by scanning invite QR', jsonb_build_object('invite_id', v_inv.id, 'listing_id', v_inv.listing_id));

  RETURN jsonb_build_object('ok', true, 'delegation_id', v_del_id, 'listing_id', v_inv.listing_id,
    'listing_title', v_title, 'vertical_scopes', v_inv.vertical_scopes);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_staff_qr_invite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_staff_qr_invite(text) TO authenticated, service_role;

COMMIT;
