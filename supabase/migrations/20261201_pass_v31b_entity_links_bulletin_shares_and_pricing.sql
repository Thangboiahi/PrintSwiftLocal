-- ============================================================================
-- Sprint v31b — Ad/Banner Entity Linking, Universal Share-to-Bulletin,
-- Retire Standalone Bulletin Subscriptions & Public Pricing Comparisons
-- Migration: 20261201_pass_v31b_entity_links_bulletin_shares_and_pricing.sql
--
-- Hosted-Supabase-Safe Rules:
--   * Fully idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP IF EXISTS).
--   * Wrapped in a single atomic transaction (BEGIN; ... COMMIT;).
--   * Any SECURITY DEFINER function checks `auth.jwt() ->> 'role'`, NEVER `current_user`.
--   * Dynamic pg_proc loops (if any) exclude extension functions (deptype = 'e').
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Direct Entity Links on Ads, Announcements, Banners & Featured Slots
-- ============================================================================

-- 1A. public.app_announcements
ALTER TABLE public.app_announcements
  ADD COLUMN IF NOT EXISTS linked_entity_type text DEFAULT 'route',
  ADD COLUMN IF NOT EXISTS linked_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_product_id uuid REFERENCES public.marketplace_products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_bulletin_id uuid REFERENCES public.bulletins(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'app_announcements_linked_entity_type_check'
      AND conrelid = 'public.app_announcements'::regclass
  ) THEN
    ALTER TABLE public.app_announcements
      ADD CONSTRAINT app_announcements_linked_entity_type_check
      CHECK (linked_entity_type IN ('route', 'listing', 'product', 'bulletin', 'external'));
  END IF;
END $$;

-- 1B. public.app_banners
ALTER TABLE public.app_banners
  ADD COLUMN IF NOT EXISTS linked_entity_type text DEFAULT 'route',
  ADD COLUMN IF NOT EXISTS linked_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_product_id uuid REFERENCES public.marketplace_products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_bulletin_id uuid REFERENCES public.bulletins(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'app_banners_linked_entity_type_check'
      AND conrelid = 'public.app_banners'::regclass
  ) THEN
    ALTER TABLE public.app_banners
      ADD CONSTRAINT app_banners_linked_entity_type_check
      CHECK (linked_entity_type IN ('route', 'listing', 'product', 'bulletin', 'external'));
  END IF;
END $$;

-- 1C. public.featured_slots
ALTER TABLE public.featured_slots
  ADD COLUMN IF NOT EXISTS linked_entity_type text DEFAULT 'route',
  ADD COLUMN IF NOT EXISTS linked_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_product_id uuid REFERENCES public.marketplace_products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_bulletin_id uuid REFERENCES public.bulletins(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'featured_slots_linked_entity_type_check'
      AND conrelid = 'public.featured_slots'::regclass
  ) THEN
    ALTER TABLE public.featured_slots
      ADD CONSTRAINT featured_slots_linked_entity_type_check
      CHECK (linked_entity_type IN ('route', 'listing', 'product', 'bulletin', 'external'));
  END IF;
END $$;

-- Backfill featured_slots linked_listing_id / linked_product_id from existing entity_type / entity_id where possible
UPDATE public.featured_slots fs
SET
  linked_entity_type = 'listing',
  linked_listing_id = fs.entity_id
WHERE fs.entity_type = 'listing'
  AND fs.entity_id IS NOT NULL
  AND fs.linked_listing_id IS NULL
  AND EXISTS (SELECT 1 FROM public.listings l WHERE l.id = fs.entity_id);

UPDATE public.featured_slots fs
SET
  linked_entity_type = 'product',
  linked_product_id = fs.entity_id
WHERE fs.entity_type = 'product'
  AND fs.entity_id IS NOT NULL
  AND fs.linked_product_id IS NULL
  AND EXISTS (SELECT 1 FROM public.marketplace_products mp WHERE mp.id = fs.entity_id);

-- 1D. public.bulletins
ALTER TABLE public.bulletins
  ADD COLUMN IF NOT EXISTS linked_entity_type text DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS linked_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_product_id uuid REFERENCES public.marketplace_products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_banner_id uuid REFERENCES public.app_banners(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_url text,
  ADD COLUMN IF NOT EXISTS locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'bulletins_linked_entity_type_check'
      AND conrelid = 'public.bulletins'::regclass
  ) THEN
    ALTER TABLE public.bulletins
      ADD CONSTRAINT bulletins_linked_entity_type_check
      CHECK (linked_entity_type IN ('listing', 'product', 'vehicle', 'banner', 'none'));
  END IF;
END $$;

-- Backfill bulletins.linked_entity_type where linked_listing_id is already present
UPDATE public.bulletins
SET
  linked_entity_type = 'listing',
  linked_url = COALESCE(linked_url, '/listing/' || linked_listing_id::text)
WHERE linked_listing_id IS NOT NULL
  AND (linked_entity_type IS NULL OR linked_entity_type = 'none');

CREATE INDEX IF NOT EXISTS idx_bulletins_linked_listing_id
  ON public.bulletins (linked_listing_id)
  WHERE linked_listing_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bulletins_linked_product_id
  ON public.bulletins (linked_product_id)
  WHERE linked_product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bulletins_linked_banner_id
  ON public.bulletins (linked_banner_id)
  WHERE linked_banner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bulletins_locality_id
  ON public.bulletins (locality_id)
  WHERE locality_id IS NOT NULL;

-- ============================================================================
-- 2. Unified Subscription Plans & Public Pricing Comparison Flags
-- ============================================================================

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_public_comparison boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS monthly_bulletin_posts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_gallery_photos integer NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS max_360_views integer NOT NULL DEFAULT 0;

-- Backfill monthly_bulletin_posts, max_gallery_photos, max_360_views from entitlements / max_monthly_posts
UPDATE public.subscription_plans
SET
  monthly_bulletin_posts = GREATEST(
    monthly_bulletin_posts,
    COALESCE(
      CASE
        WHEN (entitlements -> 'bulletins' ->> 'limit') ~ '^-?[0-9]+$'
        THEN GREATEST(0, (entitlements -> 'bulletins' ->> 'limit')::integer)
        ELSE NULL
      END,
      CASE
        WHEN max_monthly_posts IS NOT NULL AND max_monthly_posts > 0
        THEN max_monthly_posts
        ELSE NULL
      END,
      CASE
        WHEN is_default_free = true THEN 0
        WHEN price_inr >= 999 THEN 15
        WHEN price_inr >= 399 THEN 5
        WHEN price_inr > 0 THEN 2
        ELSE 0
      END
    )
  ),
  max_gallery_photos = CASE
    WHEN max_gallery_photos <> 4 THEN max_gallery_photos
    WHEN is_default_free = true THEN 4
    WHEN price_inr >= 999 THEN 15
    WHEN price_inr >= 399 THEN 10
    WHEN price_inr > 0 THEN 6
    ELSE 4
  END,
  max_360_views = CASE
    WHEN max_360_views > 0 THEN max_360_views
    WHEN is_default_free = true THEN 0
    WHEN price_inr >= 999 THEN 3
    WHEN price_inr >= 399 THEN 1
    ELSE 0
  END;

-- Targeted plans (target_scope = 'selected_users') must never appear on public pricing comparison
UPDATE public.subscription_plans
SET
  is_public_comparison = false,
  is_featured = false
WHERE target_scope = 'selected_users';

-- Retire / archive standalone bulletin-only subscription plan rows
-- (Pay-per bulletin post passes in pay_per_pricing_configs / bulletin_post_passes remain active)
UPDATE public.subscription_plans
SET
  is_active = false,
  is_public_comparison = false,
  is_featured = false
WHERE lower(slug) LIKE '%bulletin%'
   OR lower(name) LIKE '%bulletin%plan%';

-- Mark popular active public paid tier(s) as featured if no plan is featured yet
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.subscription_plans
    WHERE is_featured = true
      AND is_active = true
      AND is_public_comparison = true
  ) THEN
    UPDATE public.subscription_plans
    SET is_featured = true
    WHERE is_active = true
      AND COALESCE(is_archived, false) = false
      AND is_public_comparison = true
      AND COALESCE(target_scope, 'public') = 'public'
      AND COALESCE(is_addon, false) = false
      AND (
        is_default_free = true
        OR lower(slug) IN ('business_starter', 'business_growth', 'business_pro', 'starter', 'growth', 'pro')
        OR price_inr > 0
      );
  END IF;
END $$;

-- Re-apply column-level SELECT grant on public.subscription_plans (all columns except target_user_ids)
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
    EXECUTE format('GRANT SELECT (%s) ON public.subscription_plans TO anon, authenticated', v_cols);
  END IF;
END $$;

-- Refresh superadmin_list_subscription_plans() so its composite return type includes new columns
CREATE OR REPLACE FUNCTION public.superadmin_list_subscription_plans()
RETURNS SETOF public.subscription_plans
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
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

-- ============================================================================
-- 3. Audit Log Entry
-- ============================================================================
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
      'v31b_entity_links_bulletin_shares_and_pricing',
      'Applied Sprint v31b: direct entity links on ads/banners/bulletins, unified subscription plan bulletin quotas & media caps, retired standalone bulletin plans, and added public pricing comparison flags.',
      'subscription_plans',
      jsonb_build_object(
        'sprint', 'v31b',
        'migration', '20261201_pass_v31b_entity_links_bulletin_shares_and_pricing.sql'
      )
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END $$;

COMMIT;
