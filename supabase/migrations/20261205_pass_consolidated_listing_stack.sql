-- =============================================================================
-- Migration: 20261205_pass_consolidated_listing_stack.sql
-- Consolidated 3-Layer Monetization & Capability Engine:
--   Layer 1: Base Plan (or Default Free Tier fallback)
--   Layer 2: Stackable Add-Ons (additive numeric caps + OR-merged flags)
--   Layer 3: Item Pay-Per Passes (quota-exempt, soft-expiry, re-edit credit)
--
-- Features:
--   A. Seed 5 Stackable Add-Ons in public.subscription_plans (is_addon = true)
--   B. Split Permanent Business vs. Real Estate quotas (Real Estate paid-only)
--   C. Additive public.get_effective_entitlements(p_user_id, p_listing_id)
--   D. Normalized listings.feature_config + is_primary_free_listing + widened
--      lifecycle_status & staff_delegations status CHECKs + owner guard trigger
--   E. Pay-Per parity (marketplace_products normalization), quota exclusion,
--      Real Estate rejection re-edit credit, and upgraded get_owner_workspace_summary
--   F. Downgrade, Auto-Restore & Free-Slot Swap RPCs:
--      - sync_owner_plan_downgrade(p_owner_id uuid)
--      - restore_owner_plan_assets(p_owner_id uuid)
--      - swap_primary_free_listing(p_listing_id uuid)
--
-- Security & Hosted-Supabase Hygiene:
--   - Single atomic BEGIN; ... COMMIT; transaction, fully idempotent.
--   - Every CREATE OR REPLACE FUNCTION explicitly sets `SET search_path = public`.
--   - Zero ALTER/GRANT/REVOKE statements against extension-owned functions.
--   - Exact 13-column public.audit_logs contract preserved everywhere.
-- =============================================================================

BEGIN;

ALTER TABLE public.subscription_plans
  ALTER COLUMN max_active_bulletins SET DEFAULT 0,
  ALTER COLUMN max_monthly_posts SET DEFAULT 0;

-- Ensure prerequisite columns exist idempotently regardless of migration run order
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS is_addon boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_use_pos boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_gallery_photos integer NOT NULL DEFAULT 8;

-- =============================================================================
-- A. SEED 5 STACKABLE ADD-ONS IN public.subscription_plans (is_addon = true)
-- =============================================================================

INSERT INTO public.subscription_plans (
  slug,
  name,
  title,
  tagline,
  info,
  price_inr,
  max_active_bulletins,
  max_monthly_posts,
  max_images_per_post,
  allow_youtube,
  duration_days,
  is_active,
  is_archived,
  is_default_free,
  trial_days,
  auto_trial_on_approval,
  target_scope,
  plan_scope,
  billing_cycle,
  is_addon,
  sort_order,
  display_order,
  applicable_roles,
  applicable_root_keys,
  applicable_category_ids,
  can_use_pos,
  entitlements,
  features,
  limits
)
VALUES
  (
    'addon_extra_storefront',
    '+1 Extra Business Storefront',
    '+1 Extra Business Storefront',
    'Stack an additional permanent business storefront onto any active plan or Free Tier.',
    'Adds +1 permanent business listing slot for 30 days. Stacks on top of your current Base Plan without replacing it.',
    199,
    0,
    0,
    0,
    false,
    30,
    true,
    false,
    false,
    0,
    false,
    'public',
    'addon_pack',
    'monthly',
    true,
    61,
    61,
    ARRAY['owner', 'business_owner', 'super_admin']::text[],
    '{}'::text[],
    '{}'::uuid[],
    false,
    jsonb_build_object(
      'max_listings', 1
    ),
    '{}'::jsonb,
    jsonb_build_object(
      'max_listings', 1
    )
  ),
  (
    'addon_counter_pos',
    'Counter POS Desk Add-On',
    'Counter POS Desk Add-On',
    'Unlock rapid in-store billing & Counter POS Desk on any plan.',
    'Enables Counter POS Desk (pos_counter / can_use_pos) for 30 days. Stacks on top of your current Base Plan or Free Tier.',
    249,
    0,
    0,
    0,
    false,
    30,
    true,
    false,
    false,
    0,
    false,
    'public',
    'addon_pack',
    'monthly',
    true,
    62,
    62,
    ARRAY['owner', 'business_owner', 'super_admin']::text[],
    '{}'::text[],
    '{}'::uuid[],
    true,
    jsonb_build_object(
      'pos_counter', jsonb_build_object('enabled', true),
      'can_use_pos', true
    ),
    jsonb_build_object(
      'pos_counter', true,
      'can_use_pos', true
    ),
    '{}'::jsonb
  ),
  (
    'addon_extra_staff_3',
    '+3 Extra Staff Seats',
    '+3 Extra Staff Seats',
    'Delegate operations to 3 additional staff members across your storefronts.',
    'Enables Staff Delegation and adds +3 staff seats for 30 days. Stacks cleanly on top of any Base Plan.',
    149,
    0,
    0,
    0,
    false,
    30,
    true,
    false,
    false,
    0,
    false,
    'public',
    'addon_pack',
    'monthly',
    true,
    63,
    63,
    ARRAY['owner', 'business_owner', 'super_admin']::text[],
    '{}'::text[],
    '{}'::uuid[],
    false,
    jsonb_build_object(
      'staffing', jsonb_build_object('enabled', true, 'max_staff', 3)
    ),
    jsonb_build_object(
      'staff_delegation', true
    ),
    jsonb_build_object(
      'max_staff_members', 3
    )
  ),
  (
    'addon_print_ordering',
    'Online Print Ordering Add-On',
    'Online Print Ordering Add-On',
    'Accept online PDF/photo print orders with custom rate cards.',
    'Unlocks Online Print Ordering (print_order) for 30 days on top of your current Base Plan or Free Tier.',
    299,
    0,
    0,
    0,
    false,
    30,
    true,
    false,
    false,
    0,
    false,
    'public',
    'addon_pack',
    'monthly',
    true,
    64,
    64,
    ARRAY['owner', 'business_owner', 'super_admin']::text[],
    '{}'::text[],
    '{}'::uuid[],
    false,
    jsonb_build_object(
      'print_order', jsonb_build_object('enabled', true)
    ),
    jsonb_build_object(
      'print_online_orders', true
    ),
    '{}'::jsonb
  ),
  (
    'addon_property_pack_5',
    'Property Pack (+5 Real Estate Slots)',
    'Property Pack (+5 Real Estate Slots)',
    'Publish up to 5 Real Estate property listings with boundary polygons.',
    'Adds +5 Real Estate listing slots and enables interactive boundary polygons for 30 days. Stacks onto any Base Plan or Free Tier.',
    399,
    0,
    0,
    0,
    false,
    30,
    true,
    false,
    false,
    0,
    false,
    'public',
    'addon_pack',
    'monthly',
    true,
    65,
    65,
    ARRAY['owner', 'business_owner', 'super_admin']::text[],
    '{}'::text[],
    '{}'::uuid[],
    false,
    jsonb_build_object(
      'max_real_estate_listings', 5,
      'real_estate_poly', jsonb_build_object('enabled', true)
    ),
    jsonb_build_object(
      'real_estate_polygon', true
    ),
    jsonb_build_object(
      'max_real_estate_listings', 5
    )
  )
ON CONFLICT (slug) DO UPDATE
SET
  max_active_bulletins = EXCLUDED.max_active_bulletins,
  max_monthly_posts = EXCLUDED.max_monthly_posts,
  max_images_per_post = EXCLUDED.max_images_per_post,
  allow_youtube = EXCLUDED.allow_youtube,
  is_addon = true,
  can_use_pos = EXCLUDED.can_use_pos,
  entitlements = EXCLUDED.entitlements,
  features = EXCLUDED.features,
  limits = EXCLUDED.limits;

-- =============================================================================
-- B. SPLIT PERMANENT BUSINESS VS. REAL ESTATE QUOTAS
--    - Default Free Tier: 1 permanent business, 0 Real Estate (paid-only)
--    - agent_pro_monthly: 15 Real Estate slots + real_estate_poly enabled
--    - merchant_all_in_one_monthly: 25 Real Estate slots + real_estate_poly + POS
-- =============================================================================

UPDATE public.subscription_plans
SET
  can_use_pos = false,
  max_gallery_photos = COALESCE(max_gallery_photos, 1),
  entitlements = COALESCE(entitlements, '{}'::jsonb) || jsonb_build_object(
    'max_listings', 1,
    'max_real_estate_listings', 0,
    'max_marketplace_items', 0,
    'max_gallery_photos', 1,
    'real_estate_poly', jsonb_build_object('enabled', false),
    'pos_counter', jsonb_build_object('enabled', false),
    'can_use_pos', false
  ),
  limits = COALESCE(limits, '{}'::jsonb) || jsonb_build_object(
    'max_listings', 1,
    'max_real_estate_listings', 0,
    'max_marketplace_items', 0,
    'max_gallery_photos', 1
  ),
  features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
    'real_estate_polygon', false,
    'pos_counter', false,
    'can_use_pos', false
  )
WHERE is_default_free = true;

UPDATE public.subscription_plans
SET
  entitlements = COALESCE(entitlements, '{}'::jsonb) || jsonb_build_object(
    'max_real_estate_listings', 15,
    'real_estate_poly', jsonb_build_object('enabled', true)
  ),
  limits = COALESCE(limits, '{}'::jsonb) || jsonb_build_object(
    'max_real_estate_listings', 15
  ),
  features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
    'real_estate_polygon', true
  )
WHERE slug = 'agent_pro_monthly';

UPDATE public.subscription_plans
SET
  can_use_pos = true,
  entitlements = COALESCE(entitlements, '{}'::jsonb) || jsonb_build_object(
    'max_real_estate_listings', 25,
    'real_estate_poly', jsonb_build_object('enabled', true),
    'pos_counter', jsonb_build_object('enabled', true),
    'can_use_pos', true
  ),
  limits = COALESCE(limits, '{}'::jsonb) || jsonb_build_object(
    'max_real_estate_listings', 25
  ),
  features = COALESCE(features, '{}'::jsonb) || jsonb_build_object(
    'real_estate_polygon', true,
    'pos_counter', true,
    'can_use_pos', true
  )
WHERE slug = 'merchant_all_in_one_monthly';

-- =============================================================================
-- C. ADDITIVE 3-LAYER public.get_effective_entitlements(p_user_id, p_listing_id)
--    Base Plan (or Default Free Tier fallback)
--      + ALL active Stackable Add-Ons (summed numeric caps, OR-merged booleans)
--      + non-expired Superadmin custom_overrides
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_effective_entitlements(
  p_user_id uuid,
  p_listing_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

  v_max_staff integer := 0;
  v_max_staff_unlimited boolean := false;

  v_monthly_bulletins integer := 0;
  v_monthly_bulletins_unlimited boolean := false;

  v_max_gallery_photos integer := 1;
  v_max_gallery_unlimited boolean := false;

  -- Boolean capability flags
  v_pnd_dispatch boolean := false;
  v_online_payment boolean := false;
  v_print_order boolean := false;
  v_real_estate_poly boolean := false;
  v_staffing_enabled boolean := false;
  v_bookings_enabled boolean := false;
  v_panorama_360 boolean := false;
  v_featured_boost boolean := false;
  v_pos_counter boolean := false;
  v_auto_verify_listings boolean := false;
  v_auto_verify_bulletins boolean := false;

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
    SELECT (role = 'super_admin')
      INTO v_is_super_admin
    FROM public.profiles
    WHERE id = v_user_id;
  END IF;

  IF COALESCE(v_is_super_admin, false) THEN
    RETURN jsonb_build_object(
      'allowed_listing_types', to_jsonb(ARRAY['shop', 'restaurant', 'service', 'print', 'real_estate', 'hotel', 'hospital', 'booking', 'general']::text[]),
      'allowed_root_keys', '[]'::jsonb,
      'allowed_category_ids', '[]'::jsonb,
      'max_listings', -1,
      'max_real_estate_listings', -1,
      'max_marketplace_items', -1,
      'max_gallery_photos', -1,
      'pnd_dispatch', jsonb_build_object('enabled', true),
      'online_payment', jsonb_build_object('enabled', true),
      'print_order', jsonb_build_object('enabled', true),
      'real_estate_poly', jsonb_build_object('enabled', true),
      'staffing', jsonb_build_object('enabled', true, 'max_staff', -1),
      'bulletins', jsonb_build_object('limit', -1),
      'bookings', jsonb_build_object('enabled', true),
      'panorama_360', jsonb_build_object('enabled', true),
      'featured_boost', jsonb_build_object('enabled', true),
      'pos_counter', jsonb_build_object('enabled', true),
      'can_use_pos', true,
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
      'features', jsonb_build_object(
        'pick_n_drop_dispatch', true,
        'online_payments', true,
        'print_online_orders', true,
        'real_estate_polygon', true,
        'staff_delegation', true,
        'table_bookings', true,
        'panorama_360', true,
        'featured_boost', true,
        'pos_counter', true,
        'can_use_pos', true,
        'auto_verify_listings', true,
        'auto_verify_bulletins', true
      ),
      'limits', jsonb_build_object(
        'max_listings', -1,
        'max_real_estate_listings', -1,
        'max_marketplace_items', -1,
        'max_staff_members', -1,
        'max_monthly_bulletins', -1,
        'max_gallery_photos', -1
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

  -- 4. Find highest-priority active/trialing Base Plan (is_addon = false)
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
      sp.max_gallery_photos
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
    v_max_gallery_photos := COALESCE(v_base_sub.max_gallery_photos, 8);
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
    v_max_gallery_photos := COALESCE(v_default_plan.max_gallery_photos, 1);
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

  -- Parse Layer-1 numeric caps
  v_raw := COALESCE(v_ent ->> 'max_listings', v_lim ->> 'max_listings');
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

  v_raw := COALESCE(v_ent ->> 'max_marketplace_items', v_lim ->> 'max_marketplace_items');
  IF (v_ent ? 'max_marketplace_items' AND jsonb_typeof(v_ent -> 'max_marketplace_items') = 'null')
     OR (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_marketplace_unlimited := true;
    v_max_marketplace_items := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_marketplace_items := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_lim ->> 'max_staff_members');
  IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_staff_unlimited := true;
    v_max_staff := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_staff := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins');
  IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_monthly_bulletins_unlimited := true;
    v_monthly_bulletins := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_monthly_bulletins := v_raw::integer;
  END IF;

  v_raw := COALESCE(v_ent ->> 'max_gallery_photos', v_lim ->> 'max_gallery_photos');
  IF (v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' AND (v_raw::integer < 0 OR v_raw::integer >= 9999)) THEN
    v_max_gallery_unlimited := true;
    v_max_gallery_photos := -1;
  ELSIF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_max_gallery_photos := v_raw::integer;
  END IF;

  -- Parse Layer-1 boolean capability flags
  v_pnd_dispatch := COALESCE((v_ent #>> '{pnd_dispatch,enabled}')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean, false);
  v_online_payment := COALESCE((v_ent #>> '{online_payment,enabled}')::boolean, (v_feat ->> 'online_payments')::boolean, false);
  v_print_order := COALESCE((v_ent #>> '{print_order,enabled}')::boolean, (v_feat ->> 'print_online_orders')::boolean, false);
  v_real_estate_poly := COALESCE((v_ent #>> '{real_estate_poly,enabled}')::boolean, (v_feat ->> 'real_estate_polygon')::boolean, false);
  v_staffing_enabled := COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_feat ->> 'staff_delegation')::boolean, false);
  v_bookings_enabled := COALESCE((v_ent #>> '{bookings,enabled}')::boolean, (v_feat ->> 'table_bookings')::boolean, false);
  v_panorama_360 := COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, (v_feat ->> 'panorama_360')::boolean, false);
  v_featured_boost := COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, (v_feat ->> 'featured_boost')::boolean, false);
  v_auto_verify_listings := COALESCE((v_ent ->> 'auto_verify_listings')::boolean, (v_feat ->> 'auto_verify_listings')::boolean, false);
  v_auto_verify_bulletins := COALESCE((v_ent ->> 'auto_verify_bulletins')::boolean, (v_feat ->> 'auto_verify_bulletins')::boolean, false);

  -- 6. Layer 2: Stack ALL active/trialing Add-Ons (is_addon = true)
  --    Numeric caps are SUMMED (preserving unlimited); boolean flags are OR-merged.
  IF v_user_id IS NOT NULL THEN
    FOR v_addon_rec IN
      SELECT
        us.plan_id,
        us.status,
        COALESCE(us.ends_at, us.expires_at) AS effective_ends_at,
        sp.entitlements,
        sp.limits,
        sp.features,
        sp.applicable_root_keys,
        sp.applicable_category_ids,
        sp.can_use_pos
      FROM public.user_subscriptions us
      JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = v_user_id
        AND sp.is_addon = true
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
        v_raw := COALESCE(v_ent ->> 'max_listings', v_lim ->> 'max_listings');
        IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
          v_num := v_raw::integer;
          IF v_num < 0 OR v_num >= 9999 THEN
            v_max_listings_unlimited := true;
            v_max_listings := -1;
          ELSIF v_num > 0 THEN
            v_max_listings := GREATEST(v_max_listings, 0) + v_num;
          END IF;
        END IF;
      END IF;

      -- SUM max_real_estate_listings
      IF NOT v_max_real_estate_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_lim ->> 'max_real_estate_listings');
        IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
          v_num := v_raw::integer;
          IF v_num < 0 OR v_num >= 9999 THEN
            v_max_real_estate_unlimited := true;
            v_max_real_estate_listings := -1;
          ELSIF v_num > 0 THEN
            v_max_real_estate_listings := GREATEST(v_max_real_estate_listings, 0) + v_num;
          END IF;
        END IF;
      END IF;

      -- SUM max_marketplace_items
      IF NOT v_max_marketplace_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_marketplace_items', v_lim ->> 'max_marketplace_items');
        IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
          v_num := v_raw::integer;
          IF v_num < 0 OR v_num >= 9999 THEN
            v_max_marketplace_unlimited := true;
            v_max_marketplace_items := -1;
          ELSIF v_num > 0 THEN
            v_max_marketplace_items := GREATEST(v_max_marketplace_items, 0) + v_num;
          END IF;
        END IF;
      END IF;

      -- SUM max_staff (and auto-enable staffing if seats added)
      IF NOT v_max_staff_unlimited THEN
        v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_lim ->> 'max_staff_members');
        IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
          v_num := v_raw::integer;
          IF v_num < 0 OR v_num >= 9999 THEN
            v_max_staff_unlimited := true;
            v_max_staff := -1;
            v_staffing_enabled := true;
          ELSIF v_num > 0 THEN
            v_max_staff := GREATEST(v_max_staff, 0) + v_num;
            v_staffing_enabled := true;
          END IF;
        END IF;
      END IF;

      -- SUM monthly_bulletins
      IF NOT v_monthly_bulletins_unlimited THEN
        v_raw := COALESCE(v_ent #>> '{bulletins,limit}', v_lim ->> 'max_monthly_bulletins');
        IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
          v_num := v_raw::integer;
          IF v_num < 0 OR v_num >= 9999 THEN
            v_monthly_bulletins_unlimited := true;
            v_monthly_bulletins := -1;
          ELSIF v_num > 0 THEN
            v_monthly_bulletins := GREATEST(v_monthly_bulletins, 0) + v_num;
          END IF;
        END IF;
      END IF;

      -- SUM max_gallery_photos (only when explicitly declared in add-on JSON)
      IF NOT v_max_gallery_unlimited THEN
        v_raw := COALESCE(v_ent ->> 'max_gallery_photos', v_lim ->> 'max_gallery_photos');
        IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
          v_num := v_raw::integer;
          IF v_num < 0 OR v_num >= 9999 THEN
            v_max_gallery_unlimited := true;
            v_max_gallery_photos := -1;
          ELSIF v_num > 0 THEN
            v_max_gallery_photos := GREATEST(v_max_gallery_photos, 0) + v_num;
          END IF;
        END IF;
      END IF;

      -- OR-merge boolean flags
      v_pnd_dispatch := v_pnd_dispatch OR COALESCE((v_ent #>> '{pnd_dispatch,enabled}')::boolean, (v_feat ->> 'pick_n_drop_dispatch')::boolean, false);
      v_online_payment := v_online_payment OR COALESCE((v_ent #>> '{online_payment,enabled}')::boolean, (v_feat ->> 'online_payments')::boolean, false);
      v_print_order := v_print_order OR COALESCE((v_ent #>> '{print_order,enabled}')::boolean, (v_feat ->> 'print_online_orders')::boolean, false);
      v_real_estate_poly := v_real_estate_poly OR COALESCE((v_ent #>> '{real_estate_poly,enabled}')::boolean, (v_feat ->> 'real_estate_polygon')::boolean, false);
      v_staffing_enabled := v_staffing_enabled OR COALESCE((v_ent #>> '{staffing,enabled}')::boolean, (v_feat ->> 'staff_delegation')::boolean, false);
      v_bookings_enabled := v_bookings_enabled OR COALESCE((v_ent #>> '{bookings,enabled}')::boolean, (v_feat ->> 'table_bookings')::boolean, false);
      v_panorama_360 := v_panorama_360 OR COALESCE((v_ent #>> '{panorama_360,enabled}')::boolean, (v_feat ->> 'panorama_360')::boolean, false);
      v_featured_boost := v_featured_boost OR COALESCE((v_ent #>> '{featured_boost,enabled}')::boolean, (v_feat ->> 'featured_boost')::boolean, false);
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

  -- 7. Layer 3: Apply non-expired Superadmin custom_overrides on active subs
  IF v_user_id IS NOT NULL THEN
    FOR v_override_rec IN
      SELECT us.custom_overrides
      FROM public.user_subscriptions us
      WHERE us.user_id = v_user_id
        AND us.status IN ('active', 'trialing')
        AND (
          COALESCE(us.ends_at, us.expires_at) IS NULL
          OR COALESCE(us.ends_at, us.expires_at) > now()
        )
        AND us.custom_overrides IS NOT NULL
        AND us.custom_overrides <> '{}'::jsonb
        AND (
          p_listing_id IS NULL
          OR us.listing_id IS NULL
          OR us.listing_id = p_listing_id
        )
      ORDER BY us.updated_at ASC NULLS LAST, us.created_at ASC
    LOOP
      v_override := v_override_rec.custom_overrides;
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

      -- Numeric cap overrides (allow bumping or granting unlimited)
      v_raw := COALESCE(v_override ->> 'max_listings', v_override #>> '{limits,max_listings}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_num := v_raw::integer;
        IF v_num < 0 OR v_num >= 9999 THEN
          v_max_listings_unlimited := true;
          v_max_listings := -1;
        ELSIF NOT v_max_listings_unlimited THEN
          v_max_listings := GREATEST(v_max_listings, v_num);
        END IF;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_real_estate_listings', v_override #>> '{limits,max_real_estate_listings}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_num := v_raw::integer;
        IF v_num < 0 OR v_num >= 9999 THEN
          v_max_real_estate_unlimited := true;
          v_max_real_estate_listings := -1;
        ELSIF NOT v_max_real_estate_unlimited THEN
          v_max_real_estate_listings := GREATEST(v_max_real_estate_listings, v_num);
        END IF;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_marketplace_items', v_override #>> '{limits,max_marketplace_items}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_num := v_raw::integer;
        IF v_num < 0 OR v_num >= 9999 THEN
          v_max_marketplace_unlimited := true;
          v_max_marketplace_items := -1;
        ELSIF NOT v_max_marketplace_unlimited THEN
          v_max_marketplace_items := GREATEST(v_max_marketplace_items, v_num);
        END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{staffing,max_staff}', v_override #>> '{limits,max_staff_members}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_num := v_raw::integer;
        IF v_num < 0 OR v_num >= 9999 THEN
          v_max_staff_unlimited := true;
          v_max_staff := -1;
          v_staffing_enabled := true;
        ELSIF NOT v_max_staff_unlimited THEN
          v_max_staff := GREATEST(v_max_staff, v_num);
          IF v_num > 0 THEN v_staffing_enabled := true; END IF;
        END IF;
      END IF;

      v_raw := COALESCE(v_override #>> '{bulletins,limit}', v_override #>> '{limits,max_monthly_bulletins}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_num := v_raw::integer;
        IF v_num < 0 OR v_num >= 9999 THEN
          v_monthly_bulletins_unlimited := true;
          v_monthly_bulletins := -1;
        ELSIF NOT v_monthly_bulletins_unlimited THEN
          v_monthly_bulletins := GREATEST(v_monthly_bulletins, v_num);
        END IF;
      END IF;

      v_raw := COALESCE(v_override ->> 'max_gallery_photos', v_override #>> '{limits,max_gallery_photos}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_num := v_raw::integer;
        IF v_num < 0 OR v_num >= 9999 THEN
          v_max_gallery_unlimited := true;
          v_max_gallery_photos := -1;
        ELSIF NOT v_max_gallery_unlimited THEN
          v_max_gallery_photos := GREATEST(v_max_gallery_photos, v_num);
        END IF;
      END IF;

      -- Boolean overrides
      IF (v_override #>> '{pnd_dispatch,enabled}') IS NOT NULL OR (v_override #>> '{features,pick_n_drop_dispatch}') IS NOT NULL THEN
        v_pnd_dispatch := COALESCE((v_override #>> '{pnd_dispatch,enabled}')::boolean, (v_override #>> '{features,pick_n_drop_dispatch}')::boolean, v_pnd_dispatch);
      END IF;
      IF (v_override #>> '{online_payment,enabled}') IS NOT NULL OR (v_override #>> '{features,online_payments}') IS NOT NULL THEN
        v_online_payment := COALESCE((v_override #>> '{online_payment,enabled}')::boolean, (v_override #>> '{features,online_payments}')::boolean, v_online_payment);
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
      IF (v_override #>> '{bookings,enabled}') IS NOT NULL OR (v_override #>> '{features,table_bookings}') IS NOT NULL THEN
        v_bookings_enabled := COALESCE((v_override #>> '{bookings,enabled}')::boolean, (v_override #>> '{features,table_bookings}')::boolean, v_bookings_enabled);
      END IF;
      IF (v_override #>> '{pos_counter,enabled}') IS NOT NULL OR (v_override ->> 'can_use_pos') IS NOT NULL OR (v_override #>> '{features,pos_counter}') IS NOT NULL THEN
        v_pos_counter := COALESCE(
          (v_override #>> '{pos_counter,enabled}')::boolean,
          (v_override ->> 'can_use_pos')::boolean,
          (v_override #>> '{features,pos_counter}')::boolean,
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
    'max_listings', CASE WHEN v_max_listings_unlimited THEN -1 ELSE v_max_listings END,
    'max_real_estate_listings', CASE WHEN v_max_real_estate_unlimited THEN -1 ELSE v_max_real_estate_listings END,
    'max_marketplace_items', CASE WHEN v_max_marketplace_unlimited THEN -1 ELSE v_max_marketplace_items END,
    'max_gallery_photos', CASE WHEN v_max_gallery_unlimited THEN -1 ELSE v_max_gallery_photos END,
    'pnd_dispatch', jsonb_build_object('enabled', v_pnd_dispatch),
    'online_payment', jsonb_build_object('enabled', v_online_payment),
    'print_order', jsonb_build_object('enabled', v_print_order),
    'real_estate_poly', jsonb_build_object('enabled', v_real_estate_poly),
    'staffing', jsonb_build_object(
      'enabled', v_staffing_enabled,
      'max_staff', CASE WHEN v_max_staff_unlimited THEN -1 ELSE v_max_staff END
    ),
    'bulletins', jsonb_build_object(
      'limit', CASE WHEN v_monthly_bulletins_unlimited THEN -1 ELSE v_monthly_bulletins END
    ),
    'bookings', jsonb_build_object('enabled', v_bookings_enabled),
    'panorama_360', jsonb_build_object('enabled', v_panorama_360),
    'featured_boost', jsonb_build_object('enabled', v_featured_boost),
    'pos_counter', jsonb_build_object('enabled', v_pos_counter),
    'can_use_pos', v_pos_counter,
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
    'features', jsonb_build_object(
      'pick_n_drop_dispatch', v_pnd_dispatch,
      'online_payments', v_online_payment,
      'print_online_orders', v_print_order,
      'real_estate_polygon', v_real_estate_poly,
      'staff_delegation', v_staffing_enabled,
      'table_bookings', v_bookings_enabled,
      'panorama_360', v_panorama_360,
      'featured_boost', v_featured_boost,
      'pos_counter', v_pos_counter,
      'can_use_pos', v_pos_counter,
      'auto_verify_listings', v_auto_verify_listings,
      'auto_verify_bulletins', v_auto_verify_bulletins
    ),
    'limits', jsonb_build_object(
      'max_listings', CASE WHEN v_max_listings_unlimited THEN -1 ELSE v_max_listings END,
      'max_real_estate_listings', CASE WHEN v_max_real_estate_unlimited THEN -1 ELSE v_max_real_estate_listings END,
      'max_marketplace_items', CASE WHEN v_max_marketplace_unlimited THEN -1 ELSE v_max_marketplace_items END,
      'max_staff_members', CASE WHEN v_max_staff_unlimited THEN -1 ELSE v_max_staff END,
      'max_monthly_bulletins', CASE WHEN v_monthly_bulletins_unlimited THEN -1 ELSE v_monthly_bulletins END,
      'max_gallery_photos', CASE WHEN v_max_gallery_unlimited THEN -1 ELSE v_max_gallery_photos END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_effective_entitlements(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_effective_entitlements(uuid, uuid) TO anon, authenticated, service_role;

-- =============================================================================
-- D. NORMALIZED LISTING FEATURE CONFIG, LIFECYCLE STATES & GUARD TRIGGER
-- =============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS feature_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS is_primary_free_listing boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS official_asset_type text NULL,
  ADD COLUMN IF NOT EXISTS attached_hub_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

CREATE INDEX IF NOT EXISTS idx_listings_owner_primary_free
  ON public.listings (owner_id)
  WHERE is_primary_free_listing = true;

-- Widen public.listings lifecycle_status CHECK dynamically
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
      AND pg_get_constraintdef(c.oid) ILIKE '%lifecycle_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.listings
    ADD CONSTRAINT listings_lifecycle_status_check CHECK (
      lifecycle_status IN (
        'active',
        'paused',
        'draining',
        'archived_by_owner',
        'custody_admin',
        'plan_paused',
        'stale_paused'
      )
    );
END;
$$;

-- Widen public.staff_delegations status CHECK dynamically (preserving all v27a states + paused_plan_expired)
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
        'active',
        'declined',
        'suspended',
        'suspended_parent_closed',
        'revoked',
        'frozen_by_transfer',
        'inactive',
        'paused_plan_expired'
      )
    );
END;
$$;

-- Ensure enforce_and_audit_staff_delegation_v18a() cleanly permits internal lifecycle RPCs
-- (sync_owner_plan_downgrade, restore_owner_plan_assets, swap_primary_free_listing)
CREATE OR REPLACE FUNCTION public.enforce_and_audit_staff_delegation_v18a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_listing_id uuid := COALESCE(NEW.listing_id, OLD.listing_id);
  v_owner_id uuid;
  v_listing_title text;
  v_ent jsonb;
  v_staffing_enabled boolean := true;
  v_raw_limit text;
  v_max_staff integer := NULL;
  v_current_active_staff integer := 0;
  v_is_activating boolean := false;
  v_actor_id uuid := auth.uid();
  v_actor_role text := 'owner';
BEGIN
  -- Internal lifecycle RPCs have already validated effective caps and write consolidated audit rows
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT l.owner_id, l.title
      INTO v_owner_id, v_listing_title
    FROM public.listings l
    WHERE l.id = NEW.listing_id;

    IF v_owner_id IS NULL THEN
      RAISE EXCEPTION 'Cannot assign staff to a non-existent listing.'
        USING ERRCODE = 'P0002';
    END IF;

    -- Prevent self-delegation by the listing owner
    IF NEW.staff_id = v_owner_id THEN
      RAISE EXCEPTION 'The listing owner already has full access and cannot be added as delegated staff.'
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
      );

    IF v_is_activating AND NOT public.is_super_admin() THEN
      v_ent := public.get_effective_entitlements(v_owner_id, NEW.listing_id);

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
          v_max_staff := NULL; -- Negative or >=9999 sentinel means unlimited
        END IF;
      END IF;

      IF NOT v_staffing_enabled OR (v_max_staff IS NOT NULL AND v_max_staff = 0) THEN
        RAISE EXCEPTION 'Delegated staff seats are not enabled on your current subscription plan. Upgrade your plan or stack the +3 Staff Seats Add-On to add team members.'
          USING ERRCODE = 'P0001';
      END IF;

      IF v_max_staff IS NOT NULL THEN
        SELECT COUNT(DISTINCT sd.staff_id)::integer
          INTO v_current_active_staff
        FROM public.staff_delegations sd
        JOIN public.listings l ON l.id = sd.listing_id
        WHERE l.owner_id = v_owner_id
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
      actor_id,
      actor_role,
      workspace,
      action,
      target_table,
      target_id,
      details,
      metadata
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
        WHEN TG_OP = 'INSERT' THEN 'Granted delegated staff access on listing ' || COALESCE(v_listing_title, v_listing_id::text)
        WHEN TG_OP = 'DELETE' THEN 'Removed delegated staff access on listing ' || COALESCE(v_listing_id::text, '')
        ELSE 'Updated delegated staff permissions/status on listing ' || COALESCE(v_listing_title, v_listing_id::text)
      END,
      jsonb_build_object(
        'listing_id', v_listing_id::text,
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
$$;

-- Deterministic listing classification helpers
CREATE OR REPLACE FUNCTION public.is_real_estate_listing_row(
  p_listing_vertical text,
  p_root_key text,
  p_category text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT lower(COALESCE(p_listing_vertical, '')) = 'real_estate'
      OR lower(COALESCE(p_root_key, '')) = 'real_estate'
      OR lower(COALESCE(p_category, '')) = 'real_estate';
$$;

CREATE OR REPLACE FUNCTION public.is_permanent_business_listing_row(
  p_listing_vertical text,
  p_root_key text,
  p_category text,
  p_is_civic_record boolean,
  p_official_asset_type text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(p_is_civic_record, false) = false
     AND p_official_asset_type IS NULL
     AND NOT public.is_real_estate_listing_row(p_listing_vertical, p_root_key, p_category)
     AND lower(COALESCE(p_listing_vertical, 'general')) <> 'public_civic';
$$;

REVOKE ALL ON FUNCTION public.is_real_estate_listing_row(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_real_estate_listing_row(text, text, text) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_permanent_business_listing_row(text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_permanent_business_listing_row(text, text, text, boolean, text) TO anon, authenticated, service_role;

-- Owner quota & admin-column guard trigger on public.listings
CREATE OR REPLACE FUNCTION public.guard_listing_plan_and_admin_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := false;
  v_is_hub_mgr boolean := false;
  v_ent jsonb;
  v_raw text;
  v_cap integer := NULL;
  v_used integer := 0;
  v_is_re boolean := false;
  v_is_perm boolean := false;
  v_is_pay_per_active boolean := false;
  v_is_counted_new boolean := false;
  v_was_counted_old boolean := false;
BEGIN
  -- Trusted internal lifecycle RPCs, service_role, or migration scripts bypass owner guard
  IF current_setting('app.dd_internal_lifecycle_rpc', true) = '1' OR v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_admin := public.is_pnd_admin(v_uid);
  IF v_is_admin THEN
    RETURN NEW;
  END IF;

  v_is_hub_mgr := (COALESCE(NEW.hub_id, OLD.hub_id) IS NOT NULL AND public.is_hub_manager_for(COALESCE(NEW.hub_id, OLD.hub_id)));

  -- 1. Block non-admin direct tampering with admin-only columns & internal lifecycle flags
  IF TG_OP = 'INSERT' THEN
    IF NEW.paid_until IS NOT NULL
       OR COALESCE(NEW.is_featured, false) = true
       OR NEW.featured_order IS NOT NULL
       OR NEW.official_asset_type IS NOT NULL
       OR cardinality(COALESCE(NEW.attached_hub_ids, '{}'::uuid[])) > 0
       OR COALESCE(NEW.is_primary_free_listing, false) = true
       OR (NOT v_is_hub_mgr AND COALESCE(NEW.is_verified, false) = true)
    THEN
      RAISE EXCEPTION 'Only authorized administrators or internal lifecycle RPCs can set paid_until, featured status, verification, primary free slot, or official asset attributes.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.official_asset_type IS DISTINCT FROM OLD.official_asset_type
       OR NEW.attached_hub_ids IS DISTINCT FROM OLD.attached_hub_ids
       OR NEW.paid_until IS DISTINCT FROM OLD.paid_until
       OR NEW.is_featured IS DISTINCT FROM OLD.is_featured
       OR NEW.featured_order IS DISTINCT FROM OLD.featured_order
       OR NEW.is_primary_free_listing IS DISTINCT FROM OLD.is_primary_free_listing
       OR (NOT v_is_hub_mgr AND NEW.is_verified IS DISTINCT FROM OLD.is_verified)
    THEN
      RAISE EXCEPTION 'Only authorized administrators or internal lifecycle RPCs can modify paid_until, featured flags, verification, primary free slot, or official asset attributes.'
        USING ERRCODE = '42501';
    END IF;

    -- Block direct unpausing of custody_admin or plan_paused listings outside authorized RPCs
    IF NOT v_is_hub_mgr AND OLD.lifecycle_status = 'custody_admin' AND NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status THEN
      RAISE EXCEPTION 'Listings in admin custody cannot be modified by owners.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT v_is_hub_mgr
       AND OLD.lifecycle_status = 'plan_paused'
       AND NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
       AND NEW.lifecycle_status <> 'archived_by_owner'
    THEN
      RAISE EXCEPTION 'This listing is paused due to plan limits. Upgrade your plan, stack an Add-On, or use Free-Slot Swap to reactivate it.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Hub managers performing moderation updates are exempt from owner quota checks
  IF v_is_hub_mgr AND (NEW.owner_id IS DISTINCT FROM v_uid) THEN
    RETURN NEW;
  END IF;

  -- 2. Split Business vs. Real Estate Quota Guard (for non-official, non-Pay-Per active listings)
  v_is_pay_per_active := (NEW.paid_until IS NOT NULL AND NEW.paid_until > now());
  IF v_is_pay_per_active OR NEW.owner_id IS NULL OR NEW.official_asset_type IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_is_re := public.is_real_estate_listing_row(NEW.listing_vertical, NEW.root_key, NEW.category);
  v_is_perm := public.is_permanent_business_listing_row(
    NEW.listing_vertical,
    NEW.root_key,
    NEW.category,
    NEW.is_civic_record,
    NEW.official_asset_type
  );

  v_is_counted_new := (
    COALESCE(NEW.lifecycle_status, 'active') = 'active'
    AND COALESCE(NEW.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
  );

  IF TG_OP = 'UPDATE' THEN
    v_was_counted_old := (
      COALESCE(OLD.lifecycle_status, 'active') = 'active'
      AND COALESCE(OLD.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
      AND NOT (OLD.paid_until IS NOT NULL AND OLD.paid_until > now())
    );
  END IF;

  -- Only enforce cap when creating or transitioning into a counted active slot
  IF v_is_counted_new AND (TG_OP = 'INSERT' OR NOT v_was_counted_old) THEN
    v_ent := public.get_effective_entitlements(NEW.owner_id, NULL);

    IF v_is_re THEN
      v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_ent #>> '{limits,max_real_estate_listings}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_cap := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
      ELSE
        v_cap := 0;
      END IF;

      IF v_cap IS NOT NULL THEN
        SELECT COUNT(*)::integer
          INTO v_used
        FROM public.listings l
        WHERE l.owner_id = NEW.owner_id
          AND l.id IS DISTINCT FROM NEW.id
          AND l.official_asset_type IS NULL
          AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
          AND COALESCE(l.lifecycle_status, 'active') = 'active'
          AND COALESCE(l.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
          AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

        IF v_used >= v_cap THEN
          RAISE EXCEPTION 'Real Estate listings require an active Real Estate plan, Property Pack Add-On, or a Pay-Per pass (active slots: % / %).', v_used, v_cap
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    ELSIF v_is_perm THEN
      v_raw := COALESCE(v_ent ->> 'max_listings', v_ent #>> '{limits,max_listings}');
      IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
        v_cap := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
      END IF;

      IF v_cap IS NOT NULL THEN
        SELECT COUNT(*)::integer
          INTO v_used
        FROM public.listings l
        WHERE l.owner_id = NEW.owner_id
          AND l.id IS DISTINCT FROM NEW.id
          AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
          AND COALESCE(l.lifecycle_status, 'active') = 'active'
          AND COALESCE(l.status, 'draft') NOT IN ('draft', 'pending_payment', 'archived', 'rejected')
          AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

        IF v_used >= v_cap THEN
          RAISE EXCEPTION 'Permanent business storefront limit reached (% / %). Upgrade your plan or stack the +1 Extra Business Storefront Add-On.', v_used, v_cap
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_listing_plan_and_admin_fields ON public.listings;
CREATE TRIGGER trg_guard_listing_plan_and_admin_fields
  BEFORE INSERT OR UPDATE ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_listing_plan_and_admin_fields();

-- =============================================================================
-- E. PAY-PER PARITY, RE-EDIT CREDIT & QUOTA-EXEMPT WORKSPACE SUMMARY
-- =============================================================================

ALTER TABLE public.pay_per_orders
  ADD COLUMN IF NOT EXISTS reedit_credit_available boolean NOT NULL DEFAULT false;

-- Widen pay_per_orders.target_table CHECK constraint and backfill legacy 'marketplace_items' rows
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
      AND t.relname = 'pay_per_orders'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%target_table%'
  LOOP
    EXECUTE format('ALTER TABLE public.pay_per_orders DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.pay_per_orders
    ADD CONSTRAINT pay_per_orders_target_table_check CHECK (
      target_table IN ('marketplace_products', 'marketplace_items', 'bulletins', 'listings')
    );
END;
$$;

UPDATE public.pay_per_orders
SET target_table = 'marketplace_products'
WHERE target_table = 'marketplace_items';

-- Normalize marketplace_items -> marketplace_products & support reedit_credit_available in submit_pay_per_order
-- Exact v17c parameter signature preserved to avoid 42P13 and match PayPerCheckoutModal.tsx
CREATE OR REPLACE FUNCTION public.submit_pay_per_order(
  p_module_key text,
  p_target_table text,
  p_target_id uuid,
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
  v_method text := lower(trim(COALESCE(p_payment_method, 'upi')));
  v_clean_utr text := NULLIF(upper(regexp_replace(trim(COALESCE(p_upi_utr_ref, '')), '\s+', '', 'g')), '');
  v_target_table text := lower(trim(COALESCE(p_target_table, '')));
  v_policy_scope text;
  v_policy record;
  v_quote jsonb;
  v_amount_inr numeric(10,2);
  v_resolved_days integer;
  v_owner_ok boolean := false;
  v_order_id uuid;
  v_reedit_order public.pay_per_orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to submit a pay-per order.'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_id IS NULL THEN
    RAISE EXCEPTION 'Target item ID is required.'
      USING ERRCODE = '22023';
  END IF;

  -- Canonicalize legacy alias marketplace_items -> marketplace_products
  IF v_target_table = 'marketplace_items' THEN
    v_target_table := 'marketplace_products';
  END IF;

  IF v_target_table NOT IN ('marketplace_products', 'bulletins', 'listings') THEN
    RAISE EXCEPTION 'Unsupported target_table: %', p_target_table
      USING ERRCODE = '22023';
  END IF;

  IF v_method NOT IN ('upi', 'manual') THEN
    RAISE EXCEPTION 'Payment method must be upi or manual.'
      USING ERRCODE = '22023';
  END IF;

  -- 1. Verify target ownership (or admin/super_admin privilege)
  IF public.is_pnd_admin(v_uid) THEN
    v_owner_ok := true;
  ELSIF v_target_table = 'marketplace_products' THEN
    IF to_regclass('public.marketplace_products') IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.marketplace_products mp
        WHERE mp.id = p_target_id
          AND (
            mp.owner_id = v_uid
            OR EXISTS (
              SELECT 1
              FROM public.listings l
              WHERE l.id = mp.listing_id
                AND l.owner_id = v_uid
            )
            OR public.is_pnd_admin(v_uid)
          )
      ) INTO v_owner_ok;
    END IF;
  ELSIF v_target_table = 'bulletins' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.bulletins b
      WHERE b.id = p_target_id
        AND (b.author_id = v_uid OR public.is_pnd_admin(v_uid))
    ) INTO v_owner_ok;
  ELSIF v_target_table = 'listings' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.listings l
      WHERE l.id = p_target_id
        AND (l.owner_id = v_uid OR public.is_pnd_admin(v_uid))
    ) INTO v_owner_ok;
  END IF;

  IF NOT v_owner_ok THEN
    RAISE EXCEPTION 'Target record not found or you do not have permission to monetize it.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. If owner has an unused rejection re-edit credit on this listing, consume it without charging twice!
  IF v_target_table = 'listings' THEN
    SELECT *
      INTO v_reedit_order
    FROM public.pay_per_orders ppo
    WHERE ppo.target_table = 'listings'
      AND ppo.target_id = p_target_id
      AND ppo.user_id = v_uid
      AND ppo.status = 'paid'
      AND ppo.reedit_credit_available = true
    ORDER BY ppo.created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      UPDATE public.pay_per_orders
      SET reedit_credit_available = false, updated_at = now()
      WHERE id = v_reedit_order.id;

      PERFORM set_config('app.dd_internal_lifecycle_rpc', '1', true);
      UPDATE public.listings
      SET
        status = 'pending',
        paid_until = GREATEST(COALESCE(paid_until, now()), now()) + (COALESCE(v_reedit_order.duration_days, 30) || ' days')::interval,
        updated_at = now()
      WHERE id = p_target_id;

      RETURN jsonb_build_object(
        'ok', true,
        'order_id', v_reedit_order.id,
        'status', 'paid',
        'reedit_credit_consumed', true,
        'amount_inr', 0,
        'duration_days', v_reedit_order.duration_days,
        'target_table', v_target_table,
        'quote_breakdown', v_reedit_order.quote_breakdown
      );
    END IF;
  END IF;

  -- 3. Verify payment method against `payment_feature_policies`
  v_policy_scope := CASE
    WHEN p_module_key = 'marketplace_item' THEN 'marketplace'
    WHEN p_module_key = 'bulletin_post' THEN 'bulletin'
    ELSE 'real_estate'
  END;

  IF to_regclass('public.payment_feature_policies') IS NOT NULL THEN
    SELECT upi_enabled, manual_enabled
      INTO v_policy
    FROM public.payment_feature_policies
    WHERE scope_key = v_policy_scope
    LIMIT 1;

    IF FOUND THEN
      IF v_method = 'upi' AND v_policy.upi_enabled IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Online UPI is currently disabled for this category. Please select Manual Payment.'
          USING ERRCODE = 'P0001';
      END IF;
      IF v_method = 'manual' AND v_policy.manual_enabled IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Manual payment is currently disabled for this category. Please pay via UPI.'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  -- 4. Validate UTR format when payment_method = 'upi'
  IF v_method = 'upi' THEN
    IF v_clean_utr IS NULL OR length(v_clean_utr) < 8 OR length(v_clean_utr) > 32 OR v_clean_utr !~ '^[A-Z0-9_-]+$' THEN
      RAISE EXCEPTION 'Please enter a valid 8–32 character alphanumeric UPI UTR / Reference number.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 5. Recompute authoritative server-side quote via `calculate_pay_per_quote` (exact 6-parameter signature)
  v_quote := public.calculate_pay_per_quote(
    p_module_key,
    p_duration_days,
    p_property_price_inr,
    p_area_value,
    p_area_unit,
    p_addon_ids
  );

  IF COALESCE((v_quote->>'is_enabled')::boolean, false) = false THEN
    RAISE EXCEPTION 'Pay-Per publishing is currently disabled for %.', COALESCE(v_quote->>'module_label', p_module_key)
      USING ERRCODE = 'P0001';
  END IF;

  v_amount_inr := GREATEST(0, COALESCE((v_quote->>'total_inr')::numeric, 0));
  v_resolved_days := GREATEST(1, COALESCE((v_quote->>'duration_days')::integer, p_duration_days));

  -- 6. Insert order into exact live `public.pay_per_orders` columns (catching 23505 duplicate UTR replay cleanly)
  BEGIN
    INSERT INTO public.pay_per_orders (
      user_id,
      module_key,
      target_table,
      target_id,
      duration_days,
      quote_breakdown,
      amount_inr,
      payment_method,
      upi_utr_ref,
      status,
      reedit_credit_available
    )
    VALUES (
      v_uid,
      p_module_key,
      v_target_table,
      p_target_id,
      v_resolved_days,
      v_quote,
      v_amount_inr,
      v_method,
      v_clean_utr,
      'pending_verification',
      false
    )
    RETURNING id INTO v_order_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'This UPI UTR reference (%) has already been submitted on another active or pending payment.', v_clean_utr
        USING ERRCODE = '23505';
  END;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      actor_id,
      actor_role,
      workspace,
      action,
      target_table,
      target_id,
      details,
      metadata,
      created_at
    )
    VALUES (
      v_uid,
      'user',
      'monetization',
      'submit_pay_per_order',
      'pay_per_orders',
      v_order_id::text,
      'Submitted Pay-Per order for ' || p_module_key,
      jsonb_build_object(
        'module_key', p_module_key,
        'target_table', v_target_table,
        'target_id', p_target_id::text,
        'duration_days', v_resolved_days,
        'amount_inr', v_amount_inr,
        'payment_method', v_method,
        'upi_utr_ref', v_clean_utr
      ),
      now()
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'status', 'pending_verification',
    'amount_inr', v_amount_inr,
    'duration_days', v_resolved_days,
    'target_table', v_target_table,
    'quote_breakdown', v_quote
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_pay_per_order(text, text, uuid, integer, text, text, numeric, numeric, text, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_pay_per_order(text, text, uuid, integer, text, text, numeric, numeric, text, text[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.submit_pay_per_order(text, text, uuid, integer, text, text, numeric, numeric, text, text[]) TO authenticated, service_role;

-- Update review_pay_per_order (preserving v21b hub-manager scope + marketplace_products normalization)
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

  IF v_decision = 'approve' THEN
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
  ELSE
    UPDATE public.pay_per_orders
    SET
      target_table = v_norm_table,
      status = 'rejected',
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
      CASE WHEN v_decision = 'approve' THEN 'Pay-Per Order Verified & Published' ELSE 'Pay-Per Payment Rejected' END,
      CASE WHEN v_decision = 'approve'
        THEN format('Your %s payment (Rs %s) was verified and is now live.', replace(v_order.module_key, '_', ' '), v_order.amount_inr)
        ELSE format('Your %s payment could not be verified: %s', replace(v_order.module_key, '_', ' '), COALESCE(v_clean_notes, 'Please check UTR and try again.'))
      END,
      'payment',
      CASE WHEN v_norm_table = 'bulletins' THEN '/workspace?hat=advertiser' ELSE '/workspace?hat=owner' END,
      jsonb_build_object('order_id', p_order_id, 'decision', v_decision, 'target_table', v_norm_table, 'target_id', v_order.target_id)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'status', CASE WHEN v_decision = 'approve' THEN 'paid' ELSE 'rejected' END,
    'target_table', v_norm_table,
    'paid_until', v_paid_until
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_pay_per_order(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_pay_per_order(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.review_pay_per_order(uuid, text, text) TO authenticated, service_role;

-- Trigger: Grant Pay-Per Re-Edit Credit when a paid Real Estate listing is rejected / needs changes,
-- and automatically honor/consume it on free re-submission without charging twice.
CREATE OR REPLACE FUNCTION public.handle_pay_per_reedit_credit_on_listing_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id uuid;
  v_duration integer;
BEGIN
  IF NOT public.is_real_estate_listing_row(NEW.listing_vertical, NEW.root_key, NEW.category) THEN
    RETURN NEW;
  END IF;

  -- Case 1: Listing rejected / changes_requested -> preserve paid credit for free re-edit/resubmit
  IF NEW.status IN ('rejected', 'changes_requested')
     AND COALESCE(OLD.status, '') NOT IN ('rejected', 'changes_requested')
  THEN
    UPDATE public.pay_per_orders ppo
    SET reedit_credit_available = true, updated_at = now()
    WHERE ppo.id = (
      SELECT id
      FROM public.pay_per_orders
      WHERE target_table = 'listings'
        AND target_id = NEW.id
        AND status = 'paid'
      ORDER BY created_at DESC
      LIMIT 1
    )
    RETURNING ppo.id INTO v_order_id;

    IF v_order_id IS NOT NULL AND NEW.owner_id IS NOT NULL THEN
      PERFORM public.emit_notification(
        NEW.owner_id,
        'Real Estate Pay-Per Credit Preserved',
        format(
          'Your property "%s" needs updates before publishing. Your Pay-Per credit has been preserved — edit and resubmit for free without paying twice.',
          COALESCE(NEW.title, 'Property Listing')
        ),
        'payment',
        '/workspace?hat=owner',
        jsonb_build_object('listing_id', NEW.id, 'pay_per_order_id', v_order_id, 'reedit_credit_available', true)
      );
    END IF;
  END IF;

  -- Case 2: Owner resubmits rejected/changes_requested listing -> consume re-edit credit cleanly
  IF COALESCE(OLD.status, '') IN ('rejected', 'changes_requested')
     AND NEW.status IN ('pending', 'pending_verification')
  THEN
    UPDATE public.pay_per_orders ppo
    SET reedit_credit_available = false, updated_at = now()
    WHERE ppo.id = (
      SELECT id
      FROM public.pay_per_orders
      WHERE target_table = 'listings'
        AND target_id = NEW.id
        AND status = 'paid'
        AND reedit_credit_available = true
      ORDER BY created_at DESC
      LIMIT 1
    )
    RETURNING ppo.id, ppo.duration_days INTO v_order_id, v_duration;

    IF v_order_id IS NOT NULL THEN
      PERFORM set_config('app.dd_internal_lifecycle_rpc', '1', true);
      UPDATE public.listings
      SET paid_until = GREATEST(COALESCE(paid_until, now()), now()) + (COALESCE(v_duration, 30) || ' days')::interval
      WHERE id = NEW.id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_handle_pay_per_reedit_credit_on_listing_status ON public.listings;
CREATE TRIGGER trg_handle_pay_per_reedit_credit_on_listing_status
  AFTER UPDATE OF status ON public.listings
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_pay_per_reedit_credit_on_listing_status();

-- Upgraded get_owner_workspace_summary:
--   - Splits Permanent Business vs Real Estate quotas
--   - Excludes active Pay-Per items (paid_until > now()) from subscription quota counts
--   - Separates Base Plan (active_subscription) from Stackable Add-Ons (active_addons)
CREATE OR REPLACE FUNCTION public.get_owner_workspace_summary(
  p_target_owner_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_owner_id uuid := COALESCE(p_target_owner_id, auth.uid());
  v_is_admin boolean := false;
  v_is_staff_caller boolean := false;
  v_owner_profile record;
  v_ent jsonb;
  v_active_sub record;
  v_default_free record;
  v_subscription_summary jsonb;
  v_active_addons jsonb := '[]'::jsonb;
  v_targeted_plans jsonb := '[]'::jsonb;
  v_trial_plans jsonb := '[]'::jsonb;
  v_expiring_items jsonb := '[]'::jsonb;
  v_staff_assignments jsonb := '[]'::jsonb;

  v_used_listings integer := 0;
  v_paused_listings integer := 0;
  v_used_real_estate integer := 0;
  v_paused_real_estate integer := 0;
  v_used_marketplace integer := 0;
  v_used_staff integer := 0;
  v_paused_staff integer := 0;
  v_used_bulletins_month integer := 0;
  v_used_bulletins_active integer := 0;

  v_limit_listings integer := NULL;
  v_limit_real_estate integer := 0;
  v_limit_marketplace integer := NULL;
  v_limit_staff integer := NULL;
  v_staffing_enabled boolean := false;
  v_limit_bulletins_month integer := NULL;
  v_limit_bulletins_active integer := NULL;
  v_raw text;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to load workspace summary.'
      USING ERRCODE = '42501';
  END IF;

  v_is_admin := public.is_pnd_admin(v_caller_id);

  IF v_caller_id <> v_owner_id AND NOT v_is_admin THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.staff_delegations sd
      JOIN public.listings l ON l.id = sd.listing_id
      WHERE l.owner_id = v_owner_id
        AND sd.staff_id = v_caller_id
        AND COALESCE(sd.status, 'active') = 'active'
        AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    ) INTO v_is_staff_caller;

    IF NOT v_is_staff_caller THEN
      RAISE EXCEPTION 'You do not have active owner or delegated staff access for this business.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT
    p.id,
    COALESCE(p.full_name, p.username, 'Business Owner') AS full_name,
    p.username,
    COALESCE(p.role, 'owner') AS role,
    p.trial_used_at
  INTO v_owner_profile
  FROM public.profiles p
  WHERE p.id = v_owner_id;

  v_ent := public.get_effective_entitlements(v_owner_id, NULL);

  -- Parse numeric quota limits (NULL means unlimited)
  v_raw := COALESCE(v_ent #>> '{limits,max_listings}', v_ent ->> 'max_listings');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_limit_listings := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  v_raw := COALESCE(v_ent #>> '{limits,max_real_estate_listings}', v_ent ->> 'max_real_estate_listings');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_limit_real_estate := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  ELSE
    v_limit_real_estate := 0;
  END IF;

  v_raw := COALESCE(v_ent #>> '{limits,max_marketplace_items}', v_ent ->> 'max_marketplace_items');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_limit_marketplace := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  v_staffing_enabled := COALESCE(
    (v_ent #>> '{staffing,enabled}')::boolean,
    (v_ent #>> '{features,staff_delegation}')::boolean,
    false
  );
  v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{limits,max_staff_members}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_limit_staff := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  v_raw := COALESCE(v_ent #>> '{bulletins,limit}', v_ent #>> '{limits,max_monthly_bulletins}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_limit_bulletins_month := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END;
  END IF;

  v_raw := COALESCE(v_ent #>> '{bulletin,max_active}', v_ent #>> '{limits,max_active_bulletins}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_limit_bulletins_active := CASE WHEN v_raw::integer < 0 THEN NULL ELSE v_raw::integer END;
  END IF;

  -- Live Quota Usage Counts (EXCLUDING active Pay-Per items where paid_until > now())
  SELECT
    COUNT(*) FILTER (
      WHERE COALESCE(l.lifecycle_status, 'active') = 'active'
        AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now())
    )::integer,
    COUNT(*) FILTER (WHERE COALESCE(l.lifecycle_status, 'active') = 'plan_paused')::integer
  INTO v_used_listings, v_paused_listings
  FROM public.listings l
  WHERE l.owner_id = v_owner_id
    AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
    AND COALESCE(l.lifecycle_status, 'active') NOT IN ('archived_by_owner')
    AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment');

  SELECT
    COUNT(*) FILTER (
      WHERE COALESCE(l.lifecycle_status, 'active') = 'active'
        AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now())
    )::integer,
    COUNT(*) FILTER (WHERE COALESCE(l.lifecycle_status, 'active') = 'plan_paused')::integer
  INTO v_used_real_estate, v_paused_real_estate
  FROM public.listings l
  WHERE l.owner_id = v_owner_id
    AND l.official_asset_type IS NULL
    AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
    AND COALESCE(l.lifecycle_status, 'active') NOT IN ('archived_by_owner')
    AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment');

  -- Exclude active Pay-Per marketplace items from subscription quota count
  SELECT COUNT(*)::integer
    INTO v_used_marketplace
  FROM public.marketplace_products mp
  WHERE mp.owner_id = v_owner_id
    AND COALESCE(mp.is_active, true) = true
    AND NOT (mp.paid_until IS NOT NULL AND mp.paid_until > now());

  SELECT
    COUNT(DISTINCT sd.staff_id) FILTER (WHERE COALESCE(sd.status, 'active') = 'active')::integer,
    COUNT(DISTINCT sd.staff_id) FILTER (WHERE sd.status = 'paused_plan_expired')::integer
  INTO v_used_staff, v_paused_staff
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE l.owner_id = v_owner_id;

  -- Exclude active Pay-Per bulletins from subscription quota count
  SELECT
    COUNT(*) FILTER (
      WHERE b.created_at >= date_trunc('month', now())
        AND NOT (b.paid_until IS NOT NULL AND b.paid_until > now())
    )::integer,
    COUNT(*) FILTER (
      WHERE b.status = 'published'
        AND (b.expires_at IS NULL OR b.expires_at > now())
        AND NOT (b.paid_until IS NOT NULL AND b.paid_until > now())
    )::integer
  INTO v_used_bulletins_month, v_used_bulletins_active
  FROM public.bulletins b
  WHERE b.author_id = v_owner_id
    AND b.status <> 'removed_by_admin';

  -- Resolve Active or Trialing BASE Plan (is_addon = false) or Default Free Tier fallback
  SELECT
    us.id AS subscription_id,
    us.plan_id,
    us.status,
    us.starts_at,
    COALESCE(us.ends_at, us.expires_at) AS ends_at,
    COALESCE(sp.title, sp.name, 'Active Plan') AS plan_name,
    sp.slug AS plan_slug,
    COALESCE(sp.info, sp.tagline, '') AS plan_info,
    COALESCE(sp.is_default_free, false) AS is_default_free,
    COALESCE(sp.trial_days, 0) AS trial_days,
    GREATEST(
      0,
      CEIL(EXTRACT(EPOCH FROM (COALESCE(us.ends_at, us.expires_at) - now())) / 86400.0)
    )::integer AS days_remaining
  INTO v_active_sub
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_owner_id
    AND COALESCE(sp.is_addon, false) = false
    AND us.status IN ('active', 'trialing')
    AND (
      COALESCE(us.ends_at, us.expires_at) IS NULL
      OR COALESCE(us.ends_at, us.expires_at) > now()
    )
  ORDER BY
    CASE WHEN us.status = 'active' THEN 0 ELSE 1 END,
    COALESCE(us.ends_at, us.expires_at) DESC NULLS FIRST
  LIMIT 1;

  IF FOUND THEN
    v_subscription_summary := jsonb_build_object(
      'subscription_id', v_active_sub.subscription_id,
      'plan_id', v_active_sub.plan_id,
      'plan_slug', v_active_sub.plan_slug,
      'plan_name', v_active_sub.plan_name,
      'plan_info', v_active_sub.plan_info,
      'status', v_active_sub.status,
      'is_trial', (v_active_sub.status = 'trialing'),
      'is_default_free', v_active_sub.is_default_free,
      'starts_at', v_active_sub.starts_at,
      'ends_at', v_active_sub.ends_at,
      'days_remaining', v_active_sub.days_remaining
    );
  ELSE
    SELECT
      sp.id AS plan_id,
      sp.slug AS plan_slug,
      COALESCE(sp.title, sp.name, 'Default Free Tier') AS plan_name,
      COALESCE(sp.info, sp.tagline, 'Baseline community tier') AS plan_info
    INTO v_default_free
    FROM public.subscription_plans sp
    WHERE sp.is_default_free = true
    LIMIT 1;

    v_subscription_summary := jsonb_build_object(
      'subscription_id', NULL,
      'plan_id', v_default_free.plan_id,
      'plan_slug', COALESCE(v_default_free.plan_slug, 'default-free-tier'),
      'plan_name', COALESCE(v_default_free.plan_name, 'Default Free Tier'),
      'plan_info', COALESCE(v_default_free.plan_info, 'Baseline community tier'),
      'status', 'default_free',
      'is_trial', false,
      'is_default_free', true,
      'starts_at', NULL,
      'ends_at', NULL,
      'days_remaining', NULL
    );
  END IF;

  -- Active Stacked Add-Ons (is_addon = true)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'subscription_id', us.id,
        'plan_id', sp.id,
        'plan_slug', sp.slug,
        'plan_name', COALESCE(sp.title, sp.name, 'Add-On'),
        'status', us.status,
        'starts_at', us.starts_at,
        'ends_at', COALESCE(us.ends_at, us.expires_at),
        'days_remaining', GREATEST(
          0,
          CEIL(EXTRACT(EPOCH FROM (COALESCE(us.ends_at, us.expires_at) - now())) / 86400.0)
        )::integer
      )
      ORDER BY COALESCE(us.ends_at, us.expires_at) ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_active_addons
  FROM public.user_subscriptions us
  JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = v_owner_id
    AND sp.is_addon = true
    AND us.status IN ('active', 'trialing')
    AND (
      COALESCE(us.ends_at, us.expires_at) IS NULL
      OR COALESCE(us.ends_at, us.expires_at) > now()
    );

  -- Targeted VIP Plans & Trial-Eligible Plans (Owner / Admin view only)
  IF NOT v_is_staff_caller THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', sp.id,
          'slug', sp.slug,
          'title', COALESCE(sp.title, sp.name),
          'info', COALESCE(sp.info, sp.tagline, ''),
          'is_addon', COALESCE(sp.is_addon, false),
          'trial_days', COALESCE(sp.trial_days, 0),
          'price_inr', COALESCE(sp.price_inr, 0),
          'duration_days', COALESCE(sp.duration_days, 30),
          'target_scope', sp.target_scope
        )
        ORDER BY sp.sort_order ASC, sp.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_targeted_plans
    FROM public.subscription_plans sp
    WHERE sp.is_active = true
      AND COALESCE(sp.is_archived, false) = false
      AND sp.target_scope = 'selected_users'
      AND v_owner_id = ANY(COALESCE(sp.target_user_ids, '{}'::uuid[]));

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', sp.id,
          'slug', sp.slug,
          'title', COALESCE(sp.title, sp.name),
          'info', COALESCE(sp.info, sp.tagline, ''),
          'is_addon', COALESCE(sp.is_addon, false),
          'trial_days', sp.trial_days,
          'price_inr', COALESCE(sp.price_inr, 0),
          'duration_days', COALESCE(sp.duration_days, 30),
          'target_scope', sp.target_scope
        )
        ORDER BY sp.sort_order ASC, sp.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_trial_plans
    FROM public.subscription_plans sp
    WHERE sp.is_active = true
      AND COALESCE(sp.is_archived, false) = false
      AND COALESCE(sp.is_default_free, false) = false
      AND COALESCE(sp.trial_days, 0) > 0
      AND (
        sp.target_scope = 'public'
        OR (
          sp.target_scope = 'selected_users'
          AND v_owner_id = ANY(COALESCE(sp.target_user_ids, '{}'::uuid[]))
        )
      );
  END IF;

  -- Expiring / Expired Pay-Per Items (`paid_until <= now() + 7 days`)
  WITH raw_expiring AS (
    SELECT
      mp.id,
      mp.title,
      'marketplace_products'::text AS target_table,
      'marketplace_item'::text AS module_key,
      mp.paid_until,
      COALESCE(mp.price, 0)::numeric AS price_inr,
      'shop_catalogue'::text AS listing_vertical
    FROM public.marketplace_products mp
    WHERE mp.owner_id = v_owner_id
      AND mp.paid_until IS NOT NULL
      AND mp.paid_until <= (now() + interval '7 days')

    UNION ALL

    SELECT
      b.id,
      b.title,
      'bulletins'::text AS target_table,
      'bulletin_post'::text AS module_key,
      b.paid_until,
      0::numeric AS price_inr,
      'bulletin'::text AS listing_vertical
    FROM public.bulletins b
    WHERE b.author_id = v_owner_id
      AND b.paid_until IS NOT NULL
      AND b.paid_until <= (now() + interval '7 days')
      AND b.status <> 'removed_by_admin'

    UNION ALL

    SELECT
      l.id,
      l.title,
      'listings'::text AS target_table,
      CASE
        WHEN COALESCE(l.subcategory, '') ILIKE '%rent%' OR COALESCE(l.subcategory, '') ILIKE '%lease%' OR COALESCE(l.subcategory, '') ILIKE '%pg%'
          THEN 'real_estate_rent'::text
        ELSE 'real_estate_sale'::text
      END AS module_key,
      l.paid_until,
      0::numeric AS price_inr,
      COALESCE(l.listing_vertical, 'real_estate')::text AS listing_vertical
    FROM public.listings l
    WHERE l.owner_id = v_owner_id
      AND l.paid_until IS NOT NULL
      AND l.paid_until <= (now() + interval '7 days')
      AND COALESCE(l.lifecycle_status, 'active') <> 'archived_by_owner'
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'title', r.title,
        'target_table', r.target_table,
        'module_key', r.module_key,
        'paid_until', r.paid_until,
        'is_expired', (r.paid_until <= now()),
        'days_left', CEIL(EXTRACT(EPOCH FROM (r.paid_until - now())) / 86400.0)::integer,
        'price_inr', r.price_inr,
        'listing_vertical', r.listing_vertical
      )
      ORDER BY r.paid_until ASC
    ),
    '[]'::jsonb
  )
  INTO v_expiring_items
  FROM raw_expiring r;

  -- Active staff delegations
  SELECT COALESCE(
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
  )
  INTO v_staff_assignments
  FROM public.staff_delegations sd
  JOIN public.listings l ON l.id = sd.listing_id
  WHERE l.owner_id = v_owner_id
    AND COALESCE(sd.status, 'active') = 'active'
    AND (NOT v_is_staff_caller OR sd.staff_id = v_caller_id);

  RETURN jsonb_build_object(
    'owner_id', v_owner_id,
    'caller_id', v_caller_id,
    'is_staff_caller', v_is_staff_caller,
    'owner_profile', jsonb_build_object(
      'id', v_owner_profile.id,
      'full_name', COALESCE(v_owner_profile.full_name, 'Business Owner'),
      'username', v_owner_profile.username,
      'role', COALESCE(v_owner_profile.role, 'owner'),
      'trial_used_at', CASE WHEN v_is_staff_caller THEN NULL ELSE v_owner_profile.trial_used_at END,
      'is_trial_eligible', CASE WHEN v_is_staff_caller THEN false ELSE (v_owner_profile.trial_used_at IS NULL) END
    ),
    'effective_entitlements', v_ent,
    'active_subscription', v_subscription_summary,
    'active_addons', v_active_addons,
    'quota_usage', jsonb_build_object(
      'listings', jsonb_build_object(
        'used', v_used_listings,
        'limit', v_limit_listings,
        'plan_paused', v_paused_listings
      ),
      'real_estate_listings', jsonb_build_object(
        'used', v_used_real_estate,
        'limit', v_limit_real_estate,
        'plan_paused', v_paused_real_estate
      ),
      'marketplace_items', jsonb_build_object(
        'used', v_used_marketplace,
        'limit', v_limit_marketplace
      ),
      'active_staff', jsonb_build_object(
        'used', v_used_staff,
        'limit', v_limit_staff,
        'enabled', v_staffing_enabled,
        'paused_plan_expired', v_paused_staff
      ),
      'bulletins_this_month', jsonb_build_object(
        'used', v_used_bulletins_month,
        'limit', v_limit_bulletins_month,
        'active_used', v_used_bulletins_active,
        'active_limit', v_limit_bulletins_active
      )
    ),
    'targeted_vip_plans', v_targeted_plans,
    'trial_eligible_plans', v_trial_plans,
    'expiring_pay_per_items', v_expiring_items,
    'staff_assignments', v_staff_assignments
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_workspace_summary(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_owner_workspace_summary(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_owner_workspace_summary(uuid) TO authenticated, service_role;

-- =============================================================================
-- F. NON-DESTRUCTIVE DOWNGRADE, AUTO-RESTORE & FREE-SLOT SWAP RPCs
-- =============================================================================

-- F1. sync_owner_plan_downgrade(p_owner_id uuid)
--     Non-destructively shifts excess storefronts, subscription-backed Real Estate
--     listings, and excess staff delegations to plan_paused / paused_plan_expired.
--     Never deletes rows or wipes feature_config; leaves active Pay-Per items &
--     active Add-Ons untouched.
CREATE OR REPLACE FUNCTION public.sync_owner_plan_downgrade(
  p_owner_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_ent jsonb;
  v_raw text;
  v_max_listings integer := NULL;
  v_max_re integer := 0;
  v_max_staff integer := NULL;
  v_staffing_enabled boolean := false;

  v_primary_id uuid := NULL;
  v_paused_business_ids uuid[] := '{}'::uuid[];
  v_paused_re_ids uuid[] := '{}'::uuid[];
  v_paused_staff_ids uuid[] := '{}'::uuid[];
  v_keep_staff_ids uuid[] := '{}'::uuid[];
BEGIN
  IF p_owner_id IS NULL THEN
    RAISE EXCEPTION 'p_owner_id is required.' USING ERRCODE = '22023';
  END IF;

  IF v_caller_id IS NOT NULL AND v_caller_id <> p_owner_id AND NOT public.is_pnd_admin(v_caller_id) THEN
    RAISE EXCEPTION 'Not authorized to synchronize plan downgrade for this owner.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.dd_internal_lifecycle_rpc', '1', true);

  v_ent := public.get_effective_entitlements(p_owner_id, NULL);

  v_raw := COALESCE(v_ent ->> 'max_listings', v_ent #>> '{limits,max_listings}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max_listings := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_ent #>> '{limits,max_real_estate_listings}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max_re := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  ELSE
    v_max_re := 0;
  END IF;

  v_staffing_enabled := COALESCE(
    (v_ent #>> '{staffing,enabled}')::boolean,
    (v_ent #>> '{features,staff_delegation}')::boolean,
    false
  );
  v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{limits,max_staff_members}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max_staff := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  -- 1. Permanent business storefronts (exclude active Pay-Per & official assets)
  IF v_max_listings IS NOT NULL THEN
    -- Ensure 1 primary permanent business is designated if at least 1 active slot exists
    IF v_max_listings >= 1 THEN
      SELECT l.id
        INTO v_primary_id
      FROM public.listings l
      WHERE l.owner_id = p_owner_id
        AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
        AND COALESCE(l.lifecycle_status, 'active') = 'active'
        AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment')
        AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now())
      ORDER BY l.is_primary_free_listing DESC, l.created_at ASC, l.id ASC
      LIMIT 1;

      IF v_primary_id IS NOT NULL THEN
        UPDATE public.listings
        SET is_primary_free_listing = (id = v_primary_id)
        WHERE owner_id = p_owner_id
          AND public.is_permanent_business_listing_row(listing_vertical, root_key, category, is_civic_record, official_asset_type)
          AND (is_primary_free_listing IS DISTINCT FROM (id = v_primary_id));
      END IF;
    END IF;

    WITH ranked_perm AS (
      SELECT
        l.id,
        row_number() OVER (ORDER BY l.is_primary_free_listing DESC, l.created_at ASC, l.id ASC) AS rn
      FROM public.listings l
      WHERE l.owner_id = p_owner_id
        AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
        AND COALESCE(l.lifecycle_status, 'active') = 'active'
        AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment')
        AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now())
    ),
    paused AS (
      UPDATE public.listings l
      SET lifecycle_status = 'plan_paused', updated_at = now()
      FROM ranked_perm rp
      WHERE l.id = rp.id
        AND rp.rn > GREATEST(v_max_listings, 0)
      RETURNING l.id
    )
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_paused_business_ids FROM paused;
  END IF;

  -- 2. Subscription-backed Real Estate listings (strictly skip active Pay-Per passes!)
  IF v_max_re IS NOT NULL THEN
    WITH ranked_re AS (
      SELECT
        l.id,
        row_number() OVER (ORDER BY l.created_at ASC, l.id ASC) AS rn
      FROM public.listings l
      WHERE l.owner_id = p_owner_id
        AND l.official_asset_type IS NULL
        AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
        AND COALESCE(l.lifecycle_status, 'active') = 'active'
        AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment')
        AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now())
    ),
    paused AS (
      UPDATE public.listings l
      SET lifecycle_status = 'plan_paused', updated_at = now()
      FROM ranked_re rr
      WHERE l.id = rr.id
        AND rr.rn > GREATEST(v_max_re, 0)
      RETURNING l.id
    )
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_paused_re_ids FROM paused;
  END IF;

  -- 3. Staff delegations (pause when staffing disabled, excess seats, or parent listing plan_paused)
  IF NOT v_staffing_enabled OR (v_max_staff IS NOT NULL AND v_max_staff <= 0) THEN
    WITH paused AS (
      UPDATE public.staff_delegations sd
      SET status = 'paused_plan_expired'
      FROM public.listings l
      WHERE sd.listing_id = l.id
        AND l.owner_id = p_owner_id
        AND COALESCE(sd.status, 'active') = 'active'
      RETURNING sd.id
    )
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_paused_staff_ids FROM paused;
  ELSE
    -- First pause delegations attached to plan_paused listings
    WITH paused_by_listing AS (
      UPDATE public.staff_delegations sd
      SET status = 'paused_plan_expired'
      FROM public.listings l
      WHERE sd.listing_id = l.id
        AND l.owner_id = p_owner_id
        AND COALESCE(sd.status, 'active') = 'active'
        AND COALESCE(l.lifecycle_status, 'active') = 'plan_paused'
      RETURNING sd.id
    )
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_paused_staff_ids FROM paused_by_listing;

    -- Then enforce distinct staff seat cap if finite
    IF v_max_staff IS NOT NULL THEN
      SELECT COALESCE(array_agg(staff_id), '{}'::uuid[])
        INTO v_keep_staff_ids
      FROM (
        SELECT sd.staff_id
        FROM public.staff_delegations sd
        JOIN public.listings l ON l.id = sd.listing_id
        WHERE l.owner_id = p_owner_id
          AND COALESCE(sd.status, 'active') = 'active'
        GROUP BY sd.staff_id
        ORDER BY MIN(COALESCE(sd.granted_at, now())) ASC, sd.staff_id ASC
        LIMIT v_max_staff
      ) kept;

      WITH paused_excess AS (
        UPDATE public.staff_delegations sd
        SET status = 'paused_plan_expired'
        FROM public.listings l
        WHERE sd.listing_id = l.id
          AND l.owner_id = p_owner_id
          AND COALESCE(sd.status, 'active') = 'active'
          AND NOT (sd.staff_id = ANY(v_keep_staff_ids))
        RETURNING sd.id
      )
      SELECT v_paused_staff_ids || COALESCE(array_agg(id), '{}'::uuid[])
        INTO v_paused_staff_ids
      FROM paused_excess;
    END IF;
  END IF;

  -- 4. Notify owner & audit if any asset was paused
  IF cardinality(v_paused_business_ids) > 0
     OR cardinality(v_paused_re_ids) > 0
     OR cardinality(v_paused_staff_ids) > 0
  THEN
    PERFORM public.emit_notification(
      p_owner_id,
      'Plan Limits Applied — Assets Safely Paused',
      format(
        'Your account transitioned to current plan limits. %s storefront(s), %s Real Estate listing(s), and %s staff seat(s) were safely paused without losing any data. Renew, stack an Add-On, or swap your active Free storefront anytime.',
        cardinality(v_paused_business_ids),
        cardinality(v_paused_re_ids),
        cardinality(v_paused_staff_ids)
      ),
      'subscription',
      '/workspace?hat=owner',
      jsonb_build_object(
        'primary_free_listing_id', v_primary_id,
        'paused_business_count', cardinality(v_paused_business_ids),
        'paused_real_estate_count', cardinality(v_paused_re_ids),
        'paused_staff_count', cardinality(v_paused_staff_ids)
      )
    );

    IF to_regclass('public.audit_logs') IS NOT NULL THEN
      INSERT INTO public.audit_logs (
        actor_id, actor_role, workspace, action, target_table, target_id, details, metadata, created_at
      )
      VALUES (
        COALESCE(v_caller_id, p_owner_id),
        CASE WHEN v_caller_id IS NULL THEN 'system' WHEN public.is_pnd_admin(v_caller_id) THEN 'super_admin' ELSE 'owner' END,
        'subscriptions',
        'sync_owner_plan_downgrade',
        'profiles',
        p_owner_id::text,
        'Non-destructive plan downgrade applied',
        jsonb_build_object(
          'primary_free_listing_id', v_primary_id,
          'paused_business_ids', v_paused_business_ids,
          'paused_real_estate_ids', v_paused_re_ids,
          'paused_staff_ids', v_paused_staff_ids
        ),
        now()
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'owner_id', p_owner_id,
    'primary_free_listing_id', v_primary_id,
    'paused_business_ids', to_jsonb(v_paused_business_ids),
    'paused_real_estate_ids', to_jsonb(v_paused_re_ids),
    'paused_staff_ids', to_jsonb(v_paused_staff_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_owner_plan_downgrade(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_owner_plan_downgrade(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.sync_owner_plan_downgrade(uuid) TO authenticated, service_role;

-- F2. restore_owner_plan_assets(p_owner_id uuid)
--     Automatically restores plan_paused storefronts, Real Estate listings, and
--     paused_plan_expired staff delegations up to the owner's new effective limits.
CREATE OR REPLACE FUNCTION public.restore_owner_plan_assets(
  p_owner_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_ent jsonb;
  v_raw text;
  v_max_listings integer := NULL;
  v_max_re integer := 0;
  v_max_staff integer := NULL;
  v_staffing_enabled boolean := false;

  v_active_perm integer := 0;
  v_active_re integer := 0;
  v_active_staff integer := 0;
  v_perm_room integer := 0;
  v_re_room integer := 0;
  v_staff_room integer := 0;

  v_restored_business_ids uuid[] := '{}'::uuid[];
  v_restored_re_ids uuid[] := '{}'::uuid[];
  v_restored_staff_ids uuid[] := '{}'::uuid[];
  v_staff_to_restore uuid[] := '{}'::uuid[];
BEGIN
  IF p_owner_id IS NULL THEN
    RAISE EXCEPTION 'p_owner_id is required.' USING ERRCODE = '22023';
  END IF;

  IF v_caller_id IS NOT NULL AND v_caller_id <> p_owner_id AND NOT public.is_pnd_admin(v_caller_id) THEN
    RAISE EXCEPTION 'Not authorized to restore plan assets for this owner.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.dd_internal_lifecycle_rpc', '1', true);

  v_ent := public.get_effective_entitlements(p_owner_id, NULL);

  v_raw := COALESCE(v_ent ->> 'max_listings', v_ent #>> '{limits,max_listings}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max_listings := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  v_raw := COALESCE(v_ent ->> 'max_real_estate_listings', v_ent #>> '{limits,max_real_estate_listings}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max_re := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  ELSE
    v_max_re := 0;
  END IF;

  v_staffing_enabled := COALESCE(
    (v_ent #>> '{staffing,enabled}')::boolean,
    (v_ent #>> '{features,staff_delegation}')::boolean,
    false
  );
  v_raw := COALESCE(v_ent #>> '{staffing,max_staff}', v_ent #>> '{limits,max_staff_members}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max_staff := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  -- 1. Restore plan_paused permanent business storefronts up to v_max_listings
  SELECT COUNT(*)::integer
    INTO v_active_perm
  FROM public.listings l
  WHERE l.owner_id = p_owner_id
    AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
    AND COALESCE(l.lifecycle_status, 'active') = 'active'
    AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment')
    AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

  IF v_max_listings IS NULL THEN
    WITH restored AS (
      UPDATE public.listings l
      SET lifecycle_status = 'active', updated_at = now()
      WHERE l.owner_id = p_owner_id
        AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
        AND l.lifecycle_status = 'plan_paused'
      RETURNING l.id
    )
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_restored_business_ids FROM restored;
  ELSE
    v_perm_room := GREATEST(v_max_listings - v_active_perm, 0);
    IF v_perm_room > 0 THEN
      WITH to_restore AS (
        SELECT l.id
        FROM public.listings l
        WHERE l.owner_id = p_owner_id
          AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
          AND l.lifecycle_status = 'plan_paused'
        ORDER BY l.is_primary_free_listing DESC, l.created_at ASC, l.id ASC
        LIMIT v_perm_room
      ),
      restored AS (
        UPDATE public.listings l
        SET lifecycle_status = 'active', updated_at = now()
        FROM to_restore tr
        WHERE l.id = tr.id
        RETURNING l.id
      )
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_restored_business_ids FROM restored;
    END IF;
  END IF;

  -- 2. Restore plan_paused Real Estate listings up to v_max_re
  SELECT COUNT(*)::integer
    INTO v_active_re
  FROM public.listings l
  WHERE l.owner_id = p_owner_id
    AND l.official_asset_type IS NULL
    AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
    AND COALESCE(l.lifecycle_status, 'active') = 'active'
    AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment')
    AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

  IF v_max_re IS NULL THEN
    WITH restored AS (
      UPDATE public.listings l
      SET lifecycle_status = 'active', updated_at = now()
      WHERE l.owner_id = p_owner_id
        AND l.official_asset_type IS NULL
        AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
        AND l.lifecycle_status = 'plan_paused'
      RETURNING l.id
    )
    SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_restored_re_ids FROM restored;
  ELSE
    v_re_room := GREATEST(v_max_re - v_active_re, 0);
    IF v_re_room > 0 THEN
      WITH to_restore AS (
        SELECT l.id
        FROM public.listings l
        WHERE l.owner_id = p_owner_id
          AND l.official_asset_type IS NULL
          AND public.is_real_estate_listing_row(l.listing_vertical, l.root_key, l.category)
          AND l.lifecycle_status = 'plan_paused'
        ORDER BY l.created_at ASC, l.id ASC
        LIMIT v_re_room
      ),
      restored AS (
        UPDATE public.listings l
        SET lifecycle_status = 'active', updated_at = now()
        FROM to_restore tr
        WHERE l.id = tr.id
        RETURNING l.id
      )
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_restored_re_ids FROM restored;
    END IF;
  END IF;

  -- 3. Restore paused_plan_expired staff delegations up to v_max_staff
  IF v_staffing_enabled THEN
    IF v_max_staff IS NULL THEN
      WITH restored AS (
        UPDATE public.staff_delegations sd
        SET status = 'active'
        FROM public.listings l
        WHERE sd.listing_id = l.id
          AND l.owner_id = p_owner_id
          AND sd.status = 'paused_plan_expired'
          AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
        RETURNING sd.id
      )
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_restored_staff_ids FROM restored;
    ELSIF v_max_staff > 0 THEN
      SELECT COUNT(DISTINCT sd.staff_id)::integer
        INTO v_active_staff
      FROM public.staff_delegations sd
      JOIN public.listings l ON l.id = sd.listing_id
      WHERE l.owner_id = p_owner_id
        AND COALESCE(sd.status, 'active') = 'active';

      v_staff_room := GREATEST(v_max_staff - v_active_staff, 0);

      -- Restore paused delegations for already-active staff plus up to v_staff_room distinct paused staff
      SELECT COALESCE(array_agg(staff_id), '{}'::uuid[])
        INTO v_staff_to_restore
      FROM (
        SELECT sd.staff_id
        FROM public.staff_delegations sd
        JOIN public.listings l ON l.id = sd.listing_id
        WHERE l.owner_id = p_owner_id
          AND sd.status = 'paused_plan_expired'
          AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
          AND NOT EXISTS (
            SELECT 1
            FROM public.staff_delegations sd2
            JOIN public.listings l2 ON l2.id = sd2.listing_id
            WHERE l2.owner_id = p_owner_id
              AND sd2.staff_id = sd.staff_id
              AND COALESCE(sd2.status, 'active') = 'active'
          )
        GROUP BY sd.staff_id
        ORDER BY MIN(COALESCE(sd.granted_at, now())) ASC, sd.staff_id ASC
        LIMIT v_staff_room
      ) candidate_staff;

      WITH restored AS (
        UPDATE public.staff_delegations sd
        SET status = 'active'
        FROM public.listings l
        WHERE sd.listing_id = l.id
          AND l.owner_id = p_owner_id
          AND sd.status = 'paused_plan_expired'
          AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
          AND (
            sd.staff_id = ANY(v_staff_to_restore)
            OR EXISTS (
              SELECT 1
              FROM public.staff_delegations sd2
              JOIN public.listings l2 ON l2.id = sd2.listing_id
              WHERE l2.owner_id = p_owner_id
                AND sd2.staff_id = sd.staff_id
                AND COALESCE(sd2.status, 'active') = 'active'
            )
          )
        RETURNING sd.id
      )
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_restored_staff_ids FROM restored;
    END IF;
  END IF;

  IF cardinality(v_restored_business_ids) > 0
     OR cardinality(v_restored_re_ids) > 0
     OR cardinality(v_restored_staff_ids) > 0
  THEN
    PERFORM public.emit_notification(
      p_owner_id,
      'Paused Assets Automatically Restored',
      format(
        'Your upgraded entitlements restored %s storefront(s), %s Real Estate listing(s), and %s staff seat(s) back to active status.',
        cardinality(v_restored_business_ids),
        cardinality(v_restored_re_ids),
        cardinality(v_restored_staff_ids)
      ),
      'subscription',
      '/workspace?hat=owner',
      jsonb_build_object(
        'restored_business_count', cardinality(v_restored_business_ids),
        'restored_real_estate_count', cardinality(v_restored_re_ids),
        'restored_staff_count', cardinality(v_restored_staff_ids)
      )
    );

    IF to_regclass('public.audit_logs') IS NOT NULL THEN
      INSERT INTO public.audit_logs (
        actor_id, actor_role, workspace, action, target_table, target_id, details, metadata, created_at
      )
      VALUES (
        COALESCE(v_caller_id, p_owner_id),
        CASE WHEN v_caller_id IS NULL THEN 'system' WHEN public.is_pnd_admin(v_caller_id) THEN 'super_admin' ELSE 'owner' END,
        'subscriptions',
        'restore_owner_plan_assets',
        'profiles',
        p_owner_id::text,
        'Auto-restored plan_paused assets after entitlement upgrade',
        jsonb_build_object(
          'restored_business_ids', v_restored_business_ids,
          'restored_real_estate_ids', v_restored_re_ids,
          'restored_staff_ids', v_restored_staff_ids
        ),
        now()
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'owner_id', p_owner_id,
    'restored_business_ids', to_jsonb(v_restored_business_ids),
    'restored_real_estate_ids', to_jsonb(v_restored_re_ids),
    'restored_staff_ids', to_jsonb(v_restored_staff_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.restore_owner_plan_assets(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.restore_owner_plan_assets(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.restore_owner_plan_assets(uuid) TO authenticated, service_role;

-- F3. swap_primary_free_listing(p_listing_id uuid)
--     Atomically swaps which 1 permanent business stays active under the Default
--     Free Tier (or capped Base Plan) without requiring admin re-approval.
CREATE OR REPLACE FUNCTION public.swap_primary_free_listing(
  p_listing_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid := auth.uid();
  v_target public.listings%ROWTYPE;
  v_ent jsonb;
  v_raw text;
  v_max_listings integer := 1;
  v_active_count integer := 0;
  v_need_to_pause integer := 0;
  v_paused_ids uuid[] := '{}'::uuid[];
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_target
  FROM public.listings
  WHERE id = p_listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_target.owner_id IS DISTINCT FROM v_caller_id AND NOT public.is_pnd_admin(v_caller_id) THEN
    RAISE EXCEPTION 'You do not own this listing.' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_permanent_business_listing_row(
    v_target.listing_vertical,
    v_target.root_key,
    v_target.category,
    v_target.is_civic_record,
    v_target.official_asset_type
  ) THEN
    RAISE EXCEPTION 'Only permanent business storefronts can use the active Free-Slot Swap (Real Estate listings require a Real Estate plan, Property Pack Add-On, or Pay-Per pass).'
      USING ERRCODE = '22023';
  END IF;

  IF COALESCE(v_target.lifecycle_status, 'active') NOT IN ('plan_paused', 'paused') THEN
    RAISE EXCEPTION 'Listing must be plan_paused or paused to swap into the active slot (current state: %).', COALESCE(v_target.lifecycle_status, 'active')
      USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(v_target.status, 'draft') IN ('rejected', 'archived', 'draft', 'pending_payment') THEN
    RAISE EXCEPTION 'Draft, pending-payment, archived, or rejected listings cannot be swapped into the active slot.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('app.dd_internal_lifecycle_rpc', '1', true);

  v_ent := public.get_effective_entitlements(v_target.owner_id, NULL);
  v_raw := COALESCE(v_ent ->> 'max_listings', v_ent #>> '{limits,max_listings}');
  IF v_raw IS NOT NULL AND v_raw ~ '^-?[0-9]+$' THEN
    v_max_listings := CASE WHEN v_raw::integer < 0 OR v_raw::integer >= 9999 THEN NULL ELSE v_raw::integer END;
  END IF;

  IF v_max_listings IS NOT NULL AND v_max_listings < 1 THEN
    RAISE EXCEPTION 'Your current plan does not permit any active permanent business storefront.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Clear primary marker on other owner permanent listings
  UPDATE public.listings
  SET is_primary_free_listing = false
  WHERE owner_id = v_target.owner_id
    AND id <> v_target.id
    AND is_primary_free_listing = true;

  -- Pause excess currently-active permanent business listings to keep total <= v_max_listings
  IF v_max_listings IS NOT NULL THEN
    SELECT COUNT(*)::integer
      INTO v_active_count
    FROM public.listings l
    WHERE l.owner_id = v_target.owner_id
      AND l.id <> v_target.id
      AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
      AND COALESCE(l.lifecycle_status, 'active') = 'active'
      AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment')
      AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now());

    v_need_to_pause := GREATEST((v_active_count + 1) - v_max_listings, 0);

    IF v_need_to_pause > 0 THEN
      WITH to_pause AS (
        SELECT l.id
        FROM public.listings l
        WHERE l.owner_id = v_target.owner_id
          AND l.id <> v_target.id
          AND public.is_permanent_business_listing_row(l.listing_vertical, l.root_key, l.category, l.is_civic_record, l.official_asset_type)
          AND COALESCE(l.lifecycle_status, 'active') = 'active'
          AND COALESCE(l.status, 'draft') NOT IN ('archived', 'rejected', 'draft', 'pending_payment')
          AND NOT (l.paid_until IS NOT NULL AND l.paid_until > now())
        ORDER BY l.updated_at DESC NULLS LAST, l.created_at DESC, l.id DESC
        LIMIT v_need_to_pause
      ),
      paused AS (
        UPDATE public.listings l
        SET
          lifecycle_status = 'plan_paused',
          is_primary_free_listing = false,
          updated_at = now()
        FROM to_pause tp
        WHERE l.id = tp.id
        RETURNING l.id
      )
      SELECT COALESCE(array_agg(id), '{}'::uuid[]) INTO v_paused_ids FROM paused;

      IF cardinality(v_paused_ids) > 0 THEN
        UPDATE public.staff_delegations sd
        SET status = 'paused_plan_expired'
        WHERE sd.listing_id = ANY(v_paused_ids)
          AND COALESCE(sd.status, 'active') = 'active';
      END IF;
    END IF;
  END IF;

  -- Activate the chosen storefront immediately without requiring admin re-approval
  UPDATE public.listings
  SET
    lifecycle_status = 'active',
    is_primary_free_listing = true,
    updated_at = now()
  WHERE id = v_target.id;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      actor_id, actor_role, workspace, action, target_table, target_id, details, metadata, created_at
    )
    VALUES (
      v_caller_id,
      CASE WHEN public.is_pnd_admin(v_caller_id) THEN 'super_admin' ELSE 'owner' END,
      'owner',
      'swap_primary_free_listing',
      'listings',
      v_target.id::text,
      'Swapped active primary permanent storefront',
      jsonb_build_object(
        'activated_listing_id', v_target.id::text,
        'paused_listing_ids', v_paused_ids,
        'owner_id', v_target.owner_id::text
      ),
      now()
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'activated_listing_id', v_target.id,
    'paused_listing_ids', to_jsonb(v_paused_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.swap_primary_free_listing(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.swap_primary_free_listing(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.swap_primary_free_listing(uuid) TO authenticated, service_role;

COMMIT;
