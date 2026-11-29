-- =============================================================================
-- Migration: 20261129_pass_v28b_shop_inventory_2x_limits.sql
-- Sprint v28b — Shop Catalogue Inventory System (1× Publish / 2× Vault Limit)
--
-- `public.marketplace_products` becomes an inventory:
--   * `is_published`    live on the storefront / /marketplace / /explore
--   * `stock_quantity`  units on hand (synced into legacy `stock_count` / `in_stock`)
--   * `track_inventory` when true and stock <= 0 the product shows "Out of Stock"
--   * `sku`             owner reference code
--
-- Limits per listing (L = `get_listing_product_publish_limit(listing_id)`):
--   * Published  ≤ L   — published, not archived, not covered by an active Pay-Per pass
--   * Inventory  ≤ 2L  — every non-archived product (published + vault drafts)
--   Pay-Per products (`paid_until > now()`) are paid publishing beyond the plan and
--   do not consume plan publish slots. Archived (`is_active = false`) products free
--   a vault slot. Only transitions that ADD to a count are checked, so legacy data
--   that is already over a limit can still be edited / unpublished / archived.
--
-- L resolves from the listing owner's effective plan entitlement
-- (`get_effective_entitlements(owner, listing)->max_marketplace_items`, NULL =
-- unlimited), falling back to `platform_settings.shop_inventory_defaults
-- ->default_publish_limit` (editable in /admin → Plans), then 10.
--
-- Idempotent; safe to re-run. Hosted-Supabase safe (AGENTS.md §3.8).
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. INVENTORY COLUMNS
-- =============================================================================
DO $$
DECLARE
  v_had_published boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'marketplace_products'
      AND column_name = 'is_published'
  ) INTO v_had_published;

  ALTER TABLE public.marketplace_products
    ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT false;
  ALTER TABLE public.marketplace_products
    ADD COLUMN IF NOT EXISTS stock_quantity integer NOT NULL DEFAULT 0;
  ALTER TABLE public.marketplace_products
    ADD COLUMN IF NOT EXISTS sku text;
  ALTER TABLE public.marketplace_products
    ADD COLUMN IF NOT EXISTS track_inventory boolean NOT NULL DEFAULT true;
  ALTER TABLE public.marketplace_products
    ADD COLUMN IF NOT EXISTS stock_count integer;

  -- First run only: existing active products stay live; stock carries over from
  -- the v12c `stock_count`. Products that never tracked a count keep selling
  -- (`track_inventory = false`) instead of flipping to "Out of Stock".
  IF NOT v_had_published THEN
    UPDATE public.marketplace_products
    SET
      is_published = COALESCE(is_active, true),
      stock_quantity = GREATEST(COALESCE(stock_count, 0), 0),
      track_inventory = (stock_count IS NOT NULL);
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'marketplace_products_stock_quantity_nonneg_v28b'
      AND conrelid = 'public.marketplace_products'::regclass
  ) THEN
    UPDATE public.marketplace_products SET stock_quantity = 0 WHERE stock_quantity < 0;
    ALTER TABLE public.marketplace_products
      ADD CONSTRAINT marketplace_products_stock_quantity_nonneg_v28b
      CHECK (stock_quantity >= 0);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_marketplace_products_listing_published_v28b
  ON public.marketplace_products (listing_id, is_published, is_active);

CREATE UNIQUE INDEX IF NOT EXISTS uq_marketplace_products_listing_sku_v28b
  ON public.marketplace_products (listing_id, lower(sku))
  WHERE sku IS NOT NULL AND btrim(sku) <> '';

-- =============================================================================
-- §2. PUBLISH LIMIT RESOLVER
-- =============================================================================
INSERT INTO public.platform_settings (key, value)
VALUES ('shop_inventory_defaults', jsonb_build_object('default_publish_limit', 10))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_listing_product_publish_limit(p_listing_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
  v_ent jsonb;
  v_default integer := 10;
  v_raw jsonb;
BEGIN
  BEGIN
    SELECT NULLIF((value->>'default_publish_limit'), '')::integer
      INTO v_default
    FROM public.platform_settings
    WHERE key = 'shop_inventory_defaults';
  EXCEPTION WHEN others THEN
    v_default := NULL;
  END;
  v_default := COALESCE(NULLIF(GREATEST(COALESCE(v_default, 10), 0), 0), 10);

  IF p_listing_id IS NULL THEN
    RETURN v_default;
  END IF;

  SELECT l.owner_id INTO v_owner_id
  FROM public.listings l
  WHERE l.id = p_listing_id;

  IF v_owner_id IS NULL THEN
    RETURN v_default;
  END IF;

  IF to_regprocedure('public.get_effective_entitlements(uuid, uuid)') IS NULL THEN
    RETURN v_default;
  END IF;

  BEGIN
    v_ent := public.get_effective_entitlements(v_owner_id, p_listing_id);
  EXCEPTION WHEN others THEN
    RETURN v_default;
  END;

  IF v_ent IS NULL OR NOT (v_ent ? 'max_marketplace_items') THEN
    RETURN v_default;
  END IF;

  v_raw := v_ent->'max_marketplace_items';
  IF v_raw = 'null'::jsonb THEN
    RETURN 9999; -- unlimited plan
  END IF;
  IF jsonb_typeof(v_raw) = 'number' AND (v_raw#>>'{}')::numeric > 0 THEN
    RETURN LEAST((v_raw#>>'{}')::numeric, 9999)::integer;
  END IF;

  RETURN v_default;
END;
$$;

REVOKE ALL ON FUNCTION public.get_listing_product_publish_limit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_listing_product_publish_limit(uuid) TO anon, authenticated, service_role;

-- Live usage for the owner / staff Inventory Desk header
CREATE OR REPLACE FUNCTION public.get_listing_inventory_usage(p_listing_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer;
  v_published integer;
  v_total integer;
BEGIN
  IF p_listing_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Only people who can manage the listing may read its usage
  IF NOT (
    EXISTS (SELECT 1 FROM public.listings l WHERE l.id = p_listing_id AND l.owner_id = auth.uid())
    OR public.is_active_listing_staff(p_listing_id, auth.uid())
    OR public.is_super_admin()
    OR EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = p_listing_id AND l.hub_id IS NOT NULL AND public.is_hub_manager_for(l.hub_id)
    )
  ) THEN
    RAISE EXCEPTION 'Not allowed to view inventory usage for this listing.' USING ERRCODE = '42501';
  END IF;

  v_limit := public.get_listing_product_publish_limit(p_listing_id);

  SELECT
    count(*) FILTER (
      WHERE p.is_published = true
        AND p.is_active IS DISTINCT FROM false
        AND NOT (p.paid_until IS NOT NULL AND p.paid_until > now())
    ),
    count(*) FILTER (WHERE p.is_active IS DISTINCT FROM false)
  INTO v_published, v_total
  FROM public.marketplace_products p
  WHERE p.listing_id = p_listing_id;

  RETURN jsonb_build_object(
    'listing_id', p_listing_id,
    'publish_limit', v_limit,
    'inventory_limit', v_limit * 2,
    'published_count', COALESCE(v_published, 0),
    'inventory_count', COALESCE(v_total, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_listing_inventory_usage(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_listing_inventory_usage(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_listing_inventory_usage(uuid) TO authenticated, service_role;

-- =============================================================================
-- §3. ENFORCEMENT TRIGGER
-- =============================================================================
CREATE OR REPLACE FUNCTION public.enforce_shop_inventory_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text;
  v_limit integer;
  v_count integer;
  v_now_counts_vault boolean;
  v_was_counted_vault boolean;
  v_now_counts_publish boolean;
  v_was_counted_publish boolean;
BEGIN
  -- Legacy-writer compatibility (pre-v28b screens only write `in_stock` / `stock_count`)
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.stock_quantity, 0) = 0 AND NEW.stock_count IS NOT NULL THEN
      NEW.stock_quantity := NEW.stock_count;
    END IF;
  ELSE
    IF NEW.stock_count IS DISTINCT FROM OLD.stock_count
       AND NEW.stock_quantity IS NOT DISTINCT FROM OLD.stock_quantity THEN
      NEW.stock_quantity := COALESCE(NEW.stock_count, 0);
      NEW.track_inventory := NEW.stock_count IS NOT NULL;
    ELSIF NEW.in_stock IS DISTINCT FROM OLD.in_stock
       AND NEW.stock_quantity IS NOT DISTINCT FROM OLD.stock_quantity
       AND NEW.track_inventory IS NOT DISTINCT FROM OLD.track_inventory THEN
      -- A manual In/Out-of-Stock toggle switches the product to manual stock
      NEW.track_inventory := false;
    END IF;
  END IF;

  -- Stock bookkeeping (always): keep legacy readers (`in_stock`, `stock_count`) in sync
  NEW.stock_quantity := GREATEST(COALESCE(NEW.stock_quantity, 0), 0);
  IF NEW.sku IS NOT NULL THEN
    NEW.sku := NULLIF(btrim(NEW.sku), '');
  END IF;
  IF COALESCE(NEW.track_inventory, true) THEN
    NEW.stock_count := NEW.stock_quantity;
    NEW.in_stock := NEW.stock_quantity > 0;
  END IF;

  -- Trusted non-client contexts (migrations, seeds, service role) and super admins skip limits
  v_jwt_role := COALESCE(
    NULLIF(auth.jwt() ->> 'role', ''),
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    ''
  );
  IF v_jwt_role NOT IN ('authenticated', 'anon') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.listing_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_now_counts_vault := NEW.is_active IS DISTINCT FROM false;
  v_now_counts_publish := v_now_counts_vault
    AND NEW.is_published = true
    AND NOT (NEW.paid_until IS NOT NULL AND NEW.paid_until > now());

  IF TG_OP = 'UPDATE' THEN
    v_was_counted_vault := OLD.is_active IS DISTINCT FROM false
      AND OLD.listing_id IS NOT DISTINCT FROM NEW.listing_id;
    v_was_counted_publish := v_was_counted_vault
      AND OLD.is_published = true
      AND NOT (OLD.paid_until IS NOT NULL AND OLD.paid_until > now());
  ELSE
    v_was_counted_vault := false;
    v_was_counted_publish := false;
  END IF;

  IF NOT ((v_now_counts_vault AND NOT v_was_counted_vault)
          OR (v_now_counts_publish AND NOT v_was_counted_publish)) THEN
    RETURN NEW;
  END IF;

  -- Serialise concurrent writers on the same listing
  PERFORM pg_advisory_xact_lock(hashtextextended('v28b_inventory:' || NEW.listing_id::text, 0));

  v_limit := public.get_listing_product_publish_limit(NEW.listing_id);

  -- 1. Total Inventory Vault (2 × limit)
  IF v_now_counts_vault AND NOT v_was_counted_vault THEN
    SELECT count(*) INTO v_count
    FROM public.marketplace_products p
    WHERE p.listing_id = NEW.listing_id
      AND p.is_active IS DISTINCT FROM false
      AND p.id IS DISTINCT FROM NEW.id;

    IF v_count + 1 > v_limit * 2 THEN
      RAISE EXCEPTION 'Inventory limit reached (max 2× your publish limit). Archive or delete an item to add more.'
        USING ERRCODE = 'P0001',
              DETAIL = format('inventory %s/%s', v_count, v_limit * 2),
              HINT = 'inventory_limit_reached';
    END IF;
  END IF;

  -- 2. Published (1 × limit)
  IF v_now_counts_publish AND NOT v_was_counted_publish THEN
    SELECT count(*) INTO v_count
    FROM public.marketplace_products p
    WHERE p.listing_id = NEW.listing_id
      AND p.is_published = true
      AND p.is_active IS DISTINCT FROM false
      AND NOT (p.paid_until IS NOT NULL AND p.paid_until > now())
      AND p.id IS DISTINCT FROM NEW.id;

    IF v_count + 1 > v_limit THEN
      RAISE EXCEPTION 'Publish limit reached (%/% published). Unpublish another product first or upgrade your plan.', v_count, v_limit
        USING ERRCODE = 'P0001',
              DETAIL = format('published %s/%s', v_count, v_limit),
              HINT = 'publish_limit_reached';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- `trg_v28b_*` sorts after `trg_sync_marketplace_product_owner_v18a` (owner / hub sync first)
DROP TRIGGER IF EXISTS trg_v28b_enforce_shop_inventory_limits ON public.marketplace_products;
CREATE TRIGGER trg_v28b_enforce_shop_inventory_limits
  BEFORE INSERT OR UPDATE ON public.marketplace_products
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_shop_inventory_limits();

-- =============================================================================
-- §4. PUBLIC VISIBILITY ISOLATION
--     Visitors: published + active + inside any Pay-Per window.
--     Owners, accepted staff, hub managers and super admins: the whole inventory.
-- =============================================================================
ALTER TABLE public.marketplace_products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read active marketplace products" ON public.marketplace_products;
DROP POLICY IF EXISTS marketplace_products_public_or_owner_select_v20a ON public.marketplace_products;
DROP POLICY IF EXISTS marketplace_products_public_published_select_v28b ON public.marketplace_products;
DROP POLICY IF EXISTS marketplace_products_operator_select_v28b ON public.marketplace_products;

CREATE POLICY marketplace_products_public_published_select_v28b
  ON public.marketplace_products
  FOR SELECT
  USING (
    is_published = true
    AND is_active IS DISTINCT FROM false
    AND public.is_monetized_item_publicly_visible(paid_until)
  );

CREATE POLICY marketplace_products_operator_select_v28b
  ON public.marketplace_products
  FOR SELECT
  TO authenticated
  USING (
    owner_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.listings l
      WHERE l.id = marketplace_products.listing_id
        AND l.owner_id = auth.uid()
    )
    OR (
      listing_id IS NOT NULL
      AND public.is_active_listing_staff(listing_id, auth.uid())
    )
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
    OR public.is_super_admin()
    OR public.is_pnd_admin(auth.uid())
  );

-- =============================================================================
-- §5. AUDIT
-- =============================================================================
DO $$
BEGIN
  IF to_regprocedure('public.write_audit_log(uuid, text, text, text, text, jsonb)') IS NOT NULL THEN
    PERFORM public.write_audit_log(
      NULL,
      'system',
      'v28b_shop_inventory_2x_limits',
      'marketplace_products',
      'v28b_migration',
      jsonb_build_object(
        'sprint', 'v28b',
        'adds', jsonb_build_array(
          'marketplace_products.is_published',
          'marketplace_products.stock_quantity',
          'marketplace_products.sku',
          'marketplace_products.track_inventory',
          'get_listing_product_publish_limit(uuid)',
          'get_listing_inventory_usage(uuid)',
          'enforce_shop_inventory_limits()',
          'marketplace_products_public_published_select_v28b'
        )
      )
    );
  END IF;
END;
$$;

COMMIT;
