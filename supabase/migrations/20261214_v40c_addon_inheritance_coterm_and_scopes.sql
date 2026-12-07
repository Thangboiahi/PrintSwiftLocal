-- =============================================================================
-- Sprint v40-C1: Add-On Inheritance, Co-Terming & Quota Scopes
-- Migration: 20261214_v40c_addon_inheritance_coterm_and_scopes.sql
--
-- Features:
--   1. Add-On & Co-Term columns + idempotent CHECK constraints on
--      `public.subscription_plans` + backfill seeded add-ons.
--   2. Co-Term parent link (`parent_subscription_id`) & `stack_quantity`
--      on `public.user_subscriptions` + partial index.
--   3. Upgrade `public.get_effective_entitlements(p_user_id, p_listing_id)`
--      with strict 3-layer resolution:
--        Layer 1: Base Plan (or Default Free Tier fallback)
--        Layer 2: Active Stackable Add-Ons (OR booleans, SUM * stack_quantity
--                 quotas with sticky Unlimited, active_addon_ids & quota_scopes)
--        Layer 3: Non-expired VIP custom_overrides / entitlement_overrides
--   4. Refresh column-level SELECT grant on `public.subscription_plans`
--      (excluding `target_user_ids`), refresh `superadmin_list_subscription_plans()`,
--      and notify PostgREST schema reload.
--
-- Security & Hosted-Supabase Hygiene:
--   - Single atomic BEGIN; SET LOCAL search_path = public, pg_temp; ... COMMIT;
--   - 100% idempotent, zero extension-owned function modifications (AGENTS §3.8).
--   - Preserves exact existing parameter names to avoid SQLSTATE 42P13.
-- =============================================================================

BEGIN;

SET LOCAL search_path = public, pg_temp;

-- =============================================================================
-- 1. ADD-ON & CO-TERM COLUMNS ON public.subscription_plans
-- =============================================================================

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS addon_duration_mode text NOT NULL DEFAULT 'co_term_with_base',
  ADD COLUMN IF NOT EXISTS addon_applies_to text NOT NULL DEFAULT 'account',
  ADD COLUMN IF NOT EXISTS max_stack_qty integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS eligible_base_scope text NOT NULL DEFAULT 'any_including_free',
  ADD COLUMN IF NOT EXISTS eligible_base_plan_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS prorate_coterm boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subscription_plans_addon_duration_mode_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_addon_duration_mode_check
      CHECK (addon_duration_mode IN ('co_term_with_base', 'independent_fixed', 'user_choice'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subscription_plans_addon_applies_to_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_addon_applies_to_check
      CHECK (addon_applies_to IN ('account', 'single_listing'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subscription_plans_max_stack_qty_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_max_stack_qty_check
      CHECK (max_stack_qty >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subscription_plans_eligible_base_scope_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_eligible_base_scope_check
      CHECK (eligible_base_scope IN ('any_including_free', 'paid_base_only', 'specific_plans'));
  END IF;
END $$;

-- Backfill existing seeded add-ons cleanly
UPDATE public.subscription_plans
SET
  max_stack_qty = 5,
  addon_duration_mode = COALESCE(NULLIF(addon_duration_mode, ''), 'co_term_with_base'),
  addon_applies_to = 'account'
WHERE COALESCE(is_addon, false) = true
  AND slug IN (
    'addon_extra_storefront',
    'addon_extra_staff_3',
    'addon_staff_seats_5',
    'addon_property_pack_5'
  );

UPDATE public.subscription_plans
SET
  max_stack_qty = 1,
  addon_duration_mode = COALESCE(NULLIF(addon_duration_mode, ''), 'co_term_with_base'),
  addon_applies_to = 'account'
WHERE COALESCE(is_addon, false) = true
  AND slug IN (
    'addon_counter_pos',
    'addon_print_ordering'
  );

UPDATE public.subscription_plans
SET
  addon_duration_mode = 'independent_fixed'
WHERE slug = 'real_estate_boost_30d';

-- =============================================================================
-- 2. CO-TERM PARENT LINK & STACK QTY ON public.user_subscriptions
-- =============================================================================

ALTER TABLE public.user_subscriptions
  ADD COLUMN IF NOT EXISTS parent_subscription_id uuid REFERENCES public.user_subscriptions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS stack_quantity integer NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'user_subscriptions_stack_quantity_check'
      AND conrelid = 'public.user_subscriptions'::regclass
  ) THEN
    ALTER TABLE public.user_subscriptions
      ADD CONSTRAINT user_subscriptions_stack_quantity_check
      CHECK (stack_quantity >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_subscriptions_parent_sub
  ON public.user_subscriptions (parent_subscription_id)
  WHERE parent_subscription_id IS NOT NULL;

-- =============================================================================
-- 3. UPGRADED 3-LAYER public.get_effective_entitlements(p_user_id, p_listing_id)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_effective_entitlements(
  p_user_id uuid,
  p_listing_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := p_user_id;
  v_is_super_admin boolean := false;
  v_default_plan record;
  v_base_sub record;
  v_addon_rec record;
  v_override_rec record;
  v_override jsonb;
  v_override_exp text;
  v_stack_qty integer := 1;

  -- Selected Base Plan state
  v_base_plan_id uuid := NULL;
  v_has_active_base_plan boolean := false;
  v_has_active_addon boolean := false;
  v_is_free_baseline boolean := true;
  v_status text := 'default_free';
  v_ends_at timestamptz := NULL;
  v_active_plan_ids uuid[] := '{}'::uuid[];
  v_active_addon_ids uuid[] := '{}'::uuid[];

  -- Scoping arrays
  v_allowed_listing_types text[] := '{}'::text[];
  v_allowed_root_keys text[] := '{}'::text[];
  v_allowed_category_ids uuid[] := '{}'::uuid[];
  v_types_arr text[];

  -- Numeric caps + explicit unlimited flags
  v_max_listings integer := 1;
  v_max_listings_unlimited boolean := false;

  v_max_real_estate_listings integer := 0;
  v_max_real_estate_unlimited boolean := false;

  v_max_marketplace_items integer := 0;
  v_max_marketplace_unlimited boolean := false;

  v_max_menu_items integer := 0;
  v_max_menu_unlimited boolean := false;

  v_max_bookable_resources integer := 0;
  v_max_bookable_unlimited boolean := false;

  v_max_staff integer := 0;
  v_max_staff_unlimited boolean := false;

  v_monthly_bulletins integer := 0;
  v_monthly_bulletins_unlimited boolean := false;

  v_max_active_bulletins integer := 0;
  v_max_active_bulletins_unlimited boolean := false;

  v_max_gallery_photos integer := 1;
  v_max_gallery_unlimited boolean := false;

  v_max_360_views integer := 0;
  v_max_360_unlimited boolean := false;

  v_active_boost_slots integer := 0;
  v_active_boost_unlimited boolean := false;

  -- Boolean capability flags
  v_pnd_dispatch boolean := false;
  v_online_payment boolean := false;
  v_shop_basket_checkout boolean := false;
  v_restaurant_menu_ordering boolean := false;
  v_restaurant_table_booking boolean := false;
  v_print_order boolean := false;
  v_print_custom_digital boolean := false;
  v_real_estate_poly boolean := false;
  v_staffing_enabled boolean := false;
  v_can_post_bulletin boolean := false;
  v_bookings_enabled boolean := false;
  v_hotel_multi_room boolean := false;
  v_seat_builder boolean := false;
  v_panorama_360 boolean := false;
  v_featured_boost boolean := false;
  v_counter_qr_posters boolean := false;
  v_pos_counter boolean := false;
  v_auto_verify_listings boolean := false;
  v_auto_verify_bulletins boolean := false;

  -- Quota scope metadata
  v_quota_scopes jsonb := jsonb_build_object(
    'account_wide', jsonb_build_array(
      'max_listings',
      'max_real_estate_listings',
      'monthly_bulletin_posts',
      'max_active_bulletins',
      'active_boost_slots',
      'max_staff_members'
    ),
    'per_listing', jsonb_build_array(
      'max_gallery_photos',
      'max_360_views',
      'max_marketplace_items',
      'max_menu_items',
      'max_bookable_resources'
    )
  );

  -- Scratch parsing variables
  v_ent jsonb;
  v_lim jsonb;
  v_feat jsonb;
  v_raw text;
  v_num integer;
BEGIN
  -- 1. Resolve owner from listing_id if p_user_id was omitted
  IF v_user_id IS NULL AND p_listing_id IS NOT NULL THEN
    SELECT l.owner_id INTO v_user_id
    FROM public.listings l
    WHERE l.id = p_listing_id
    LIMIT 1;
  END IF;

  -- 2. Super-Admin unrestricted bypass
  IF v_user_id IS NOT NULL THEN
    SELECT (lower(COALESCE(role, '')) = 'super_admin')
      INTO v_is_super_admin
    FROM public.profiles
    WHERE id = v_user_id;
  END IF;

  IF COALESCE(v_is_super_admin, false) THEN
    RETURN jsonb_build_object(
      'allowed_listing_types', to_jsonb(ARRAY['shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'print_digital', 'real_estate', 'general', 'public_civic']::text[]),
      'allowed_root_keys', to_jsonb(ARRAY['*']::text[]),
      'allowed_category_ids', '[]'::jsonb,
      'max_listings', NULL,
      'max_real_estate_listings', NULL,
      'max_marketplace_items', NULL,
      'max_menu_items', NULL,
      'max_bookable_resources', NULL,
      'max_gallery_photos', NULL,
      'max_360_views', NULL,
      'monthly_bulletin_posts', NULL,
      'max_active_bulletins', NULL,
      'active_boost_slots', NULL,
      'pnd_dispatch', jsonb_build_object('enabled', true, 'limit', NULL),
      'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
      'print_order', jsonb_build_object('enabled', true, 'limit', NULL),
      'real_estate_poly', jsonb_build_object('enabled', true, 'limit', NULL),
      'staffing', jsonb_build_object('enabled', true, 'limit', NULL, 'max_staff', NULL),
      'bulletins', jsonb_build_object('enabled', true, 'limit', NULL, 'monthly_limit', NULL),
      'bookings', jsonb_build_object('enabled', true, 'limit', NULL),
      'panorama_360', jsonb_build_object('enabled', true, 'limit', NULL, 'max_per_listing', NULL),
      'featured_boost', jsonb_build_object('enabled', true, 'limit', NULL, 'monthly_limit', NULL),
      'pos_counter', jsonb_build_object('enabled', true),
      'can_use_pos', true,
      'can_accept_bookings', true,
      'can_use_seat_builder', true,
      'can_post_bulletin', true,
      'auto_verify_listings', true,
      'auto_verify_bulletins', true,
      'is_free_baseline', false,
      'has_active_subscription', true,
      'subscription_status', 'super_admin',
      'ends_at', NULL,
      'is_super_admin_bypass', true,
      'base_plan_id', NULL,
      'active_plan_ids', '[]'::jsonb,
      'active_addon_ids', '[]'::jsonb,
      'quota_scopes', v_quota_scopes,
      'features', jsonb_build_object(
        'pick_n_drop_dispatch', true,
        'pick_n_drop_merchant_dispatch', true,
        'online_payment', true,
        'online_payments', true,
        'shop_basket_checkout', true,
        'restaurant_menu_ordering', true,
        'restaurant_table_booking', true,
        'print_online_orders', true,
        'print_custom_digital', true,
        'booking_slots', true,
        'table_bookings', true,
        'hotel_multi_room', true,
        'seat_builder', true,
        'real_estate_polygon', true,
        'real_estate_polygon_overlay', true,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'featured_boost', true,
        'featured_map_pin', true,
        'featured_slot_requests', true,
        'counter_qr_posters', true,
        'pos_counter', true,
        'can_use_pos', true,
        'auto_verify_listings', true,
        'auto_verify_bulletins', true
      ),
      'limits', jsonb_build_object(
        'max_listings', -1,
        'max_active_listings', -1,
        'max_real_estate_listings', -1,
        'max_marketplace_items', -1,
        'max_catalogue_items', -1,
        'max_menu_items', -1,
        'max_bookable_resources', -1,
        'max_booking_resources', -1,
        'max_staff_members', -1,
        'max_monthly_bulletins', -1,
        'max_active_bulletins', -1,
        'max_gallery_photos', -1,
        'max_media_per_listing', -1,
        'max_360_views', -1,
        'max_360_panoramas', -1,
        'active_boost_slots', -1,
        'max_featured_requests_per_month', -1
      )
    );
  END IF;

  -- 3. Load live Default Free Tier row as Layer-1 fallback
  SELECT *
    INTO v_default_plan
  FROM public.subscription_plans sp
  WHERE sp.is_default_free = true
    AND sp.is_active = true
    AND COALESCE(sp.is_archived, false) = false
  ORDER BY sp.created_at ASC
  LIMIT 1;

  -- 4. Layer 1: Find highest-priority active/trialing Base Plan (is_addon = false)
  IF v_user_id IS NOT NULL THEN
    SELECT
      us.id AS subscription_id,
      us.plan_id,
      us.status,
      COALESCE(us.ends_at, us.expires_at) AS effective_ends_at,
      sp.entitlements,
      sp.limits,
      sp.features,
      sp.applicable_root_keys,
      sp.applicable_category_ids,
      sp.can_use_pos,
      sp.can_accept_bookings,
      sp.can_use_seat_builder,
      sp.can_post_bulletin,
      sp.max_bookable_resources,
      sp.max_gallery_photos,
      sp.max_360_views,
      sp.monthly_bulletin_posts,
      sp.max_monthly_posts,
      sp.max_active_bulletins
    INTO v_base_sub
    FROM public.user_subscriptions us
    JOIN public.subscription_plans sp ON sp.id = us.plan_id
    WHERE us.user_id = v_user_id
      AND COALESCE(sp.is_addon, false) = false
      AND us.status IN ('active', 'trialing')
      AND (
        COALESCE(us.ends_at, us.expires_at) IS NULL
        OR COALESCE(us.ends_at, us.expires_at) > now()
      )
      AND (
        p_listing_id IS NULL
        OR us.listing_id IS NULL
        OR us.listing_id = p_listing_id
      )
      AND public._v21a_plan_scope_matches_listing(
        p_listing_id,
        sp.applicable_root_keys,
        sp.applicable_category_ids
      )
    ORDER BY
      CASE WHEN us.status = 'active' THEN 0 ELSE 1 END,
      COALESCE(us.ends_at, us.expires_at) DESC NULLS FIRST,
      us.created_at DESC
    LIMIT 1;
  END IF;

  -- 5. Initialize Layer 1 from active Base Plan OR live Default Free Tier
  IF v_base_sub.plan_id IS NOT NULL THEN
    v_has_active_base_plan := true;
    v_is_free_baseline := false;
    v_base_plan_id := v_base_sub.plan_id;
    v_status := v_base_sub.status;
    v_ends_at := v_base_sub.effective_ends_at;
    v_active_plan_ids := array_append(v_active_plan_ids, v_base_sub.plan_id);

    v_ent := COALESCE(v_base_sub.entitlements, '{}'::jsonb);
    v_lim := COALESCE(v_base_sub.limits, '{}'::jsonb);
    v_feat := COALESCE(v_base_sub.features, '{}'::jsonb);
    v_allowed_root_keys := COALESCE(v_base_sub.applicable_root_keys, '{}'::text[]);
    v_allowed_category_ids := COALESCE(v_base_sub.applicable_category_ids, '{}'::uuid[]);

    v_pos_counter := COALESCE(
      v_base_sub.can_use_pos,
      (v_ent #>> '{pos_counter,enabled}')::boolean,
      (v_ent ->> 'can_use_pos')::boolean,
      (v_feat ->> 'pos_counter')::boolean,
      (v_feat ->> 'can_use_pos')::boolean,
      false
    );
    v_bookings_enabled := COALESCE(
      (v_ent #>> '{bookings,enabled}')::boolean,
      (v_feat ->> 'booking_slots')::boolean,
      (v_feat ->> 'table_bookings')::boolean,
      v_base_sub.can_accept_bookings,
      false
    );
    v_seat_builder := COALESCE(
      v_base_sub.can_use_seat_builder,
      (v_feat ->> 'seat_builder')::boolean,
      false
    );
    v_can_post_bulletin := COALESCE(
      (v_ent #>> '{bulletins,enabled}')::boolean,
      (v_feat ->> 'bulletin_posting')::boolean,
      v_base_sub.can_post_bulletin,
      false
    );

    v_max_gallery_photos := COALESCE(v_base_sub.max_gallery_photos, 8);
    v_max_360_views := COALESCE(v_base_sub.max_360_views, 0);
    v_max_bookable_resources := COALESCE(v_base_sub.max_bookable_resources, 0);
    v_monthly_bulletins := COALESCE(v_base_sub.monthly_bulletin_posts, v_base_sub.max_monthly_posts, 0);
    v_max_active_bulletins := COALESCE(v_base_sub.max_active_bulletins, v_monthly_bulletins, 0);
  ELSIF v_default_plan.id IS NOT NULL THEN
    v_base_plan_id := v_default_plan.id;
    v_ent := COALESCE(v_default_plan.entitlements, '{}'::jsonb);
    v_lim := COALESCE(v_default_plan.limits, '{}'::jsonb);
    v_feat := COALESCE(v_default_plan.features, '{}'::jsonb);
    v_allowed_root_keys := COALESCE(v_default_plan.applicable_root_keys, '{}'::text[]);
    v_allowed_category_ids := COALESCE(v_default_plan.applicable_category_ids, '{}'::uuid[]);

    v_pos_counter := COALESCE(
      v_default_plan.can_use_pos,
      (v_ent #>> '{pos_counter,enabled}')::boolean,
      (v_ent ->> 'can_use_pos')::boolean,
      (v_feat ->> 'pos_counter')::boolean,
      (v_feat ->> 'can_use_pos')::boolean,
      false
    );
    v_bookings_enabled := COALESCE(
      (v_ent #>> '{bookings,enabled}')::boolean,
      (v_feat ->> 'booking_slots')::boolean,
      (v_feat ->> 'table_bookings')::boolean,
      v_default_plan.can_accept_bookings,
      false
    );
    v_seat_builder := COALESCE(
      v_default_plan.can_use_seat_builder,
      (v_feat ->> 'seat_builder')::boolean,
      false
    );
    v_can_post_bulletin := COALESCE(
      (v_ent #>> '{bulletins,enabled}')::boolean,
      (v_feat ->> 'bulletin_posting')::boolean,
      v_default_plan.can_post_bulletin,
      false
    );

    v_max_gallery_photos := COALESCE(v_default_plan.max_gallery_photos, 4);
    v_max_360_views := COALESCE(v_default_plan.max_360_views, 0);
    v_max_bookable_resources := COALESCE(v_default_plan.max_bookable_resources, 0);
    v_monthly_bulletins := COALESCE(v_default_plan.monthly_bulletin_posts, v_default_plan.max_monthly_posts, 0);
    v_max_active_bulletins := COALESCE(v_default_plan.max_active_bulletins, v_monthly_bulletins, 0);
  ELSE
    v_ent := '{}'::jsonb;
    v_lim := '{}'::jsonb;
    v_feat := '{}'::jsonb;
  END IF;

  -- Parse Layer-1 allowed_listing_types
  IF jsonb_typeof(v_ent -> 'allowed_listing_types') = 'array' THEN
    SELECT COALESCE(array_agg(x), '{}'::text[])
      INTO v_allowed_listing_types
    FROM jsonb_array_elements_text(v_ent -> 'allowed_listing_types') AS x;
  END IF;

  -- Parse Layer-1 numeric caps (JSONB null / negative / >=9999 => Unlimited)
  v_raw := COALESCE(v_ent ->> 'max_listings', v_lim ->> 'max_listings', v_lim ->> 'max_active_listings');
  IF (v_ent ? 'max_listings' AND jsonb_typeof(v_ent -> 'max_listings') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_listings_unlimited := true;
    v_max_listings := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_listings := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_lim ->> 'max_real_estate_listings');
  IF (v_ent ? 'max_real_estate_listings' AND jsonb_typeof(v_ent -> 'max_real_estate_listings') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_real_estate_unlimited := true;
    v_max_real_estate_listings := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_real_estate_listings := v_raw::integer;
  ELSE
    v_max_real_estate_listings := 0;
  END IF;

  v_raw := COALESCE(v_ent ->> 'max_marketplace_items', v_lim ->> 'max_marketplace_items', v_lim ->> 'max_catalogue_items');
  IF (v_ent ? 'max_marketplace_items' AND jsonb_typeof(v_ent -> 'max_marketplace_items') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_marketplace_unlimited := true;
    v_max_marketplace_items := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_marketplace_items := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_lim ->> 'max_menu_items', v_ent ->> 'max_menu_items');
  IF (v_ent ? 'max_menu_items' AND jsonb_typeof(v_ent -> 'max_menu_items') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_menu_unlimited := true;
    v_max_menu_items := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_menu_items := v_raw::integer;
  ELSIF v_max_marketplace_unlimited THEN
    v_max_menu_unlimited := true;
    v_max_menu_items := -1;
  ELSE
    v_max_menu_items := v_max_marketplace_items;
  END IF;

  v_raw := COALESCE(v_ent #>> '{bookings,limit}', v_lim ->> 'max_bookable_resources', v_lim ->> 'max_booking_resources');
  IF (jsonb_typeof(v_ent -> 'bookings') = 'object' AND COALESCE((v_ent #>> '{bookings,enabled}')::boolean, false) = true AND (v_ent -> 'bookings') ? 'limit' AND jsonb_typeof(v_ent #> '{bookings,limit}') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_bookable_unlimited := true;
    v_max_bookable_resources := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_bookable_resources := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{staffing,limit}', v_lim ->> 'max_staff_members');
  IF (jsonb_typeof(v_ent -> 'staffing') = 'object' AND COALESCE((v_ent #>> '{staffing,enabled}')::boolean, false) = true AND (
        ((v_ent -> 'staffing') ? 'max_staff' AND jsonb_typeof(v_ent #> '{staffing,max_staff}') = 'null')
        OR ((v_ent -> 'staffing') ? 'limit' AND jsonb_typeof(v_ent #> '{staffing,limit}') = 'null')
      ))
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_staff_unlimited := true;
    v_max_staff := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_staff := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent #>> '{bulletins,monthly_limit}', v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins');
  IF (jsonb_typeof(v_ent -> 'bulletins') = 'object' AND COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, false) = true AND (
        ((v_ent -> 'bulletins') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{bulletins,monthly_limit}') = 'null')
        OR ((v_ent -> 'bulletins') ? 'limit' AND jsonb_typeof(v_ent #> '{bulletins,limit}') = 'null')
      ))
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_monthly_bulletins_unlimited := true;
    v_monthly_bulletins := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_monthly_bulletins := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_lim ->> 'max_active_bulletins', v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins');
  IF v_monthly_bulletins_unlimited
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_active_bulletins_unlimited := true;
    v_max_active_bulletins := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_active_bulletins := GREATEST(v_max_active_bulletins, v_raw::integer);
  END IF;

  v_raw := COALESCE(v_ent ->> 'max_gallery_photos', v_lim ->> 'max_gallery_photos', v_lim ->> 'max_media_per_listing');
  IF (v_ent ? 'max_gallery_photos' AND jsonb_typeof(v_ent -> 'max_gallery_photos') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_gallery_unlimited := true;
    v_max_gallery_photos := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_gallery_photos := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent ->> 'max_360_views', v_ent #>> '{panorama_360,max_per_listing}', v_ent #>> '{panorama_360,limit}', v_lim ->> 'max_360_views', v_lim ->> 'max_360_panoramas');
  IF (v_ent ? 'max_360_views' AND jsonb_typeof(v_ent -> 'max_360_views') = 'null')
     OR (jsonb_typeof(v_ent -> 'panorama_360') = 'object' AND COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, false) = true AND (v_ent -> 'panorama_360') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{panorama_360,max_per_listing}') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_360_unlimited := true;
    v_max_360_views := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_360_views := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent #>> '{featured_boost,monthly_limit}', v_ent #>> '{featured_boost,limit}', v_lim ->> 'active_boost_slots', v_lim ->> 'max_featured_requests_per_month');
  IF (jsonb_typeof(v_ent -> 'featured_boost') = 'object' AND COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, false) = true AND (
        ((v_ent -> 'featured_boost') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{featured_boost,monthly_limit}') = 'null')
        OR ((v_ent -> 'featured_boost') ? 'limit' AND jsonb_typeof(v_ent #> '{featured_boost,limit}') = 'null')
      ))
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_active_boost_unlimited := true;
    v_active_boost_slots := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_active_boost_slots := v_raw::integer;
  END IF;

  -- Parse Layer-1 boolean capability flags
  v_pnd_dispatch := COALESCE((v_ent #>> '{pnd_dispatch,enabled}')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean, (v_feat ->> 'pick_n_drop_merchant_dispatch')::boolean, false);
  v_online_payment := COALESCE((v_ent #>> '{online_payment,enabled}')::boolean, (v_feat ->> 'online_payment')::boolean, (v_feat ->> 'online_payments')::boolean, false);
  v_shop_basket_checkout := COALESCE((v_feat ->> 'shop_basket_checkout')::boolean, v_online_payment, false);
  v_restaurant_menu_ordering := COALESCE((v_feat ->> 'restaurant_menu_ordering')::boolean, v_online_payment, false);
  v_restaurant_table_booking := COALESCE((v_feat ->> 'restaurant_table_booking')::boolean, false);
  v_print_order := COALESCE((v_ent #>> '{print_order,enabled}')::boolean, (v_feat ->> 'print_online_orders')::boolean, false);
  v_print_custom_digital := COALESCE((v_feat ->> 'print_custom_digital')::boolean, v_print_order);
  v_real_estate_poly := COALESCE((v_ent #>> '{real_estate_poly,enabled}')::boolean, (v_feat ->> 'real_estate_polygon')::boolean, (v_feat ->> 'real_estate_polygon_overlay')::boolean, false);
  v_staffing_enabled := COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_feat ->> 'staff_delegation')::boolean, (v_max_staff_unlimited OR v_max_staff > 0));
  v_hotel_multi_room := COALESCE((v_feat ->> 'hotel_multi_room')::boolean, false);
  v_panorama_360 := COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, (v_feat ->> 'panorama_360')::boolean, (v_feat ->> 'panorama_360_showcase')::boolean, (v_max_360_unlimited OR v_max_360_views > 0));
  v_featured_boost := COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, (v_feat ->> 'featured_boost')::boolean, (v_feat ->> 'featured_map_pin')::boolean, (v_feat ->> 'featured_slot_requests')::boolean, (v_active_boost_unlimited OR v_active_boost_slots > 0));
  v_counter_qr_posters := COALESCE((v_feat ->> 'counter_qr_posters')::boolean, v_has_active_base_plan);
  v_auto_verify_listings := COALESCE((v_ent ->> 'auto_verify_listings')::boolean, (v_feat ->> 'auto_verify_listings')::boolean, false);
  v_auto_verify_bulletins := COALESCE((v_ent ->> 'auto_verify_bulletins')::boolean, (v_feat ->> 'auto_verify_bulletins')::boolean, false);

  IF v_monthly_bulletins_unlimited OR v_monthly_bulletins > 0 THEN
    v_can_post_bulletin := true;
  END IF;

  -- 6. Layer 2: Stack ALL active/trialing Add-Ons (sp.is_addon = true)
  --    Boolean features: Logical OR (add-on can ONLY unlock, never disable base).
  --    Numeric quotas: Additive SUM (base + delta * stack_quantity), sticky Unlimited.
  IF v_user_id IS NOT NULL THEN
    FOR v_addon_rec IN
      SELECT
        us.plan_id,
        us.status,
        GREATEST(COALESCE(us.stack_quantity, 1), 1) AS stack_qty,
        COALESCE(us.ends_at, us.expires_at) AS effective_ends_at,
        sp.entitlements,
        sp.limits,
        sp.features,
        sp.applicable_root_keys,
        sp.applicable_category_ids,
        sp.can_use_pos,
        sp.can_use_seat_builder
      FROM public.user_subscriptions us
      JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = v_user_id
        AND COALESCE(sp.is_addon, false) = true
        AND us.status IN ('active', 'trialing')
        AND (
          COALESCE(us.ends_at, us.expires_at) IS NULL
          OR COALESCE(us.ends_at, us.expires_at) > now()
        )
        AND (
          p_listing_id IS NULL
          OR us.listing_id IS NULL
          OR us.listing_id = p_listing_id
        )
        AND public._v21a_plan_scope_matches_listing(
          p_listing_id,
          sp.applicable_root_keys,
          sp.applicable_category_ids
        )
      ORDER BY us.created_at ASC
    LOOP
      v_has_active_addon := true;
      v_stack_qty := GREATEST(COALESCE(v_addon_rec.stack_qty, 1), 1);
      v_active_addon_ids := array_append(v_active_addon_ids, v_addon_rec.plan_id);
      v_active_plan_ids := array_append(v_active_plan_ids, v_addon_rec.plan_id);

      IF v_ends_at IS NULL OR (v_addon_rec.effective_ends_at IS NOT NULL AND v_addon_rec.effective_ends_at > v_ends_at) THEN
        IF NOT v_has_active_base_plan THEN
          v_ends_at := v_addon_rec.effective_ends_at;
        END IF;
      END IF;

      v_ent := COALESCE(v_addon_rec.entitlements, '{}'::jsonb);
      v_lim := COALESCE(v_addon_rec.limits, '{}'::jsonb);
      v_feat := COALESCE(v_addon_rec.features, '{}'::jsonb);

      -- Union listing types if add-on introduces any
      IF jsonb_typeof(v_ent -> 'allowed_listing_types') = 'array' THEN
        SELECT COALESCE(array_agg(x), '{}'::text[])
          INTO v_types_arr
        FROM jsonb_array_elements_text(v_ent -> 'allowed_listing_types') AS x;
        IF cardinality(v_types_arr) > 0 THEN
          SELECT COALESCE(array_agg(DISTINCT t), '{}'::text[])
            INTO v_allowed_listing_types
          FROM unnest(v_allowed_listing_types || v_types_arr) AS t;
        END IF;
      END IF;

      -- SUM max_listings
      IF NOT v_max_listings_unlimited THEN
        IF (v_ent ? 'max_listings' AND jsonb_typeof(v_ent -> 'max_listings') = 'null') THEN
          v_max_listings_unlimited := true;
          v_max_listings := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_listings', v_lim ->> 'max_listings', v_lim ->> 'max_active_listings');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_listings_unlimited := true;
              v_max_listings := -1;
            ELSIF v_num > 0 THEN
              v_max_listings := GREATEST(v_max_listings, 0) + (v_num * v_stack_qty);
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM max_real_estate_listings
      IF NOT v_max_real_estate_unlimited THEN
        IF (v_ent ? 'max_real_estate_listings' AND jsonb_typeof(v_ent -> 'max_real_estate_listings') = 'null') THEN
          v_max_real_estate_unlimited := true;
          v_max_real_estate_listings := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_lim ->> 'max_real_estate_listings');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_real_estate_unlimited := true;
              v_max_real_estate_listings := -1;
            ELSIF v_num > 0 THEN
              v_max_real_estate_listings := GREATEST(v_max_real_estate_listings, 0) + (v_num * v_stack_qty);
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM max_marketplace_items
      IF NOT v_max_marketplace_unlimited THEN
        IF (v_ent ? 'max_marketplace_items' AND jsonb_typeof(v_ent -> 'max_marketplace_items') = 'null') THEN
          v_max_marketplace_unlimited := true;
          v_max_marketplace_items := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_marketplace_items', v_lim ->> 'max_marketplace_items', v_lim ->> 'max_catalogue_items');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_marketplace_unlimited := true;
              v_max_marketplace_items := -1;
            ELSIF v_num > 0 THEN
              v_max_marketplace_items := GREATEST(v_max_marketplace_items, 0) + (v_num * v_stack_qty);
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM max_menu_items
      IF NOT v_max_menu_unlimited THEN
        IF (v_ent ? 'max_menu_items' AND jsonb_typeof(v_ent -> 'max_menu_items') = 'null') THEN
          v_max_menu_unlimited := true;
          v_max_menu_items := -1;
        ELSE
          v_raw := COALESCE(v_lim ->> 'max_menu_items', v_ent ->> 'max_menu_items');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_menu_unlimited := true;
              v_max_menu_items := -1;
            ELSIF v_num > 0 THEN
              v_max_menu_items := GREATEST(v_max_menu_items, 0) + (v_num * v_stack_qty);
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM max_bookable_resources
      IF NOT v_max_bookable_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'bookings') = 'object' AND COALESCE((v_ent #>> '{bookings,enabled}')::boolean, false) = true AND (v_ent -> 'bookings') ? 'limit' AND jsonb_typeof(v_ent #> '{bookings,limit}') = 'null') THEN
          v_max_bookable_unlimited := true;
          v_max_bookable_resources := -1;
          v_bookings_enabled := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{bookings,limit}', v_lim ->> 'max_bookable_resources', v_lim ->> 'max_booking_resources');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_bookable_unlimited := true;
              v_max_bookable_resources := -1;
              v_bookings_enabled := true;
            ELSIF v_num > 0 THEN
              v_max_bookable_resources := GREATEST(v_max_bookable_resources, 0) + (v_num * v_stack_qty);
              v_bookings_enabled := true;
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM max_staff (auto-enables staffing if seats added)
      IF NOT v_max_staff_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'staffing') = 'object' AND COALESCE((v_ent #>> '{staffing,enabled}')::boolean, false) = true AND (
              ((v_ent -> 'staffing') ? 'max_staff' AND jsonb_typeof(v_ent #> '{staffing,max_staff}') = 'null')
              OR ((v_ent -> 'staffing') ? 'limit' AND jsonb_typeof(v_ent #> '{staffing,limit}') = 'null')
            )) THEN
          v_max_staff_unlimited := true;
          v_max_staff := -1;
          v_staffing_enabled := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{staffing,limit}', v_lim ->> 'max_staff_members');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_staff_unlimited := true;
              v_max_staff := -1;
              v_staffing_enabled := true;
            ELSIF v_num > 0 THEN
              v_max_staff := GREATEST(v_max_staff, 0) + (v_num * v_stack_qty);
              v_staffing_enabled := true;
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM monthly_bulletin_posts (and mirror into max_active_bulletins)
      IF NOT v_monthly_bulletins_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'bulletins') = 'object' AND COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, false) = true AND (
              ((v_ent -> 'bulletins') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{bulletins,monthly_limit}') = 'null')
              OR ((v_ent -> 'bulletins') ? 'limit' AND jsonb_typeof(v_ent #> '{bulletins,limit}') = 'null')
            )) THEN
          v_monthly_bulletins_unlimited := true;
          v_monthly_bulletins := -1;
          v_max_active_bulletins_unlimited := true;
          v_max_active_bulletins := -1;
          v_can_post_bulletin := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{bulletins,monthly_limit}', v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_monthly_bulletins_unlimited := true;
              v_monthly_bulletins := -1;
              v_max_active_bulletins_unlimited := true;
              v_max_active_bulletins := -1;
              v_can_post_bulletin := true;
            ELSIF v_num > 0 THEN
              v_monthly_bulletins := GREATEST(v_monthly_bulletins, 0) + (v_num * v_stack_qty);
              IF NOT v_max_active_bulletins_unlimited THEN
                v_max_active_bulletins := GREATEST(v_max_active_bulletins, 0) + (v_num * v_stack_qty);
              END IF;
              v_can_post_bulletin := true;
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM max_gallery_photos
      IF NOT v_max_gallery_unlimited THEN
        IF (v_ent ? 'max_gallery_photos' AND jsonb_typeof(v_ent -> 'max_gallery_photos') = 'null') THEN
          v_max_gallery_unlimited := true;
          v_max_gallery_photos := -1;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_gallery_photos', v_lim ->> 'max_gallery_photos', v_lim ->> 'max_media_per_listing');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_gallery_unlimited := true;
              v_max_gallery_photos := -1;
            ELSIF v_num > 0 THEN
              v_max_gallery_photos := GREATEST(v_max_gallery_photos, 0) + (v_num * v_stack_qty);
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM max_360_views
      IF NOT v_max_360_unlimited THEN
        IF (v_ent ? 'max_360_views' AND jsonb_typeof(v_ent -> 'max_360_views') = 'null')
           OR (jsonb_typeof(v_ent -> 'panorama_360') = 'object' AND COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, false) = true AND (v_ent -> 'panorama_360') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{panorama_360,max_per_listing}') = 'null') THEN
          v_max_360_unlimited := true;
          v_max_360_views := -1;
          v_panorama_360 := true;
        ELSE
          v_raw := COALESCE(v_ent ->> 'max_360_views', v_ent #>> '{panorama_360,max_per_listing}', v_ent #>> '{panorama_360,limit}', v_lim ->> 'max_360_views', v_lim ->> 'max_360_panoramas');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_360_unlimited := true;
              v_max_360_views := -1;
              v_panorama_360 := true;
            ELSIF v_num > 0 THEN
              v_max_360_views := GREATEST(v_max_360_views, 0) + (v_num * v_stack_qty);
              v_panorama_360 := true;
            END IF;
          END IF;
        END IF;
      END IF;

      -- SUM active_boost_slots
      IF NOT v_active_boost_unlimited THEN
        IF (jsonb_typeof(v_ent -> 'featured_boost') = 'object' AND COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, false) = true AND (
              ((v_ent -> 'featured_boost') ? 'monthly_limit' AND jsonb_typeof(v_ent #> '{featured_boost,monthly_limit}') = 'null')
              OR ((v_ent -> 'featured_boost') ? 'limit' AND jsonb_typeof(v_ent #> '{featured_boost,limit}') = 'null')
            )) THEN
          v_active_boost_unlimited := true;
          v_active_boost_slots := -1;
          v_featured_boost := true;
        ELSE
          v_raw := COALESCE(v_ent #>> '{featured_boost,monthly_limit}', v_ent #>> '{featured_boost,limit}', v_lim ->> 'active_boost_slots', v_lim ->> 'max_featured_requests_per_month');
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_active_boost_unlimited := true;
              v_active_boost_slots := -1;
              v_featured_boost := true;
            ELSIF v_num > 0 THEN
              v_active_boost_slots := GREATEST(v_active_boost_slots, 0) + (v_num * v_stack_qty);
              v_featured_boost := true;
            END IF;
          END IF;
        END IF;
      END IF;

      -- Logical OR merge on boolean flags (add-ons can ONLY unlock, never disable)
      v_pnd_dispatch := v_pnd_dispatch OR COALESCE((v_ent #>> '{pnd_dispatch,enabled}')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean, (v_feat ->> 'pick_n_drop_merchant_dispatch')::boolean, false);
      v_online_payment := v_online_payment OR COALESCE((v_ent #>> '{online_payment,enabled}')::boolean, (v_feat ->> 'online_payment')::boolean, (v_feat ->> 'online_payments')::boolean, false);
      v_shop_basket_checkout := v_shop_basket_checkout OR COALESCE((v_feat ->> 'shop_basket_checkout')::boolean, false);
      v_restaurant_menu_ordering := v_restaurant_menu_ordering OR COALESCE((v_feat ->> 'restaurant_menu_ordering')::boolean, false);
      v_restaurant_table_booking := v_restaurant_table_booking OR COALESCE((v_feat ->> 'restaurant_table_booking')::boolean, false);
      v_print_order := v_print_order OR COALESCE((v_ent #>> '{print_order,enabled}')::boolean, (v_feat ->> 'print_online_orders')::boolean, false);
      v_print_custom_digital := v_print_custom_digital OR COALESCE((v_feat ->> 'print_custom_digital')::boolean, false);
      v_real_estate_poly := v_real_estate_poly OR COALESCE((v_ent #>> '{real_estate_poly,enabled}')::boolean, (v_feat ->> 'real_estate_polygon')::boolean, (v_feat ->> 'real_estate_polygon_overlay')::boolean, false);
      v_staffing_enabled := v_staffing_enabled OR COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_feat ->> 'staff_delegation')::boolean, false);
      v_can_post_bulletin := v_can_post_bulletin OR COALESCE((v_ent #>> '{bulletins,enabled}')::boolean, (v_feat ->> 'bulletin_posting')::boolean, false);
      v_bookings_enabled := v_bookings_enabled OR COALESCE((v_ent #>> '{bookings,enabled}')::boolean, (v_feat ->> 'booking_slots')::boolean, (v_feat ->> 'table_bookings')::boolean, false);
      v_hotel_multi_room := v_hotel_multi_room OR COALESCE((v_feat ->> 'hotel_multi_room')::boolean, false);
      v_seat_builder := v_seat_builder OR COALESCE(v_addon_rec.can_use_seat_builder, (v_feat ->> 'seat_builder')::boolean, false);
      v_panorama_360 := v_panorama_360 OR COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, (v_feat ->> 'panorama_360')::boolean, (v_feat ->> 'panorama_360_showcase')::boolean, false);
      v_featured_boost := v_featured_boost OR COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, (v_feat ->> 'featured_boost')::boolean, (v_feat ->> 'featured_map_pin')::boolean, (v_feat ->> 'featured_slot_requests')::boolean, false);
      v_counter_qr_posters := v_counter_qr_posters OR COALESCE((v_feat ->> 'counter_qr_posters')::boolean, false);
      v_pos_counter := v_pos_counter OR COALESCE(
        v_addon_rec.can_use_pos,
        (v_ent #>> '{pos_counter,enabled}')::boolean,
        (v_ent ->> 'can_use_pos')::boolean,
        (v_feat ->> 'pos_counter')::boolean,
        (v_feat ->> 'can_use_pos')::boolean,
        false
      );
      v_auto_verify_listings := v_auto_verify_listings OR COALESCE((v_ent ->> 'auto_verify_listings')::boolean, (v_feat ->> 'auto_verify_listings')::boolean, false);
      v_auto_verify_bulletins := v_auto_verify_bulletins OR COALESCE((v_ent ->> 'auto_verify_bulletins')::boolean, (v_feat ->> 'auto_verify_bulletins')::boolean, false);
    END LOOP;
  END IF;

  -- 7. Layer 3: Apply non-expired Super-Admin VIP custom_overrides / entitlement_overrides
  IF v_user_id IS NOT NULL THEN
    FOR v_override_rec IN
      SELECT
        COALESCE(
          NULLIF(us.custom_overrides, '{}'::jsonb),
          NULLIF(us.entitlement_overrides, '{}'::jsonb)
        ) AS merged_override,
        us.override_expires_at
      FROM public.user_subscriptions us
      WHERE us.user_id = v_user_id
        AND us.status IN ('active', 'trialing')
        AND (
          COALESCE(us.ends_at, us.expires_at) IS NULL
          OR COALESCE(us.ends_at, us.expires_at) > now()
        )
        AND (
          (us.custom_overrides IS NOT NULL AND us.custom_overrides <> '{}'::jsonb)
          OR (us.entitlement_overrides IS NOT NULL AND us.entitlement_overrides <> '{}'::jsonb)
        )
        AND (
          p_listing_id IS NULL
          OR us.listing_id IS NULL
          OR us.listing_id = p_listing_id
        )
      ORDER BY us.updated_at ASC NULLS LAST, us.created_at ASC
    LOOP
      IF v_override_rec.override_expires_at IS NOT NULL AND v_override_rec.override_expires_at <= now() THEN
        CONTINUE;
      END IF;

      v_override := COALESCE(v_override_rec.merged_override, '{}'::jsonb);
      v_override_exp := v_override ->> 'expires_at';
      IF v_override_exp IS NOT NULL THEN
        BEGIN
          IF v_override_exp::timestamptz <= now() THEN
            CONTINUE;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          -- Ignore malformed expires_at string
        END;
      END IF;

      -- Numeric cap overrides
      v_raw := COALESCE(v_override ->> 'max_listings', v_override #>> '{limits,max_listings}', v_override #>> '{limits,max_active_listings}');
      IF (v_override ? 'max_listings' AND jsonb_typeof(v_override -> 'max_listings') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_listings_unlimited := true;
        v_max_listings := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_listings_unlimited THEN
        v_max_listings := GREATEST(v_max_listings, v_raw::integer);
      END IF;

      v_raw := COALESCE(v_override ->> 'max_real_estate_listings', v_override #>> '{limits,max_real_estate_listings}');
      IF (v_override ? 'max_real_estate_listings' AND jsonb_typeof(v_override -> 'max_real_estate_listings') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_real_estate_unlimited := true;
        v_max_real_estate_listings := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_real_estate_unlimited THEN
        v_max_real_estate_listings := GREATEST(v_max_real_estate_listings, v_raw::integer);
      END IF;

      v_raw := COALESCE(v_override ->> 'max_marketplace_items', v_override #>> '{limits,max_marketplace_items}', v_override #>> '{limits,max_catalogue_items}');
      IF (v_override ? 'max_marketplace_items' AND jsonb_typeof(v_override -> 'max_marketplace_items') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_marketplace_unlimited := true;
        v_max_marketplace_items := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_marketplace_unlimited THEN
        v_max_marketplace_items := GREATEST(v_max_marketplace_items, v_raw::integer);
      END IF;

      v_raw := COALESCE(v_override ->> 'max_menu_items', v_override #>> '{limits,max_menu_items}');
      IF (v_override ? 'max_menu_items' AND jsonb_typeof(v_override -> 'max_menu_items') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_menu_unlimited := true;
        v_max_menu_items := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_menu_unlimited THEN
        v_max_menu_items := GREATEST(v_max_menu_items, v_raw::integer);
      END IF;

      v_raw := COALESCE(v_override #>> '{bookings,limit}', v_override #>> '{limits,max_bookable_resources}', v_override #>> '{limits,max_booking_resources}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_bookable_unlimited := true;
        v_max_bookable_resources := -1;
        v_bookings_enabled := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_bookable_unlimited THEN
        v_max_bookable_resources := GREATEST(v_max_bookable_resources, v_raw::integer);
        IF v_raw::integer > 0 THEN v_bookings_enabled := true; END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{staffing,max_staff}', v_override #>> '{limits,max_staff_members}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_staff_unlimited := true;
        v_max_staff := -1;
        v_staffing_enabled := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_staff_unlimited THEN
        v_max_staff := GREATEST(v_max_staff, v_raw::integer);
        IF v_raw::integer > 0 THEN v_staffing_enabled := true; END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{bulletins,monthly_limit}', v_override #>> '{bulletins,limit}', v_override #>> '{limits,max_monthly_bulletins}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_monthly_bulletins_unlimited := true;
        v_monthly_bulletins := -1;
        v_max_active_bulletins_unlimited := true;
        v_max_active_bulletins := -1;
        v_can_post_bulletin := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_monthly_bulletins_unlimited THEN
        v_monthly_bulletins := GREATEST(v_monthly_bulletins, v_raw::integer);
        IF NOT v_max_active_bulletins_unlimited THEN
          v_max_active_bulletins := GREATEST(v_max_active_bulletins, v_raw::integer);
        END IF;
        IF v_raw::integer > 0 THEN v_can_post_bulletin := true; END IF;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_gallery_photos', v_override #>> '{limits,max_gallery_photos}', v_override #>> '{limits,max_media_per_listing}');
      IF (v_override ? 'max_gallery_photos' AND jsonb_typeof(v_override -> 'max_gallery_photos') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_gallery_unlimited := true;
        v_max_gallery_photos := -1;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_gallery_unlimited THEN
        v_max_gallery_photos := GREATEST(v_max_gallery_photos, v_raw::integer);
      END IF;

      v_raw := COALESCE(v_override ->> 'max_360_views', v_override #>> '{limits,max_360_views}', v_override #>> '{limits,max_360_panoramas}');
      IF (v_override ? 'max_360_views' AND jsonb_typeof(v_override -> 'max_360_views') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_360_unlimited := true;
        v_max_360_views := -1;
        v_panorama_360 := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_360_unlimited THEN
        v_max_360_views := GREATEST(v_max_360_views, v_raw::integer);
        IF v_raw::integer > 0 THEN v_panorama_360 := true; END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{featured_boost,monthly_limit}', v_override #>> '{limits,active_boost_slots}', v_override #>> '{limits,max_featured_requests_per_month}');
      IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_active_boost_unlimited := true;
        v_active_boost_slots := -1;
        v_featured_boost := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_active_boost_unlimited THEN
        v_active_boost_slots := GREATEST(v_active_boost_slots, v_raw::integer);
        IF v_raw::integer > 0 THEN v_featured_boost := true; END IF;
      END IF;

      -- Boolean overrides
      IF (v_override #>> '{pnd_dispatch,enabled}') IS NOT NULL OR (v_override #>> '{features,pick_n_drop_dispatch}') IS NOT NULL THEN
        v_pnd_dispatch := COALESCE((v_override #>> '{pnd_dispatch,enabled}')::boolean, (v_override #>> '{features,pick_n_drop_dispatch}')::boolean, v_pnd_dispatch);
      END IF;
      IF (v_override #>> '{online_payment,enabled}') IS NOT NULL OR (v_override #>> '{features,online_payment}') IS NOT NULL OR (v_override #>> '{features,online_payments}') IS NOT NULL THEN
        v_online_payment := COALESCE((v_override #>> '{online_payment,enabled}')::boolean, (v_override #>> '{features,online_payment}')::boolean, (v_override #>> '{features,online_payments}')::boolean, v_online_payment);
      END IF;
      IF (v_override #>> '{print_order,enabled}') IS NOT NULL OR (v_override #>> '{features,print_online_orders}') IS NOT NULL THEN
        v_print_order := COALESCE((v_override #>> '{print_order,enabled}')::boolean, (v_override #>> '{features,print_online_orders}')::boolean, v_print_order);
      END IF;
      IF (v_override #>> '{real_estate_poly,enabled}') IS NOT NULL OR (v_override #>> '{features,real_estate_polygon}') IS NOT NULL THEN
        v_real_estate_poly := COALESCE((v_override #>> '{real_estate_poly,enabled}')::boolean, (v_override #>> '{features,real_estate_polygon}')::boolean, v_real_estate_poly);
      END IF;
      IF (v_override #>> '{staffing,enabled}') IS NOT NULL OR (v_override #>> '{features,staff_delegation}') IS NOT NULL THEN
        v_staffing_enabled := COALESCE((v_override #>> '{staffing,enabled}')::boolean, (v_override #>> '{features,staff_delegation}')::boolean, v_staffing_enabled);
      END IF;
      IF (v_override #>> '{bulletins,enabled}') IS NOT NULL OR (v_override #>> '{features,bulletin_posting}') IS NOT NULL THEN
        v_can_post_bulletin := COALESCE((v_override #>> '{bulletins,enabled}')::boolean, (v_override #>> '{features,bulletin_posting}')::boolean, v_can_post_bulletin);
      END IF;
      IF (v_override #>> '{bookings,enabled}') IS NOT NULL OR (v_override #>> '{features,booking_slots}') IS NOT NULL OR (v_override #>> '{features,table_bookings}') IS NOT NULL THEN
        v_bookings_enabled := COALESCE((v_override #>> '{bookings,enabled}')::boolean, (v_override #>> '{features,booking_slots}')::boolean, (v_override #>> '{features,table_bookings}')::boolean, v_bookings_enabled);
      END IF;
      IF (v_override ->> 'can_use_seat_builder') IS NOT NULL OR (v_override #>> '{features,seat_builder}') IS NOT NULL THEN
        v_seat_builder := COALESCE((v_override ->> 'can_use_seat_builder')::boolean, (v_override #>> '{features,seat_builder}')::boolean, v_seat_builder);
      END IF;
      IF (v_override #>> '{pos_counter,enabled}') IS NOT NULL OR (v_override ->> 'can_use_pos') IS NOT NULL OR (v_override #>> '{features,pos_counter}') IS NOT NULL OR (v_override #>> '{features,can_use_pos}') IS NOT NULL THEN
        v_pos_counter := COALESCE(
          (v_override #>> '{pos_counter,enabled}')::boolean,
          (v_override ->> 'can_use_pos')::boolean,
          (v_override #>> '{features,pos_counter}')::boolean,
          (v_override #>> '{features,can_use_pos}')::boolean,
          v_pos_counter
        );
      END IF;
      IF (v_override ->> 'auto_verify_listings') IS NOT NULL THEN
        v_auto_verify_listings := COALESCE((v_override ->> 'auto_verify_listings')::boolean, v_auto_verify_listings);
      END IF;
      IF (v_override ->> 'auto_verify_bulletins') IS NOT NULL THEN
        v_auto_verify_bulletins := COALESCE((v_override ->> 'auto_verify_bulletins')::boolean, v_auto_verify_bulletins);
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'allowed_listing_types', to_jsonb(COALESCE(v_allowed_listing_types, '{}'::text[])),
    'allowed_root_keys', to_jsonb(COALESCE(v_allowed_root_keys, '{}'::text[])),
    'allowed_category_ids', to_jsonb(COALESCE(v_allowed_category_ids, '{}'::uuid[])),
    'max_listings', CASE WHEN v_max_listings_unlimited THEN NULL ELSE v_max_listings END,
    'max_real_estate_listings', CASE WHEN v_max_real_estate_unlimited THEN NULL ELSE v_max_real_estate_listings END,
    'max_marketplace_items', CASE WHEN v_max_marketplace_unlimited THEN NULL ELSE v_max_marketplace_items END,
    'max_menu_items', CASE WHEN v_max_menu_unlimited THEN NULL ELSE v_max_menu_items END,
    'max_bookable_resources', CASE WHEN v_max_bookable_unlimited THEN NULL ELSE v_max_bookable_resources END,
    'max_gallery_photos', CASE WHEN v_max_gallery_unlimited THEN NULL ELSE v_max_gallery_photos END,
    'max_360_views', CASE WHEN v_max_360_unlimited THEN NULL ELSE v_max_360_views END,
    'monthly_bulletin_posts', CASE WHEN v_monthly_bulletins_unlimited THEN NULL ELSE v_monthly_bulletins END,
    'max_active_bulletins', CASE WHEN v_max_active_bulletins_unlimited THEN NULL ELSE v_max_active_bulletins END,
    'active_boost_slots', CASE WHEN v_active_boost_unlimited THEN NULL ELSE v_active_boost_slots END,
    'pnd_dispatch', jsonb_build_object('enabled', v_pnd_dispatch, 'limit', NULL),
    'online_payment', jsonb_build_object('enabled', v_online_payment, 'limit', NULL),
    'print_order', jsonb_build_object('enabled', v_print_order, 'limit', NULL),
    'real_estate_poly', jsonb_build_object('enabled', v_real_estate_poly, 'limit', NULL),
    'staffing', jsonb_build_object(
      'enabled', v_staffing_enabled,
      'limit', CASE WHEN v_max_staff_unlimited THEN NULL ELSE v_max_staff END,
      'max_staff', CASE WHEN v_max_staff_unlimited THEN NULL ELSE v_max_staff END
    ),
    'bulletins', jsonb_build_object(
      'enabled', v_can_post_bulletin,
      'limit', CASE WHEN v_monthly_bulletins_unlimited THEN NULL ELSE v_monthly_bulletins END,
      'monthly_limit', CASE WHEN v_monthly_bulletins_unlimited THEN NULL ELSE v_monthly_bulletins END
    ),
    'bookings', jsonb_build_object(
      'enabled', v_bookings_enabled,
      'limit', CASE WHEN v_max_bookable_unlimited THEN NULL ELSE v_max_bookable_resources END
    ),
    'panorama_360', jsonb_build_object(
      'enabled', v_panorama_360,
      'limit', CASE WHEN v_max_360_unlimited THEN NULL ELSE v_max_360_views END,
      'max_per_listing', CASE WHEN v_max_360_unlimited THEN NULL ELSE v_max_360_views END
    ),
    'featured_boost', jsonb_build_object(
      'enabled', v_featured_boost,
      'limit', CASE WHEN v_active_boost_unlimited THEN NULL ELSE v_active_boost_slots END,
      'monthly_limit', CASE WHEN v_active_boost_unlimited THEN NULL ELSE v_active_boost_slots END
    ),
    'pos_counter', jsonb_build_object('enabled', v_pos_counter),
    'can_use_pos', v_pos_counter,
    'can_accept_bookings', v_bookings_enabled,
    'can_use_seat_builder', v_seat_builder,
    'can_post_bulletin', v_can_post_bulletin,
    'auto_verify_listings', v_auto_verify_listings,
    'auto_verify_bulletins', v_auto_verify_bulletins,
    'is_free_baseline', (v_is_free_baseline AND NOT v_has_active_addon),
    'has_active_subscription', (v_has_active_base_plan OR v_has_active_addon),
    'subscription_status', CASE
      WHEN v_has_active_base_plan THEN v_status
      WHEN v_has_active_addon THEN 'default_free_with_addons'
      ELSE 'default_free'
    END,
    'ends_at', v_ends_at,
    'is_super_admin_bypass', false,
    'base_plan_id', v_base_plan_id,
    'active_plan_ids', to_jsonb(COALESCE(v_active_plan_ids, '{}'::uuid[])),
    'active_addon_ids', to_jsonb(COALESCE(v_active_addon_ids, '{}'::uuid[])),
    'quota_scopes', v_quota_scopes,
    'features', jsonb_build_object(
      'pick_n_drop_dispatch', v_pnd_dispatch,
      'pick_n_drop_merchant_dispatch', v_pnd_dispatch,
      'online_payment', v_online_payment,
      'online_payments', v_online_payment,
      'shop_basket_checkout', v_shop_basket_checkout,
      'restaurant_menu_ordering', v_restaurant_menu_ordering,
      'restaurant_table_booking', v_restaurant_table_booking,
      'print_online_orders', v_print_order,
      'print_custom_digital', v_print_custom_digital,
      'booking_slots', v_bookings_enabled,
      'table_bookings', v_bookings_enabled,
      'hotel_multi_room', v_hotel_multi_room,
      'seat_builder', v_seat_builder,
      'real_estate_polygon', v_real_estate_poly,
      'real_estate_polygon_overlay', v_real_estate_poly,
      'staff_delegation', v_staffing_enabled,
      'bulletin_posting', v_can_post_bulletin,
      'panorama_360', v_panorama_360,
      'panorama_360_showcase', v_panorama_360,
      'featured_boost', v_featured_boost,
      'featured_map_pin', v_featured_boost,
      'featured_slot_requests', v_featured_boost,
      'counter_qr_posters', v_counter_qr_posters,
      'pos_counter', v_pos_counter,
      'can_use_pos', v_pos_counter,
      'auto_verify_listings', v_auto_verify_listings,
      'auto_verify_bulletins', v_auto_verify_bulletins
    ),
    'limits', jsonb_build_object(
      'max_listings', CASE WHEN v_max_listings_unlimited THEN -1 ELSE v_max_listings END,
      'max_active_listings', CASE WHEN v_max_listings_unlimited THEN -1 ELSE v_max_listings END,
      'max_real_estate_listings', CASE WHEN v_max_real_estate_unlimited THEN -1 ELSE v_max_real_estate_listings END,
      'max_marketplace_items', CASE WHEN v_max_marketplace_unlimited THEN -1 ELSE v_max_marketplace_items END,
      'max_catalogue_items', CASE WHEN v_max_marketplace_unlimited THEN -1 ELSE v_max_marketplace_items END,
      'max_menu_items', CASE WHEN v_max_menu_unlimited THEN -1 ELSE v_max_menu_items END,
      'max_bookable_resources', CASE WHEN v_max_bookable_unlimited THEN -1 ELSE v_max_bookable_resources END,
      'max_booking_resources', CASE WHEN v_max_bookable_unlimited THEN -1 ELSE v_max_bookable_resources END,
      'max_staff_members', CASE WHEN v_max_staff_unlimited THEN -1 ELSE v_max_staff END,
      'max_monthly_bulletins', CASE WHEN v_monthly_bulletins_unlimited THEN -1 ELSE v_monthly_bulletins END,
      'max_active_bulletins', CASE WHEN v_max_active_bulletins_unlimited THEN -1 ELSE v_max_active_bulletins END,
      'max_gallery_photos', CASE WHEN v_max_gallery_unlimited THEN -1 ELSE v_max_gallery_photos END,
      'max_media_per_listing', CASE WHEN v_max_gallery_unlimited THEN -1 ELSE v_max_gallery_photos END,
      'max_360_views', CASE WHEN v_max_360_unlimited THEN -1 ELSE v_max_360_views END,
      'max_360_panoramas', CASE WHEN v_max_360_unlimited THEN -1 ELSE v_max_360_views END,
      'active_boost_slots', CASE WHEN v_active_boost_unlimited THEN -1 ELSE v_active_boost_slots END,
      'max_featured_requests_per_month', CASE WHEN v_active_boost_unlimited THEN -1 ELSE v_active_boost_slots END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_entitlements(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_effective_entitlements(uuid, uuid) TO anon, authenticated, service_role;

-- =============================================================================
-- 4. COLUMN-LEVEL SELECT GRANT (EXCLUDING target_user_ids) & SUPERADMIN RPC
-- =============================================================================

DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'subscription_plans'
    AND c.column_name <> 'target_user_ids';

  IF v_cols IS NOT NULL THEN
    EXECUTE 'REVOKE SELECT ON public.subscription_plans FROM anon, authenticated';
    EXECUTE format('GRANT SELECT (%s) ON public.subscription_plans TO anon, authenticated', v_cols);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.superadmin_list_subscription_plans()
RETURNS SETOF public.subscription_plans
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super_admin can list full subscription plan rows.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT *
  FROM public.subscription_plans
  ORDER BY sort_order ASC NULLS LAST, price_inr ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_list_subscription_plans() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.superadmin_list_subscription_plans() FROM anon;
GRANT EXECUTE ON FUNCTION public.superadmin_list_subscription_plans() TO authenticated, service_role;

-- Audit log entry (best-effort, matches 13-column audit_logs contract via write_audit_log)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'write_audit_log'
  ) THEN
    PERFORM public.write_audit_log(
      'system_migration',
      'v40c_addon_inheritance_coterm_and_scopes',
      'Applied Sprint v40-C1: Added add-on duration/co-term/stack columns, upgraded 3-layer get_effective_entitlements, refreshed column-level grants and superadmin_list_subscription_plans().',
      'subscription_plans',
      jsonb_build_object(
        'sprint', 'v40-C1',
        'migration', '20261214_v40c_addon_inheritance_coterm_and_scopes.sql'
      )
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
