-- =============================================================================
-- Sprint v40-I1: YouTube Embed Schema + Complete Starter Plans & Add-Ons Seed
-- Migration: 20261217_v40i_youtube_embeds_and_starter_plans_seed.sql
--
-- Features:
--   1. YouTube embed columns on `public.listings`, `public.marketplace_products`,
--      `public.restaurant_menu_items`, `public.subscription_plans`, plus
--      `allow_youtube` default inside `public.pay_per_pricing_configs.included_features`.
--   2. Upgrade `public.get_effective_entitlements(p_user_id, p_listing_id)` with
--      full 3-layer YouTube embed resolution (Base + Add-Ons + VIP overrides),
--      upgrade `public.superadmin_save_subscription_plan(...)` to persist
--      `allow_listing_youtube` and `max_youtube_videos_per_listing`, re-apply
--      column-level `SELECT` grants (excluding `target_user_ids`), and refresh
--      `public.superadmin_list_subscription_plans()`.
--   3. Idempotent upsert seed of Default Free Tier + 8 Starter Base Plans +
--      4 Stackable Add-Ons, full `public.subscription_plan_prices` 30d/90d/360d
--      slabs sync, and clean archival of superseded legacy demo slugs.
--
-- Security & Hosted-Supabase Hygiene:
--   - Single atomic BEGIN; SET LOCAL search_path = public, pg_temp; ... COMMIT;
--   - 100% idempotent, zero extension-owned function modifications (AGENTS §3.8).
--   - Preserves exact existing RPC parameter names to avoid SQLSTATE 42P13.
--   - Keeps `target_user_ids` strictly excluded from `anon`/`authenticated`.
-- =============================================================================

BEGIN;

SET LOCAL search_path = public, pg_temp;

-- =============================================================================
-- 1. YOUTUBE EMBED COLUMNS & PAY-PER INCLUDED FEATURES DEFAULTS
-- =============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS youtube_urls text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.marketplace_products
  ADD COLUMN IF NOT EXISTS youtube_url text;

ALTER TABLE public.restaurant_menu_items
  ADD COLUMN IF NOT EXISTS youtube_url text;

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS allow_listing_youtube boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_youtube_videos_per_listing integer NOT NULL DEFAULT 0;

DO $$
DECLARE
  v_conname text;
  v_had_plan_scope_check boolean := false;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subscription_plans_max_youtube_videos_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_max_youtube_videos_check
      CHECK (max_youtube_videos_per_listing >= -1);
  END IF;

  -- Ensure plan_scope CHECK (if present) permits 'default_free' alongside canonical scopes
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'subscription_plans'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%plan_scope%'
  LOOP
    v_had_plan_scope_check := true;
    EXECUTE format('ALTER TABLE public.subscription_plans DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  IF v_had_plan_scope_check THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_plan_scope_check CHECK (
        plan_scope IN (
          'default_free',
          'unified',
          'general',
          'bulletin',
          'print_pro',
          'merchant_bundle',
          'booking_pro',
          'stay_pro',
          'catalogue_pro',
          'restaurant_pro',
          'real_estate_boost',
          'agent_pro',
          'addon_pack',
          'custom_plan',
          'merchant_all_in_one'
        )
      );
  END IF;
END $$;

-- Ensure Pay-Per configs for Real Estate & Marketplace include allow_youtube: true if absent
UPDATE public.pay_per_pricing_configs
SET included_features = COALESCE(included_features, '{}'::jsonb) || jsonb_build_object('allow_youtube', true)
WHERE module_key IN ('real_estate_sale', 'real_estate_rent', 'marketplace_item')
  AND NOT (COALESCE(included_features, '{}'::jsonb) ? 'allow_youtube');

-- =============================================================================
-- 2. UPGRADED 3-LAYER public.get_effective_entitlements(p_user_id, p_listing_id)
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

  v_max_youtube_videos_per_listing integer := 0;
  v_max_youtube_videos_unlimited boolean := false;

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
  v_allow_listing_youtube boolean := false;
  v_allow_product_youtube boolean := false;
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
      'max_youtube_videos_per_listing',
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
      'allow_listing_youtube', true,
      'max_youtube_videos_per_listing', NULL,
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
      'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', NULL, 'allow_on_products', true),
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
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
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
        'max_youtube_videos_per_listing', -1,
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
      sp.allow_listing_youtube,
      sp.max_youtube_videos_per_listing,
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
    v_max_youtube_videos_per_listing := COALESCE(v_base_sub.max_youtube_videos_per_listing, 0);
    IF v_max_youtube_videos_per_listing < 0 OR v_max_youtube_videos_per_listing >= 9999 THEN
      v_max_youtube_videos_unlimited := true;
      v_max_youtube_videos_per_listing := -1;
    END IF;
    v_allow_listing_youtube := COALESCE(v_base_sub.allow_listing_youtube, false);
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

    v_max_gallery_photos := COALESCE(v_default_plan.max_gallery_photos, 1);
    v_max_360_views := COALESCE(v_default_plan.max_360_views, 0);
    v_max_youtube_videos_per_listing := COALESCE(v_default_plan.max_youtube_videos_per_listing, 0);
    IF v_max_youtube_videos_per_listing < 0 OR v_max_youtube_videos_per_listing >= 9999 THEN
      v_max_youtube_videos_unlimited := true;
      v_max_youtube_videos_per_listing := -1;
    END IF;
    v_allow_listing_youtube := COALESCE(v_default_plan.allow_listing_youtube, false);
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

  v_raw := COALESCE(
    v_ent ->> 'max_youtube_videos_per_listing',
    v_ent #>> '{youtube_embeds,max_per_listing}',
    v_lim ->> 'max_youtube_videos_per_listing'
  );
  IF (v_ent ? 'max_youtube_videos_per_listing' AND jsonb_typeof(v_ent -> 'max_youtube_videos_per_listing') = 'null')
     OR (jsonb_typeof(v_ent -> 'youtube_embeds') = 'object' AND COALESCE((v_ent #>> '{youtube_embeds,enabled}')::boolean, false) = true AND (v_ent -> 'youtube_embeds') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{youtube_embeds,max_per_listing}') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_youtube_videos_unlimited := true;
    v_max_youtube_videos_per_listing := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_youtube_videos_unlimited THEN
    v_max_youtube_videos_per_listing := GREATEST(v_max_youtube_videos_per_listing, v_raw::integer);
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
  v_allow_listing_youtube :=
    v_allow_listing_youtube
    OR COALESCE(
      (v_ent ->> 'allow_listing_youtube')::boolean,
      (v_ent #>> '{youtube_embeds,enabled}')::boolean,
      (v_feat ->> 'listing_youtube_embeds')::boolean,
      false
    )
    OR v_max_youtube_videos_unlimited
    OR v_max_youtube_videos_per_listing > 0;
  v_allow_product_youtube :=
    v_allow_listing_youtube
    OR COALESCE(
      (v_ent #>> '{youtube_embeds,allow_on_products}')::boolean,
      (v_feat ->> 'product_youtube_embeds')::boolean,
      false
    );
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
        sp.can_use_seat_builder,
        sp.allow_listing_youtube,
        sp.max_youtube_videos_per_listing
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

      -- SUM max_youtube_videos_per_listing (sticky Unlimited)
      IF NOT v_max_youtube_videos_unlimited THEN
        IF (v_ent ? 'max_youtube_videos_per_listing' AND jsonb_typeof(v_ent -> 'max_youtube_videos_per_listing') = 'null')
           OR (jsonb_typeof(v_ent -> 'youtube_embeds') = 'object' AND COALESCE((v_ent #>> '{youtube_embeds,enabled}')::boolean, false) = true AND (v_ent -> 'youtube_embeds') ? 'max_per_listing' AND jsonb_typeof(v_ent #> '{youtube_embeds,max_per_listing}') = 'null') THEN
          v_max_youtube_videos_unlimited := true;
          v_max_youtube_videos_per_listing := -1;
          v_allow_listing_youtube := true;
        ELSE
          v_raw := COALESCE(
            v_ent ->> 'max_youtube_videos_per_listing',
            v_ent #>> '{youtube_embeds,max_per_listing}',
            v_lim ->> 'max_youtube_videos_per_listing',
            CASE
              WHEN COALESCE(v_addon_rec.max_youtube_videos_per_listing, 0) <> 0
                THEN v_addon_rec.max_youtube_videos_per_listing::text
              ELSE NULL
            END
          );
          IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
            v_num := v_raw::integer;
            IF v_num < 0 OR v_num >= 9999 THEN
              v_max_youtube_videos_unlimited := true;
              v_max_youtube_videos_per_listing := -1;
              v_allow_listing_youtube := true;
            ELSIF v_num > 0 THEN
              v_max_youtube_videos_per_listing := GREATEST(v_max_youtube_videos_per_listing, 0) + (v_num * v_stack_qty);
              v_allow_listing_youtube := true;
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
      v_allow_listing_youtube := v_allow_listing_youtube
        OR COALESCE(v_addon_rec.allow_listing_youtube, false)
        OR COALESCE(
          (v_ent ->> 'allow_listing_youtube')::boolean,
          (v_ent #>> '{youtube_embeds,enabled}')::boolean,
          (v_feat ->> 'listing_youtube_embeds')::boolean,
          false
        );
      v_allow_product_youtube := v_allow_product_youtube
        OR v_allow_listing_youtube
        OR COALESCE(
          (v_ent #>> '{youtube_embeds,allow_on_products}')::boolean,
          (v_feat ->> 'product_youtube_embeds')::boolean,
          false
        );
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

      v_raw := COALESCE(
        v_override ->> 'max_youtube_videos_per_listing',
        v_override #>> '{youtube_embeds,max_per_listing}',
        v_override #>> '{limits,max_youtube_videos_per_listing}'
      );
      IF (v_override ? 'max_youtube_videos_per_listing' AND jsonb_typeof(v_override -> 'max_youtube_videos_per_listing') = 'null')
         OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
        v_max_youtube_videos_unlimited := true;
        v_max_youtube_videos_per_listing := -1;
        v_allow_listing_youtube := true;
      ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' AND NOT v_max_youtube_videos_unlimited THEN
        v_max_youtube_videos_per_listing := GREATEST(v_max_youtube_videos_per_listing, v_raw::integer);
        IF v_raw::integer > 0 THEN v_allow_listing_youtube := true; END IF;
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
      IF (v_override ->> 'allow_listing_youtube') IS NOT NULL
         OR (v_override #>> '{youtube_embeds,enabled}') IS NOT NULL
         OR (v_override #>> '{features,listing_youtube_embeds}') IS NOT NULL THEN
        v_allow_listing_youtube := COALESCE(
          (v_override ->> 'allow_listing_youtube')::boolean,
          (v_override #>> '{youtube_embeds,enabled}')::boolean,
          (v_override #>> '{features,listing_youtube_embeds}')::boolean,
          v_allow_listing_youtube
        );
      END IF;
      IF (v_override #>> '{youtube_embeds,allow_on_products}') IS NOT NULL
         OR (v_override #>> '{features,product_youtube_embeds}') IS NOT NULL THEN
        v_allow_product_youtube := COALESCE(
          (v_override #>> '{youtube_embeds,allow_on_products}')::boolean,
          (v_override #>> '{features,product_youtube_embeds}')::boolean,
          v_allow_product_youtube
        );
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

  IF v_allow_listing_youtube THEN
    v_allow_product_youtube := true;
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
    'allow_listing_youtube', v_allow_listing_youtube,
    'max_youtube_videos_per_listing', CASE WHEN v_max_youtube_videos_unlimited THEN NULL ELSE v_max_youtube_videos_per_listing END,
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
    'youtube_embeds', jsonb_build_object(
      'enabled', v_allow_listing_youtube,
      'max_per_listing', CASE WHEN v_max_youtube_videos_unlimited THEN NULL ELSE v_max_youtube_videos_per_listing END,
      'allow_on_products', v_allow_product_youtube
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
      'listing_youtube_embeds', v_allow_listing_youtube,
      'product_youtube_embeds', v_allow_product_youtube,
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
      'max_youtube_videos_per_listing', CASE WHEN v_max_youtube_videos_unlimited THEN -1 ELSE v_max_youtube_videos_per_listing END,
      'active_boost_slots', CASE WHEN v_active_boost_unlimited THEN -1 ELSE v_active_boost_slots END,
      'max_featured_requests_per_month', CASE WHEN v_active_boost_unlimited THEN -1 ELSE v_active_boost_slots END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_entitlements(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_effective_entitlements(uuid, uuid) TO anon, authenticated, service_role;

-- =============================================================================
-- 3. UPGRADE public.superadmin_save_subscription_plan(uuid, jsonb, jsonb)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.superadmin_save_subscription_plan(
  p_plan_id uuid DEFAULT NULL,
  p_plan_payload jsonb DEFAULT '{}'::jsonb,
  p_price_rows jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payload jsonb := COALESCE(p_plan_payload, '{}'::jsonb);
  v_prices_in jsonb := COALESCE(p_price_rows, '[]'::jsonb);
  v_existing public.subscription_plans%ROWTYPE;
  v_has_existing boolean := false;
  v_plan_id uuid := p_plan_id;

  -- Enforced invariants
  v_is_default_free boolean := false;
  v_is_addon boolean := false;
  v_slug text;
  v_title text;
  v_name text;
  v_tagline text;
  v_info text;
  v_highlights text[];
  v_price_inr integer;
  v_original_price_inr integer;
  v_duration_days integer;
  v_billing_cycle text;
  v_is_active boolean;
  v_is_archived boolean;
  v_addon_type text;
  v_addon_duration_mode text;
  v_addon_applies_to text;
  v_max_stack_qty integer;
  v_eligible_base_scope text;
  v_eligible_base_plan_ids uuid[];
  v_prorate_coterm boolean;
  v_is_custom_plan boolean;
  v_is_featured boolean;
  v_is_popular boolean;
  v_is_public_comparison boolean;
  v_plan_scope text;
  v_sort_order integer;
  v_display_order integer;
  v_trial_days integer;
  v_auto_trial_on_approval boolean;
  v_grace_period_days integer;
  v_applicable_roles text[];
  v_applicable_root_keys text[];
  v_applicable_category_ids uuid[];
  v_applicable_categories text[];
  v_applicable_subcategories text[];
  v_target_verticals text[];
  v_target_scope text;
  v_target_user_ids uuid[];
  v_can_post_bulletin boolean;
  v_monthly_bulletin_posts integer;
  v_max_active_bulletins integer;
  v_max_monthly_posts integer;
  v_max_images_per_post integer;
  v_allow_youtube boolean;
  v_allow_listing_youtube boolean;
  v_max_youtube_videos_per_listing integer;
  v_max_gallery_photos integer;
  v_max_360_views integer;
  v_can_accept_bookings boolean;
  v_can_use_seat_builder boolean;
  v_max_bookable_resources integer;
  v_can_use_pos boolean;
  v_entitlements jsonb;
  v_features jsonb;
  v_limits jsonb;

  -- Price sync helpers
  v_kept_price_ids uuid[] := '{}'::uuid[];
  v_price_elem jsonb;
  v_price_ord integer;
  v_row_id uuid;
  v_row_label text;
  v_row_days integer;
  v_row_price numeric(10, 2);
  v_row_compare numeric(10, 2);
  v_row_is_default boolean;
  v_row_is_active boolean;
  v_row_sort integer;
  v_default_assigned boolean := false;
  v_first_price_id uuid;
  v_obsolete_id uuid;

  -- Return snapshots
  v_saved_plan public.subscription_plans%ROWTYPE;
  v_saved_prices jsonb;
BEGIN
  -- Strict Super-Admin authorization gate
  IF auth.uid() IS NULL AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super_admin can create or update subscription plans.'
      USING ERRCODE = '42501';
  END IF;

  IF p_plan_id IS NOT NULL THEN
    SELECT *
      INTO v_existing
    FROM public.subscription_plans
    WHERE id = p_plan_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Subscription plan % not found.', p_plan_id
        USING ERRCODE = 'P0002';
    END IF;
    v_has_existing := true;
    v_is_default_free := COALESCE(v_existing.is_default_free, false);
    -- Immutable plan kind (Base vs Add-On) on edit
    v_is_addon := CASE
      WHEN v_is_default_free THEN false
      ELSE COALESCE(v_existing.is_addon, false)
    END;
  ELSE
    v_is_default_free := false;
    v_is_addon := COALESCE((v_payload ->> 'is_addon')::boolean, false);
  END IF;

  -- Identity fields
  v_title := COALESCE(
    NULLIF(btrim(v_payload ->> 'title'), ''),
    NULLIF(btrim(v_payload ->> 'name'), ''),
    CASE WHEN v_has_existing THEN COALESCE(v_existing.title, v_existing.name) ELSE NULL END,
    'Subscription Plan'
  );
  v_name := COALESCE(NULLIF(btrim(v_payload ->> 'name'), ''), v_title);

  IF v_is_default_free THEN
    v_slug := v_existing.slug;
  ELSE
    v_slug := lower(
      regexp_replace(
        COALESCE(
          NULLIF(btrim(v_payload ->> 'slug'), ''),
          CASE WHEN v_has_existing THEN v_existing.slug ELSE NULL END,
          v_title
        ),
        '[^a-zA-Z0-9_-]+',
        '-',
        'g'
      )
    );
    v_slug := btrim(v_slug, '-_');
  END IF;

  IF v_slug IS NULL OR length(v_slug) < 2 THEN
    RAISE EXCEPTION 'Subscription plan slug must be at least 2 valid characters.'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.subscription_plans sp
    WHERE lower(sp.slug) = lower(v_slug)
      AND (v_plan_id IS NULL OR sp.id <> v_plan_id)
  ) THEN
    RAISE EXCEPTION 'A subscription plan with slug "%" already exists.', v_slug
      USING ERRCODE = '23505';
  END IF;

  v_tagline := CASE
    WHEN v_payload ? 'tagline' THEN NULLIF(btrim(COALESCE(v_payload ->> 'tagline', '')), '')
    WHEN v_has_existing THEN v_existing.tagline
    ELSE NULL
  END;

  v_info := COALESCE(
    NULLIF(btrim(COALESCE(v_payload ->> 'info', '')), ''),
    v_tagline,
    CASE WHEN v_has_existing THEN COALESCE(v_existing.info, '') ELSE '' END
  );

  v_highlights := CASE
    WHEN v_payload ? 'highlights' AND jsonb_typeof(v_payload -> 'highlights') = 'array' THEN
      COALESCE(
        (
          SELECT array_agg(btrim(elem))
          FROM jsonb_array_elements_text(v_payload -> 'highlights') AS elem
          WHERE btrim(elem) <> ''
        ),
        '{}'::text[]
      )
    WHEN v_has_existing THEN COALESCE(v_existing.highlights, '{}'::text[])
    ELSE '{}'::text[]
  END;

  -- Pricing & cycle defaults
  v_price_inr := CASE
    WHEN v_is_default_free THEN 0
    WHEN v_payload ? 'price_inr' THEN GREATEST(0, ROUND(COALESCE((v_payload ->> 'price_inr')::numeric, 0))::integer)
    WHEN v_has_existing THEN COALESCE(v_existing.price_inr, 0)
    ELSE 0
  END;

  v_original_price_inr := CASE
    WHEN v_is_default_free THEN NULL
    WHEN v_payload ? 'original_price_inr' THEN
      CASE
        WHEN v_payload -> 'original_price_inr' = 'null'::jsonb OR NULLIF(btrim(COALESCE(v_payload ->> 'original_price_inr', '')), '') IS NULL THEN NULL
        ELSE GREATEST(0, ROUND((v_payload ->> 'original_price_inr')::numeric)::integer)
      END
    WHEN v_has_existing THEN v_existing.original_price_inr
    ELSE NULL
  END;

  v_duration_days := CASE
    WHEN v_is_default_free THEN 30
    WHEN v_payload ? 'duration_days' THEN GREATEST(1, COALESCE((v_payload ->> 'duration_days')::integer, 30))
    WHEN v_has_existing THEN GREATEST(1, COALESCE(v_existing.duration_days, 30))
    ELSE 30
  END;

  v_billing_cycle := CASE
    WHEN v_is_default_free THEN 'monthly'
    ELSE COALESCE(
      NULLIF(btrim(COALESCE(v_payload ->> 'billing_cycle', '')), ''),
      CASE WHEN v_has_existing THEN v_existing.billing_cycle ELSE NULL END,
      'monthly'
    )
  END;

  -- Target audience & visibility
  v_target_scope := CASE
    WHEN v_is_default_free THEN 'public'
    WHEN COALESCE(v_payload ->> 'target_scope', CASE WHEN v_has_existing THEN v_existing.target_scope ELSE 'public' END) = 'selected_users'
      THEN 'selected_users'
    ELSE 'public'
  END;

  v_target_user_ids := CASE
    WHEN v_is_default_free OR v_target_scope <> 'selected_users' THEN '{}'::uuid[]
    WHEN v_payload ? 'target_user_ids' AND jsonb_typeof(v_payload -> 'target_user_ids') = 'array' THEN
      COALESCE(
        (
          SELECT array_agg(DISTINCT elem::uuid)
          FROM jsonb_array_elements_text(v_payload -> 'target_user_ids') AS elem
          WHERE elem ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        ),
        '{}'::uuid[]
      )
    WHEN v_has_existing THEN COALESCE(v_existing.target_user_ids, '{}'::uuid[])
    ELSE '{}'::uuid[]
  END;

  v_is_active := CASE
    WHEN v_is_default_free THEN true
    WHEN v_payload ? 'is_active' THEN COALESCE((v_payload ->> 'is_active')::boolean, true)
    WHEN v_has_existing THEN COALESCE(v_existing.is_active, true)
    ELSE true
  END;

  v_is_archived := CASE
    WHEN v_is_default_free THEN false
    WHEN v_payload ? 'is_archived' THEN COALESCE((v_payload ->> 'is_archived')::boolean, false)
    WHEN v_has_existing THEN COALESCE(v_existing.is_archived, false)
    ELSE false
  END;

  v_is_public_comparison := CASE
    WHEN v_target_scope = 'selected_users' THEN false
    WHEN v_payload ? 'is_public_comparison' THEN COALESCE((v_payload ->> 'is_public_comparison')::boolean, true)
    WHEN v_has_existing THEN COALESCE(v_existing.is_public_comparison, true)
    ELSE true
  END;

  v_is_featured := CASE
    WHEN v_is_addon OR v_target_scope = 'selected_users' OR NOT v_is_public_comparison THEN false
    WHEN v_payload ? 'is_featured' THEN COALESCE((v_payload ->> 'is_featured')::boolean, false)
    WHEN v_has_existing THEN COALESCE(v_existing.is_featured, false)
    ELSE false
  END;

  v_is_popular := CASE
    WHEN v_payload ? 'is_popular' THEN COALESCE((v_payload ->> 'is_popular')::boolean, false)
    WHEN v_has_existing THEN COALESCE(v_existing.is_popular, false)
    ELSE false
  END;

  v_is_custom_plan := CASE
    WHEN v_target_scope = 'selected_users' THEN true
    WHEN v_payload ? 'is_custom_plan' THEN COALESCE((v_payload ->> 'is_custom_plan')::boolean, false)
    WHEN v_has_existing THEN COALESCE(v_existing.is_custom_plan, false)
    ELSE false
  END;

  -- Add-on rules
  v_addon_type := CASE
    WHEN NOT v_is_addon THEN NULL
    ELSE COALESCE(
      NULLIF(btrim(COALESCE(v_payload ->> 'addon_type', '')), ''),
      CASE WHEN v_has_existing THEN v_existing.addon_type ELSE NULL END,
      'custom'
    )
  END;

  v_addon_duration_mode := CASE
    WHEN NOT v_is_addon THEN 'co_term_with_base'
    WHEN COALESCE(v_payload ->> 'addon_duration_mode', '') IN ('co_term_with_base', 'independent_fixed', 'user_choice')
      THEN v_payload ->> 'addon_duration_mode'
    WHEN v_has_existing AND v_existing.addon_duration_mode IN ('co_term_with_base', 'independent_fixed', 'user_choice')
      THEN v_existing.addon_duration_mode
    ELSE 'co_term_with_base'
  END;

  v_addon_applies_to := CASE
    WHEN NOT v_is_addon THEN 'account'
    WHEN COALESCE(v_payload ->> 'addon_applies_to', '') = 'single_listing' THEN 'single_listing'
    WHEN v_payload ? 'addon_applies_to' THEN 'account'
    WHEN v_has_existing THEN COALESCE(v_existing.addon_applies_to, 'account')
    ELSE 'account'
  END;

  v_max_stack_qty := CASE
    WHEN NOT v_is_addon THEN 1
    WHEN v_payload ? 'max_stack_qty' THEN LEAST(50, GREATEST(1, COALESCE((v_payload ->> 'max_stack_qty')::integer, 1)))
    WHEN v_has_existing THEN GREATEST(1, COALESCE(v_existing.max_stack_qty, 1))
    ELSE 1
  END;

  v_eligible_base_scope := CASE
    WHEN NOT v_is_addon THEN 'any_including_free'
    WHEN COALESCE(v_payload ->> 'eligible_base_scope', '') IN ('any_including_free', 'paid_base_only', 'specific_plans')
      THEN v_payload ->> 'eligible_base_scope'
    WHEN v_has_existing AND v_existing.eligible_base_scope IN ('any_including_free', 'paid_base_only', 'specific_plans')
      THEN v_existing.eligible_base_scope
    ELSE 'any_including_free'
  END;

  v_eligible_base_plan_ids := CASE
    WHEN NOT v_is_addon OR v_eligible_base_scope <> 'specific_plans' THEN '{}'::uuid[]
    WHEN v_payload ? 'eligible_base_plan_ids' AND jsonb_typeof(v_payload -> 'eligible_base_plan_ids') = 'array' THEN
      COALESCE(
        (
          SELECT array_agg(DISTINCT elem::uuid)
          FROM jsonb_array_elements_text(v_payload -> 'eligible_base_plan_ids') AS elem
          WHERE elem ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        ),
        '{}'::uuid[]
      )
    WHEN v_has_existing THEN COALESCE(v_existing.eligible_base_plan_ids, '{}'::uuid[])
    ELSE '{}'::uuid[]
  END;

  v_prorate_coterm := CASE
    WHEN NOT v_is_addon THEN true
    WHEN v_payload ? 'prorate_coterm' THEN COALESCE((v_payload ->> 'prorate_coterm')::boolean, true)
    WHEN v_has_existing THEN COALESCE(v_existing.prorate_coterm, true)
    ELSE true
  END;

  v_plan_scope := CASE
    WHEN v_is_default_free THEN 'default_free'
    WHEN v_is_addon THEN 'addon_pack'
    WHEN v_target_scope = 'selected_users' THEN 'custom_plan'
    ELSE COALESCE(
      NULLIF(btrim(COALESCE(v_payload ->> 'plan_scope', '')), ''),
      CASE WHEN v_has_existing THEN v_existing.plan_scope ELSE NULL END,
      'merchant_all_in_one'
    )
  END;

  v_sort_order := CASE
    WHEN v_is_default_free THEN 0
    WHEN v_payload ? 'sort_order' THEN GREATEST(0, COALESCE((v_payload ->> 'sort_order')::integer, 0))
    WHEN v_has_existing THEN COALESCE(v_existing.sort_order, 0)
    ELSE 10
  END;
  v_display_order := CASE
    WHEN v_is_default_free THEN 0
    WHEN v_payload ? 'display_order' THEN GREATEST(0, COALESCE((v_payload ->> 'display_order')::integer, v_sort_order))
    ELSE v_sort_order
  END;

  v_trial_days := CASE
    WHEN v_is_default_free OR v_is_addon THEN 0
    WHEN v_payload ? 'trial_days' THEN LEAST(365, GREATEST(0, COALESCE((v_payload ->> 'trial_days')::integer, 0)))
    WHEN v_has_existing THEN COALESCE(v_existing.trial_days, 0)
    ELSE 0
  END;

  v_auto_trial_on_approval := CASE
    WHEN v_is_default_free OR v_is_addon OR v_trial_days <= 0 THEN false
    WHEN v_payload ? 'auto_trial_on_approval' THEN COALESCE((v_payload ->> 'auto_trial_on_approval')::boolean, false)
    WHEN v_has_existing THEN COALESCE(v_existing.auto_trial_on_approval, false)
    ELSE false
  END;

  v_grace_period_days := CASE
    WHEN v_is_default_free THEN 0
    WHEN v_payload ? 'grace_period_days' THEN LEAST(90, GREATEST(0, COALESCE((v_payload ->> 'grace_period_days')::integer, 3)))
    WHEN v_has_existing THEN COALESCE(v_existing.grace_period_days, 3)
    ELSE 3
  END;

  -- Audience scoping arrays
  v_applicable_roles := CASE
    WHEN v_payload ? 'applicable_roles' AND jsonb_typeof(v_payload -> 'applicable_roles') = 'array' THEN
      COALESCE(
        NULLIF(
          (
            SELECT array_agg(DISTINCT btrim(elem))
            FROM jsonb_array_elements_text(v_payload -> 'applicable_roles') AS elem
            WHERE btrim(elem) <> ''
          ),
          '{}'::text[]
        ),
        ARRAY['owner']::text[]
      )
    WHEN v_has_existing THEN COALESCE(NULLIF(v_existing.applicable_roles, '{}'::text[]), ARRAY['owner']::text[])
    ELSE ARRAY['owner']::text[]
  END;

  v_applicable_root_keys := CASE
    WHEN v_payload ? 'applicable_root_keys' AND jsonb_typeof(v_payload -> 'applicable_root_keys') = 'array' THEN
      COALESCE(
        NULLIF(
          (
            SELECT array_agg(DISTINCT btrim(elem))
            FROM jsonb_array_elements_text(v_payload -> 'applicable_root_keys') AS elem
            WHERE btrim(elem) <> ''
          ),
          '{}'::text[]
        ),
        ARRAY['*']::text[]
      )
    WHEN v_has_existing THEN COALESCE(NULLIF(v_existing.applicable_root_keys, '{}'::text[]), ARRAY['*']::text[])
    ELSE ARRAY['*']::text[]
  END;

  v_applicable_category_ids := CASE
    WHEN v_payload ? 'applicable_category_ids' AND jsonb_typeof(v_payload -> 'applicable_category_ids') = 'array' THEN
      COALESCE(
        (
          SELECT array_agg(DISTINCT elem::uuid)
          FROM jsonb_array_elements_text(v_payload -> 'applicable_category_ids') AS elem
          WHERE elem ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        ),
        '{}'::uuid[]
      )
    WHEN v_has_existing THEN COALESCE(v_existing.applicable_category_ids, '{}'::uuid[])
    ELSE '{}'::uuid[]
  END;

  v_applicable_categories := CASE
    WHEN v_payload ? 'applicable_categories' AND jsonb_typeof(v_payload -> 'applicable_categories') = 'array' THEN
      COALESCE(
        NULLIF(
          (
            SELECT array_agg(DISTINCT btrim(elem))
            FROM jsonb_array_elements_text(v_payload -> 'applicable_categories') AS elem
            WHERE btrim(elem) <> ''
          ),
          '{}'::text[]
        ),
        ARRAY['*']::text[]
      )
    WHEN v_has_existing THEN COALESCE(NULLIF(v_existing.applicable_categories, '{}'::text[]), ARRAY['*']::text[])
    ELSE ARRAY['*']::text[]
  END;

  v_applicable_subcategories := CASE
    WHEN v_payload ? 'applicable_subcategories' AND jsonb_typeof(v_payload -> 'applicable_subcategories') = 'array' THEN
      COALESCE(
        NULLIF(
          (
            SELECT array_agg(DISTINCT btrim(elem))
            FROM jsonb_array_elements_text(v_payload -> 'applicable_subcategories') AS elem
            WHERE btrim(elem) <> ''
          ),
          '{}'::text[]
        ),
        ARRAY['*']::text[]
      )
    WHEN v_has_existing THEN COALESCE(NULLIF(v_existing.applicable_subcategories, '{}'::text[]), ARRAY['*']::text[])
    ELSE ARRAY['*']::text[]
  END;

  v_target_verticals := CASE
    WHEN v_payload ? 'target_verticals' AND jsonb_typeof(v_payload -> 'target_verticals') = 'array' THEN
      COALESCE(
        (
          SELECT array_agg(DISTINCT btrim(elem))
          FROM jsonb_array_elements_text(v_payload -> 'target_verticals') AS elem
          WHERE btrim(elem) <> ''
        ),
        '{}'::text[]
      )
    WHEN v_has_existing THEN COALESCE(v_existing.target_verticals, '{}'::text[])
    ELSE '{}'::text[]
  END;

  -- Top-level mirrored capability/quota columns
  v_can_post_bulletin := COALESCE((v_payload ->> 'can_post_bulletin')::boolean, CASE WHEN v_has_existing THEN v_existing.can_post_bulletin ELSE false END);
  v_monthly_bulletin_posts := GREATEST(0, COALESCE((v_payload ->> 'monthly_bulletin_posts')::integer, CASE WHEN v_has_existing THEN v_existing.monthly_bulletin_posts ELSE 0 END));
  v_max_active_bulletins := GREATEST(0, COALESCE((v_payload ->> 'max_active_bulletins')::integer, CASE WHEN v_has_existing THEN v_existing.max_active_bulletins ELSE 0 END));
  v_max_monthly_posts := GREATEST(0, COALESCE((v_payload ->> 'max_monthly_posts')::integer, v_monthly_bulletin_posts));
  v_max_images_per_post := LEAST(10, GREATEST(0, COALESCE((v_payload ->> 'max_images_per_post')::integer, CASE WHEN v_has_existing THEN v_existing.max_images_per_post ELSE 3 END)));
  v_allow_youtube := COALESCE((v_payload ->> 'allow_youtube')::boolean, CASE WHEN v_has_existing THEN v_existing.allow_youtube ELSE false END);
  v_allow_listing_youtube := COALESCE(
    (v_payload ->> 'allow_listing_youtube')::boolean,
    (v_payload #>> '{entitlements,allow_listing_youtube}')::boolean,
    (v_payload #>> '{entitlements,youtube_embeds,enabled}')::boolean,
    (v_payload #>> '{features,listing_youtube_embeds}')::boolean,
    CASE WHEN v_has_existing THEN COALESCE(v_existing.allow_listing_youtube, false) ELSE false END
  );
  v_max_youtube_videos_per_listing := GREATEST(
    -1,
    COALESCE(
      (v_payload ->> 'max_youtube_videos_per_listing')::integer,
      (v_payload #>> '{entitlements,max_youtube_videos_per_listing}')::integer,
      (v_payload #>> '{entitlements,youtube_embeds,max_per_listing}')::integer,
      (v_payload #>> '{limits,max_youtube_videos_per_listing}')::integer,
      CASE WHEN v_has_existing THEN COALESCE(v_existing.max_youtube_videos_per_listing, 0) ELSE 0 END
    )
  );
  v_max_gallery_photos := GREATEST(0, COALESCE((v_payload ->> 'max_gallery_photos')::integer, CASE WHEN v_has_existing THEN v_existing.max_gallery_photos ELSE 4 END));
  v_max_360_views := GREATEST(0, COALESCE((v_payload ->> 'max_360_views')::integer, CASE WHEN v_has_existing THEN v_existing.max_360_views ELSE 0 END));
  v_can_accept_bookings := COALESCE((v_payload ->> 'can_accept_bookings')::boolean, CASE WHEN v_has_existing THEN v_existing.can_accept_bookings ELSE false END);
  v_can_use_seat_builder := COALESCE((v_payload ->> 'can_use_seat_builder')::boolean, CASE WHEN v_has_existing THEN v_existing.can_use_seat_builder ELSE false END);
  v_max_bookable_resources := GREATEST(0, COALESCE((v_payload ->> 'max_bookable_resources')::integer, CASE WHEN v_has_existing THEN v_existing.max_bookable_resources ELSE 0 END));
  v_can_use_pos := COALESCE((v_payload ->> 'can_use_pos')::boolean, CASE WHEN v_has_existing THEN v_existing.can_use_pos ELSE false END);

  v_entitlements := CASE
    WHEN v_payload ? 'entitlements' AND jsonb_typeof(v_payload -> 'entitlements') = 'object' THEN v_payload -> 'entitlements'
    WHEN v_has_existing THEN COALESCE(v_existing.entitlements, '{}'::jsonb)
    ELSE '{}'::jsonb
  END;

  v_features := CASE
    WHEN v_payload ? 'features' AND jsonb_typeof(v_payload -> 'features') = 'object' THEN v_payload -> 'features'
    WHEN v_has_existing THEN COALESCE(v_existing.features, '{}'::jsonb)
    ELSE '{}'::jsonb
  END;

  v_limits := CASE
    WHEN v_payload ? 'limits' AND jsonb_typeof(v_payload -> 'limits') = 'object' THEN v_payload -> 'limits'
    WHEN v_has_existing THEN COALESCE(v_existing.limits, '{}'::jsonb)
    ELSE '{}'::jsonb
  END;

  -- Upsert public.subscription_plans
  IF v_has_existing THEN
    UPDATE public.subscription_plans
    SET
      slug = v_slug,
      name = v_name,
      title = v_title,
      tagline = v_tagline,
      info = v_info,
      highlights = v_highlights,
      price_inr = v_price_inr,
      original_price_inr = v_original_price_inr,
      duration_days = v_duration_days,
      billing_cycle = v_billing_cycle,
      is_active = v_is_active,
      is_archived = v_is_archived,
      is_addon = v_is_addon,
      addon_type = v_addon_type,
      addon_duration_mode = v_addon_duration_mode,
      addon_applies_to = v_addon_applies_to,
      max_stack_qty = v_max_stack_qty,
      eligible_base_scope = v_eligible_base_scope,
      eligible_base_plan_ids = v_eligible_base_plan_ids,
      prorate_coterm = v_prorate_coterm,
      is_custom_plan = v_is_custom_plan,
      is_featured = v_is_featured,
      is_popular = v_is_popular,
      is_public_comparison = v_is_public_comparison,
      plan_scope = v_plan_scope,
      sort_order = v_sort_order,
      display_order = v_display_order,
      trial_days = v_trial_days,
      auto_trial_on_approval = v_auto_trial_on_approval,
      grace_period_days = v_grace_period_days,
      applicable_roles = v_applicable_roles,
      applicable_root_keys = v_applicable_root_keys,
      applicable_category_ids = v_applicable_category_ids,
      applicable_categories = v_applicable_categories,
      applicable_subcategories = v_applicable_subcategories,
      target_verticals = v_target_verticals,
      target_scope = v_target_scope,
      target_user_ids = v_target_user_ids,
      can_post_bulletin = v_can_post_bulletin,
      monthly_bulletin_posts = v_monthly_bulletin_posts,
      max_active_bulletins = v_max_active_bulletins,
      max_monthly_posts = v_max_monthly_posts,
      max_images_per_post = v_max_images_per_post,
      allow_youtube = v_allow_youtube,
      allow_listing_youtube = v_allow_listing_youtube,
      max_youtube_videos_per_listing = v_max_youtube_videos_per_listing,
      max_gallery_photos = v_max_gallery_photos,
      max_360_views = v_max_360_views,
      can_accept_bookings = v_can_accept_bookings,
      can_use_seat_builder = v_can_use_seat_builder,
      max_bookable_resources = v_max_bookable_resources,
      can_use_pos = v_can_use_pos,
      entitlements = v_entitlements,
      features = v_features,
      limits = v_limits,
      updated_at = now()
    WHERE id = v_plan_id
    RETURNING * INTO v_saved_plan;
  ELSE
    INSERT INTO public.subscription_plans (
      slug,
      name,
      title,
      tagline,
      info,
      highlights,
      price_inr,
      original_price_inr,
      duration_days,
      billing_cycle,
      is_default_free,
      is_active,
      is_archived,
      is_addon,
      addon_type,
      addon_duration_mode,
      addon_applies_to,
      max_stack_qty,
      eligible_base_scope,
      eligible_base_plan_ids,
      prorate_coterm,
      is_custom_plan,
      is_featured,
      is_popular,
      is_public_comparison,
      plan_scope,
      sort_order,
      display_order,
      trial_days,
      auto_trial_on_approval,
      grace_period_days,
      applicable_roles,
      applicable_root_keys,
      applicable_category_ids,
      applicable_categories,
      applicable_subcategories,
      target_verticals,
      target_scope,
      target_user_ids,
      can_post_bulletin,
      monthly_bulletin_posts,
      max_active_bulletins,
      max_monthly_posts,
      max_images_per_post,
      allow_youtube,
      allow_listing_youtube,
      max_youtube_videos_per_listing,
      max_gallery_photos,
      max_360_views,
      can_accept_bookings,
      can_use_seat_builder,
      max_bookable_resources,
      can_use_pos,
      entitlements,
      features,
      limits,
      updated_at
    )
    VALUES (
      v_slug,
      v_name,
      v_title,
      v_tagline,
      v_info,
      v_highlights,
      v_price_inr,
      v_original_price_inr,
      v_duration_days,
      v_billing_cycle,
      false,
      v_is_active,
      v_is_archived,
      v_is_addon,
      v_addon_type,
      v_addon_duration_mode,
      v_addon_applies_to,
      v_max_stack_qty,
      v_eligible_base_scope,
      v_eligible_base_plan_ids,
      v_prorate_coterm,
      v_is_custom_plan,
      v_is_featured,
      v_is_popular,
      v_is_public_comparison,
      v_plan_scope,
      v_sort_order,
      v_display_order,
      v_trial_days,
      v_auto_trial_on_approval,
      v_grace_period_days,
      v_applicable_roles,
      v_applicable_root_keys,
      v_applicable_category_ids,
      v_applicable_categories,
      v_applicable_subcategories,
      v_target_verticals,
      v_target_scope,
      v_target_user_ids,
      v_can_post_bulletin,
      v_monthly_bulletin_posts,
      v_max_active_bulletins,
      v_max_monthly_posts,
      v_max_images_per_post,
      v_allow_youtube,
      v_allow_listing_youtube,
      v_max_youtube_videos_per_listing,
      v_max_gallery_photos,
      v_max_360_views,
      v_can_accept_bookings,
      v_can_use_seat_builder,
      v_max_bookable_resources,
      v_can_use_pos,
      v_entitlements,
      v_features,
      v_limits,
      now()
    )
    RETURNING * INTO v_saved_plan;

    v_plan_id := v_saved_plan.id;
  END IF;

  -- Atomically reconcile public.subscription_plan_prices
  IF jsonb_typeof(v_prices_in) <> 'array' OR jsonb_array_length(v_prices_in) = 0 THEN
    v_prices_in := jsonb_build_array(
      jsonb_build_object(
        'duration_label', CASE WHEN v_is_default_free THEN 'Free Forever' ELSE 'Monthly' END,
        'duration_days', v_duration_days,
        'price_inr', v_price_inr,
        'compare_at_inr', v_original_price_inr,
        'is_default', true,
        'is_active', true,
        'sort_order', 10
      )
    );
  END IF;

  -- Collect existing row IDs belonging to this plan that are retained
  SELECT COALESCE(array_agg(DISTINCT (elem ->> 'id')::uuid), '{}'::uuid[])
    INTO v_kept_price_ids
  FROM jsonb_array_elements(v_prices_in) AS elem
  WHERE (elem ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND EXISTS (
      SELECT 1
      FROM public.subscription_plan_prices spp
      WHERE spp.id = (elem ->> 'id')::uuid
        AND spp.plan_id = v_plan_id
    );

  -- Remove deleted or replaced slabs (soft-deactivate if referenced by existing subscriptions)
  FOR v_obsolete_id IN
    SELECT id
    FROM public.subscription_plan_prices
    WHERE plan_id = v_plan_id
      AND NOT (id = ANY(v_kept_price_ids))
  LOOP
    BEGIN
      DELETE FROM public.subscription_plan_prices
      WHERE id = v_obsolete_id;
    EXCEPTION
      WHEN foreign_key_violation THEN
        UPDATE public.subscription_plan_prices
        SET is_active = false, is_default = false, updated_at = now()
        WHERE id = v_obsolete_id;
    END;
  END LOOP;

  -- Clear default flag first to avoid partial unique index collisions
  UPDATE public.subscription_plan_prices
  SET is_default = false
  WHERE plan_id = v_plan_id;

  FOR v_price_elem, v_price_ord IN
    SELECT elem, ord::integer
    FROM jsonb_array_elements(v_prices_in) WITH ORDINALITY AS t(elem, ord)
  LOOP
    v_row_id := CASE
      WHEN (v_price_elem ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_price_elem ->> 'id')::uuid
      ELSE NULL
    END;

    v_row_days := CASE
      WHEN v_is_default_free THEN 30
      ELSE GREATEST(1, COALESCE((v_price_elem ->> 'duration_days')::integer, v_duration_days, 30))
    END;

    v_row_label := COALESCE(
      NULLIF(btrim(COALESCE(v_price_elem ->> 'duration_label', '')), ''),
      CASE WHEN v_is_default_free THEN 'Free Forever' ELSE v_row_days::text || ' Days' END
    );

    v_row_price := CASE
      WHEN v_is_default_free THEN 0
      ELSE GREATEST(0, COALESCE((v_price_elem ->> 'price_inr')::numeric, 0))
    END;

    v_row_compare := CASE
      WHEN v_is_default_free THEN NULL
      WHEN v_price_elem -> 'compare_at_inr' IS NULL
        OR v_price_elem -> 'compare_at_inr' = 'null'::jsonb
        OR NULLIF(btrim(COALESCE(v_price_elem ->> 'compare_at_inr', '')), '') IS NULL THEN NULL
      ELSE GREATEST(0, (v_price_elem ->> 'compare_at_inr')::numeric)
    END;

    v_row_is_default := COALESCE((v_price_elem ->> 'is_default')::boolean, false) AND NOT v_default_assigned;
    IF v_row_is_default THEN
      v_default_assigned := true;
    END IF;

    v_row_is_active := CASE
      WHEN v_is_default_free OR v_row_is_default THEN true
      ELSE COALESCE((v_price_elem ->> 'is_active')::boolean, true)
    END;

    v_row_sort := COALESCE((v_price_elem ->> 'sort_order')::integer, v_price_ord * 10);

    IF v_row_id IS NOT NULL AND v_row_id = ANY(v_kept_price_ids) THEN
      UPDATE public.subscription_plan_prices
      SET
        duration_label = v_row_label,
        duration_days = v_row_days,
        price_inr = v_row_price,
        compare_at_inr = v_row_compare,
        is_default = v_row_is_default,
        is_active = v_row_is_active,
        sort_order = v_row_sort,
        updated_at = now()
      WHERE id = v_row_id
        AND plan_id = v_plan_id;
    ELSE
      INSERT INTO public.subscription_plan_prices (
        plan_id,
        duration_label,
        duration_days,
        price_inr,
        compare_at_inr,
        is_default,
        is_active,
        sort_order
      )
      VALUES (
        v_plan_id,
        v_row_label,
        v_row_days,
        v_row_price,
        v_row_compare,
        v_row_is_default,
        v_row_is_active,
        v_row_sort
      );
    END IF;
  END LOOP;

  -- Guarantee at least one default active price slab
  IF NOT v_default_assigned THEN
    SELECT id
      INTO v_first_price_id
    FROM public.subscription_plan_prices
    WHERE plan_id = v_plan_id
    ORDER BY is_active DESC, sort_order ASC, duration_days ASC
    LIMIT 1;

    IF v_first_price_id IS NOT NULL THEN
      UPDATE public.subscription_plan_prices
      SET is_default = true, is_active = true
      WHERE id = v_first_price_id;
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(spp) ORDER BY spp.sort_order ASC, spp.duration_days ASC), '[]'::jsonb)
    INTO v_saved_prices
  FROM public.subscription_plan_prices spp
  WHERE spp.plan_id = v_plan_id;

  -- Best-effort audit log entry (13-column audit_logs contract via write_audit_log)
  BEGIN
    PERFORM public.write_audit_log(
      CASE WHEN v_has_existing THEN 'update_subscription_plan' ELSE 'create_subscription_plan' END,
      v_plan_id::text,
      format(
        '%s %s "%s" (%s) at ₹%s/%sd',
        CASE WHEN v_has_existing THEN 'Updated' ELSE 'Created' END,
        CASE WHEN v_is_addon THEN 'Add-On Pack' ELSE 'Base Plan' END,
        v_title,
        v_slug,
        v_price_inr,
        v_duration_days
      ),
      'subscription_plans',
      jsonb_build_object(
        'plan_id', v_plan_id,
        'slug', v_slug,
        'is_addon', v_is_addon,
        'allow_listing_youtube', v_allow_listing_youtube,
        'max_youtube_videos_per_listing', v_max_youtube_videos_per_listing,
        'price_count', jsonb_array_length(v_saved_prices)
      )
    );
  EXCEPTION
    WHEN OTHERS THEN
      NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'plan_id', v_plan_id,
    'plan', to_jsonb(v_saved_plan),
    'prices', v_saved_prices
  );
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_save_subscription_plan(uuid, jsonb, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.superadmin_save_subscription_plan(uuid, jsonb, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.superadmin_save_subscription_plan(uuid, jsonb, jsonb) TO authenticated, service_role;

-- =============================================================================
-- 4. REFRESH COLUMN-LEVEL SELECT GRANTS (EXCLUDING target_user_ids) & LIST RPC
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
  ORDER BY COALESCE(is_default_free, false) DESC, sort_order ASC NULLS LAST, price_inr ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_list_subscription_plans() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.superadmin_list_subscription_plans() FROM anon;
GRANT EXECUTE ON FUNCTION public.superadmin_list_subscription_plans() TO authenticated, service_role;

-- =============================================================================
-- 5. COMPLETE IDEMPOTENT SEED: DEFAULT FREE + 8 BASE PLANS + 4 ADD-ONS + PRICES
-- =============================================================================

DO $$
DECLARE
  v_default_free_id uuid;
  v_agent_plan_id uuid;
  v_plan_id uuid;
  v_slab_id uuid;
  v_price_spec record;
  v_default_free_entitlements jsonb := jsonb_build_object(
    'allowed_listing_types', jsonb_build_array('general', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'print_digital', 'real_estate'),
    'allowed_root_keys', jsonb_build_array('general', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'print_digital', 'real_estate'),
    'allowed_category_ids', '[]'::jsonb,
    'max_listings', 1,
    'max_real_estate_listings', 0,
    'max_marketplace_items', 0,
    'max_menu_items', 0,
    'max_gallery_photos', 1,
    'max_360_views', 0,
    'allow_listing_youtube', false,
    'max_youtube_videos_per_listing', 0,
    'pnd_dispatch', jsonb_build_object('enabled', false, 'limit', 0),
    'online_payment', jsonb_build_object('enabled', false, 'limit', NULL),
    'print_order', jsonb_build_object('enabled', false, 'limit', 0),
    'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
    'staffing', jsonb_build_object('enabled', false, 'max_staff', 0, 'limit', 0),
    'bulletins', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
    'bookings', jsonb_build_object('enabled', false, 'limit', 0),
    'panorama_360', jsonb_build_object('enabled', false, 'max_per_listing', 0, 'limit', 0),
    'youtube_embeds', jsonb_build_object('enabled', false, 'max_per_listing', 0, 'allow_on_products', false),
    'featured_boost', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
    'pos_counter', jsonb_build_object('enabled', false),
    'can_use_pos', false,
    'auto_verify_listings', false,
    'auto_verify_bulletins', false
  );
  v_default_free_features jsonb := jsonb_build_object(
    'pick_n_drop_dispatch', false,
    'pick_n_drop_merchant_dispatch', false,
    'online_payment', false,
    'online_payments', false,
    'shop_basket_checkout', false,
    'restaurant_menu_ordering', false,
    'restaurant_table_booking', false,
    'print_online_orders', false,
    'print_custom_digital', false,
    'booking_slots', false,
    'table_bookings', false,
    'hotel_multi_room', false,
    'seat_builder', false,
    'real_estate_polygon', false,
    'real_estate_polygon_overlay', false,
    'staff_delegation', false,
    'bulletin_posting', false,
    'panorama_360', false,
    'panorama_360_showcase', false,
    'listing_youtube_embeds', false,
    'product_youtube_embeds', false,
    'featured_boost', false,
    'featured_map_pin', false,
    'featured_slot_requests', false,
    'counter_qr_posters', false,
    'pos_counter', false,
    'can_use_pos', false,
    'auto_verify_listings', false,
    'auto_verify_bulletins', false
  );
  v_default_free_limits jsonb := jsonb_build_object(
    'max_listings', 1,
    'max_active_listings', 1,
    'max_real_estate_listings', 0,
    'max_marketplace_items', 0,
    'max_catalogue_items', 0,
    'max_menu_items', 0,
    'max_bookable_resources', 0,
    'max_booking_resources', 0,
    'max_staff_members', 0,
    'max_monthly_bulletins', 0,
    'max_active_bulletins', 0,
    'max_gallery_photos', 1,
    'max_media_per_listing', 1,
    'max_360_views', 0,
    'max_360_panoramas', 0,
    'max_youtube_videos_per_listing', 0,
    'active_boost_slots', 0,
    'max_featured_requests_per_month', 0
  );
BEGIN
  -- ---------------------------------------------------------------------------
  -- 5A. Upsert Singleton Default Free Tier (`default-free-tier`, sort_order = 0)
  -- ---------------------------------------------------------------------------
  SELECT id INTO v_default_free_id
  FROM public.subscription_plans
  WHERE is_default_free = true
  LIMIT 1;

  IF v_default_free_id IS NULL THEN
    SELECT id INTO v_default_free_id
    FROM public.subscription_plans
    WHERE slug = 'default-free-tier'
    LIMIT 1;
  END IF;

  IF v_default_free_id IS NULL THEN
    INSERT INTO public.subscription_plans (
      slug, name, title, tagline, info, highlights,
      price_inr, original_price_inr, duration_days, billing_cycle,
      is_active, is_archived, is_default_free, is_addon, addon_type,
      is_custom_plan, is_featured, is_popular, is_public_comparison,
      plan_scope, sort_order, display_order,
      trial_days, auto_trial_on_approval, grace_period_days,
      applicable_roles, applicable_root_keys, target_verticals, target_scope,
      can_post_bulletin, monthly_bulletin_posts, max_active_bulletins, max_monthly_posts,
      max_images_per_post, allow_youtube, allow_listing_youtube, max_youtube_videos_per_listing,
      max_gallery_photos, max_360_views,
      can_accept_bookings, can_use_seat_builder, max_bookable_resources, can_use_pos,
      addon_duration_mode, addon_applies_to, max_stack_qty,
      eligible_base_scope, eligible_base_plan_ids, prorate_coterm,
      entitlements, features, limits
    )
    VALUES (
      'default-free-tier',
      'Default Free Tier',
      'Default Free Tier',
      'Free forever directory listing with direct customer enquiries.',
      'Free forever baseline plan for every local business owner and advertiser on DD oodle.',
      ARRAY[
        '1 permanent business storefront on the local map',
        '1 cover / gallery photo included',
        'Direct customer phone & WhatsApp enquiries',
        'Upgrade anytime for online orders, bookings & YouTube embeds'
      ]::text[],
      0, NULL, 30, 'monthly',
      true, false, true, false, NULL,
      false, true, false, true,
      'default_free', 0, 0,
      0, false, 0,
      ARRAY['owner', 'advertiser']::text[],
      ARRAY['general', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'print_digital', 'real_estate']::text[],
      ARRAY['general', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'print_digital', 'real_estate']::text[],
      'public',
      false, 0, 0, 0,
      0, false, false, 0,
      1, 0,
      false, false, 0, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      v_default_free_entitlements, v_default_free_features, v_default_free_limits
    )
    RETURNING id INTO v_default_free_id;
  ELSE
    UPDATE public.subscription_plans
    SET
      slug = CASE
        WHEN EXISTS (
          SELECT 1 FROM public.subscription_plans sp2
          WHERE sp2.slug = 'default-free-tier' AND sp2.id <> v_default_free_id
        ) THEN slug
        ELSE 'default-free-tier'
      END,
      name = 'Default Free Tier',
      title = 'Default Free Tier',
      tagline = 'Free forever directory listing with direct customer enquiries.',
      info = 'Free forever baseline plan for every local business owner and advertiser on DD oodle.',
      highlights = ARRAY[
        '1 permanent business storefront on the local map',
        '1 cover / gallery photo included',
        'Direct customer phone & WhatsApp enquiries',
        'Upgrade anytime for online orders, bookings & YouTube embeds'
      ]::text[],
      price_inr = 0,
      original_price_inr = NULL,
      duration_days = 30,
      billing_cycle = 'monthly',
      is_active = true,
      is_archived = false,
      is_default_free = true,
      is_addon = false,
      addon_type = NULL,
      is_custom_plan = false,
      is_featured = true,
      is_popular = false,
      is_public_comparison = true,
      plan_scope = 'default_free',
      sort_order = 0,
      display_order = 0,
      trial_days = 0,
      auto_trial_on_approval = false,
      grace_period_days = 0,
      applicable_roles = ARRAY['owner', 'advertiser']::text[],
      applicable_root_keys = ARRAY['general', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'print_digital', 'real_estate']::text[],
      target_verticals = ARRAY['general', 'shop_catalogue', 'restaurant_food', 'booking_venue', 'hotel_stay', 'print_digital', 'real_estate']::text[],
      target_scope = 'public',
      can_post_bulletin = false,
      monthly_bulletin_posts = 0,
      max_active_bulletins = 0,
      max_monthly_posts = 0,
      max_images_per_post = 0,
      allow_youtube = false,
      allow_listing_youtube = false,
      max_youtube_videos_per_listing = 0,
      max_gallery_photos = 1,
      max_360_views = 0,
      can_accept_bookings = false,
      can_use_seat_builder = false,
      max_bookable_resources = 0,
      can_use_pos = false,
      addon_duration_mode = 'co_term_with_base',
      addon_applies_to = 'account',
      max_stack_qty = 1,
      eligible_base_scope = 'any_including_free',
      eligible_base_plan_ids = '{}'::uuid[],
      prorate_coterm = true,
      entitlements = v_default_free_entitlements,
      features = v_default_free_features,
      limits = v_default_free_limits,
      updated_at = now()
    WHERE id = v_default_free_id;
  END IF;

  -- ---------------------------------------------------------------------------
  -- 5B. Upsert 8 Starter Base Plans (`is_addon = false`, `grace_period_days = 3`)
  -- ---------------------------------------------------------------------------
  INSERT INTO public.subscription_plans (
    slug, name, title, tagline, info, highlights,
    price_inr, original_price_inr, duration_days, billing_cycle,
    is_active, is_archived, is_default_free, is_addon, addon_type,
    is_custom_plan, is_featured, is_popular, is_public_comparison,
    plan_scope, sort_order, display_order,
    trial_days, auto_trial_on_approval, grace_period_days,
    applicable_roles, applicable_root_keys, target_verticals, target_scope,
    can_post_bulletin, monthly_bulletin_posts, max_active_bulletins, max_monthly_posts,
    max_images_per_post, allow_youtube, allow_listing_youtube, max_youtube_videos_per_listing,
    max_gallery_photos, max_360_views,
    can_accept_bookings, can_use_seat_builder, max_bookable_resources, can_use_pos,
    addon_duration_mode, addon_applies_to, max_stack_qty,
    eligible_base_scope, eligible_base_plan_ids, prorate_coterm,
    entitlements, features, limits
  )
  VALUES
    -- 1. Merchant All-in-One Starter
    (
      'merchant_all_in_one_starter',
      'Merchant All-in-One Starter',
      'Merchant All-in-One Starter',
      'Complete multi-vertical suite for hybrid shops, cafés, print desks & venues.',
      'All-in-one operating plan with 2 storefronts, Counter POS, shop catalogue, dining menu, bookings, print desk, staff seats & YouTube showcase.',
      ARRAY[
        '2 storefronts across Shops, Food, Print, Bookings & Stays',
        '50 shop items + 40 restaurant dishes + 6 bookable resources',
        'Built-in Counter POS Desk, Online UPI & Pick N Drop dispatch',
        '3 staff seats, 4 monthly bulletins (2 active) & 1 featured boost',
        '10 gallery photos, 2 360° views & 2 YouTube videos per listing'
      ]::text[],
      799, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, true, true, true,
      'merchant_all_in_one', 10, 10,
      14, false, 3,
      ARRAY['owner']::text[],
      ARRAY['shop_catalogue', 'restaurant_food', 'print_digital', 'booking_venue', 'hotel_stay', 'general']::text[],
      ARRAY['shop_catalogue', 'restaurant_food', 'print_digital', 'booking_venue', 'hotel_stay', 'general']::text[],
      'public',
      true, 4, 2, 4,
      6, true, true, 2,
      10, 2,
      true, true, 6, true,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('shop_catalogue', 'restaurant_food', 'print_digital', 'booking_venue', 'hotel_stay', 'general'),
        'allowed_root_keys', jsonb_build_array('shop_catalogue', 'restaurant_food', 'print_digital', 'booking_venue', 'hotel_stay', 'general'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 2,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 50,
        'max_menu_items', 40,
        'max_gallery_photos', 10,
        'max_360_views', 2,
        'allow_listing_youtube', true,
        'max_youtube_videos_per_listing', 2,
        'pnd_dispatch', jsonb_build_object('enabled', true, 'limit', NULL),
        'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', true, 'limit', NULL),
        'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 3, 'limit', 3),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 4, 'limit', 4),
        'bookings', jsonb_build_object('enabled', true, 'limit', 6),
        'panorama_360', jsonb_build_object('enabled', true, 'max_per_listing', 2, 'limit', 2),
        'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 2, 'allow_on_products', true),
        'featured_boost', jsonb_build_object('enabled', true, 'monthly_limit', 1, 'limit', 1),
        'pos_counter', jsonb_build_object('enabled', true),
        'can_use_pos', true,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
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
        'real_estate_polygon', false,
        'real_estate_polygon_overlay', false,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', true,
        'featured_map_pin', true,
        'featured_slot_requests', true,
        'counter_qr_posters', true,
        'pos_counter', true,
        'can_use_pos', true,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 2,
        'max_active_listings', 2,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 50,
        'max_catalogue_items', 50,
        'max_menu_items', 40,
        'max_bookable_resources', 6,
        'max_booking_resources', 6,
        'max_staff_members', 3,
        'max_monthly_bulletins', 4,
        'max_active_bulletins', 2,
        'max_gallery_photos', 10,
        'max_media_per_listing', 10,
        'max_360_views', 2,
        'max_360_panoramas', 2,
        'max_youtube_videos_per_listing', 2,
        'active_boost_slots', 1,
        'max_featured_requests_per_month', 1
      )
    ),

    -- 2. Shop Catalogue Starter
    (
      'shop_catalogue_starter',
      'Shop Catalogue Starter',
      'Shop Catalogue Starter',
      'Sell products online with cart checkout, UPI & local delivery dispatch.',
      'Built for retail stores, hardware shops, pharmacies & boutiques selling up to 40 catalogue products with Pick N Drop delivery.',
      ARRAY[
        '1 storefront with 40 online catalogue products',
        'Basket checkout, Online UPI & Pick N Drop dispatch',
        '1 staff seat & 2 monthly community bulletins',
        '8 gallery photos, 1 360° view & 1 YouTube video per listing'
      ]::text[],
      299, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, true, false, true,
      'catalogue_pro', 20, 20,
      14, false, 3,
      ARRAY['owner']::text[],
      ARRAY['shop_catalogue']::text[],
      ARRAY['shop_catalogue']::text[],
      'public',
      true, 2, 2, 2,
      4, true, true, 1,
      8, 1,
      false, false, 0, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('shop_catalogue'),
        'allowed_root_keys', jsonb_build_array('shop_catalogue'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 40,
        'max_menu_items', 0,
        'max_gallery_photos', 8,
        'max_360_views', 1,
        'allow_listing_youtube', true,
        'max_youtube_videos_per_listing', 1,
        'pnd_dispatch', jsonb_build_object('enabled', true, 'limit', NULL),
        'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', false, 'limit', 0),
        'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 1, 'limit', 1),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 2, 'limit', 2),
        'bookings', jsonb_build_object('enabled', false, 'limit', 0),
        'panorama_360', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'limit', 1),
        'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'allow_on_products', true),
        'featured_boost', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
        'pos_counter', jsonb_build_object('enabled', false),
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pick_n_drop_dispatch', true,
        'pick_n_drop_merchant_dispatch', true,
        'online_payment', true,
        'online_payments', true,
        'shop_basket_checkout', true,
        'restaurant_menu_ordering', false,
        'restaurant_table_booking', false,
        'print_online_orders', false,
        'print_custom_digital', false,
        'booking_slots', false,
        'table_bookings', false,
        'hotel_multi_room', false,
        'seat_builder', false,
        'real_estate_polygon', false,
        'real_estate_polygon_overlay', false,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', false,
        'featured_map_pin', false,
        'featured_slot_requests', false,
        'counter_qr_posters', true,
        'pos_counter', false,
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 1,
        'max_active_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 40,
        'max_catalogue_items', 40,
        'max_menu_items', 0,
        'max_bookable_resources', 0,
        'max_booking_resources', 0,
        'max_staff_members', 1,
        'max_monthly_bulletins', 2,
        'max_active_bulletins', 2,
        'max_gallery_photos', 8,
        'max_media_per_listing', 8,
        'max_360_views', 1,
        'max_360_panoramas', 1,
        'max_youtube_videos_per_listing', 1,
        'active_boost_slots', 0,
        'max_featured_requests_per_month', 0
      )
    ),

    -- 3. Booking Starter
    (
      'booking_starter',
      'Booking Starter',
      'Booking Starter',
      'Slot bookings, court schedules & seat maps for venues, salons & clinics.',
      'Accept instant online bookings with up to 4 bookable resources, visual seat/slot builder, UPI payments & staff management.',
      ARRAY[
        '1 storefront with 4 bookable courts, chairs or halls',
        'Visual Seat & Slot Builder + Online UPI payments',
        '1 staff seat & 2 monthly community bulletins',
        '8 gallery photos, 1 360° view & 1 YouTube video per listing'
      ]::text[],
      399, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, true, false, true,
      'booking_pro', 30, 30,
      14, false, 3,
      ARRAY['owner']::text[],
      ARRAY['booking_venue']::text[],
      ARRAY['booking_venue']::text[],
      'public',
      true, 2, 2, 2,
      4, true, true, 1,
      8, 1,
      true, true, 4, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('booking_venue'),
        'allowed_root_keys', jsonb_build_array('booking_venue'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_menu_items', 0,
        'max_gallery_photos', 8,
        'max_360_views', 1,
        'allow_listing_youtube', true,
        'max_youtube_videos_per_listing', 1,
        'pnd_dispatch', jsonb_build_object('enabled', false, 'limit', 0),
        'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', false, 'limit', 0),
        'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 1, 'limit', 1),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 2, 'limit', 2),
        'bookings', jsonb_build_object('enabled', true, 'limit', 4),
        'panorama_360', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'limit', 1),
        'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'allow_on_products', true),
        'featured_boost', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
        'pos_counter', jsonb_build_object('enabled', false),
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pick_n_drop_dispatch', false,
        'pick_n_drop_merchant_dispatch', false,
        'online_payment', true,
        'online_payments', true,
        'shop_basket_checkout', false,
        'restaurant_menu_ordering', false,
        'restaurant_table_booking', false,
        'print_online_orders', false,
        'print_custom_digital', false,
        'booking_slots', true,
        'table_bookings', true,
        'hotel_multi_room', false,
        'seat_builder', true,
        'real_estate_polygon', false,
        'real_estate_polygon_overlay', false,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', false,
        'featured_map_pin', false,
        'featured_slot_requests', false,
        'counter_qr_posters', true,
        'pos_counter', false,
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 1,
        'max_active_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_catalogue_items', 0,
        'max_menu_items', 0,
        'max_bookable_resources', 4,
        'max_booking_resources', 4,
        'max_staff_members', 1,
        'max_monthly_bulletins', 2,
        'max_active_bulletins', 2,
        'max_gallery_photos', 8,
        'max_media_per_listing', 8,
        'max_360_views', 1,
        'max_360_panoramas', 1,
        'max_youtube_videos_per_listing', 1,
        'active_boost_slots', 0,
        'max_featured_requests_per_month', 0
      )
    ),

    -- 4. Restaurant Starter
    (
      'restaurant_starter',
      'Restaurant Starter',
      'Restaurant Starter',
      'Digital food menu, table booking & doorstep delivery for kitchens & cafés.',
      'Serve dine-in and delivery orders with 40 menu dishes, table reservations, UPI checkout, Pick N Drop dispatch & 2 staff seats.',
      ARRAY[
        '1 restaurant/café storefront with 40 menu dishes',
        'Online menu ordering, table booking & Pick N Drop delivery',
        '2 staff seats & 2 monthly community bulletins',
        '8 gallery photos, 1 360° view & 1 YouTube video per listing'
      ]::text[],
      399, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, true, false, true,
      'restaurant_pro', 40, 40,
      14, false, 3,
      ARRAY['owner']::text[],
      ARRAY['restaurant_food']::text[],
      ARRAY['restaurant_food']::text[],
      'public',
      true, 2, 2, 2,
      4, true, true, 1,
      8, 1,
      true, false, 0, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('restaurant_food'),
        'allowed_root_keys', jsonb_build_array('restaurant_food'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_menu_items', 40,
        'max_gallery_photos', 8,
        'max_360_views', 1,
        'allow_listing_youtube', true,
        'max_youtube_videos_per_listing', 1,
        'pnd_dispatch', jsonb_build_object('enabled', true, 'limit', NULL),
        'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', false, 'limit', 0),
        'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 2, 'limit', 2),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 2, 'limit', 2),
        'bookings', jsonb_build_object('enabled', true, 'limit', 0),
        'panorama_360', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'limit', 1),
        'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'allow_on_products', true),
        'featured_boost', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
        'pos_counter', jsonb_build_object('enabled', false),
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pick_n_drop_dispatch', true,
        'pick_n_drop_merchant_dispatch', true,
        'online_payment', true,
        'online_payments', true,
        'shop_basket_checkout', false,
        'restaurant_menu_ordering', true,
        'restaurant_table_booking', true,
        'print_online_orders', false,
        'print_custom_digital', false,
        'booking_slots', true,
        'table_bookings', true,
        'hotel_multi_room', false,
        'seat_builder', false,
        'real_estate_polygon', false,
        'real_estate_polygon_overlay', false,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', false,
        'featured_map_pin', false,
        'featured_slot_requests', false,
        'counter_qr_posters', true,
        'pos_counter', false,
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 1,
        'max_active_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_catalogue_items', 0,
        'max_menu_items', 40,
        'max_bookable_resources', 0,
        'max_booking_resources', 0,
        'max_staff_members', 2,
        'max_monthly_bulletins', 2,
        'max_active_bulletins', 2,
        'max_gallery_photos', 8,
        'max_media_per_listing', 8,
        'max_360_views', 1,
        'max_360_panoramas', 1,
        'max_youtube_videos_per_listing', 1,
        'active_boost_slots', 0,
        'max_featured_requests_per_month', 0
      )
    ),

    -- 5. Printer & Digital Starter
    (
      'print_digital_starter',
      'Printer & Digital Starter',
      'Printer & Digital Starter',
      'Accept document prints, custom flex/banner jobs & local delivery.',
      'Designed for Xerox centers, print studios & CSC/digital desks with online file upload, custom digital quotes & Pick N Drop dispatch.',
      ARRAY[
        '1 print & digital storefront with online document ordering',
        'Custom digital print jobs, Online UPI & Pick N Drop dispatch',
        '1 staff seat & 2 monthly community bulletins',
        '6 gallery photos & 1 YouTube video per listing'
      ]::text[],
      299, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, true, false, true,
      'print_pro', 50, 50,
      14, false, 3,
      ARRAY['owner']::text[],
      ARRAY['print_digital']::text[],
      ARRAY['print_digital']::text[],
      'public',
      true, 2, 2, 2,
      4, true, true, 1,
      6, 0,
      false, false, 0, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('print_digital'),
        'allowed_root_keys', jsonb_build_array('print_digital'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_menu_items', 0,
        'max_gallery_photos', 6,
        'max_360_views', 0,
        'allow_listing_youtube', true,
        'max_youtube_videos_per_listing', 1,
        'pnd_dispatch', jsonb_build_object('enabled', true, 'limit', NULL),
        'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', true, 'limit', NULL),
        'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 1, 'limit', 1),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 2, 'limit', 2),
        'bookings', jsonb_build_object('enabled', false, 'limit', 0),
        'panorama_360', jsonb_build_object('enabled', false, 'max_per_listing', 0, 'limit', 0),
        'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 1, 'allow_on_products', true),
        'featured_boost', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
        'pos_counter', jsonb_build_object('enabled', false),
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pick_n_drop_dispatch', true,
        'pick_n_drop_merchant_dispatch', true,
        'online_payment', true,
        'online_payments', true,
        'shop_basket_checkout', false,
        'restaurant_menu_ordering', false,
        'restaurant_table_booking', false,
        'print_online_orders', true,
        'print_custom_digital', true,
        'booking_slots', false,
        'table_bookings', false,
        'hotel_multi_room', false,
        'seat_builder', false,
        'real_estate_polygon', false,
        'real_estate_polygon_overlay', false,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', false,
        'panorama_360_showcase', false,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', false,
        'featured_map_pin', false,
        'featured_slot_requests', false,
        'counter_qr_posters', true,
        'pos_counter', false,
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 1,
        'max_active_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_catalogue_items', 0,
        'max_menu_items', 0,
        'max_bookable_resources', 0,
        'max_booking_resources', 0,
        'max_staff_members', 1,
        'max_monthly_bulletins', 2,
        'max_active_bulletins', 2,
        'max_gallery_photos', 6,
        'max_media_per_listing', 6,
        'max_360_views', 0,
        'max_360_panoramas', 0,
        'max_youtube_videos_per_listing', 1,
        'active_boost_slots', 0,
        'max_featured_requests_per_month', 0
      )
    ),

    -- 6. Hotels Starter
    (
      'hotel_stay_starter',
      'Hotels Starter',
      'Hotels Starter',
      'Multi-room reservations, 360° room tours & direct UPI bookings.',
      'Tailored for hotels, lodges, guesthouses & homestays with up to 8 room types, online reservations, 360° tours & YouTube walkthroughs.',
      ARRAY[
        '1 hospitality storefront with 8 bookable room types',
        'Multi-room booking calendar & direct Online UPI payments',
        '2 staff seats & 2 monthly community bulletins',
        '12 gallery photos, 2 360° room tours & 2 YouTube videos'
      ]::text[],
      499, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, true, false, true,
      'stay_pro', 60, 60,
      14, false, 3,
      ARRAY['owner']::text[],
      ARRAY['hotel_stay']::text[],
      ARRAY['hotel_stay']::text[],
      'public',
      true, 2, 2, 2,
      5, true, true, 2,
      12, 2,
      true, false, 8, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('hotel_stay'),
        'allowed_root_keys', jsonb_build_array('hotel_stay'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_menu_items', 0,
        'max_gallery_photos', 12,
        'max_360_views', 2,
        'allow_listing_youtube', true,
        'max_youtube_videos_per_listing', 2,
        'pnd_dispatch', jsonb_build_object('enabled', false, 'limit', 0),
        'online_payment', jsonb_build_object('enabled', true, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', false, 'limit', 0),
        'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 2, 'limit', 2),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 2, 'limit', 2),
        'bookings', jsonb_build_object('enabled', true, 'limit', 8),
        'panorama_360', jsonb_build_object('enabled', true, 'max_per_listing', 2, 'limit', 2),
        'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 2, 'allow_on_products', true),
        'featured_boost', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
        'pos_counter', jsonb_build_object('enabled', false),
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pick_n_drop_dispatch', false,
        'pick_n_drop_merchant_dispatch', false,
        'online_payment', true,
        'online_payments', true,
        'shop_basket_checkout', false,
        'restaurant_menu_ordering', false,
        'restaurant_table_booking', false,
        'print_online_orders', false,
        'print_custom_digital', false,
        'booking_slots', true,
        'table_bookings', true,
        'hotel_multi_room', true,
        'seat_builder', false,
        'real_estate_polygon', false,
        'real_estate_polygon_overlay', false,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', false,
        'featured_map_pin', false,
        'featured_slot_requests', false,
        'counter_qr_posters', true,
        'pos_counter', false,
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 1,
        'max_active_listings', 1,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_catalogue_items', 0,
        'max_menu_items', 0,
        'max_bookable_resources', 8,
        'max_booking_resources', 8,
        'max_staff_members', 2,
        'max_monthly_bulletins', 2,
        'max_active_bulletins', 2,
        'max_gallery_photos', 12,
        'max_media_per_listing', 12,
        'max_360_views', 2,
        'max_360_panoramas', 2,
        'max_youtube_videos_per_listing', 2,
        'active_boost_slots', 0,
        'max_featured_requests_per_month', 0
      )
    ),

    -- 7. Real Estate Agent Starter
    (
      'agent_realestate_starter',
      'Real Estate Agent Starter',
      'Real Estate Agent Starter',
      'Publish plots, homes & rentals with map polygons, 360° & video tours.',
      'Dedicated plan for brokers and property agencies with 1 agency storefront, 5 active property slots, land-boundary polygons & featured boost.',
      ARRAY[
        '1 agency storefront + 5 active Real Estate property slots',
        'Interactive Land Boundary Polygon drawing on the map',
        '1 staff seat, 3 monthly bulletins & 1 featured boost slot',
        '10 photos, 2 360° tours & 2 YouTube walkthroughs per property'
      ]::text[],
      999, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, true, false, true,
      'agent_pro', 70, 70,
      0, false, 3,
      ARRAY['owner']::text[],
      ARRAY['real_estate']::text[],
      ARRAY['real_estate']::text[],
      'public',
      true, 3, 3, 3,
      6, true, true, 2,
      10, 2,
      false, false, 0, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('real_estate'),
        'allowed_root_keys', jsonb_build_array('real_estate'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 1,
        'max_real_estate_listings', 5,
        'max_marketplace_items', 0,
        'max_menu_items', 0,
        'max_gallery_photos', 10,
        'max_360_views', 2,
        'allow_listing_youtube', true,
        'max_youtube_videos_per_listing', 2,
        'pnd_dispatch', jsonb_build_object('enabled', false, 'limit', 0),
        'online_payment', jsonb_build_object('enabled', false, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', false, 'limit', 0),
        'real_estate_poly', jsonb_build_object('enabled', true, 'limit', NULL),
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 1, 'limit', 1),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 3, 'limit', 3),
        'bookings', jsonb_build_object('enabled', false, 'limit', 0),
        'panorama_360', jsonb_build_object('enabled', true, 'max_per_listing', 2, 'limit', 2),
        'youtube_embeds', jsonb_build_object('enabled', true, 'max_per_listing', 2, 'allow_on_products', true),
        'featured_boost', jsonb_build_object('enabled', true, 'monthly_limit', 1, 'limit', 1),
        'pos_counter', jsonb_build_object('enabled', false),
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pick_n_drop_dispatch', false,
        'pick_n_drop_merchant_dispatch', false,
        'online_payment', false,
        'online_payments', false,
        'shop_basket_checkout', false,
        'restaurant_menu_ordering', false,
        'restaurant_table_booking', false,
        'print_online_orders', false,
        'print_custom_digital', false,
        'booking_slots', false,
        'table_bookings', false,
        'hotel_multi_room', false,
        'seat_builder', false,
        'real_estate_polygon', true,
        'real_estate_polygon_overlay', true,
        'staff_delegation', true,
        'bulletin_posting', true,
        'panorama_360', true,
        'panorama_360_showcase', true,
        'listing_youtube_embeds', true,
        'product_youtube_embeds', true,
        'featured_boost', true,
        'featured_map_pin', true,
        'featured_slot_requests', true,
        'counter_qr_posters', true,
        'pos_counter', false,
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 1,
        'max_active_listings', 1,
        'max_real_estate_listings', 5,
        'max_marketplace_items', 0,
        'max_catalogue_items', 0,
        'max_menu_items', 0,
        'max_bookable_resources', 0,
        'max_booking_resources', 0,
        'max_staff_members', 1,
        'max_monthly_bulletins', 3,
        'max_active_bulletins', 3,
        'max_gallery_photos', 10,
        'max_media_per_listing', 10,
        'max_360_views', 2,
        'max_360_panoramas', 2,
        'max_youtube_videos_per_listing', 2,
        'active_boost_slots', 1,
        'max_featured_requests_per_month', 1
      )
    ),

    -- 8. Bulletin Advertiser Starter
    (
      'advertiser_bulletin_starter',
      'Bulletin Advertiser Starter',
      'Bulletin Advertiser Starter',
      'Reach local residents with rich photo & YouTube bulletin campaigns.',
      'Built for event promoters, local brands & community advertisers posting up to 10 bulletins per month (5 simultaneously active).',
      ARRAY[
        '10 monthly bulletin posts (up to 5 active at once)',
        'Up to 6 images per bulletin post',
        'YouTube video embeds inside community bulletins',
        '7-day free trial for first-time advertisers'
      ]::text[],
      199, NULL, 30, 'monthly',
      true, false, false, false, NULL,
      false, false, false, true,
      'bulletin', 80, 80,
      7, false, 3,
      ARRAY['advertiser']::text[],
      ARRAY['general']::text[],
      ARRAY['general']::text[],
      'public',
      true, 10, 5, 10,
      6, true, false, 0,
      0, 0,
      false, false, 0, false,
      'co_term_with_base', 'account', 1,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'allowed_listing_types', jsonb_build_array('general'),
        'allowed_root_keys', jsonb_build_array('general'),
        'allowed_category_ids', '[]'::jsonb,
        'max_listings', 0,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_menu_items', 0,
        'max_gallery_photos', 0,
        'max_360_views', 0,
        'allow_listing_youtube', false,
        'max_youtube_videos_per_listing', 0,
        'pnd_dispatch', jsonb_build_object('enabled', false, 'limit', 0),
        'online_payment', jsonb_build_object('enabled', false, 'limit', NULL),
        'print_order', jsonb_build_object('enabled', false, 'limit', 0),
        'real_estate_poly', jsonb_build_object('enabled', false, 'limit', 0),
        'staffing', jsonb_build_object('enabled', false, 'max_staff', 0, 'limit', 0),
        'bulletins', jsonb_build_object('enabled', true, 'monthly_limit', 10, 'limit', 10),
        'bookings', jsonb_build_object('enabled', false, 'limit', 0),
        'panorama_360', jsonb_build_object('enabled', false, 'max_per_listing', 0, 'limit', 0),
        'youtube_embeds', jsonb_build_object('enabled', false, 'max_per_listing', 0, 'allow_on_products', false),
        'featured_boost', jsonb_build_object('enabled', false, 'monthly_limit', 0, 'limit', 0),
        'pos_counter', jsonb_build_object('enabled', false),
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pick_n_drop_dispatch', false,
        'pick_n_drop_merchant_dispatch', false,
        'online_payment', false,
        'online_payments', false,
        'shop_basket_checkout', false,
        'restaurant_menu_ordering', false,
        'restaurant_table_booking', false,
        'print_online_orders', false,
        'print_custom_digital', false,
        'booking_slots', false,
        'table_bookings', false,
        'hotel_multi_room', false,
        'seat_builder', false,
        'real_estate_polygon', false,
        'real_estate_polygon_overlay', false,
        'staff_delegation', false,
        'bulletin_posting', true,
        'panorama_360', false,
        'panorama_360_showcase', false,
        'listing_youtube_embeds', false,
        'product_youtube_embeds', false,
        'featured_boost', false,
        'featured_map_pin', false,
        'featured_slot_requests', false,
        'counter_qr_posters', false,
        'pos_counter', false,
        'can_use_pos', false,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'max_listings', 0,
        'max_active_listings', 0,
        'max_real_estate_listings', 0,
        'max_marketplace_items', 0,
        'max_catalogue_items', 0,
        'max_menu_items', 0,
        'max_bookable_resources', 0,
        'max_booking_resources', 0,
        'max_staff_members', 0,
        'max_monthly_bulletins', 10,
        'max_active_bulletins', 5,
        'max_gallery_photos', 0,
        'max_media_per_listing', 0,
        'max_360_views', 0,
        'max_360_panoramas', 0,
        'max_youtube_videos_per_listing', 0,
        'active_boost_slots', 0,
        'max_featured_requests_per_month', 0
      )
    )
  ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    title = EXCLUDED.title,
    tagline = EXCLUDED.tagline,
    info = EXCLUDED.info,
    highlights = EXCLUDED.highlights,
    price_inr = EXCLUDED.price_inr,
    original_price_inr = EXCLUDED.original_price_inr,
    duration_days = EXCLUDED.duration_days,
    billing_cycle = EXCLUDED.billing_cycle,
    is_active = EXCLUDED.is_active,
    is_archived = EXCLUDED.is_archived,
    is_default_free = false,
    is_addon = EXCLUDED.is_addon,
    addon_type = EXCLUDED.addon_type,
    is_custom_plan = EXCLUDED.is_custom_plan,
    is_featured = EXCLUDED.is_featured,
    is_popular = EXCLUDED.is_popular,
    is_public_comparison = EXCLUDED.is_public_comparison,
    plan_scope = EXCLUDED.plan_scope,
    sort_order = EXCLUDED.sort_order,
    display_order = EXCLUDED.display_order,
    trial_days = EXCLUDED.trial_days,
    auto_trial_on_approval = EXCLUDED.auto_trial_on_approval,
    grace_period_days = EXCLUDED.grace_period_days,
    applicable_roles = EXCLUDED.applicable_roles,
    applicable_root_keys = EXCLUDED.applicable_root_keys,
    target_verticals = EXCLUDED.target_verticals,
    target_scope = EXCLUDED.target_scope,
    can_post_bulletin = EXCLUDED.can_post_bulletin,
    monthly_bulletin_posts = EXCLUDED.monthly_bulletin_posts,
    max_active_bulletins = EXCLUDED.max_active_bulletins,
    max_monthly_posts = EXCLUDED.max_monthly_posts,
    max_images_per_post = EXCLUDED.max_images_per_post,
    allow_youtube = EXCLUDED.allow_youtube,
    allow_listing_youtube = EXCLUDED.allow_listing_youtube,
    max_youtube_videos_per_listing = EXCLUDED.max_youtube_videos_per_listing,
    max_gallery_photos = EXCLUDED.max_gallery_photos,
    max_360_views = EXCLUDED.max_360_views,
    can_accept_bookings = EXCLUDED.can_accept_bookings,
    can_use_seat_builder = EXCLUDED.can_use_seat_builder,
    max_bookable_resources = EXCLUDED.max_bookable_resources,
    can_use_pos = EXCLUDED.can_use_pos,
    addon_duration_mode = EXCLUDED.addon_duration_mode,
    addon_applies_to = EXCLUDED.addon_applies_to,
    max_stack_qty = EXCLUDED.max_stack_qty,
    eligible_base_scope = EXCLUDED.eligible_base_scope,
    eligible_base_plan_ids = EXCLUDED.eligible_base_plan_ids,
    prorate_coterm = EXCLUDED.prorate_coterm,
    entitlements = EXCLUDED.entitlements,
    features = EXCLUDED.features,
    limits = EXCLUDED.limits,
    updated_at = now();

  -- Resolve agent_realestate_starter ID for addon_property_pack_5 eligibility binding
  SELECT id INTO v_agent_plan_id
  FROM public.subscription_plans
  WHERE slug = 'agent_realestate_starter'
  LIMIT 1;

  -- ---------------------------------------------------------------------------
  -- 5C. Upsert 4 Stackable Add-Ons (`is_addon = true`, `plan_scope = 'addon_pack'`)
  -- ---------------------------------------------------------------------------
  INSERT INTO public.subscription_plans (
    slug, name, title, tagline, info, highlights,
    price_inr, original_price_inr, duration_days, billing_cycle,
    is_active, is_archived, is_default_free, is_addon, addon_type,
    is_custom_plan, is_featured, is_popular, is_public_comparison,
    plan_scope, sort_order, display_order,
    trial_days, auto_trial_on_approval, grace_period_days,
    applicable_roles, applicable_root_keys, target_verticals, target_scope,
    can_post_bulletin, monthly_bulletin_posts, max_active_bulletins, max_monthly_posts,
    max_images_per_post, allow_youtube, allow_listing_youtube, max_youtube_videos_per_listing,
    max_gallery_photos, max_360_views,
    can_accept_bookings, can_use_seat_builder, max_bookable_resources, can_use_pos,
    addon_duration_mode, addon_applies_to, max_stack_qty,
    eligible_base_scope, eligible_base_plan_ids, prorate_coterm,
    entitlements, features, limits
  )
  VALUES
    -- Add-On 1: Counter POS Desk
    (
      'addon_counter_pos',
      'Counter POS Desk',
      'Counter POS Desk',
      'Unlock fast walk-in billing, thermal receipts & daily cash/UPI tally.',
      'Add-on pack that unlocks the full Counter POS Desk on any paid Base Plan and co-terms cleanly with your subscription.',
      ARRAY[
        'Unlocks full Counter POS walk-in billing desk',
        'Instant UPI QR & cash split receipt printing',
        'Co-terms automatically with your active Base Plan'
      ]::text[],
      199, NULL, 30, 'monthly',
      true, false, false, true, 'pos_desk',
      false, false, false, true,
      'addon_pack', 100, 100,
      0, false, 3,
      ARRAY['owner']::text[],
      ARRAY['*']::text[],
      ARRAY['shop_catalogue', 'restaurant_food', 'print_digital', 'booking_venue', 'hotel_stay', 'general']::text[],
      'public',
      false, 0, 0, 0,
      0, false, false, 0,
      0, 0,
      false, false, 0, true,
      'co_term_with_base', 'account', 1,
      'paid_base_only', '{}'::uuid[], true,
      jsonb_build_object(
        'pos_counter', jsonb_build_object('enabled', true),
        'can_use_pos', true,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'pos_counter', true,
        'can_use_pos', true
      ),
      '{}'::jsonb
    ),

    -- Add-On 2: +1 Extra Business Storefront
    (
      'addon_extra_storefront',
      '+1 Extra Business Storefront',
      '+1 Extra Business Storefront',
      'Add another branch or brand storefront to your account (stack up to 5x).',
      'Adds +1 active business storefront slot on top of your Base Plan (or Default Free Tier), stackable up to 5x.',
      ARRAY[
        'Adds +1 extra permanent business storefront slot',
        'Stackable up to 5x for multi-branch owners',
        'Works with Free Tier or any paid Base Plan'
      ]::text[],
      149, NULL, 30, 'monthly',
      true, false, false, true, 'storefront_slot',
      false, false, false, true,
      'addon_pack', 110, 110,
      0, false, 3,
      ARRAY['owner']::text[],
      ARRAY['*']::text[],
      ARRAY['shop_catalogue', 'restaurant_food', 'print_digital', 'booking_venue', 'hotel_stay', 'general']::text[],
      'public',
      false, 0, 0, 0,
      0, false, false, 0,
      0, 0,
      false, false, 0, false,
      'co_term_with_base', 'account', 5,
      'any_including_free', '{}'::uuid[], true,
      jsonb_build_object(
        'max_listings', 1,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      '{}'::jsonb,
      jsonb_build_object(
        'max_listings', 1,
        'max_active_listings', 1
      )
    ),

    -- Add-On 3: +3 Extra Staff Seats
    (
      'addon_extra_staff_3',
      '+3 Extra Staff Seats',
      '+3 Extra Staff Seats',
      'Delegate orders, bookings & counter operations to 3 more team members.',
      'Adds +3 staff delegation seats on top of any paid Base Plan, stackable up to 5x (+15 seats).',
      ARRAY[
        'Adds +3 delegated staff seats across your workspace',
        'Role-scoped permissions for orders, POS & bookings',
        'Stackable up to 5x and co-termed with your Base Plan'
      ]::text[],
      99, NULL, 30, 'monthly',
      true, false, false, true, 'staff_seats',
      false, false, false, true,
      'addon_pack', 120, 120,
      0, false, 3,
      ARRAY['owner']::text[],
      ARRAY['*']::text[],
      ARRAY['shop_catalogue', 'restaurant_food', 'print_digital', 'booking_venue', 'hotel_stay', 'real_estate', 'general']::text[],
      'public',
      false, 0, 0, 0,
      0, false, false, 0,
      0, 0,
      false, false, 0, false,
      'co_term_with_base', 'account', 5,
      'paid_base_only', '{}'::uuid[], true,
      jsonb_build_object(
        'staffing', jsonb_build_object('enabled', true, 'max_staff', 3, 'limit', 3),
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      jsonb_build_object(
        'staff_delegation', true
      ),
      jsonb_build_object(
        'max_staff_members', 3
      )
    ),

    -- Add-On 4: +5 Real Estate Property Slots
    (
      'addon_property_pack_5',
      '+5 Real Estate Property Slots',
      '+5 Real Estate Property Slots',
      'Expand your Real Estate Agent inventory by 5 active property listings.',
      'Adds +5 active property slots exclusively for Real Estate Agent Starter subscribers, stackable up to 5x (+25 properties).',
      ARRAY[
        'Adds +5 active Real Estate sale/rent property slots',
        'Stackable up to 5x for high-volume agencies',
        'Co-terms with your Real Estate Agent Starter plan'
      ]::text[],
      499, NULL, 30, 'monthly',
      true, false, false, true, 'property_pack',
      false, false, false, true,
      'addon_pack', 130, 130,
      0, false, 3,
      ARRAY['owner']::text[],
      ARRAY['real_estate']::text[],
      ARRAY['real_estate']::text[],
      'public',
      false, 0, 0, 0,
      0, false, false, 0,
      0, 0,
      false, false, 0, false,
      'co_term_with_base', 'account', 5,
      'specific_plans',
      CASE WHEN v_agent_plan_id IS NOT NULL THEN ARRAY[v_agent_plan_id]::uuid[] ELSE '{}'::uuid[] END,
      true,
      jsonb_build_object(
        'max_real_estate_listings', 5,
        'auto_verify_listings', false,
        'auto_verify_bulletins', false
      ),
      '{}'::jsonb,
      jsonb_build_object(
        'max_real_estate_listings', 5
      )
    )
  ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    title = EXCLUDED.title,
    tagline = EXCLUDED.tagline,
    info = EXCLUDED.info,
    highlights = EXCLUDED.highlights,
    price_inr = EXCLUDED.price_inr,
    original_price_inr = EXCLUDED.original_price_inr,
    duration_days = EXCLUDED.duration_days,
    billing_cycle = EXCLUDED.billing_cycle,
    is_active = EXCLUDED.is_active,
    is_archived = EXCLUDED.is_archived,
    is_default_free = false,
    is_addon = EXCLUDED.is_addon,
    addon_type = EXCLUDED.addon_type,
    is_custom_plan = EXCLUDED.is_custom_plan,
    is_featured = EXCLUDED.is_featured,
    is_popular = EXCLUDED.is_popular,
    is_public_comparison = EXCLUDED.is_public_comparison,
    plan_scope = EXCLUDED.plan_scope,
    sort_order = EXCLUDED.sort_order,
    display_order = EXCLUDED.display_order,
    trial_days = EXCLUDED.trial_days,
    auto_trial_on_approval = EXCLUDED.auto_trial_on_approval,
    grace_period_days = EXCLUDED.grace_period_days,
    applicable_roles = EXCLUDED.applicable_roles,
    applicable_root_keys = EXCLUDED.applicable_root_keys,
    target_verticals = EXCLUDED.target_verticals,
    target_scope = EXCLUDED.target_scope,
    can_post_bulletin = EXCLUDED.can_post_bulletin,
    monthly_bulletin_posts = EXCLUDED.monthly_bulletin_posts,
    max_active_bulletins = EXCLUDED.max_active_bulletins,
    max_monthly_posts = EXCLUDED.max_monthly_posts,
    max_images_per_post = EXCLUDED.max_images_per_post,
    allow_youtube = EXCLUDED.allow_youtube,
    allow_listing_youtube = EXCLUDED.allow_listing_youtube,
    max_youtube_videos_per_listing = EXCLUDED.max_youtube_videos_per_listing,
    max_gallery_photos = EXCLUDED.max_gallery_photos,
    max_360_views = EXCLUDED.max_360_views,
    can_accept_bookings = EXCLUDED.can_accept_bookings,
    can_use_seat_builder = EXCLUDED.can_use_seat_builder,
    max_bookable_resources = EXCLUDED.max_bookable_resources,
    can_use_pos = EXCLUDED.can_use_pos,
    addon_duration_mode = EXCLUDED.addon_duration_mode,
    addon_applies_to = EXCLUDED.addon_applies_to,
    max_stack_qty = EXCLUDED.max_stack_qty,
    eligible_base_scope = EXCLUDED.eligible_base_scope,
    eligible_base_plan_ids = EXCLUDED.eligible_base_plan_ids,
    prorate_coterm = EXCLUDED.prorate_coterm,
    entitlements = EXCLUDED.entitlements,
    features = EXCLUDED.features,
    limits = EXCLUDED.limits,
    updated_at = now();

  -- ---------------------------------------------------------------------------
  -- 5D. Sync public.subscription_plan_prices (Monthly 30d / Quarterly 90d / Annual 360d)
  --     Updates matching (plan_id, duration_days) rows in place; safely
  --     soft-deactivates obsolete rows if FK-referenced by user_subscriptions.
  -- ---------------------------------------------------------------------------

  -- Sync Default Free Tier single Free Forever price slab
  IF v_default_free_id IS NOT NULL THEN
    UPDATE public.subscription_plan_prices
    SET is_default = false, is_active = false, updated_at = now()
    WHERE plan_id = v_default_free_id
      AND duration_days <> 30;

    DELETE FROM public.subscription_plan_prices spp
    WHERE spp.plan_id = v_default_free_id
      AND spp.duration_days <> 30
      AND NOT EXISTS (
        SELECT 1 FROM public.user_subscriptions us WHERE us.price_id = spp.id
      );

    SELECT id INTO v_slab_id
    FROM public.subscription_plan_prices
    WHERE plan_id = v_default_free_id
      AND duration_days = 30
    ORDER BY is_default DESC, created_at ASC
    LIMIT 1;

    IF v_slab_id IS NOT NULL THEN
      UPDATE public.subscription_plan_prices
      SET
        duration_label = 'Free Forever',
        price_inr = 0,
        compare_at_inr = NULL,
        is_default = true,
        is_active = true,
        sort_order = 10,
        updated_at = now()
      WHERE id = v_slab_id;

      UPDATE public.subscription_plan_prices
      SET is_default = false, is_active = false, updated_at = now()
      WHERE plan_id = v_default_free_id
        AND id <> v_slab_id;
    ELSE
      INSERT INTO public.subscription_plan_prices (
        plan_id, duration_label, duration_days, price_inr, compare_at_inr,
        is_default, is_active, sort_order
      )
      VALUES (
        v_default_free_id, 'Free Forever', 30, 0, NULL,
        true, true, 10
      );
    END IF;
  END IF;

  -- Sync all 12 paid Base Plans & Add-Ons (30d default, 90d quarterly, 360d annual)
  FOR v_price_spec IN
    SELECT *
    FROM (
      VALUES
        -- 8 Paid Starter Base Plans
        ('merchant_all_in_one_starter', 799::numeric,  2159::numeric, 7680::numeric),
        ('shop_catalogue_starter',      299::numeric,   809::numeric, 2880::numeric),
        ('booking_starter',             399::numeric,  1079::numeric, 3840::numeric),
        ('restaurant_starter',          399::numeric,  1079::numeric, 3840::numeric),
        ('print_digital_starter',       299::numeric,   809::numeric, 2880::numeric),
        ('hotel_stay_starter',          499::numeric,  1349::numeric, 4800::numeric),
        ('agent_realestate_starter',    999::numeric,  2699::numeric, 9000::numeric),
        ('advertiser_bulletin_starter', 199::numeric,   539::numeric, 1920::numeric),
        -- 4 Stackable Add-Ons
        ('addon_counter_pos',           199::numeric,   539::numeric, 1920::numeric),
        ('addon_extra_storefront',      149::numeric,   399::numeric, 1440::numeric),
        ('addon_extra_staff_3',          99::numeric,   269::numeric,  960::numeric),
        ('addon_property_pack_5',       499::numeric,  1349::numeric, 4500::numeric)
    ) AS specs(slug, monthly_inr, quarterly_inr, annual_inr)
  LOOP
    SELECT id INTO v_plan_id
    FROM public.subscription_plans
    WHERE slug = v_price_spec.slug
    LIMIT 1;

    IF v_plan_id IS NULL THEN
      CONTINUE;
    END IF;

    -- Soft-deactivate obsolete durations (and hard-delete only if unreferenced)
    UPDATE public.subscription_plan_prices
    SET is_default = false, is_active = false, updated_at = now()
    WHERE plan_id = v_plan_id
      AND duration_days NOT IN (30, 90, 360);

    DELETE FROM public.subscription_plan_prices spp
    WHERE spp.plan_id = v_plan_id
      AND spp.duration_days NOT IN (30, 90, 360)
      AND NOT EXISTS (
        SELECT 1 FROM public.user_subscriptions us WHERE us.price_id = spp.id
      );

    -- Clear default flags before assigning Monthly (30d) as canonical default
    UPDATE public.subscription_plan_prices
    SET is_default = false, updated_at = now()
    WHERE plan_id = v_plan_id;

    -- 30-Day Monthly Slab (is_default = true)
    SELECT id INTO v_slab_id
    FROM public.subscription_plan_prices
    WHERE plan_id = v_plan_id AND duration_days = 30
    ORDER BY is_active DESC, created_at ASC
    LIMIT 1;

    IF v_slab_id IS NOT NULL THEN
      UPDATE public.subscription_plan_prices
      SET
        duration_label = 'Monthly (30d)',
        price_inr = v_price_spec.monthly_inr,
        compare_at_inr = NULL,
        is_default = true,
        is_active = true,
        sort_order = 10,
        updated_at = now()
      WHERE id = v_slab_id;

      UPDATE public.subscription_plan_prices
      SET is_default = false, is_active = false, updated_at = now()
      WHERE plan_id = v_plan_id AND duration_days = 30 AND id <> v_slab_id;
    ELSE
      INSERT INTO public.subscription_plan_prices (
        plan_id, duration_label, duration_days, price_inr, compare_at_inr,
        is_default, is_active, sort_order
      )
      VALUES (
        v_plan_id, 'Monthly (30d)', 30, v_price_spec.monthly_inr, NULL,
        true, true, 10
      );
    END IF;

    -- 90-Day Quarterly Slab (compare_at_inr = monthly * 3)
    SELECT id INTO v_slab_id
    FROM public.subscription_plan_prices
    WHERE plan_id = v_plan_id AND duration_days = 90
    ORDER BY is_active DESC, created_at ASC
    LIMIT 1;

    IF v_slab_id IS NOT NULL THEN
      UPDATE public.subscription_plan_prices
      SET
        duration_label = 'Quarterly (90d)',
        price_inr = v_price_spec.quarterly_inr,
        compare_at_inr = v_price_spec.monthly_inr * 3,
        is_default = false,
        is_active = true,
        sort_order = 20,
        updated_at = now()
      WHERE id = v_slab_id;

      UPDATE public.subscription_plan_prices
      SET is_default = false, is_active = false, updated_at = now()
      WHERE plan_id = v_plan_id AND duration_days = 90 AND id <> v_slab_id;
    ELSE
      INSERT INTO public.subscription_plan_prices (
        plan_id, duration_label, duration_days, price_inr, compare_at_inr,
        is_default, is_active, sort_order
      )
      VALUES (
        v_plan_id, 'Quarterly (90d)', 90, v_price_spec.quarterly_inr, v_price_spec.monthly_inr * 3,
        false, true, 20
      );
    END IF;

    -- 360-Day Annual Slab (compare_at_inr = monthly * 12)
    SELECT id INTO v_slab_id
    FROM public.subscription_plan_prices
    WHERE plan_id = v_plan_id AND duration_days = 360
    ORDER BY is_active DESC, created_at ASC
    LIMIT 1;

    IF v_slab_id IS NOT NULL THEN
      UPDATE public.subscription_plan_prices
      SET
        duration_label = 'Annual (360d)',
        price_inr = v_price_spec.annual_inr,
        compare_at_inr = v_price_spec.monthly_inr * 12,
        is_default = false,
        is_active = true,
        sort_order = 30,
        updated_at = now()
      WHERE id = v_slab_id;

      UPDATE public.subscription_plan_prices
      SET is_default = false, is_active = false, updated_at = now()
      WHERE plan_id = v_plan_id AND duration_days = 360 AND id <> v_slab_id;
    ELSE
      INSERT INTO public.subscription_plan_prices (
        plan_id, duration_label, duration_days, price_inr, compare_at_inr,
        is_default, is_active, sort_order
      )
      VALUES (
        v_plan_id, 'Annual (360d)', 360, v_price_spec.annual_inr, v_price_spec.monthly_inr * 12,
        false, true, 30
      );
    END IF;
  END LOOP;

  -- ---------------------------------------------------------------------------
  -- 5E. Soft-Archive Superseded Legacy Demo Slugs (Preserve FK / Subscriber History)
  -- ---------------------------------------------------------------------------
  UPDATE public.subscription_plans
  SET
    is_active = false,
    is_archived = true,
    is_featured = false,
    is_public_comparison = false,
    updated_at = now()
  WHERE COALESCE(is_default_free, false) = false
    AND slug IN (
      'print_pro_monthly',
      'booking_pro_monthly',
      'stay_pro_monthly',
      'catalogue_pro_monthly',
      'restaurant_pro_monthly',
      'agent_pro_monthly',
      'merchant_all_in_one_monthly',
      'real_estate_boost_30d',
      'addon_staff_seats_5',
      'real_agent_starter'
    );
END $$;

-- Best-effort audit log entry (matches 13-column audit_logs contract via write_audit_log)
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
      'v40i_youtube_embeds_and_starter_plans_seed',
      'Applied Sprint v40-I1: Added YouTube embed columns/entitlements, upgraded superadmin_save_subscription_plan, and seeded Default Free Tier + 8 Starter Base Plans + 4 Stackable Add-Ons with 30d/90d/360d pricing.',
      'subscription_plans',
      jsonb_build_object(
        'sprint', 'v40-I1',
        'migration', '20261217_v40i_youtube_embeds_and_starter_plans_seed.sql'
      )
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
