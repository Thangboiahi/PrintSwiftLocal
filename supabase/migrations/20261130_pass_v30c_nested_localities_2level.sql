-- =============================================================================
-- Pass v30c — 2-Level Nested Localities (Hub -> L1 Area -> L2 Sub-Locality),
-- Unified Geography Tree & Entity Locality Targeting
-- =============================================================================
-- Hosted-Supabase Safe & Fully Idempotent:
--   1. Upgrades `public.hub_localities` to a strict 2-level hierarchy
--      (`parent_locality_id`, generated `depth` 1|2, `is_popular`, `is_active`,
--      `sort_order`, `latitude`/`longitude` synced with `lat`/`lng`) +
--      `trg_hub_localities_enforce_2level` BEFORE INSERT OR UPDATE trigger.
--   2. Backfills `hub_localities.is_popular` from legacy `popular_localities`
--      and seeds L2 Vengs under flagship Churachandpur L1 Areas.
--   3. Creates `public.expand_locality_ids(uuid)` returning L1 + all L2 child IDs.
--   4. Upgrades `public.locality_suggestions` with `parent_locality_id` and
--      `suggested_level` (1 | 2).
--   5. Ensures `locality_id` foreign keys & indexes exist on `listings`,
--      `profiles`, `bulletins`, `vehicle_listings`, and `marketplace_products`.
--   6. Widens `target_scope` on `promo_codes`, `app_announcements`,
--      `app_banners`, and `featured_slots` to support `'localities'` +
--      `target_locality_ids uuid[]` with GIN indexes and L1->L2 roll-up inside
--      `public.validate_and_apply_promo(uuid, text)`.
--   7. Logs migration execution to `public.audit_logs` via `write_audit_log`.
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. Upgrade `public.hub_localities` to Strict 2-Level Hierarchy
-- =============================================================================

ALTER TABLE public.hub_localities
  ADD COLUMN IF NOT EXISTS parent_locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'hub_localities'
      AND column_name = 'depth'
  ) THEN
    ALTER TABLE public.hub_localities
      ADD COLUMN depth smallint GENERATED ALWAYS AS (
        CASE WHEN parent_locality_id IS NULL THEN 1 ELSE 2 END
      ) STORED;
  END IF;
END;
$$;

ALTER TABLE public.hub_localities
  ADD COLUMN IF NOT EXISTS is_popular boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision;

-- Backfill latitude/longitude from lat/lng (and vice versa)
UPDATE public.hub_localities
SET
  latitude = COALESCE(latitude, lat),
  longitude = COALESCE(longitude, lng),
  lat = COALESCE(lat, latitude),
  lng = COALESCE(lng, longitude)
WHERE (latitude IS NULL AND lat IS NOT NULL)
   OR (longitude IS NULL AND lng IS NOT NULL)
   OR (lat IS NULL AND latitude IS NOT NULL)
   OR (lng IS NULL AND longitude IS NOT NULL);

-- Keep lat/lng and latitude/longitude + PostGIS point synchronized on write
CREATE OR REPLACE FUNCTION public.sync_hub_locality_point()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, extensions
AS $$
BEGIN
  NEW.display_name := trim(regexp_replace(COALESCE(NEW.display_name, ''), '\s+', ' ', 'g'));
  IF NEW.display_name = '' THEN
    RAISE EXCEPTION 'Locality display_name cannot be empty.' USING ERRCODE = '22023';
  END IF;

  IF NEW.slug IS NULL OR trim(NEW.slug) = '' THEN
    NEW.slug := trim(both '_' FROM regexp_replace(lower(NEW.display_name), '[^a-z0-9]+', '_', 'g'));
  ELSE
    NEW.slug := trim(both '_' FROM regexp_replace(lower(NEW.slug), '[^a-z0-9_-]+', '_', 'g'));
  END IF;

  -- Bidirectional coordinate sync between (lat, lng) and (latitude, longitude)
  IF NEW.lat IS DISTINCT FROM OLD.lat AND NEW.lat IS NOT NULL THEN
    NEW.latitude := NEW.lat;
  ELSIF NEW.latitude IS DISTINCT FROM OLD.latitude AND NEW.latitude IS NOT NULL THEN
    NEW.lat := NEW.latitude;
  ELSE
    NEW.lat := COALESCE(NEW.lat, NEW.latitude);
    NEW.latitude := COALESCE(NEW.latitude, NEW.lat);
  END IF;

  IF NEW.lng IS DISTINCT FROM OLD.lng AND NEW.lng IS NOT NULL THEN
    NEW.longitude := NEW.lng;
  ELSIF NEW.longitude IS DISTINCT FROM OLD.longitude AND NEW.longitude IS NOT NULL THEN
    NEW.lng := NEW.longitude;
  ELSE
    NEW.lng := COALESCE(NEW.lng, NEW.longitude);
    NEW.longitude := COALESCE(NEW.longitude, NEW.lng);
  END IF;

  IF NEW.lat IS NOT NULL AND NEW.lng IS NOT NULL THEN
    NEW.point := ST_SetSRID(ST_MakePoint(NEW.lng, NEW.lat), 4326)::geography;
  ELSE
    NEW.point := NULL;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_hub_localities_sync_point ON public.hub_localities;
CREATE TRIGGER trg_hub_localities_sync_point
  BEFORE INSERT OR UPDATE ON public.hub_localities
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_hub_locality_point();

-- Indexes for 2-level hierarchy traversal & ordering
CREATE INDEX IF NOT EXISTS idx_hub_localities_hub_parent_sort_v30c
  ON public.hub_localities (hub_id, parent_locality_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_hub_localities_parent_not_null_v30c
  ON public.hub_localities (parent_locality_id)
  WHERE parent_locality_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hub_localities_hub_popular_active_v30c
  ON public.hub_localities (hub_id, is_popular, is_active, sort_order);

-- Strict 2-Level Hierarchy Enforcement Trigger
CREATE OR REPLACE FUNCTION public.enforce_hub_localities_2level_v30c()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_parent record;
  v_has_children boolean := false;
BEGIN
  -- 1. Prevent self-parenting
  IF NEW.parent_locality_id IS NOT NULL AND NEW.parent_locality_id = NEW.id THEN
    RAISE EXCEPTION 'A locality cannot be its own parent.'
      USING ERRCODE = '22023';
  END IF;

  -- 2. Check if this row already has L2 children when updating
  IF TG_OP = 'UPDATE' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.hub_localities c
      WHERE c.parent_locality_id = NEW.id
    ) INTO v_has_children;

    IF v_has_children AND NEW.parent_locality_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot demote "%" to a Sub-Locality (L2) while it still has child sub-localities. Move or promote its children first.',
        NEW.display_name
        USING ERRCODE = '22023';
    END IF;

    IF v_has_children AND NEW.hub_id IS DISTINCT FROM OLD.hub_id THEN
      RAISE EXCEPTION 'Cannot change hub_id on parent Area "%" while it still has child sub-localities.',
        NEW.display_name
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 3. Validate parent row when parent_locality_id is set
  IF NEW.parent_locality_id IS NOT NULL THEN
    SELECT id, hub_id, parent_locality_id, display_name
      INTO v_parent
    FROM public.hub_localities
    WHERE id = NEW.parent_locality_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parent locality (%) does not exist.', NEW.parent_locality_id
        USING ERRCODE = '23503';
    END IF;

    IF v_parent.hub_id <> NEW.hub_id THEN
      RAISE EXCEPTION 'Parent locality "%" belongs to a different service hub.',
        v_parent.display_name
        USING ERRCODE = '22023';
    END IF;

    IF v_parent.parent_locality_id IS NOT NULL THEN
      RAISE EXCEPTION 'Maximum locality depth is 2 levels (Hub -> L1 Area -> L2 Sub-Locality). Cannot attach under L2 locality "%".',
        v_parent.display_name
        USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_hub_localities_enforce_2level ON public.hub_localities;
CREATE TRIGGER trg_hub_localities_enforce_2level
  BEFORE INSERT OR UPDATE OF parent_locality_id, hub_id ON public.hub_localities
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_hub_localities_2level_v30c();

-- Backfill `is_popular` from legacy `public.popular_localities` if present
DO $$
BEGIN
  IF to_regclass('public.popular_localities') IS NOT NULL THEN
    UPDATE public.hub_localities hl
    SET is_popular = true
    FROM public.popular_localities pl
    WHERE pl.is_enabled = true
      AND hl.is_popular = false
      AND (
        lower(trim(hl.slug)) = lower(trim(replace(pl.slug, '-', '_')))
        OR lower(trim(replace(hl.slug, '_', '-'))) = lower(trim(pl.slug))
        OR lower(trim(hl.display_name)) = lower(trim(pl.name))
      );
  END IF;
END;
$$;

-- Ensure core L1 Areas in Churachandpur are marked popular if none are marked yet
DO $$
DECLARE
  v_ccpur_id uuid;
BEGIN
  SELECT id INTO v_ccpur_id FROM public.service_hubs WHERE slug = 'churachandpur' LIMIT 1;
  IF v_ccpur_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.hub_localities WHERE hub_id = v_ccpur_id AND is_popular = true
    ) THEN
      UPDATE public.hub_localities
      SET is_popular = true
      WHERE hub_id = v_ccpur_id
        AND slug IN ('new_lamka', 'central_lamka', 'tuibong', 'rengkai', 'pearsonmun', 'bunga_mual');
    END IF;
  END IF;
END;
$$;

-- Seed / link representative L2 Sub-Localities (Vengs) under Churachandpur L1 Areas
DO $$
DECLARE
  v_ccpur_id uuid;
  v_new_lamka_id uuid;
  v_central_lamka_id uuid;
  v_tuibong_id uuid;
  v_rengkai_id uuid;
BEGIN
  SELECT id INTO v_ccpur_id FROM public.service_hubs WHERE slug = 'churachandpur' LIMIT 1;
  IF v_ccpur_id IS NULL THEN
    RETURN;
  END IF;

  -- Ensure key L1 Areas exist first
  INSERT INTO public.hub_localities (hub_id, slug, display_name, lat, lng, latitude, longitude, is_popular, is_active, sort_order, source, status)
  VALUES
    (v_ccpur_id, 'central_lamka', 'Central Lamka', 24.3333, 93.6833, 24.3333, 93.6833, true, true, 10, 'admin', 'verified'),
    (v_ccpur_id, 'new_lamka', 'New Lamka', 24.3248, 93.6942, 24.3248, 93.6942, true, true, 20, 'admin', 'verified'),
    (v_ccpur_id, 'tuibong', 'Tuibong', 24.3510, 93.6890, 24.3510, 93.6890, true, true, 30, 'admin', 'verified'),
    (v_ccpur_id, 'rengkai', 'Rengkai', 24.3240, 93.7020, 24.3240, 93.7020, true, true, 40, 'admin', 'verified')
  ON CONFLICT (hub_id, slug) DO NOTHING;

  SELECT id INTO v_new_lamka_id FROM public.hub_localities WHERE hub_id = v_ccpur_id AND slug = 'new_lamka' AND parent_locality_id IS NULL LIMIT 1;
  SELECT id INTO v_central_lamka_id FROM public.hub_localities WHERE hub_id = v_ccpur_id AND slug = 'central_lamka' AND parent_locality_id IS NULL LIMIT 1;
  SELECT id INTO v_tuibong_id FROM public.hub_localities WHERE hub_id = v_ccpur_id AND slug = 'tuibong' AND parent_locality_id IS NULL LIMIT 1;
  SELECT id INTO v_rengkai_id FROM public.hub_localities WHERE hub_id = v_ccpur_id AND slug = 'rengkai' AND parent_locality_id IS NULL LIMIT 1;

  -- L2 Vengs under New Lamka
  IF v_new_lamka_id IS NOT NULL THEN
    INSERT INTO public.hub_localities (hub_id, parent_locality_id, slug, display_name, lat, lng, latitude, longitude, is_popular, is_active, sort_order, source, status)
    VALUES
      (v_ccpur_id, v_new_lamka_id, 'dorcas_veng', 'Dorcas Veng', 24.3256, 93.6955, 24.3256, 93.6955, true, true, 10, 'admin', 'verified'),
      (v_ccpur_id, v_new_lamka_id, 'elim_veng', 'Elim Veng', 24.3228, 93.6962, 24.3228, 93.6962, false, true, 20, 'admin', 'verified'),
      (v_ccpur_id, v_new_lamka_id, 'hebron_veng', 'Hebron Veng', 24.3264, 93.6928, 24.3264, 93.6928, false, true, 30, 'admin', 'verified'),
      (v_ccpur_id, v_new_lamka_id, 'vengnuam', 'Vengnuam', 24.3215, 93.6935, 24.3215, 93.6935, false, true, 40, 'admin', 'verified'),
      (v_ccpur_id, v_new_lamka_id, 'college_veng', 'College Veng', 24.3279, 93.6914, 24.3279, 93.6914, false, true, 50, 'admin', 'verified')
    ON CONFLICT (hub_id, slug) DO UPDATE
      SET parent_locality_id = COALESCE(public.hub_localities.parent_locality_id, EXCLUDED.parent_locality_id)
      WHERE public.hub_localities.id <> EXCLUDED.parent_locality_id
        AND NOT EXISTS (SELECT 1 FROM public.hub_localities c WHERE c.parent_locality_id = public.hub_localities.id);
  END IF;

  -- L2 Vengs under Central Lamka
  IF v_central_lamka_id IS NOT NULL THEN
    INSERT INTO public.hub_localities (hub_id, parent_locality_id, slug, display_name, lat, lng, latitude, longitude, is_popular, is_active, sort_order, source, status)
    VALUES
      (v_ccpur_id, v_central_lamka_id, 'hiangtam_lamka', 'Hiangtam Lamka', 24.3365, 93.6812, 24.3365, 93.6812, false, true, 10, 'admin', 'verified'),
      (v_ccpur_id, v_central_lamka_id, 'mission_road', 'Mission Road', 24.3348, 93.6845, 24.3348, 93.6845, false, true, 20, 'admin', 'verified'),
      (v_ccpur_id, v_central_lamka_id, 'chiengkonpang', 'Chiengkonpang', 24.3315, 93.6785, 24.3315, 93.6785, false, true, 30, 'admin', 'verified')
    ON CONFLICT (hub_id, slug) DO UPDATE
      SET parent_locality_id = COALESCE(public.hub_localities.parent_locality_id, EXCLUDED.parent_locality_id)
      WHERE public.hub_localities.id <> EXCLUDED.parent_locality_id
        AND NOT EXISTS (SELECT 1 FROM public.hub_localities c WHERE c.parent_locality_id = public.hub_localities.id);
  END IF;

  -- L2 Vengs under Tuibong
  IF v_tuibong_id IS NOT NULL THEN
    INSERT INTO public.hub_localities (hub_id, parent_locality_id, slug, display_name, lat, lng, latitude, longitude, is_popular, is_active, sort_order, source, status)
    VALUES
      (v_ccpur_id, v_tuibong_id, 'tuibong_bazar', 'Tuibong Bazar', 24.3522, 93.6898, 24.3522, 93.6898, false, true, 10, 'admin', 'verified'),
      (v_ccpur_id, v_tuibong_id, 'kanaan_veng', 'Kanaan Veng', 24.3490, 93.6875, 24.3490, 93.6875, false, true, 20, 'admin', 'verified')
    ON CONFLICT (hub_id, slug) DO UPDATE
      SET parent_locality_id = COALESCE(public.hub_localities.parent_locality_id, EXCLUDED.parent_locality_id)
      WHERE public.hub_localities.id <> EXCLUDED.parent_locality_id
        AND NOT EXISTS (SELECT 1 FROM public.hub_localities c WHERE c.parent_locality_id = public.hub_localities.id);
  END IF;

  -- L2 Vengs under Rengkai
  IF v_rengkai_id IS NOT NULL THEN
    INSERT INTO public.hub_localities (hub_id, parent_locality_id, slug, display_name, lat, lng, latitude, longitude, is_popular, is_active, sort_order, source, status)
    VALUES
      (v_ccpur_id, v_rengkai_id, 'bible_hill', 'Bible Hill', 24.3220, 93.7045, 24.3220, 93.7045, false, true, 10, 'admin', 'verified'),
      (v_ccpur_id, v_rengkai_id, 'muolvaiphei', 'Muolvaiphei', 24.3262, 93.7010, 24.3262, 93.7010, false, true, 20, 'admin', 'verified')
    ON CONFLICT (hub_id, slug) DO UPDATE
      SET parent_locality_id = COALESCE(public.hub_localities.parent_locality_id, EXCLUDED.parent_locality_id)
      WHERE public.hub_localities.id <> EXCLUDED.parent_locality_id
        AND NOT EXISTS (SELECT 1 FROM public.hub_localities c WHERE c.parent_locality_id = public.hub_localities.id);
  END IF;
END;
$$;

-- Allow Hub Managers to delete localities in their own managed hub
DROP POLICY IF EXISTS hub_localities_hub_manager_delete_v30c ON public.hub_localities;
CREATE POLICY hub_localities_hub_manager_delete_v30c
  ON public.hub_localities
  FOR DELETE
  TO authenticated
  USING (public.is_hub_manager_for(hub_id));

-- =============================================================================
-- §2. Helper SQL Function `public.expand_locality_ids(p_locality_id uuid)`
-- =============================================================================

CREATE OR REPLACE FUNCTION public.expand_locality_ids(p_locality_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_locality_id IS NULL THEN ARRAY[]::uuid[]
    ELSE COALESCE(
      ARRAY(
        SELECT DISTINCT hl.id
        FROM public.hub_localities hl
        WHERE hl.id = p_locality_id
           OR hl.parent_locality_id = p_locality_id
      ),
      ARRAY[p_locality_id]
    )
  END;
$$;

GRANT EXECUTE ON FUNCTION public.expand_locality_ids(uuid) TO anon, authenticated, service_role;

-- =============================================================================
-- §3. Upgrade `public.locality_suggestions` (from v30b) for 2-Level Hierarchy
-- =============================================================================

ALTER TABLE public.locality_suggestions
  ADD COLUMN IF NOT EXISTS parent_locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS suggested_level smallint NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conname = 'chk_locality_suggestions_level_v30c'
      AND c.conrelid = 'public.locality_suggestions'::regclass
  ) THEN
    ALTER TABLE public.locality_suggestions
      ADD CONSTRAINT chk_locality_suggestions_level_v30c
      CHECK (suggested_level IN (1, 2));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_locality_suggestions_parent_v30c
  ON public.locality_suggestions (parent_locality_id)
  WHERE parent_locality_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.normalize_locality_suggestion_v30b()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_parent record;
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

  IF NEW.parent_locality_id IS NOT NULL THEN
    SELECT id, hub_id, parent_locality_id
      INTO v_parent
    FROM public.hub_localities
    WHERE id = NEW.parent_locality_id;

    IF NOT FOUND THEN
      NEW.parent_locality_id := NULL;
      NEW.suggested_level := 1;
    ELSIF v_parent.parent_locality_id IS NOT NULL THEN
      RAISE EXCEPTION 'Parent Area for a suggested sub-locality must be a Level-1 Area.'
        USING ERRCODE = '22023';
    ELSE
      NEW.hub_id := COALESCE(NEW.hub_id, v_parent.hub_id);
      NEW.suggested_level := 2;
    END IF;
  ELSE
    NEW.suggested_level := COALESCE(NULLIF(NEW.suggested_level, 0), 1);
    IF NEW.suggested_level NOT IN (1, 2) THEN
      NEW.suggested_level := 1;
    END IF;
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

-- =============================================================================
-- §4. Ensure Entity Foreign Keys (`locality_id`) & Indexes + v30b Targeting
-- =============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_listings_locality_id
  ON public.listings (locality_id);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS default_locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_default_locality_id
  ON public.profiles (default_locality_id);
CREATE INDEX IF NOT EXISTS idx_profiles_locality_id
  ON public.profiles (locality_id);

ALTER TABLE public.bulletins
  ADD COLUMN IF NOT EXISTS locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS locality text;
CREATE INDEX IF NOT EXISTS idx_bulletins_locality_id
  ON public.bulletins (locality_id);

ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_vehicle_listings_locality_id
  ON public.vehicle_listings (locality_id);

ALTER TABLE public.marketplace_products
  ADD COLUMN IF NOT EXISTS locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_marketplace_products_locality_id
  ON public.marketplace_products (locality_id);

-- Non-destructive backfill of locality_id where text locality matches hub_localities
DO $$
DECLARE
  v_ccpur_id uuid;
BEGIN
  SELECT id INTO v_ccpur_id FROM public.service_hubs WHERE slug = 'churachandpur' LIMIT 1;

  UPDATE public.listings l
  SET locality_id = hl.id
  FROM public.hub_localities hl
  WHERE l.locality_id IS NULL
    AND l.locality IS NOT NULL
    AND trim(l.locality) <> ''
    AND hl.hub_id = COALESCE(l.hub_id, v_ccpur_id)
    AND hl.status <> 'merged'
    AND (
      lower(trim(hl.display_name)) = lower(trim(split_part(l.locality, ',', 1)))
      OR lower(hl.slug) = lower(trim(regexp_replace(split_part(l.locality, ',', 1), '[^a-zA-Z0-9]+', '_', 'g')))
    );

  UPDATE public.profiles p
  SET
    locality_id = COALESCE(p.locality_id, p.default_locality_id),
    default_locality_id = COALESCE(p.default_locality_id, p.locality_id)
  WHERE (p.locality_id IS NULL AND p.default_locality_id IS NOT NULL)
     OR (p.default_locality_id IS NULL AND p.locality_id IS NOT NULL);
END;
$$;

-- Widen target_scope on promo_codes, app_announcements, app_banners, featured_slots
-- to include 'localities' + add target_locality_ids uuid[] with GIN index
DO $$
DECLARE
  v_tbl text;
  v_old_con text;
  v_new_con text;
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
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS target_locality_ids uuid[] NOT NULL DEFAULT %L::uuid[]',
      v_tbl,
      '{}'
    );

    v_old_con := format('chk_%s_target_scope_v30b', v_tbl);
    v_new_con := format('chk_%s_target_scope_v30c', v_tbl);

    EXECUTE format(
      'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
      v_tbl,
      v_old_con
    );
    EXECUTE format(
      'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
      v_tbl,
      v_new_con
    );

    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (target_scope IN (%L, %L, %L, %L, %L, %L))',
      v_tbl,
      v_new_con,
      'all',
      'hubs',
      'localities',
      'categories',
      'listings',
      'products'
    );

    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I USING GIN (target_locality_ids)',
      format('idx_%s_target_locality_ids_gin', v_tbl),
      v_tbl
    );
  END LOOP;
END;
$$;

-- =============================================================================
-- §5. Upgrade `public.validate_and_apply_promo(uuid, text)` with L1->L2 Locality
--     Targeting Support (uses `auth.uid()` and `auth.jwt() ->> 'role'` only)
-- =============================================================================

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
  v_ctx_locality_id uuid := NULL;
  v_ctx_category_ids uuid[] := '{}'::uuid[];
  v_ctx_product_ids uuid[] := '{}'::uuid[];
  v_expanded_target_localities uuid[] := '{}'::uuid[];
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

  -- Derive listing hub, locality & category hierarchy (L1/L2/L3) if we have a listing
  IF v_ctx_listing_id IS NOT NULL THEN
    SELECT l.hub_id, l.category_id, l.locality_id
      INTO v_ctx_hub_id, v_cat_id, v_ctx_locality_id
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

  -- Fallback locality context from user profile when order is not tied to a single listing
  IF v_ctx_locality_id IS NULL AND v_intent.user_id IS NOT NULL THEN
    SELECT COALESCE(p.locality_id, p.default_locality_id)
      INTO v_ctx_locality_id
    FROM public.profiles p
    WHERE p.id = v_intent.user_id;
  END IF;

  -- Enforce entity-level target_scope strictly
  IF v_scope = 'hubs' THEN
    IF v_ctx_hub_id IS NULL
       OR NOT (v_ctx_hub_id = ANY(coalesce(v_promo.target_hub_ids, '{}'::uuid[]))) THEN
      RAISE EXCEPTION 'Promo code "%" applies only to selected service hubs.', v_clean_code
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF v_scope = 'localities' THEN
    -- Expand any targeted L1 Areas to also include their L2 Sub-Localities
    SELECT COALESCE(array_agg(DISTINCT exp_id), '{}'::uuid[])
      INTO v_expanded_target_localities
    FROM unnest(coalesce(v_promo.target_locality_ids, '{}'::uuid[])) AS t_id,
         unnest(public.expand_locality_ids(t_id)) AS exp_id;

    IF v_ctx_locality_id IS NULL
       OR NOT (v_ctx_locality_id = ANY(v_expanded_target_localities)) THEN
      RAISE EXCEPTION 'Promo code "%" applies only to selected localities.', v_clean_code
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
-- §6. AUDIT LOG
-- =============================================================================

DO $$
BEGIN
  IF to_regprocedure('public.write_audit_log(uuid, text, text, text, text, jsonb)') IS NOT NULL THEN
    PERFORM public.write_audit_log(
      NULL,
      'system',
      'v30c_nested_localities_2level',
      'hub_localities',
      'v30c_migration',
      jsonb_build_object(
        'sprint', 'v30c',
        'hierarchy', 'Hub -> L1 Area -> L2 Sub-Locality',
        'helper_rpc', 'expand_locality_ids(uuid)',
        'target_scope_widened', 'localities'
      )
    );
  END IF;
END;
$$;

COMMIT;
