-- =============================================================================
-- v40-S1 — Universal POS & QR Scanner: entitlements, QR check-in RPCs,
-- staff QR invites and Verified Counter Buyer reviews.
--
-- Idempotent: safe to replay. Live-schema mapping decisions (see CHANGELOG):
--   * "bookings"             -> public.resource_bookings (+ resource_booking_checkin_secrets)
--   * "event tickets"        -> resource_bookings on a listing_booking_resources row with
--                               resource_vertical = 'event_ticket' (new), resource_type 'event_entry'
--   * "property site visits" -> public.property_visit_requests
--   * table_or_token_label already exists on shop/restaurant/print orders (v39 POS);
--     online dine-in now writes it from the app (?table=N).
--
-- SECURITY DEFINER rule (D-15): never branch on current_user inside a definer
-- function. Client vs trusted callers are told apart with _v40s1_jwt_role()
-- (auth.jwt() role claim) or by service-only `_core` helpers.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Helper: the caller's JWT role ('' for direct DB sessions)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v40s1_jwt_role()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    NULLIF(auth.jwt() ->> 'role', ''),
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    ''
  );
$$;

-- -----------------------------------------------------------------------------
-- 1. Entitlement flags on plans
-- -----------------------------------------------------------------------------
UPDATE public.subscription_plans
SET features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
      'counter_qr_posters', false, 'inventory_sku_scan', false,
      'pos_barcode_billing', false, 'qr_checkin_gate', false),
    updated_at = now()
WHERE slug = 'default-free-tier';

UPDATE public.subscription_plans
SET features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
      'counter_qr_posters', true, 'inventory_sku_scan', true,
      'pos_barcode_billing', true, 'qr_checkin_gate', true),
    updated_at = now()
WHERE slug = 'merchant_all_in_one_starter';

UPDATE public.subscription_plans
SET features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
      'counter_qr_posters', true, 'inventory_sku_scan', true,
      'pos_barcode_billing', false, 'qr_checkin_gate', true),
    updated_at = now()
WHERE slug = 'shop_catalogue_starter';

UPDATE public.subscription_plans
SET features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
      'counter_qr_posters', true, 'inventory_sku_scan', false,
      'pos_barcode_billing', false, 'qr_checkin_gate', true),
    updated_at = now()
WHERE slug IN (
  'restaurant_starter', 'print_digital_starter', 'booking_starter',
  'hotel_stay_starter', 'agent_realestate_starter', 'advertiser_bulletin_starter'
);

UPDATE public.subscription_plans
SET features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
      'inventory_sku_scan', true, 'pos_barcode_billing', true),
    updated_at = now()
WHERE slug = 'addon_counter_pos';

-- -----------------------------------------------------------------------------
-- 2. get_effective_entitlements: core (service-only) + wrapper merging the
--    4 scanner flags OR'd across base plan + add-ons + VIP overrides.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('public._get_effective_entitlements_core_v40s1(uuid, uuid)') IS NULL THEN
    ALTER FUNCTION public.get_effective_entitlements(uuid, uuid)
      RENAME TO _get_effective_entitlements_core_v40s1;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public._get_effective_entitlements_core_v40s1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._get_effective_entitlements_core_v40s1(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._v40s1_scanner_flags(
  p_user_id uuid,
  p_listing_id uuid,
  p_plan_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c_keys constant text[] := ARRAY['counter_qr_posters', 'inventory_sku_scan', 'pos_barcode_billing', 'qr_checkin_gate'];
  v_flags jsonb := '{}'::jsonb;
  v_key text;
  v_rec record;
  v_obj jsonb;
  v_exp text;
BEGIN
  FOREACH v_key IN ARRAY c_keys LOOP
    v_flags := v_flags || jsonb_build_object(v_key, EXISTS (
      SELECT 1
      FROM public.subscription_plans sp
      WHERE sp.id = ANY (COALESCE(p_plan_ids, '{}'::uuid[]))
        AND lower(COALESCE(sp.features ->> v_key, sp.entitlements ->> v_key, 'false')) IN ('true', '1', 'yes')
    ));
  END LOOP;

  IF p_user_id IS NULL THEN
    RETURN v_flags;
  END IF;

  -- Layer 3: Super-Admin VIP overrides (same filters as the core function).
  FOR v_rec IN
    SELECT us.custom_overrides, us.entitlement_overrides
    FROM public.user_subscriptions us
    WHERE us.user_id = p_user_id
      AND us.status IN ('active', 'trialing')
      AND (COALESCE(us.ends_at, us.expires_at) IS NULL OR COALESCE(us.ends_at, us.expires_at) > now())
      AND (us.override_expires_at IS NULL OR us.override_expires_at > now())
      AND (p_listing_id IS NULL OR us.listing_id IS NULL OR us.listing_id = p_listing_id)
  LOOP
    FOREACH v_obj IN ARRAY ARRAY[COALESCE(v_rec.custom_overrides, '{}'::jsonb), COALESCE(v_rec.entitlement_overrides, '{}'::jsonb)] LOOP
      CONTINUE WHEN jsonb_typeof(v_obj) <> 'object' OR v_obj = '{}'::jsonb;
      v_exp := v_obj ->> 'expires_at';
      IF v_exp IS NOT NULL THEN
        BEGIN
          CONTINUE WHEN v_exp::timestamptz <= now();
        EXCEPTION WHEN OTHERS THEN
          NULL; -- malformed expires_at: ignore, like the core function
        END;
      END IF;
      FOREACH v_key IN ARRAY c_keys LOOP
        IF lower(COALESCE(v_obj ->> v_key, v_obj #>> ARRAY['features', v_key], '')) IN ('true', '1', 'yes') THEN
          v_flags := v_flags || jsonb_build_object(v_key, true);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  RETURN v_flags;
END;
$$;

REVOKE ALL ON FUNCTION public._v40s1_scanner_flags(uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40s1_scanner_flags(uuid, uuid, uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.get_effective_entitlements(p_user_id uuid, p_listing_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_core jsonb;
  v_flags jsonb;
  v_plan_ids uuid[];
BEGIN
  v_core := public._get_effective_entitlements_core_v40s1(p_user_id, p_listing_id);
  IF v_core IS NULL THEN
    RETURN NULL;
  END IF;

  IF lower(COALESCE(v_core ->> 'is_super_admin_bypass', 'false')) = 'true' THEN
    v_flags := jsonb_build_object(
      'counter_qr_posters', true, 'inventory_sku_scan', true,
      'pos_barcode_billing', true, 'qr_checkin_gate', true);
  ELSE
    SELECT COALESCE(array_agg(x::uuid), '{}'::uuid[])
    INTO v_plan_ids
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(v_core -> 'active_plan_ids') = 'array' THEN v_core -> 'active_plan_ids' ELSE '[]'::jsonb END
    ) AS t(x)
    WHERE x ~* '^[0-9a-f-]{36}$';

    v_flags := public._v40s1_scanner_flags(p_user_id, p_listing_id, v_plan_ids);
    -- Keep the legacy default: an active base plan without an explicit flag gets posters.
    v_flags := v_flags || jsonb_build_object(
      'counter_qr_posters',
      COALESCE((v_flags ->> 'counter_qr_posters')::boolean, false)
        OR lower(COALESCE(v_core #>> '{features,counter_qr_posters}', 'false')) = 'true'
    );
  END IF;

  RETURN v_core
    || v_flags
    || jsonb_build_object(
         'features',
         CASE WHEN jsonb_typeof(v_core -> 'features') = 'object' THEN v_core -> 'features' ELSE '{}'::jsonb END || v_flags
       );
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_entitlements(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_effective_entitlements(uuid, uuid) TO anon, authenticated, service_role;

COMMENT ON FUNCTION public.get_effective_entitlements(uuid, uuid) IS
  'v40-S1 wrapper: _get_effective_entitlements_core_v40s1 + scanner flags (counter_qr_posters, inventory_sku_scan, pos_barcode_billing, qr_checkin_gate). Edit the core for other features; replacing this wrapper drops the scanner flags.';

-- -----------------------------------------------------------------------------
-- 3. Schema: event tickets, check-in stamps, staff gate scope
-- -----------------------------------------------------------------------------
ALTER TABLE public.listing_booking_resources DROP CONSTRAINT IF EXISTS listing_booking_resources_resource_vertical_check;
ALTER TABLE public.listing_booking_resources ADD CONSTRAINT listing_booking_resources_resource_vertical_check
  CHECK (resource_vertical = ANY (ARRAY['booking_venue', 'hotel_stay', 'event_ticket']));

ALTER TABLE public.listing_booking_resources DROP CONSTRAINT IF EXISTS listing_booking_resources_resource_type_v33a_chk;
ALTER TABLE public.listing_booking_resources ADD CONSTRAINT listing_booking_resources_resource_type_v33a_chk
  CHECK (resource_type = ANY (ARRAY['turf_pitch', 'venue_hall', 'court', 'studio', 'equipment', 'event_entry']));

ALTER TABLE public.resource_bookings ADD COLUMN IF NOT EXISTS checked_in_by uuid;
ALTER TABLE public.property_visit_requests ADD COLUMN IF NOT EXISTS checked_in_at timestamptz;
ALTER TABLE public.property_visit_requests ADD COLUMN IF NOT EXISTS checked_in_by uuid;

CREATE OR REPLACE FUNCTION public._staff_scope_aliases(p_scope text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE p_scope
    WHEN 'print_queue' THEN ARRAY['print_queue', 'print_ops']
    WHEN 'booking_checkin' THEN ARRAY['booking_checkin', 'booking_desk']
    WHEN 'kitchen_shop_stock' THEN ARRAY['kitchen_shop_stock', 'kitchen_shop']
    WHEN 'property_visits' THEN ARRAY['property_visits', 'visit_desk']
    WHEN 'event_gate_scanner' THEN ARRAY['event_gate_scanner', 'gate_scanner']
    ELSE ARRAY[p_scope]
  END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Shared helpers: OTP check with lockout, audit
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._v40s1_booking_otp_check(p_booking_id uuid, p_otp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  c_max_attempts constant integer := 5;
  v_secret public.resource_booking_checkin_secrets%ROWTYPE;
  v_clean text := trim(COALESCE(p_otp, ''));
  v_attempts integer;
BEGIN
  IF v_clean = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'otp_required', 'error', 'This QR has no check-in code. Ask the guest for their OTP.');
  END IF;

  SELECT * INTO v_secret FROM public.resource_booking_checkin_secrets WHERE booking_id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR trim(COALESCE(v_secret.otp_hash, '')) = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'no_otp', 'error', 'No check-in code is set for this booking.');
  END IF;

  IF v_secret.locked_until IS NOT NULL AND v_secret.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'code', 'locked', 'locked', true,
      'error', format('Too many wrong codes. Try again after %s IST.',
        to_char(v_secret.locked_until AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')));
  END IF;

  IF lower(encode(digest(convert_to(v_clean, 'UTF8'), 'sha256'), 'hex')) <> lower(trim(v_secret.otp_hash)) THEN
    v_attempts := COALESCE(v_secret.failed_attempts, 0) + 1;
    UPDATE public.resource_booking_checkin_secrets
    SET failed_attempts = CASE WHEN v_attempts >= c_max_attempts THEN 0 ELSE v_attempts END,
        locked_until = CASE WHEN v_attempts >= c_max_attempts THEN now() + interval '15 minutes' ELSE locked_until END,
        updated_at = now()
    WHERE booking_id = p_booking_id;
    RETURN jsonb_build_object('ok', false, 'code', 'wrong_otp',
      'error', CASE WHEN v_attempts >= c_max_attempts
        THEN 'Wrong code. Too many attempts — locked for 15 minutes.' ELSE 'Wrong check-in code.' END,
      'attempts_remaining', GREATEST(c_max_attempts - v_attempts, 0),
      'locked', v_attempts >= c_max_attempts);
  END IF;

  UPDATE public.resource_booking_checkin_secrets
  SET failed_attempts = 0, locked_until = NULL, updated_at = now()
  WHERE booking_id = p_booking_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public._v40s1_booking_otp_check(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40s1_booking_otp_check(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public._v40s1_audit(
  p_action text, p_target_table text, p_target_id text, p_target_name text, p_details text, p_metadata jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_name text;
  v_role text;
BEGIN
  IF v_uid IS NOT NULL THEN
    SELECT COALESCE(NULLIF(trim(full_name), ''), 'DD oodle member'), role INTO v_name, v_role
    FROM public.profiles WHERE id = v_uid;
  END IF;
  INSERT INTO public.audit_logs (actor_id, actor_name, actor_role, workspace, action, target_id, target_name, details, target_table, metadata)
  VALUES (v_uid, COALESCE(v_name, 'system'), COALESCE(v_role, NULLIF(public._v40s1_jwt_role(), ''), 'system'), 'qr_scanner',
          p_action, p_target_id, p_target_name, p_details, p_target_table, COALESCE(p_metadata, '{}'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public._v40s1_audit(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40s1_audit(text, text, text, text, text, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 5. verify_booking_checkin_qr — replay-safe venue/hotel check-in by code
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_booking_checkin_qr(
  p_booking_code text,
  p_otp text,
  p_collect_balance boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := public._v40s1_jwt_role() = 'service_role';
  v_b public.resource_bookings%ROWTYPE;
  v_balance numeric;
  v_res jsonb;
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to check guests in.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_b FROM public.resource_bookings
  WHERE upper(booking_code) = upper(trim(COALESCE(p_booking_code, '')))
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'No booking matches this QR.');
  END IF;

  IF NOT v_is_service AND NOT public.is_booking_operator_for(v_b.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: only this venue''s owner or check-in staff can check guests in.' USING ERRCODE = '42501';
  END IF;

  v_balance := CASE
    WHEN v_b.payment_status IN ('paid_direct_confirmed', 'fully_prepaid_escrow', 'not_applicable', 'refunded') THEN 0
    ELSE GREATEST(COALESCE(v_b.balance_due_inr, 0), COALESCE(v_b.balance_at_venue_inr, 0), 0)
  END;

  -- Replay: a second scan never re-consumes the OTP nor re-collects money.
  IF v_b.booking_status IN ('checked_in', 'completed') THEN
    RETURN jsonb_build_object(
      'ok', true, 'replay', true, 'code', 'already_checked_in',
      'booking_id', v_b.id, 'booking_code', v_b.booking_code, 'booking_status', v_b.booking_status,
      'guest_name', v_b.guest_name, 'checked_in_at', v_b.checked_in_at, 'checked_in_by', v_b.checked_in_by,
      'balance_due_inr', v_balance, 'balance_collected', false);
  END IF;

  IF v_b.booking_status NOT IN ('confirmed') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_admissible', 'booking_status', v_b.booking_status,
      'error', format('This booking is %s and cannot be checked in.', replace(v_b.booking_status, '_', ' ')));
  END IF;

  v_res := public.verify_booking_checkin_otp(v_b.id, p_otp, COALESCE(p_collect_balance, false));
  IF COALESCE((v_res ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_res || jsonb_build_object('code', COALESCE(v_res ->> 'code', 'wrong_otp'), 'booking_code', v_b.booking_code);
  END IF;

  UPDATE public.resource_bookings SET checked_in_by = COALESCE(checked_in_by, v_uid) WHERE id = v_b.id;

  PERFORM public._v40s1_audit('booking_qr_checkin', 'resource_bookings', v_b.id::text, v_b.booking_code,
    'Guest checked in by QR', jsonb_build_object('balance_due_inr', v_balance, 'balance_collected', COALESCE(p_collect_balance, false)));

  RETURN v_res || jsonb_build_object(
    'replay', false, 'guest_name', v_b.guest_name, 'checked_in_by', v_uid,
    'balance_due_inr', v_balance,
    'balance_collected', COALESCE(p_collect_balance, false) AND v_balance > 0);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_booking_checkin_qr(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_booking_checkin_qr(text, text, boolean) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. verify_event_ticket_gate_qr — one entry per ticket, gate staff scope
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_event_ticket_gate_qr(p_booking_code text, p_otp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := public._v40s1_jwt_role() = 'service_role';
  v_b public.resource_bookings%ROWTYPE;
  v_vertical text;
  v_event text;
  v_otp jsonb;
  v_settlement text;
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to scan tickets.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_b FROM public.resource_bookings
  WHERE upper(booking_code) = upper(trim(COALESCE(p_booking_code, '')))
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Ticket not found.');
  END IF;

  IF NOT v_is_service
     AND NOT public.is_booking_operator_for(v_b.listing_id)
     AND NOT public.staff_has_listing_grant(v_b.listing_id, NULL, 'event_gate_scanner', v_uid) THEN
    RAISE EXCEPTION 'Forbidden: only this event''s gate staff can scan tickets.' USING ERRCODE = '42501';
  END IF;

  SELECT r.resource_vertical, r.name INTO v_vertical, v_event
  FROM public.listing_booking_resources r WHERE r.id = v_b.resource_id;
  IF COALESCE(v_vertical, '') <> 'event_ticket' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_event_ticket', 'error', 'This QR is a booking, not an event ticket. Use check-in instead.');
  END IF;

  IF v_b.booking_status IN ('checked_in', 'completed') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_admitted',
      'error', format('Already admitted at %s IST.', to_char(v_b.checked_in_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')),
      'booking_code', v_b.booking_code, 'guest_name', v_b.guest_name, 'checked_in_at', v_b.checked_in_at);
  END IF;

  IF v_b.booking_status <> 'confirmed' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_admissible', 'booking_status', v_b.booking_status,
      'error', format('Ticket is %s — not valid for entry.', replace(v_b.booking_status, '_', ' ')));
  END IF;

  IF v_b.payment_status NOT IN ('paid_direct_confirmed', 'fully_prepaid_escrow', 'advance_escrow_held', 'not_applicable')
     OR GREATEST(COALESCE(v_b.balance_due_inr, 0), COALESCE(v_b.balance_at_venue_inr, 0)) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'balance_due', 'booking_code', v_b.booking_code,
      'error', 'Payment pending — send the guest to the ticket desk.');
  END IF;

  v_otp := public._v40s1_booking_otp_check(v_b.id, p_otp);
  IF NOT COALESCE((v_otp ->> 'ok')::boolean, false) THEN
    RETURN v_otp || jsonb_build_object('booking_code', v_b.booking_code);
  END IF;

  v_settlement := v_b.settlement_status;
  IF v_b.payment_rail = 'platform_escrow' THEN
    UPDATE public.merchant_settlements SET status = 'eligible', updated_at = now()
    WHERE resource_booking_id = v_b.id AND status = 'locked';
    IF FOUND OR v_b.settlement_status = 'locked' THEN
      v_settlement := 'eligible';
    END IF;
  END IF;

  UPDATE public.resource_bookings
  SET booking_status = 'checked_in', checked_in_at = now(), checked_in_by = v_uid,
      settlement_status = v_settlement, updated_at = now()
  WHERE id = v_b.id
  RETURNING * INTO v_b;

  PERFORM public._v40s1_audit('event_gate_admit', 'resource_bookings', v_b.id::text, v_b.booking_code,
    'Ticket admitted at gate', jsonb_build_object('event', v_event, 'guests', COALESCE(v_b.guests_count, v_b.units_booked, 1)));

  RETURN jsonb_build_object('ok', true, 'code', 'admitted', 'booking_id', v_b.id, 'booking_code', v_b.booking_code,
    'guest_name', v_b.guest_name, 'event_name', v_event,
    'admit_count', COALESCE(v_b.guests_count, v_b.units_booked, 1), 'checked_in_at', v_b.checked_in_at);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_event_ticket_gate_qr(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_event_ticket_gate_qr(text, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. verify_site_visit_checkin_qr — agent confirms a buyer arrived on site
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_site_visit_checkin_qr(p_visit_id uuid, p_token_or_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := public._v40s1_jwt_role() = 'service_role';
  v_v public.property_visit_requests%ROWTYPE;
  v_owner uuid;
  v_title text;
  v_token text := upper(trim(COALESCE(p_token_or_code, '')));
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to confirm site visits.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_v FROM public.property_visit_requests WHERE id = p_visit_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'Visit request not found.');
  END IF;

  SELECT owner_id, title INTO v_owner, v_title FROM public.listings WHERE id = v_v.listing_id;
  IF NOT v_is_service
     AND NOT public.is_super_admin()
     AND v_owner IS DISTINCT FROM v_uid
     AND NOT public.staff_has_listing_grant(v_v.listing_id, NULL, 'property_visits', v_uid) THEN
    RAISE EXCEPTION 'Forbidden: only the listing''s agent or visit staff can confirm this visit.' USING ERRCODE = '42501';
  END IF;

  IF v_token = '' OR (v_token <> upper(v_v.request_code) AND v_token <> upper(v_v.id::text)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'code_mismatch', 'error', 'This QR belongs to a different visit.');
  END IF;

  IF v_v.status IN ('declined', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_active', 'status', v_v.status,
      'error', format('This visit was %s.', v_v.status));
  END IF;

  IF v_v.checked_in_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'replay', true, 'code', 'already_checked_in',
      'visit_id', v_v.id, 'request_code', v_v.request_code, 'requester_name', v_v.requester_name,
      'listing_title', v_title, 'checked_in_at', v_v.checked_in_at, 'status', v_v.status);
  END IF;

  UPDATE public.property_visit_requests
  SET checked_in_at = now(), checked_in_by = v_uid, status = 'completed', updated_at = now()
  WHERE id = v_v.id
  RETURNING * INTO v_v;

  PERFORM public._v40s1_audit('site_visit_qr_checkin', 'property_visit_requests', v_v.id::text, v_v.request_code,
    'Buyer arrived for site visit', jsonb_build_object('listing_id', v_v.listing_id));

  RETURN jsonb_build_object('ok', true, 'replay', false, 'code', 'checked_in',
    'visit_id', v_v.id, 'request_code', v_v.request_code, 'requester_name', v_v.requester_name,
    'listing_title', v_title, 'checked_in_at', v_v.checked_in_at, 'status', v_v.status);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_site_visit_checkin_qr(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_site_visit_checkin_qr(uuid, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Staff QR invites — 15-minute, single-use, hashed tokens
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_qr_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  created_by uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  vertical_scopes jsonb NOT NULL DEFAULT '{}'::jsonb,
  permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  claimed_by uuid,
  claimed_at timestamptz,
  delegation_id uuid REFERENCES public.staff_delegations(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_qr_invites_listing_v40s1 ON public.staff_qr_invites (listing_id, created_at DESC);

ALTER TABLE public.staff_qr_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_qr_invites FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.staff_qr_invites FROM authenticated;
GRANT SELECT ON public.staff_qr_invites TO authenticated;

DROP POLICY IF EXISTS staff_qr_invites_owner_read_v40s1 ON public.staff_qr_invites;
CREATE POLICY staff_qr_invites_owner_read_v40s1 ON public.staff_qr_invites
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR created_by = auth.uid() OR claimed_by = auth.uid() OR public.is_super_admin());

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

CREATE OR REPLACE FUNCTION public.claim_staff_qr_invite(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inv public.staff_qr_invites%ROWTYPE;
  v_title text;
  v_name text;
  v_email text;
  v_del_id uuid;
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

  SELECT id INTO v_del_id FROM public.staff_delegations
  WHERE listing_id = v_inv.listing_id AND staff_id = v_uid
  ORDER BY updated_at DESC NULLS LAST LIMIT 1
  FOR UPDATE;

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
    UPDATE public.staff_delegations
    SET status = 'active',
        vertical_scopes = CASE WHEN jsonb_typeof(vertical_scopes) = 'object'
                               THEN vertical_scopes || v_inv.vertical_scopes ELSE v_inv.vertical_scopes END,
        permissions = CASE WHEN jsonb_array_length(v_inv.permissions) > 0 THEN v_inv.permissions ELSE permissions END,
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

-- -----------------------------------------------------------------------------
-- 9. Verified Counter Buyer reviews
-- -----------------------------------------------------------------------------
ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS verified_purchase_source text;
ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS verified_receipt_code text;
ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS verified_at timestamptz;

ALTER TABLE public.reviews DROP CONSTRAINT IF EXISTS reviews_verified_purchase_source_v40s1_chk;
ALTER TABLE public.reviews ADD CONSTRAINT reviews_verified_purchase_source_v40s1_chk
  CHECK (verified_purchase_source IS NULL OR verified_purchase_source IN ('pos_counter'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_listing_receipt_v40s1
  ON public.reviews (listing_id, verified_receipt_code)
  WHERE verified_receipt_code IS NOT NULL;

-- Verified fields may only be written by submit_verified_counter_review (which sets a
-- transaction-local marker) or by the service role. Direct client writes are reverted.
CREATE OR REPLACE FUNCTION public.trg_fn_reviews_verified_receipt_v40s1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_marker text := NULLIF(current_setting('app.v40s1_review_receipt', true), '');
  v_trusted boolean;
BEGIN
  v_trusted := public._v40s1_jwt_role() = 'service_role'
    OR (NEW.verified_receipt_code IS NOT NULL AND v_marker IS NOT NULL AND upper(NEW.verified_receipt_code) = v_marker);

  IF NOT v_trusted THEN
    IF TG_OP = 'INSERT' THEN
      NEW.verified_purchase_source := NULL;
      NEW.verified_receipt_code := NULL;
      NEW.verified_at := NULL;
    ELSE
      NEW.verified_purchase_source := OLD.verified_purchase_source;
      NEW.verified_receipt_code := OLD.verified_receipt_code;
      NEW.verified_at := OLD.verified_at;
    END IF;
  END IF;

  IF NEW.verified_receipt_code IS NOT NULL THEN
    NEW.is_verified_customer := true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reviews_verified_receipt_v40s1 ON public.reviews;
CREATE TRIGGER trg_reviews_verified_receipt_v40s1
  BEFORE INSERT OR UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_reviews_verified_receipt_v40s1();

CREATE OR REPLACE FUNCTION public.verify_pos_receipt_for_review(p_listing_id uuid, p_receipt_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text := upper(trim(COALESCE(p_receipt_code, '')));
  v_uid uuid := auth.uid();
  v_hit record;
  v_used_by uuid;
BEGIN
  IF v_uid IS NULL AND public._v40s1_jwt_role() <> 'service_role' THEN
    RAISE EXCEPTION 'Sign in to verify a receipt.' USING ERRCODE = '42501';
  END IF;
  IF v_code = '' OR length(v_code) > 64 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid', 'error', 'Enter the receipt code printed on your bill.');
  END IF;

  SELECT * INTO v_hit FROM (
    SELECT 'shop_orders'::text AS order_table, created_at, total_amount_inr AS amount_inr
    FROM public.shop_orders
    WHERE listing_id = p_listing_id AND order_source = 'pos_counter' AND upper(pos_receipt_code) = v_code
      AND order_status <> 'cancelled' AND payment_status <> 'refunded'
    UNION ALL
    SELECT 'restaurant_orders', created_at, total_amount_inr
    FROM public.restaurant_orders
    WHERE listing_id = p_listing_id AND order_source = 'pos_counter' AND upper(pos_receipt_code) = v_code
      AND kitchen_status NOT IN ('cancelled', 'rejected') AND payment_status <> 'refunded'
    UNION ALL
    SELECT 'print_orders', created_at, quoted_amount_inr
    FROM public.print_orders
    WHERE listing_id = p_listing_id AND order_source = 'pos_counter' AND upper(pos_receipt_code) = v_code
      AND fulfillment_status <> 'cancelled' AND payment_status <> 'refunded'
  ) s
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'We couldn''t find that receipt at this shop.');
  END IF;
  IF v_hit.created_at < now() - interval '90 days' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'too_old', 'error', 'Receipts older than 90 days can''t verify a review.');
  END IF;

  SELECT user_id INTO v_used_by FROM public.reviews
  WHERE listing_id = p_listing_id AND verified_receipt_code = v_code LIMIT 1;
  IF v_used_by IS NOT NULL AND v_used_by IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_used', 'error', 'This receipt has already verified another review.');
  END IF;

  RETURN jsonb_build_object('ok', true, 'code', 'verified', 'receipt_code', v_code, 'source', 'pos_counter',
    'order_table', v_hit.order_table, 'purchased_at', v_hit.created_at);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_pos_receipt_for_review(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_pos_receipt_for_review(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_verified_counter_review(
  p_listing_id uuid,
  p_rating integer,
  p_comment text,
  p_reviewer_name text,
  p_receipt_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_check jsonb;
  v_code text;
  v_res jsonb;
  v_review_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to write a review.' USING ERRCODE = '42501';
  END IF;

  v_check := public.verify_pos_receipt_for_review(p_listing_id, p_receipt_code);
  IF NOT COALESCE((v_check ->> 'ok')::boolean, false) THEN
    RAISE EXCEPTION '%', v_check ->> 'error' USING ERRCODE = 'P0001';
  END IF;
  v_code := v_check ->> 'receipt_code';

  v_res := public.upsert_my_listing_review_i4(p_listing_id, p_rating, p_comment, p_reviewer_name);

  PERFORM set_config('app.v40s1_review_receipt', v_code, true);
  UPDATE public.reviews
  SET verified_purchase_source = 'pos_counter', verified_receipt_code = v_code, verified_at = now()
  WHERE listing_id = p_listing_id AND user_id = v_uid
  RETURNING id INTO v_review_id;
  PERFORM set_config('app.v40s1_review_receipt', '', true);

  RETURN COALESCE(v_res, '{}'::jsonb) || jsonb_build_object(
    'ok', true, 'review_id', v_review_id, 'verified_purchase_source', 'pos_counter', 'verified_receipt_code', v_code);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_verified_counter_review(uuid, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_verified_counter_review(uuid, integer, text, text, text) TO authenticated, service_role;

COMMIT;
