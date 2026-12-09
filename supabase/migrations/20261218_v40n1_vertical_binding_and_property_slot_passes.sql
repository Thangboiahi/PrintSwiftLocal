-- =============================================================================
-- Sprint v40-N1: Strict Subscription × Vertical Feature Binding,
--                Free Directory Mode & Slot-First Pay-Per Property Unlock
-- =============================================================================
-- 1. Idempotently canonicalizes the Pay-Per "pass" columns on
--    `public.pay_per_orders` (`pass_status`, `pass_limits_snapshot`,
--    `consumed_at`, nullable `target_id`) so slot passes can be bought BEFORE
--    a property exists.
-- 2. `public.v40n1_listing_feature_allowlist(vertical, entitlements)` — pure
--    SQL mirror of `lib/entitlements/vertical-feature-matrix.ts`.
-- 3. BEFORE INSERT/UPDATE trigger on `public.listings` that strips any
--    unentitled `feature_config` module (and YouTube in Free Directory Mode)
--    so crafted payloads cannot bypass UI gating. Storefront (`max_listings`)
--    and Real Estate (`max_real_estate_listings`) caps remain enforced by the
--    existing `trg_guard_listing_plan_and_admin_fields`.
-- 4. `public.get_owner_property_slot_summary()` — plan slots + Pay-Per passes.
-- 5. `public.submit_property_slot_pass(...)` — buy an unbound Property Pass.
-- 6. `public.consume_property_slot_pass(pass_id, listing_id)` — atomically
--    validate band ceilings/media and bind the pass to a property.
-- 7. `public.review_pay_per_order(...)` — approving a null-target pass marks
--    it `available` (instead of failing) and notifies the owner.
-- Hosted-Supabase safe: only touches functions this project owns.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Pay-Per pass columns (idempotent; may already exist on live DB)
-- -----------------------------------------------------------------------------
ALTER TABLE public.pay_per_orders
  ADD COLUMN IF NOT EXISTS pass_status text NOT NULL DEFAULT 'pending_payment';
ALTER TABLE public.pay_per_orders
  ADD COLUMN IF NOT EXISTS pass_limits_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.pay_per_orders
  ADD COLUMN IF NOT EXISTS consumed_at timestamptz NULL;
ALTER TABLE public.pay_per_orders
  ALTER COLUMN target_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.pay_per_orders'::regclass
      AND conname = 'pay_per_orders_pass_status_check'
  ) THEN
    ALTER TABLE public.pay_per_orders
      ADD CONSTRAINT pay_per_orders_pass_status_check
      CHECK (pass_status IN ('pending_payment', 'available', 'consumed', 'void'));
  END IF;
END;
$$;

-- Backfill: already-bound paid orders are consumed; bound rejected orders are void.
UPDATE public.pay_per_orders
SET pass_status = 'consumed', consumed_at = COALESCE(consumed_at, updated_at)
WHERE target_id IS NOT NULL AND status = 'paid' AND pass_status = 'pending_payment';

UPDATE public.pay_per_orders
SET pass_status = 'void'
WHERE status IN ('rejected', 'refunded', 'expired') AND pass_status IN ('pending_payment', 'available');

CREATE INDEX IF NOT EXISTS idx_pay_per_orders_unbound_passes_v40n1
  ON public.pay_per_orders (user_id, module_key, pass_status, created_at)
  WHERE target_id IS NULL;

-- -----------------------------------------------------------------------------
-- 2. Vertical × Entitlement allow-list (mirror of vertical-feature-matrix.ts)
-- -----------------------------------------------------------------------------
-- First numeric limit among the inputs → grants capacity? (0 = no; -1 / N = yes)
CREATE OR REPLACE FUNCTION public.v40n1_limit_grants_capacity(p_a jsonb, p_b jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_a) = 'number' THEN (p_a #>> '{}')::numeric <> 0
    WHEN jsonb_typeof(p_b) = 'number' THEN (p_b #>> '{}')::numeric <> 0
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.v40n1_limit_grants_capacity(jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.v40n1_limit_grants_capacity(jsonb, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.v40n1_listing_feature_allowlist(
  p_vertical text,
  p_ent jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_vert text := lower(trim(COALESCE(p_vertical, 'general')));
  v_ent jsonb := COALESCE(p_ent, '{}'::jsonb);
  v_feat jsonb;
  v_roots text[];
  v_admin boolean;
  v_free boolean;
  v_flags jsonb;
  v_engine jsonb;
  v_covered text[] := '{}'::text[];
  v_mods jsonb := jsonb_build_object(
    'shop_catalogue', false, 'restaurant_food', false, 'print_order', false,
    'bookings', false, 'pick_n_drop', false, 'enquiries', true,
    'pos_counter', false, 'staffing', false
  );
  v_native text[];
  v_secs text[];
  v_sec text;
  v_mod text;
  v_v text;
BEGIN
  v_feat := CASE WHEN jsonb_typeof(v_ent -> 'features') = 'object' THEN v_ent -> 'features' ELSE '{}'::jsonb END;
  v_admin := COALESCE((v_ent ->> 'is_super_admin_bypass')::boolean, false);
  v_free := COALESCE((v_ent ->> 'is_free_baseline')::boolean, false);

  SELECT COALESCE(array_agg(x), '{}'::text[])
    INTO v_roots
  FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(v_ent -> 'allowed_root_keys') = 'array' THEN v_ent -> 'allowed_root_keys' ELSE '[]'::jsonb END
  ) AS x;

  -- Fallback to allowed_listing_types only when no root keys are present (matches TS)
  IF cardinality(v_roots) = 0 THEN
    SELECT COALESCE(array_agg(x), '{}'::text[])
      INTO v_roots
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(v_ent -> 'allowed_listing_types') = 'array' THEN v_ent -> 'allowed_listing_types' ELSE '[]'::jsonb END
    ) AS x;
    v_roots := array_remove(v_roots, '*');
  END IF;

  -- Primary paid engine per business type
  v_engine := jsonb_build_object(
    'print_digital', COALESCE((v_feat ->> 'print_online_orders')::boolean, (v_ent #>> '{print_order,enabled}')::boolean, false),
    'shop_catalogue', COALESCE((v_feat ->> 'shop_basket_checkout')::boolean,
                               public.v40n1_limit_grants_capacity(v_ent -> 'max_marketplace_items', v_ent #> '{limits,max_catalogue_items}'),
                               false),
    'restaurant_food', COALESCE((v_feat ->> 'restaurant_menu_ordering')::boolean,
                                public.v40n1_limit_grants_capacity(v_ent -> 'max_menu_items', v_ent #> '{limits,max_menu_items}'),
                                false),
    'booking_venue', COALESCE((v_feat ->> 'booking_slots')::boolean, (v_ent #>> '{bookings,enabled}')::boolean, false),
    'hotel_stay', COALESCE((v_feat ->> 'hotel_multi_room')::boolean, (v_feat ->> 'booking_slots')::boolean, (v_ent #>> '{bookings,enabled}')::boolean, false)
  );

  -- Plan-level module availability
  v_flags := jsonb_build_object(
    'print_order', (v_engine ->> 'print_digital')::boolean,
    'shop_catalogue', (v_engine ->> 'shop_catalogue')::boolean,
    'restaurant_food', (v_engine ->> 'restaurant_food')::boolean,
    'bookings', COALESCE(
      (v_feat ->> 'booking_slots')::boolean, (v_feat ->> 'restaurant_table_booking')::boolean,
      (v_feat ->> 'table_bookings')::boolean, (v_feat ->> 'hotel_multi_room')::boolean,
      (v_ent #>> '{bookings,enabled}')::boolean, false),
    'pick_n_drop', COALESCE(
      (v_feat ->> 'pick_n_drop_merchant_dispatch')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean,
      (v_ent #>> '{pnd_dispatch,enabled}')::boolean, false),
    'pos_counter', COALESCE(
      (v_feat ->> 'pos_counter')::boolean, (v_feat ->> 'can_use_pos')::boolean,
      (v_ent #>> '{pos_counter,enabled}')::boolean, (v_ent ->> 'can_use_pos')::boolean, false),
    'staffing', COALESCE(
      (v_feat ->> 'staff_delegation')::boolean, (v_ent #>> '{staffing,enabled}')::boolean,
      CASE WHEN jsonb_typeof(v_ent #> '{staffing,max_staff}') = 'number'
           THEN (v_ent #>> '{staffing,max_staff}')::numeric > 0 END,
      false)
  );

  -- Covered commercial verticals (never `general`)
  FOREACH v_v IN ARRAY ARRAY['print_digital', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay'] LOOP
    IF v_admin
       OR (NOT v_free AND ('*' = ANY(v_roots) OR v_v = ANY(v_roots)) AND COALESCE((v_engine ->> v_v)::boolean, false)) THEN
      v_covered := array_append(v_covered, v_v);
    END IF;
  END LOOP;

  IF v_vert NOT IN ('print_digital', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay')
     OR NOT (v_vert = ANY(v_covered)) THEN
    RETURN jsonb_build_object('mode', 'free_directory_mode', 'modules', v_mods, 'covered', to_jsonb(v_covered));
  END IF;

  v_native := CASE v_vert
    WHEN 'print_digital' THEN ARRAY['print_order', 'pick_n_drop', 'pos_counter', 'staffing']
    WHEN 'shop_catalogue' THEN ARRAY['shop_catalogue', 'pick_n_drop', 'pos_counter', 'staffing']
    WHEN 'restaurant_food' THEN ARRAY['restaurant_food', 'bookings', 'pick_n_drop', 'pos_counter', 'staffing']
    WHEN 'booking_venue' THEN ARRAY['bookings', 'pos_counter', 'staffing']
    WHEN 'hotel_stay' THEN ARRAY['bookings', 'staffing']
    ELSE ARRAY[]::text[]
  END;
  v_secs := CASE v_vert
    WHEN 'print_digital' THEN ARRAY['shop_catalogue']
    WHEN 'shop_catalogue' THEN ARRAY['print_digital', 'restaurant_food']
    WHEN 'restaurant_food' THEN ARRAY['shop_catalogue', 'hotel_stay']
    WHEN 'booking_venue' THEN ARRAY['shop_catalogue', 'restaurant_food']
    WHEN 'hotel_stay' THEN ARRAY['restaurant_food', 'booking_venue']
    ELSE ARRAY[]::text[]
  END;

  FOREACH v_mod IN ARRAY v_native LOOP
    v_mods := v_mods || jsonb_build_object(v_mod, v_admin OR COALESCE((v_flags ->> v_mod)::boolean, false));
  END LOOP;

  FOREACH v_sec IN ARRAY v_secs LOOP
    v_mod := CASE v_sec
      WHEN 'print_digital' THEN 'print_order'
      WHEN 'shop_catalogue' THEN 'shop_catalogue'
      WHEN 'restaurant_food' THEN 'restaurant_food'
      ELSE 'bookings'
    END;
    IF v_admin OR (v_sec = ANY(v_covered) AND COALESCE((v_flags ->> v_mod)::boolean, false)) THEN
      v_mods := v_mods || jsonb_build_object(v_mod, true);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('mode', 'included_in_plan', 'modules', v_mods, 'covered', to_jsonb(v_covered));
END;
$$;

REVOKE ALL ON FUNCTION public.v40n1_listing_feature_allowlist(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.v40n1_listing_feature_allowlist(text, jsonb) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Listings trigger: server-side feature_config sanitization
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_listing_vertical_feature_binding_v40n1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_vertical text;
  v_ent jsonb;
  v_allow jsonb;
  v_cfg jsonb;
  v_out jsonb;
  v_key text;
BEGIN
  -- Trusted lifecycle RPCs, service_role and migrations bypass
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' OR v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF public.is_pnd_admin(v_uid) THEN
    RETURN NEW;
  END IF;

  IF NEW.owner_id IS NULL
     OR NEW.official_asset_type IS NOT NULL
     OR COALESCE(NEW.is_civic_record, false) THEN
    RETURN NEW;
  END IF;

  -- Hub managers moderating another owner's listing are not re-gated here
  IF NEW.owner_id IS DISTINCT FROM v_uid
     AND NEW.hub_id IS NOT NULL
     AND public.is_hub_manager_for(NEW.hub_id) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.feature_config IS NOT DISTINCT FROM OLD.feature_config
     AND NEW.listing_vertical IS NOT DISTINCT FROM OLD.listing_vertical
     AND NEW.root_key IS NOT DISTINCT FROM OLD.root_key
     AND NEW.youtube_urls IS NOT DISTINCT FROM OLD.youtube_urls THEN
    RETURN NEW;
  END IF;

  v_vertical := lower(COALESCE(NULLIF(trim(NEW.root_key), ''), NULLIF(trim(NEW.listing_vertical), ''), 'general'));
  IF v_vertical NOT IN ('general', 'print_digital', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay') THEN
    RETURN NEW;
  END IF;

  v_ent := public.get_effective_entitlements(
    NEW.owner_id,
    CASE WHEN TG_OP = 'UPDATE' THEN NEW.id ELSE NULL END
  );
  v_allow := public.v40n1_listing_feature_allowlist(v_vertical, v_ent);

  v_cfg := CASE WHEN jsonb_typeof(NEW.feature_config) = 'object' THEN NEW.feature_config ELSE '{}'::jsonb END;
  v_out := v_cfg;
  FOREACH v_key IN ARRAY ARRAY['shop_catalogue', 'restaurant_food', 'print_order', 'bookings', 'pick_n_drop', 'pos_counter', 'staffing'] LOOP
    v_out := v_out || jsonb_build_object(
      v_key,
      COALESCE((v_allow #>> ARRAY['modules', v_key])::boolean, false)
        AND COALESCE(v_cfg ->> v_key, 'false') = 'true'
    );
  END LOOP;
  v_out := v_out || jsonb_build_object('enquiries', COALESCE(v_cfg ->> 'enquiries', 'true') <> 'false');
  NEW.feature_config := v_out;

  -- Free Directory Mode carries 0 YouTube embeds
  IF v_allow ->> 'mode' = 'free_directory_mode'
     AND COALESCE(cardinality(NEW.youtube_urls), 0) > 0 THEN
    NEW.youtube_urls := '{}';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_listing_vertical_feature_binding_v40n1() FROM PUBLIC;

-- Name sorts after trg_listings_sync_root_key_v16b so root_key is already resolved.
DROP TRIGGER IF EXISTS trg_zz_v40n1_listing_vertical_feature_binding ON public.listings;
CREATE TRIGGER trg_zz_v40n1_listing_vertical_feature_binding
  BEFORE INSERT OR UPDATE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_listing_vertical_feature_binding_v40n1();

-- -----------------------------------------------------------------------------
-- 4. Owner Real Estate slot summary (plan slots + Pay-Per passes)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_owner_property_slot_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ent jsonb;
  v_raw text;
  v_max integer := 0;
  v_unlimited boolean := false;
  v_used integer := 0;
  v_available jsonb;
  v_pending jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to view your property slots.' USING ERRCODE = '42501';
  END IF;

  v_ent := public.get_effective_entitlements(v_uid, NULL);

  IF public.is_pnd_admin(v_uid) OR COALESCE((v_ent ->> 'is_super_admin_bypass')::boolean, false) THEN
    v_unlimited := true;
  ELSE
    v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_ent #>> '{limits,max_real_estate_listings}');
    IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
      IF v_raw::integer < 0 OR v_raw::integer >= 9999 THEN
        v_unlimited := true;
      ELSE
        v_max := v_raw::integer;
      END IF;
    END IF;
  END IF;

  SELECT COUNT(*)::integer
    INTO v_used
  FROM public.listings l
  WHERE l.owner_id = v_uid
    AND l.official_asset_type IS NULL
    AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
    AND COALESCE(l.lifecycle_status, 'active') = 'active'
    AND COALESCE(l.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
    AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

  SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at ASC), '[]'::jsonb)
    INTO v_available
  FROM (
    SELECT id, module_key, duration_days, amount_inr, payment_method, upi_utr_ref,
           status, pass_status, pass_limits_snapshot, created_at
    FROM public.pay_per_orders
    WHERE user_id = v_uid
      AND module_key LIKE 'real_estate%'
      AND target_id IS NULL
      AND pass_status = 'available'
      AND status = 'paid'
  ) p;

  SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.created_at ASC), '[]'::jsonb)
    INTO v_pending
  FROM (
    SELECT id, module_key, duration_days, amount_inr, payment_method, upi_utr_ref,
           status, pass_status, pass_limits_snapshot, created_at
    FROM public.pay_per_orders
    WHERE user_id = v_uid
      AND module_key LIKE 'real_estate%'
      AND target_id IS NULL
      AND pass_status = 'pending_payment'
      AND status = 'pending_verification'
  ) p;

  RETURN jsonb_build_object(
    'is_unlimited', v_unlimited,
    'plan_max', CASE WHEN v_unlimited THEN NULL ELSE v_max END,
    'plan_used', v_used,
    'plan_remaining', CASE WHEN v_unlimited THEN NULL ELSE GREATEST(0, v_max - v_used) END,
    'available_passes', v_available,
    'pending_passes', v_pending
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_property_slot_summary() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_owner_property_slot_summary() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_owner_property_slot_summary() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Buy an unbound Property Pass (slot unlock before the property exists)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_property_slot_pass(
  p_module_key text,
  p_duration_days integer,
  p_payment_method text,
  p_upi_utr_ref text DEFAULT NULL,
  p_property_price_inr numeric DEFAULT NULL,
  p_area_value numeric DEFAULT NULL,
  p_area_unit text DEFAULT 'sqft',
  p_addon_ids text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_module text := lower(trim(COALESCE(p_module_key, '')));
  v_method text := lower(trim(COALESCE(p_payment_method, 'upi')));
  v_clean_utr text := NULLIF(upper(regexp_replace(trim(COALESCE(p_upi_utr_ref, '')), '\s+', '', 'g')), '');
  v_policy record;
  v_cfg public.pay_per_pricing_configs%ROWTYPE;
  v_quote jsonb;
  v_amount numeric(10,2);
  v_days integer;
  v_sqft numeric;
  v_band jsonb;
  v_max_price numeric := NULL;
  v_price_label text := NULL;
  v_max_area numeric := NULL;
  v_area_label text := NULL;
  v_snapshot jsonb;
  v_order_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to unlock a property slot.' USING ERRCODE = '42501';
  END IF;

  IF v_module NOT IN ('real_estate_sale', 'real_estate_rent') THEN
    RAISE EXCEPTION 'Property passes are only available for sale or rent listings.' USING ERRCODE = '22023';
  END IF;

  IF v_method NOT IN ('upi', 'manual') THEN
    RAISE EXCEPTION 'Payment method must be UPI or counter payment.' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(p_property_price_inr, 0) <= 0 OR COALESCE(p_area_value, 0) <= 0 THEN
    RAISE EXCEPTION 'Enter the expected price and the land or floor area to price your property pass.' USING ERRCODE = '22023';
  END IF;

  IF to_regclass('public.payment_feature_policies') IS NOT NULL THEN
    SELECT upi_enabled, manual_enabled INTO v_policy
    FROM public.payment_feature_policies
    WHERE scope_key = 'real_estate'
    LIMIT 1;
    IF FOUND THEN
      IF v_method = 'upi' AND v_policy.upi_enabled IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'UPI payment is currently turned off for property passes. Please choose counter payment.' USING ERRCODE = 'P0001';
      END IF;
      IF v_method = 'manual' AND v_policy.manual_enabled IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Counter payment is currently turned off for property passes. Please pay via UPI.' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  IF v_method = 'upi' THEN
    IF v_clean_utr IS NULL OR length(v_clean_utr) < 8 OR length(v_clean_utr) > 32 OR v_clean_utr !~ '^[A-Z0-9_-]+$' THEN
      RAISE EXCEPTION 'Please enter a valid 8–32 character UPI reference (UTR) number.' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_quote := public.calculate_pay_per_quote(v_module, p_duration_days, p_property_price_inr, p_area_value, p_area_unit, p_addon_ids);
  IF COALESCE((v_quote ->> 'is_enabled')::boolean, false) = false THEN
    RAISE EXCEPTION 'Property passes are paused right now. Please try again later.' USING ERRCODE = 'P0001';
  END IF;

  v_amount := GREATEST(0, COALESCE((v_quote ->> 'total_inr')::numeric, 0));
  v_days := GREATEST(1, COALESCE((v_quote ->> 'duration_days')::integer, p_duration_days, 30));
  v_sqft := COALESCE((v_quote ->> 'normalized_sqft')::numeric, 0);

  SELECT * INTO v_cfg FROM public.pay_per_pricing_configs WHERE module_key = v_module;

  -- Resolve band ceilings (same matching rules as calculate_pay_per_quote)
  IF jsonb_typeof(v_cfg.price_bands) = 'array' THEN
    FOR v_band IN SELECT value FROM jsonb_array_elements(v_cfg.price_bands) LOOP
      IF p_property_price_inr >= COALESCE((v_band ->> 'min_inr')::numeric, 0)
         AND (v_band -> 'max_inr' IS NULL OR v_band -> 'max_inr' = 'null'::jsonb OR (v_band ->> 'max_inr') = ''
              OR p_property_price_inr <= (v_band ->> 'max_inr')::numeric) THEN
        v_max_price := CASE WHEN v_band -> 'max_inr' IS NULL OR v_band -> 'max_inr' = 'null'::jsonb OR (v_band ->> 'max_inr') = ''
                            THEN NULL ELSE (v_band ->> 'max_inr')::numeric END;
        v_price_label := COALESCE(v_band ->> 'label', 'Price Bracket');
        EXIT;
      END IF;
    END LOOP;
  END IF;

  IF v_sqft > 0 AND jsonb_typeof(v_cfg.area_bands_sqft) = 'array' THEN
    FOR v_band IN SELECT value FROM jsonb_array_elements(v_cfg.area_bands_sqft) LOOP
      IF v_sqft >= COALESCE((v_band ->> 'min_sqft')::numeric, 0)
         AND (v_band -> 'max_sqft' IS NULL OR v_band -> 'max_sqft' = 'null'::jsonb OR (v_band ->> 'max_sqft') = ''
              OR v_sqft <= (v_band ->> 'max_sqft')::numeric) THEN
        v_max_area := CASE WHEN v_band -> 'max_sqft' IS NULL OR v_band -> 'max_sqft' = 'null'::jsonb OR (v_band ->> 'max_sqft') = ''
                           THEN NULL ELSE (v_band ->> 'max_sqft')::numeric END;
        v_area_label := COALESCE(v_band ->> 'label', 'Area Bracket');
        EXIT;
      END IF;
    END LOOP;
  END IF;

  v_snapshot := jsonb_build_object(
    'deal_type', CASE WHEN v_module = 'real_estate_sale' THEN 'sale' ELSE 'rent' END,
    'duration_days', v_days,
    'max_price_inr', v_max_price,
    'price_band_label', v_price_label,
    'max_area_sqft', v_max_area,
    'area_band_label', v_area_label,
    'included_features', COALESCE(v_quote -> 'included_features', v_cfg.included_features, '{}'::jsonb)
  );

  BEGIN
    INSERT INTO public.pay_per_orders (
      user_id, module_key, target_table, target_id, duration_days, quote_breakdown,
      amount_inr, payment_method, upi_utr_ref, status, reedit_credit_available,
      pass_status, pass_limits_snapshot
    )
    VALUES (
      v_uid, v_module, 'listings', NULL, v_days, v_quote,
      v_amount, v_method, v_clean_utr, 'pending_verification', false,
      'pending_payment', v_snapshot
    )
    RETURNING id INTO v_order_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'This UPI reference (%) has already been used on another payment.', v_clean_utr USING ERRCODE = '23505';
  END;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      actor_id, actor_role, workspace, action, target_table, target_id, details, metadata, created_at
    )
    VALUES (
      v_uid, 'user', 'monetization', 'submit_property_slot_pass', 'pay_per_orders', v_order_id::text,
      'Submitted Property Pass (slot unlock) for ' || v_module,
      jsonb_build_object('module_key', v_module, 'duration_days', v_days, 'amount_inr', v_amount,
                         'payment_method', v_method, 'upi_utr_ref', v_clean_utr, 'pass_limits_snapshot', v_snapshot),
      now()
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'status', 'pending_verification',
    'pass_status', 'pending_payment',
    'amount_inr', v_amount,
    'duration_days', v_days,
    'pass_limits_snapshot', v_snapshot,
    'quote_breakdown', v_quote
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_property_slot_pass(text, integer, text, text, numeric, numeric, text, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_property_slot_pass(text, integer, text, text, numeric, numeric, text, text[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.submit_property_slot_pass(text, integer, text, text, numeric, numeric, text, text[]) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Atomically bind an available Property Pass to a property & publish it
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consume_property_slot_pass(
  p_pass_id uuid,
  p_listing_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pass public.pay_per_orders%ROWTYPE;
  v_listing public.listings%ROWTYPE;
  v_snap jsonb;
  v_feat jsonb;
  v_deal text;
  v_price numeric;
  v_area numeric;
  v_max_photos integer;
  v_max_360 integer;
  v_photo_count integer;
  v_pano_count integer;
  v_days integer;
  v_status text;
  v_ent jsonb;
  v_until timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to publish your property.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_pass FROM public.pay_per_orders WHERE id = p_pass_id FOR UPDATE;
  IF NOT FOUND OR v_pass.user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Property pass not found on your account.' USING ERRCODE = 'P0002';
  END IF;
  IF v_pass.module_key NOT LIKE 'real_estate%' OR v_pass.target_id IS NOT NULL
     OR v_pass.pass_status <> 'available' OR v_pass.status <> 'paid' THEN
    RAISE EXCEPTION 'This property pass has already been used or is not unlocked yet.' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_listing FROM public.listings WHERE id = p_listing_id FOR UPDATE;
  IF NOT FOUND OR v_listing.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Property not found on your account.' USING ERRCODE = 'P0002';
  END IF;
  IF v_listing.official_asset_type IS NOT NULL
     OR NOT public.is_real_estate_listing_row(v_listing.listing_vertical, v_listing.root_key, v_listing.category) THEN
    RAISE EXCEPTION 'Property passes can only be used on real estate listings.' USING ERRCODE = 'P0001';
  END IF;
  IF v_listing.paid_until IS NOT NULL AND v_listing.paid_until > now() THEN
    RAISE EXCEPTION 'This property already has an active paid period.' USING ERRCODE = 'P0001';
  END IF;

  v_snap := COALESCE(v_pass.pass_limits_snapshot, '{}'::jsonb);
  v_feat := CASE WHEN jsonb_typeof(v_snap -> 'included_features') = 'object' THEN v_snap -> 'included_features' ELSE '{}'::jsonb END;

  SELECT rp.deal_type, rp.price_inr, rp.area_sqft
    INTO v_deal, v_price, v_area
  FROM public.listing_real_estate_profiles rp
  WHERE rp.listing_id = p_listing_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Please finish the property details before publishing.' USING ERRCODE = 'P0001';
  END IF;

  IF v_pass.module_key = 'real_estate_sale' AND v_deal <> 'sale' THEN
    RAISE EXCEPTION 'Your pass is for a property For Sale. Change the deal type to For Sale to use it.' USING ERRCODE = 'P0001';
  END IF;
  IF v_pass.module_key = 'real_estate_rent' AND v_deal NOT IN ('rent', 'lease', 'pg_hostel') THEN
    RAISE EXCEPTION 'Your pass is for a rental property. Change the deal type to Rent, Lease or PG to use it.' USING ERRCODE = 'P0001';
  END IF;

  IF (v_snap ->> 'max_price_inr') ~ '^[0-9]+(\.[0-9]+)?$'
     AND COALESCE(v_price, 0) > (v_snap ->> 'max_price_inr')::numeric THEN
    RAISE EXCEPTION 'The price is above your pass limit (up to Rs %). Lower the price or buy a pass for a higher price band.',
      (v_snap ->> 'max_price_inr') USING ERRCODE = 'P0001';
  END IF;
  IF (v_snap ->> 'max_area_sqft') ~ '^[0-9]+(\.[0-9]+)?$'
     AND COALESCE(v_area, 0) > (v_snap ->> 'max_area_sqft')::numeric THEN
    RAISE EXCEPTION 'The area is above your pass limit (up to % sq.ft). Reduce the area or buy a pass for a larger area band.',
      (v_snap ->> 'max_area_sqft') USING ERRCODE = 'P0001';
  END IF;

  IF (v_feat ->> 'max_photos') ~ '^[0-9]+$' THEN
    v_max_photos := (v_feat ->> 'max_photos')::integer;
    v_photo_count := CASE WHEN jsonb_typeof(v_listing.gallery_images) = 'array' THEN jsonb_array_length(v_listing.gallery_images) ELSE 0 END;
    IF v_photo_count > v_max_photos THEN
      RAISE EXCEPTION 'Your pass allows up to % photos. Remove % photo(s) and try again.', v_max_photos, v_photo_count - v_max_photos USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_max_360 := CASE
    WHEN COALESCE((v_feat ->> 'allow_panorama_360')::boolean, false) = false THEN 0
    WHEN (v_feat ->> 'max_panorama_360') ~ '^[0-9]+$' THEN (v_feat ->> 'max_panorama_360')::integer
    ELSE NULL
  END;
  v_pano_count := CASE WHEN jsonb_typeof(v_listing.panoramas_360) = 'array' THEN jsonb_array_length(v_listing.panoramas_360) ELSE 0 END;
  IF v_max_360 IS NOT NULL AND v_pano_count > v_max_360 THEN
    RAISE EXCEPTION 'Your pass allows up to % 360° views. Remove the extra ones and try again.', v_max_360 USING ERRCODE = 'P0001';
  END IF;

  v_days := GREATEST(1, COALESCE((v_snap ->> 'duration_days')::integer, v_pass.duration_days, 30));
  v_until := now() + (v_days || ' days')::interval;

  v_ent := public.get_effective_entitlements(v_uid, NULL);
  v_status := CASE
    WHEN COALESCE((v_feat ->> 'auto_verify')::boolean, false)
      OR COALESCE((v_ent ->> 'auto_verify_listings')::boolean, false) THEN 'published'
    ELSE 'pending_verification'
  END;

  PERFORM set_config('app.dd_internal_lifecycle_rpc', '1', true);

  UPDATE public.listings
  SET paid_until = v_until,
      status = v_status,
      lifecycle_status = 'active',
      updated_at = now()
  WHERE id = p_listing_id;

  UPDATE public.pay_per_orders
  SET target_id = p_listing_id,
      target_table = 'listings',
      pass_status = 'consumed',
      consumed_at = now(),
      paid_until = v_until,
      updated_at = now()
  WHERE id = p_pass_id;

  PERFORM set_config('app.dd_internal_lifecycle_rpc', '', true);

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      actor_id, actor_role, workspace, action, target_table, target_id, target_name, details, metadata, created_at
    )
    VALUES (
      v_uid, 'owner', 'owner', 'consume_property_slot_pass', 'listings', p_listing_id::text, v_listing.title,
      'Published property using a Pay-Per Property Pass',
      jsonb_build_object('pass_id', p_pass_id::text, 'listing_id', p_listing_id::text,
                         'paid_until', v_until, 'status', v_status, 'module_key', v_pass.module_key),
      now()
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'pass_id', p_pass_id,
    'listing_id', p_listing_id,
    'status', v_status,
    'paid_until', v_until
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_property_slot_pass(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_property_slot_pass(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.consume_property_slot_pass(uuid, uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. review_pay_per_order: null-target passes become `available`
--    (preserves v21b hub-manager scope + marketplace_products normalization)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.review_pay_per_order(
  p_order_id uuid,
  p_decision text,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := lower(trim(COALESCE(p_decision, '')));
  v_clean_notes text := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_order public.pay_per_orders%ROWTYPE;
  v_norm_table text;
  v_paid_until timestamptz := NULL;
  v_selected_addons jsonb;
  v_has_featured boolean := false;
  v_is_unbound_pass boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Decision must be approve or reject.' USING ERRCODE = '22023';
  END IF;

  IF v_decision = 'reject' AND (v_clean_notes IS NULL OR length(v_clean_notes) < 4) THEN
    RAISE EXCEPTION 'A rejection reason note (at least 4 characters) is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order FROM public.pay_per_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pay-per order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_pnd_admin(v_uid)
     AND NOT (v_order.hub_id IS NOT NULL AND public.is_hub_manager_for(v_order.hub_id)) THEN
    RAISE EXCEPTION 'Only Admin, Super-Admin, or the authorized Hub Manager can review pay-per orders.'
      USING ERRCODE = '42501';
  END IF;

  IF v_order.status <> 'pending_verification' THEN
    RAISE EXCEPTION 'Pay-per order % was already reviewed (status: %).', v_order.id, v_order.status USING ERRCODE = 'P0001';
  END IF;

  v_norm_table := CASE
    WHEN v_order.target_table = 'marketplace_items' THEN 'marketplace_products'
    ELSE v_order.target_table
  END;
  v_is_unbound_pass := v_order.target_id IS NULL;

  IF v_decision = 'approve' THEN
    IF v_is_unbound_pass THEN
      -- Slot-first Property Pass: unlock it; the paid period starts when it is used.
      UPDATE public.pay_per_orders
      SET
        target_table = v_norm_table,
        status = 'paid',
        pass_status = 'available',
        reviewed_by = v_uid,
        review_notes = v_clean_notes,
        reedit_credit_available = false,
        updated_at = now()
      WHERE id = p_order_id;
    ELSE
      v_paid_until := now() + (v_order.duration_days || ' days')::interval;
      v_selected_addons := COALESCE(v_order.quote_breakdown->'selected_addons', '[]'::jsonb);

      SELECT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(v_selected_addons) = 'array' THEN v_selected_addons ELSE '[]'::jsonb END
        ) AS a
        WHERE (a->>'id') IN ('featured_spot', 'featured_pin', 're_featured_tag', 're_rent_featured')
      ) INTO v_has_featured;

      UPDATE public.pay_per_orders
      SET
        target_table = v_norm_table,
        status = 'paid',
        pass_status = 'consumed',
        consumed_at = COALESCE(consumed_at, now()),
        paid_until = v_paid_until,
        reviewed_by = v_uid,
        review_notes = v_clean_notes,
        reedit_credit_available = false,
        updated_at = now()
      WHERE id = p_order_id;

      IF v_norm_table = 'marketplace_products' THEN
        IF to_regclass('public.marketplace_products') IS NOT NULL THEN
          UPDATE public.marketplace_products
          SET paid_until = GREATEST(COALESCE(paid_until, now()), now()) + (v_order.duration_days || ' days')::interval,
              is_active = true
          WHERE id = v_order.target_id;
        END IF;
      ELSIF v_norm_table = 'bulletins' THEN
        UPDATE public.bulletins
        SET
          paid_until = GREATEST(COALESCE(paid_until, now()), now()) + (v_order.duration_days || ' days')::interval,
          expires_at = GREATEST(COALESCE(expires_at, now()), now()) + (v_order.duration_days || ' days')::interval,
          status = 'published',
          is_pinned = CASE WHEN v_has_featured THEN true ELSE is_pinned END
        WHERE id = v_order.target_id;
      ELSIF v_norm_table = 'listings' THEN
        PERFORM set_config('app.dd_internal_lifecycle_rpc', '1', true);
        UPDATE public.listings
        SET
          paid_until = GREATEST(COALESCE(paid_until, now()), now()) + (v_order.duration_days || ' days')::interval,
          status = CASE WHEN status IN ('pending', 'pending_verification', 'pending_payment', 'draft') THEN 'published' ELSE status END,
          lifecycle_status = CASE WHEN lifecycle_status IN ('plan_paused', 'stale_paused') THEN 'active' ELSE lifecycle_status END,
          is_featured = CASE WHEN v_has_featured THEN true ELSE is_featured END,
          updated_at = now()
        WHERE id = v_order.target_id;
      END IF;
    END IF;
  ELSE
    UPDATE public.pay_per_orders
    SET
      target_table = v_norm_table,
      status = 'rejected',
      pass_status = CASE WHEN v_is_unbound_pass THEN 'void' ELSE pass_status END,
      reviewed_by = v_uid,
      review_notes = v_clean_notes,
      updated_at = now()
    WHERE id = p_order_id;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      actor_id, actor_role, workspace, action, target_table, target_id, details, metadata, created_at
    )
    VALUES (
      v_uid,
      CASE WHEN public.is_super_admin() THEN 'super_admin' ELSE 'hub_manager' END,
      CASE WHEN public.is_super_admin() THEN 'admin' ELSE 'hub_manager' END,
      'review_pay_per_order_' || v_decision,
      'pay_per_orders',
      p_order_id::text,
      'Reviewed Pay-Per order (' || v_decision || ')',
      jsonb_build_object(
        'order_id', p_order_id::text,
        'decision', v_decision,
        'module_key', v_order.module_key,
        'target_table', v_norm_table,
        'target_id', v_order.target_id::text,
        'is_unbound_pass', v_is_unbound_pass,
        'hub_id', v_order.hub_id,
        'amount_inr', v_order.amount_inr,
        'paid_until', v_paid_until,
        'notes', v_clean_notes
      ),
      now()
    );
  END IF;

  IF v_order.user_id IS NOT NULL THEN
    PERFORM public.emit_notification(
      v_order.user_id,
      CASE
        WHEN v_decision = 'approve' AND v_is_unbound_pass THEN 'Your Property Pass is unlocked!'
        WHEN v_decision = 'approve' THEN 'Pay-Per Order Verified & Published'
        ELSE 'Pay-Per Payment Rejected'
      END,
      CASE
        WHEN v_decision = 'approve' AND v_is_unbound_pass
          THEN 'Your Property Pass is unlocked! Open My Businesses → Post Property to fill and publish your listing.'
        WHEN v_decision = 'approve'
          THEN format('Your %s payment (Rs %s) was verified and is now live.', replace(v_order.module_key, '_', ' '), v_order.amount_inr)
        ELSE format('Your %s payment could not be verified: %s', replace(v_order.module_key, '_', ' '), COALESCE(v_clean_notes, 'Please check UTR and try again.'))
      END,
      'payment',
      CASE WHEN v_norm_table = 'bulletins' THEN '/workspace?hat=advertiser' ELSE '/workspace?hat=owner' END,
      jsonb_build_object('order_id', p_order_id, 'decision', v_decision, 'target_table', v_norm_table,
                         'target_id', v_order.target_id, 'is_unbound_pass', v_is_unbound_pass)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'status', CASE WHEN v_decision = 'approve' THEN 'paid' ELSE 'rejected' END,
    'pass_status', CASE
      WHEN v_decision = 'approve' AND v_is_unbound_pass THEN 'available'
      WHEN v_decision = 'approve' THEN 'consumed'
      WHEN v_is_unbound_pass THEN 'void'
      ELSE NULL
    END,
    'target_table', v_norm_table,
    'paid_until', v_paid_until
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_pay_per_order(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_pay_per_order(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.review_pay_per_order(uuid, text, text) TO authenticated, service_role;

COMMIT;
