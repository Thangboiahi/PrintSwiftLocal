-- =============================================================================
-- Sprint v40-C4: Superadmin Atomic Subscription Plan Save & Manage RPCs
-- Migration: 20261215_v40c_superadmin_save_plan_rpc.sql
--
-- Why:
--   Column-level SELECT grants on `public.subscription_plans` intentionally
--   exclude `target_user_ids` from `anon` and `authenticated` roles so private
--   VIP user UUIDs are never exposed via direct PostgREST table selects.
--   Direct `.insert(...).select()` / `.update(...).select()` from the client
--   triggers `RETURNING *` across `target_user_ids` and fails with a permission
--   error. These two SECURITY DEFINER RPCs (strictly gated by `is_super_admin()`)
--   provide atomic, audited Superadmin CRUD for `subscription_plans` and
--   `subscription_plan_prices`.
--
-- RPCs:
--   1. public.superadmin_save_subscription_plan(p_plan_id uuid, p_plan_payload jsonb, p_price_rows jsonb)
--   2. public.superadmin_manage_subscription_plan(p_action text, p_plan_id uuid, p_payload jsonb)
--
-- Security & Hosted-Supabase Hygiene:
--   - Single atomic BEGIN; SET LOCAL search_path = public, pg_temp; ... COMMIT;
--   - Zero modification of extension-owned functions (AGENTS §3.8).
--   - Strict super_admin gate (`public.is_super_admin()` or `service_role`).
--   - Hard-protects `is_default_free = true` baseline and immutable `is_addon` kind.
--   - Safe delete-to-archive fallback when subscribers reference a plan.
-- =============================================================================

BEGIN;

SET LOCAL search_path = public, pg_temp;

-- =============================================================================
-- 1. public.superadmin_save_subscription_plan(uuid, jsonb, jsonb)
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
    WHEN v_target_scope = 'selected_users' OR NOT v_is_public_comparison THEN false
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
    ELSE ARRAY['owner', 'business_owner']::text[]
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

  -- Remove deleted or replaced slabs
  IF cardinality(v_kept_price_ids) = 0 THEN
    DELETE FROM public.subscription_plan_prices
    WHERE plan_id = v_plan_id;
  ELSE
    DELETE FROM public.subscription_plan_prices
    WHERE plan_id = v_plan_id
      AND NOT (id = ANY(v_kept_price_ids));
  END IF;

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
        'addon_duration_mode', v_addon_duration_mode,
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
-- 2. public.superadmin_manage_subscription_plan(text, uuid, jsonb)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.superadmin_manage_subscription_plan(
  p_action text,
  p_plan_id uuid DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_payload jsonb := COALESCE(p_payload, '{}'::jsonb);
  v_plan public.subscription_plans%ROWTYPE;
  v_next_active boolean;
  v_next_archived boolean;
  v_next_public boolean;
  v_next_sort integer;
  v_item jsonb;
  v_item_id uuid;
  v_item_sort integer;
  v_updated_count integer := 0;
  v_has_subscribers boolean := false;
BEGIN
  -- Strict Super-Admin authorization gate
  IF auth.uid() IS NULL AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only super_admin can manage subscription plans.'
      USING ERRCODE = '42501';
  END IF;

  -- Reorder supports both batch `p_payload->'items'` and single-plan `p_plan_id`
  IF v_action = 'reorder' THEN
    IF v_payload ? 'items' AND jsonb_typeof(v_payload -> 'items') = 'array' THEN
      FOR v_item IN
        SELECT elem FROM jsonb_array_elements(v_payload -> 'items') AS elem
      LOOP
        IF (v_item ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          v_item_id := (v_item ->> 'id')::uuid;
          v_item_sort := GREATEST(0, COALESCE((v_item ->> 'sort_order')::integer, 0));
          UPDATE public.subscription_plans
          SET
            sort_order = v_item_sort,
            display_order = v_item_sort,
            updated_at = now()
          WHERE id = v_item_id
            AND COALESCE(is_default_free, false) = false;
          IF FOUND THEN
            v_updated_count := v_updated_count + 1;
          END IF;
        END IF;
      END LOOP;
    ELSE
      IF p_plan_id IS NULL THEN
        RAISE EXCEPTION 'Plan ID is required for single-plan reorder.'
          USING ERRCODE = '22023';
      END IF;
      v_next_sort := GREATEST(0, COALESCE((v_payload ->> 'sort_order')::integer, (v_payload ->> 'display_order')::integer, 0));
      UPDATE public.subscription_plans
      SET
        sort_order = v_next_sort,
        display_order = v_next_sort,
        updated_at = now()
      WHERE id = p_plan_id
        AND COALESCE(is_default_free, false) = false;
      IF FOUND THEN
        v_updated_count := 1;
      END IF;
    END IF;

    BEGIN
      PERFORM public.write_audit_log(
        'reorder_subscription_plans',
        COALESCE(p_plan_id::text, 'batch'),
        format('Reordered %s subscription plan(s).', v_updated_count),
        'subscription_plans',
        jsonb_build_object('action', 'reorder', 'updated_count', v_updated_count)
      );
    EXCEPTION
      WHEN OTHERS THEN NULL;
    END;

    RETURN jsonb_build_object(
      'ok', true,
      'action', 'reorder',
      'updated_count', v_updated_count
    );
  END IF;

  -- All other actions require an existing non-null plan ID
  IF p_plan_id IS NULL THEN
    RAISE EXCEPTION 'Plan ID is required for action "%".', v_action
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_plan
  FROM public.subscription_plans
  WHERE id = p_plan_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription plan % not found.', p_plan_id
      USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_plan.is_default_free, false) = true THEN
    RAISE EXCEPTION 'The Default Free Baseline plan is protected and cannot be paused, archived, or deleted.'
      USING ERRCODE = '42501';
  END IF;

  IF v_action IN ('toggle_active', 'set_active', 'activate', 'deactivate') THEN
    v_next_active := CASE
      WHEN v_action = 'activate' THEN true
      WHEN v_action = 'deactivate' THEN false
      WHEN v_payload ? 'is_active' THEN COALESCE((v_payload ->> 'is_active')::boolean, NOT COALESCE(v_plan.is_active, true))
      ELSE NOT COALESCE(v_plan.is_active, true)
    END;

    UPDATE public.subscription_plans
    SET
      is_active = v_next_active,
      updated_at = now()
    WHERE id = p_plan_id;

    BEGIN
      PERFORM public.write_audit_log(
        CASE WHEN v_next_active THEN 'activate_subscription_plan' ELSE 'pause_subscription_plan' END,
        p_plan_id::text,
        format('%s plan "%s" (%s).', CASE WHEN v_next_active THEN 'Activated' ELSE 'Paused' END, COALESCE(v_plan.title, v_plan.name), v_plan.slug),
        'subscription_plans',
        jsonb_build_object('plan_id', p_plan_id, 'is_active', v_next_active)
      );
    EXCEPTION
      WHEN OTHERS THEN NULL;
    END;

    RETURN jsonb_build_object(
      'ok', true,
      'action', 'toggle_active',
      'plan_id', p_plan_id,
      'is_active', v_next_active
    );
  END IF;

  IF v_action IN ('archive', 'restore', 'toggle_archive') THEN
    v_next_archived := CASE
      WHEN v_action = 'archive' THEN true
      WHEN v_action = 'restore' THEN false
      WHEN v_payload ? 'is_archived' THEN COALESCE((v_payload ->> 'is_archived')::boolean, NOT COALESCE(v_plan.is_archived, false))
      ELSE NOT COALESCE(v_plan.is_archived, false)
    END;

    v_next_active := CASE
      WHEN v_next_archived THEN false
      WHEN v_payload ? 'is_active' THEN COALESCE((v_payload ->> 'is_active')::boolean, false)
      ELSE COALESCE(v_plan.is_active, false)
    END;

    v_next_public := CASE
      WHEN v_next_archived THEN false
      WHEN v_plan.target_scope = 'selected_users' THEN false
      WHEN v_payload ? 'is_public_comparison' THEN COALESCE((v_payload ->> 'is_public_comparison')::boolean, COALESCE(v_plan.is_public_comparison, true))
      ELSE COALESCE(v_plan.is_public_comparison, true)
    END;

    UPDATE public.subscription_plans
    SET
      is_archived = v_next_archived,
      is_active = v_next_active,
      is_public_comparison = v_next_public,
      is_featured = CASE WHEN v_next_archived THEN false ELSE is_featured END,
      updated_at = now()
    WHERE id = p_plan_id;

    BEGIN
      PERFORM public.write_audit_log(
        CASE WHEN v_next_archived THEN 'archive_subscription_plan' ELSE 'restore_subscription_plan' END,
        p_plan_id::text,
        format('%s plan "%s" (%s).', CASE WHEN v_next_archived THEN 'Archived' ELSE 'Restored' END, COALESCE(v_plan.title, v_plan.name), v_plan.slug),
        'subscription_plans',
        jsonb_build_object('plan_id', p_plan_id, 'is_archived', v_next_archived, 'is_active', v_next_active)
      );
    EXCEPTION
      WHEN OTHERS THEN NULL;
    END;

    RETURN jsonb_build_object(
      'ok', true,
      'action', CASE WHEN v_next_archived THEN 'archive' ELSE 'restore' END,
      'plan_id', p_plan_id,
      'is_archived', v_next_archived,
      'is_active', v_next_active
    );
  END IF;

  IF v_action = 'delete' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.user_subscriptions us
      WHERE us.plan_id = p_plan_id
    )
    INTO v_has_subscribers;

    IF v_has_subscribers THEN
      UPDATE public.subscription_plans
      SET
        is_archived = true,
        is_active = false,
        is_public_comparison = false,
        is_featured = false,
        updated_at = now()
      WHERE id = p_plan_id;

      BEGIN
        PERFORM public.write_audit_log(
          'archive_subscription_plan',
          p_plan_id::text,
          format('Archived plan "%s" (%s) instead of deleting because subscriber records exist.', COALESCE(v_plan.title, v_plan.name), v_plan.slug),
          'subscription_plans',
          jsonb_build_object('plan_id', p_plan_id, 'archived_instead', true)
        );
      EXCEPTION
        WHEN OTHERS THEN NULL;
      END;

      RETURN jsonb_build_object(
        'ok', true,
        'action', 'delete',
        'plan_id', p_plan_id,
        'deleted', false,
        'archived_instead', true
      );
    END IF;

    BEGIN
      DELETE FROM public.subscription_plans
      WHERE id = p_plan_id
        AND COALESCE(is_default_free, false) = false;

      BEGIN
        PERFORM public.write_audit_log(
          'delete_subscription_plan',
          p_plan_id::text,
          format('Permanently deleted plan "%s" (%s).', COALESCE(v_plan.title, v_plan.name), v_plan.slug),
          'subscription_plans',
          jsonb_build_object('plan_id', p_plan_id, 'deleted', true)
        );
      EXCEPTION
        WHEN OTHERS THEN NULL;
      END;

      RETURN jsonb_build_object(
        'ok', true,
        'action', 'delete',
        'plan_id', p_plan_id,
        'deleted', true,
        'archived_instead', false
      );
    EXCEPTION
      WHEN foreign_key_violation THEN
        UPDATE public.subscription_plans
        SET
          is_archived = true,
          is_active = false,
          is_public_comparison = false,
          is_featured = false,
          updated_at = now()
        WHERE id = p_plan_id;

        RETURN jsonb_build_object(
          'ok', true,
          'action', 'delete',
          'plan_id', p_plan_id,
          'deleted', false,
          'archived_instead', true
        );
    END;
  END IF;

  RAISE EXCEPTION 'Unsupported subscription plan action "%".', v_action
    USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.superadmin_manage_subscription_plan(text, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.superadmin_manage_subscription_plan(text, uuid, jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.superadmin_manage_subscription_plan(text, uuid, jsonb) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
