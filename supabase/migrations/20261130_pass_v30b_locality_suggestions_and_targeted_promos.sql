-- =============================================================================
-- Pass v30b — Suggested Localities & Entity-Targeted Promos, Announcements,
-- Banners & Featured Slots
-- =============================================================================
-- Hosted-Supabase Safe & Fully Idempotent:
--   1. Creates `public.locality_suggestions` (mirrors `category_suggestions`)
--      with hub-scoped + superadmin RLS and updated_at/normalization trigger.
--   2. Adds entity-level targeting columns (`target_scope`, `target_hub_ids`,
--      `target_category_ids`, `target_listing_ids`, `target_product_ids`) +
--      GIN indexes to:
--        - public.promo_codes
--        - public.app_announcements
--        - public.app_banners
--        - public.featured_slots
--   3. Upgrades `public.validate_and_apply_promo(uuid, text)` to enforce
--      entity-level targeting server-side at checkout for all payment purposes.
--   4. Logs migration execution to `public.audit_logs` via `write_audit_log`.
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. public.locality_suggestions
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.locality_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  suggested_name text NOT NULL,
  slug_hint text,
  landmark_notes text,
  latitude double precision,
  longitude double precision,
  suggested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
  created_locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_locality_suggestions_status_created
  ON public.locality_suggestions (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_locality_suggestions_hub_status
  ON public.locality_suggestions (hub_id, status);

CREATE OR REPLACE FUNCTION public.normalize_locality_suggestion_v30b()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.suggested_name := trim(regexp_replace(coalesce(NEW.suggested_name, ''), '\s+', ' ', 'g'));
  IF NEW.suggested_name = '' THEN
    RAISE EXCEPTION 'Suggested locality name cannot be empty.'
      USING ERRCODE = '22023';
  END IF;

  IF NEW.slug_hint IS NULL OR trim(NEW.slug_hint) = '' THEN
    NEW.slug_hint := trim(both '-' FROM regexp_replace(lower(NEW.suggested_name), '[^a-z0-9]+', '-', 'g'));
  ELSE
    NEW.slug_hint := trim(both '-' FROM regexp_replace(lower(NEW.slug_hint), '[^a-z0-9_-]+', '-', 'g'));
  END IF;

  IF NEW.landmark_notes IS NOT NULL THEN
    NEW.landmark_notes := nullif(trim(NEW.landmark_notes), '');
  END IF;

  IF NEW.review_note IS NOT NULL THEN
    NEW.review_note := nullif(trim(NEW.review_note), '');
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_locality_suggestions_normalize_v30b ON public.locality_suggestions;
CREATE TRIGGER trg_locality_suggestions_normalize_v30b
  BEFORE INSERT OR UPDATE ON public.locality_suggestions
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_locality_suggestion_v30b();

ALTER TABLE public.locality_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "locality_suggestions_user_insert" ON public.locality_suggestions;
CREATE POLICY "locality_suggestions_user_insert"
  ON public.locality_suggestions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    suggested_by = auth.uid()
    AND status = 'pending'
  );

DROP POLICY IF EXISTS "locality_suggestions_user_select_own" ON public.locality_suggestions;
CREATE POLICY "locality_suggestions_user_select_own"
  ON public.locality_suggestions
  FOR SELECT
  TO authenticated
  USING (suggested_by = auth.uid());

DROP POLICY IF EXISTS "locality_suggestions_governance_select" ON public.locality_suggestions;
CREATE POLICY "locality_suggestions_governance_select"
  ON public.locality_suggestions
  FOR SELECT
  TO authenticated
  USING (
    public.is_super_admin()
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

DROP POLICY IF EXISTS "locality_suggestions_governance_update" ON public.locality_suggestions;
CREATE POLICY "locality_suggestions_governance_update"
  ON public.locality_suggestions
  FOR UPDATE
  TO authenticated
  USING (
    public.is_super_admin()
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  )
  WITH CHECK (
    public.is_super_admin()
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

DROP POLICY IF EXISTS "locality_suggestions_governance_delete" ON public.locality_suggestions;
CREATE POLICY "locality_suggestions_governance_delete"
  ON public.locality_suggestions
  FOR DELETE
  TO authenticated
  USING (
    public.is_super_admin()
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.locality_suggestions TO authenticated;

-- =============================================================================
-- §2. Entity-Targeting Columns on promo_codes, app_announcements, app_banners,
--     and featured_slots
-- =============================================================================

DO $$
DECLARE
  v_tbl text;
  v_con_name text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'promo_codes',
    'app_announcements',
    'app_banners',
    'featured_slots'
  ]
  LOOP
    IF to_regclass('public.' || v_tbl) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS target_scope text NOT NULL DEFAULT %L',
      v_tbl,
      'all'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS target_hub_ids uuid[] NOT NULL DEFAULT %L::uuid[]',
      v_tbl,
      '{}'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS target_category_ids uuid[] NOT NULL DEFAULT %L::uuid[]',
      v_tbl,
      '{}'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS target_listing_ids uuid[] NOT NULL DEFAULT %L::uuid[]',
      v_tbl,
      '{}'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS target_product_ids uuid[] NOT NULL DEFAULT %L::uuid[]',
      v_tbl,
      '{}'
    );

    v_con_name := format('chk_%s_target_scope_v30b', v_tbl);
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint c
      WHERE c.conname = v_con_name
        AND c.conrelid = ('public.' || v_tbl)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (target_scope IN (%L, %L, %L, %L, %L))',
        v_tbl,
        v_con_name,
        'all',
        'hubs',
        'categories',
        'listings',
        'products'
      );
    END IF;

    -- Fast GIN indexes on entity targeting arrays
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I USING GIN (target_listing_ids)',
      format('idx_%s_target_listing_ids_gin', v_tbl),
      v_tbl
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I USING GIN (target_product_ids)',
      format('idx_%s_target_product_ids_gin', v_tbl),
      v_tbl
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I USING GIN (target_category_ids)',
      format('idx_%s_target_category_ids_gin', v_tbl),
      v_tbl
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I USING GIN (target_hub_ids)',
      format('idx_%s_target_hub_ids_gin', v_tbl),
      v_tbl
    );

    -- Preserve legacy hub-targeted rows (where is_global = false and target_hub_ids is non-empty)
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = v_tbl
        AND column_name = 'is_global'
    ) THEN
      EXECUTE format(
        'UPDATE public.%I SET target_scope = %L WHERE target_scope = %L AND is_global = false AND cardinality(target_hub_ids) > 0',
        v_tbl,
        'hubs',
        'all'
      );
    END IF;
  END LOOP;
END;
$$;

-- =============================================================================
-- §3. Upgrade public.validate_and_apply_promo(uuid, text) with Entity Targeting
-- =============================================================================
-- Note: Uses `auth.uid()` and `auth.jwt() ->> 'role'` only (NEVER `current_user`).

CREATE OR REPLACE FUNCTION public.validate_and_apply_promo(
  p_intent_id uuid,
  p_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_clean_code text := upper(trim(coalesce(p_code, '')));
  v_intent public.payment_intents%ROWTYPE;
  v_promo public.promo_codes%ROWTYPE;
  v_base_amount numeric(10,2);
  v_discount numeric(10,2) := 0;
  v_net_amount numeric(10,2);
  v_final_amount numeric(10,2);
  v_scope text := 'all';
  v_ctx_hub_id uuid := NULL;
  v_ctx_listing_id uuid := NULL;
  v_ctx_category_ids uuid[] := '{}'::uuid[];
  v_ctx_product_ids uuid[] := '{}'::uuid[];
  v_cat_id uuid := NULL;
  v_parent_cat_id uuid := NULL;
  v_depth int := 0;
  v_items_json jsonb := NULL;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to apply a promo code.'
      USING ERRCODE = '42501';
  END IF;

  IF length(v_clean_code) < 2 THEN
    RAISE EXCEPTION 'Please enter a valid promo code.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_intent
  FROM public.payment_intents
  WHERE id = p_intent_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role' AND v_intent.user_id <> v_caller_uid THEN
    RAISE EXCEPTION 'Forbidden: You do not own this payment intent.'
      USING ERRCODE = '42501';
  END IF;

  IF v_intent.status <> 'awaiting_payment' THEN
    RAISE EXCEPTION 'Promo codes can only be applied while awaiting payment.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_intent.expires_at IS NOT NULL AND v_intent.expires_at < now() THEN
    RAISE EXCEPTION 'This payment session has expired.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
    INTO v_promo
  FROM public.promo_codes
  WHERE upper(code) = v_clean_code
  FOR UPDATE;

  IF NOT FOUND OR coalesce(v_promo.is_active, false) = false THEN
    RAISE EXCEPTION 'Promo code "%" is invalid or inactive.', v_clean_code
      USING ERRCODE = 'P0002';
  END IF;

  IF v_promo.starts_at IS NOT NULL AND v_promo.starts_at > now() THEN
    RAISE EXCEPTION 'Promo code "%" is not active yet.', v_clean_code
      USING ERRCODE = 'P0001';
  END IF;

  IF v_promo.expires_at IS NOT NULL AND v_promo.expires_at < now() THEN
    RAISE EXCEPTION 'Promo code "%" has expired.', v_clean_code
      USING ERRCODE = 'P0001';
  END IF;

  IF (v_intent.promo_code_id IS NULL OR v_intent.promo_code_id <> v_promo.id)
     AND v_promo.max_uses IS NOT NULL
     AND v_promo.used_count >= v_promo.max_uses THEN
    RAISE EXCEPTION 'Promo code "%" has reached its redemption limit.', v_clean_code
      USING ERRCODE = 'P0001';
  END IF;

  -- Check purpose match (treat *_with_delivery as matching base module too)
  IF NOT (
    v_intent.purpose = ANY(v_promo.applies_to)
    OR (v_intent.purpose = 'shop_order_with_delivery' AND 'shop_order' = ANY(v_promo.applies_to))
    OR (v_intent.purpose = 'restaurant_order_with_delivery' AND 'restaurant_order' = ANY(v_promo.applies_to))
    OR (v_intent.purpose = 'print_order_with_delivery' AND 'print_order' = ANY(v_promo.applies_to))
  ) THEN
    RAISE EXCEPTION 'Promo code "%" does not apply to this payment category.', v_clean_code
      USING ERRCODE = 'P0001';
  END IF;

  -- Resolve effective targeting scope
  v_scope := coalesce(nullif(trim(v_promo.target_scope), ''), 'all');
  IF v_scope = 'all'
     AND coalesce(v_promo.is_global, true) = false
     AND cardinality(coalesce(v_promo.target_hub_ids, '{}'::uuid[])) > 0 THEN
    v_scope := 'hubs';
  END IF;

  -- Resolve order/entity context for strict scope validation
  v_ctx_hub_id := v_intent.hub_id;

  IF v_intent.purpose IN ('shop_order', 'shop_order_with_delivery') THEN
    SELECT so.hub_id, so.listing_id, so.items_snapshot
      INTO v_ctx_hub_id, v_ctx_listing_id, v_items_json
    FROM public.shop_orders so
    WHERE so.id = v_intent.reference_id;

    v_ctx_hub_id := coalesce(v_ctx_hub_id, v_intent.hub_id);
    IF v_items_json IS NOT NULL AND jsonb_typeof(v_items_json) = 'array' THEN
      SELECT coalesce(array_agg(DISTINCT (elem ->> 'product_id')::uuid), '{}'::uuid[])
        INTO v_ctx_product_ids
      FROM jsonb_array_elements(v_items_json) AS elem
      WHERE (elem ->> 'product_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    END IF;
  ELSIF v_intent.purpose IN ('restaurant_order', 'restaurant_order_with_delivery') THEN
    SELECT ro.hub_id, ro.listing_id, ro.items_snapshot
      INTO v_ctx_hub_id, v_ctx_listing_id, v_items_json
    FROM public.restaurant_orders ro
    WHERE ro.id = v_intent.reference_id;

    v_ctx_hub_id := coalesce(v_ctx_hub_id, v_intent.hub_id);
    IF v_items_json IS NOT NULL AND jsonb_typeof(v_items_json) = 'array' THEN
      SELECT coalesce(array_agg(DISTINCT (elem ->> 'menu_item_id')::uuid), '{}'::uuid[])
        INTO v_ctx_product_ids
      FROM jsonb_array_elements(v_items_json) AS elem
      WHERE (elem ->> 'menu_item_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    END IF;
  ELSIF v_intent.purpose IN ('print_order', 'print_order_with_delivery') THEN
    SELECT po.hub_id, po.listing_id
      INTO v_ctx_hub_id, v_ctx_listing_id
    FROM public.print_orders po
    WHERE po.id = v_intent.reference_id;
    v_ctx_hub_id := coalesce(v_ctx_hub_id, v_intent.hub_id);
  ELSIF v_intent.purpose = 'resource_booking' THEN
    SELECT rb.hub_id, rb.listing_id
      INTO v_ctx_hub_id, v_ctx_listing_id
    FROM public.resource_bookings rb
    WHERE rb.id = v_intent.reference_id;
    v_ctx_hub_id := coalesce(v_ctx_hub_id, v_intent.hub_id);
  ELSIF v_intent.purpose = 'real_estate_boost_30d' THEN
    v_ctx_listing_id := v_intent.reference_id;
  ELSIF v_intent.purpose LIKE '%_subscription' THEN
    SELECT us.listing_id
      INTO v_ctx_listing_id
    FROM public.user_subscriptions us
    WHERE us.id = v_intent.reference_id;
  END IF;

  -- Derive listing hub & category hierarchy (L1/L2/L3) if we have a listing
  IF v_ctx_listing_id IS NOT NULL THEN
    SELECT l.hub_id, l.category_id
      INTO v_ctx_hub_id, v_cat_id
    FROM public.listings l
    WHERE l.id = v_ctx_listing_id;

    v_ctx_hub_id := coalesce(v_ctx_hub_id, v_intent.hub_id);

    WHILE v_cat_id IS NOT NULL AND v_depth < 6 LOOP
      v_depth := v_depth + 1;
      v_ctx_category_ids := array_append(v_ctx_category_ids, v_cat_id);
      SELECT c.parent_id INTO v_parent_cat_id
      FROM public.categories c
      WHERE c.id = v_cat_id;
      IF v_parent_cat_id = v_cat_id THEN
        EXIT;
      END IF;
      v_cat_id := v_parent_cat_id;
    END LOOP;
  END IF;

  -- Enforce entity-level target_scope strictly
  IF v_scope = 'hubs' THEN
    IF v_ctx_hub_id IS NULL
       OR NOT (v_ctx_hub_id = ANY(coalesce(v_promo.target_hub_ids, '{}'::uuid[]))) THEN
      RAISE EXCEPTION 'Promo code "%" applies only to selected service hubs.', v_clean_code
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF v_scope = 'categories' THEN
    IF cardinality(v_ctx_category_ids) = 0
       OR NOT (v_ctx_category_ids && coalesce(v_promo.target_category_ids, '{}'::uuid[])) THEN
      RAISE EXCEPTION 'Promo code "%" applies only to selected categories.', v_clean_code
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF v_scope = 'listings' THEN
    IF v_ctx_listing_id IS NULL
       OR NOT (v_ctx_listing_id = ANY(coalesce(v_promo.target_listing_ids, '{}'::uuid[]))) THEN
      RAISE EXCEPTION 'Promo code "%" applies only to selected listings.', v_clean_code
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF v_scope = 'products' THEN
    IF cardinality(v_ctx_product_ids) = 0
       OR NOT (v_ctx_product_ids && coalesce(v_promo.target_product_ids, '{}'::uuid[])) THEN
      RAISE EXCEPTION 'Promo code "%" applies only to selected products.', v_clean_code
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_base_amount := coalesce(v_intent.base_amount_inr, v_intent.amount_inr);

  IF v_base_amount < coalesce(v_promo.min_order_inr, 0) THEN
    RAISE EXCEPTION 'Minimum order of ₹% is required for promo code "%".',
      trim(to_char(v_promo.min_order_inr, 'FM999999990.##')), v_clean_code
      USING ERRCODE = 'P0001';
  END IF;

  IF v_promo.discount_type = 'flat' THEN
    v_discount := round(v_promo.discount_value::numeric, 2);
  ELSE
    v_discount := round((v_base_amount * (v_promo.discount_value / 100.0))::numeric, 2);
  END IF;

  IF v_promo.max_discount_inr IS NOT NULL AND v_discount > v_promo.max_discount_inr THEN
    v_discount := round(v_promo.max_discount_inr::numeric, 2);
  END IF;

  IF v_discount > v_base_amount THEN
    v_discount := v_base_amount;
  END IF;

  v_discount := greatest(0, v_discount);
  v_net_amount := greatest(0, round((v_base_amount - v_discount)::numeric, 2));
  v_final_amount := round((v_net_amount + coalesce(v_intent.convenience_fee_inr, 0))::numeric, 2);

  UPDATE public.payment_intents
  SET
    base_amount_inr = v_base_amount,
    discount_inr = v_discount,
    promo_code_id = v_promo.id,
    amount_inr = v_final_amount,
    updated_at = now()
  WHERE id = p_intent_id
  RETURNING * INTO v_intent;

  RETURN jsonb_build_object(
    'ok', true,
    'intent_id', v_intent.id,
    'promo_code_id', v_promo.id,
    'code', v_promo.code,
    'description', v_promo.description,
    'target_scope', v_scope,
    'base_amount_inr', v_base_amount,
    'discount_inr', v_discount,
    'convenience_fee_inr', v_intent.convenience_fee_inr,
    'amount_inr', v_final_amount,
    'payment_intent', to_jsonb(v_intent)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_and_apply_promo(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_and_apply_promo(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.validate_and_apply_promo(uuid, text) TO service_role;

-- =============================================================================
-- §4. AUDIT LOG
-- =============================================================================

DO $$
BEGIN
  IF to_regprocedure('public.write_audit_log(uuid, text, text, text, text, jsonb)') IS NOT NULL THEN
    PERFORM public.write_audit_log(
      NULL,
      'system',
      'v30b_locality_suggestions_and_targeted_promos',
      'locality_suggestions',
      'v30b_migration',
      jsonb_build_object(
        'sprint', 'v30b',
        'tables', jsonb_build_array(
          'locality_suggestions',
          'promo_codes',
          'app_announcements',
          'app_banners',
          'featured_slots'
        ),
        'rpc_upgraded', 'validate_and_apply_promo(uuid, text)'
      )
    );
  END IF;
END;
$$;

COMMIT;
