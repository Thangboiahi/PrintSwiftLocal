-- v40-P2: Civic 12-8-4 cap, pay-per pass consumption on activation, Sangam area unit.
-- Idempotent: safe to re-run.
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. C10-02: allow the Manipur Sangam unit (27,225 sq.ft) in profile prefs.
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_area_unit_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_area_unit_check
  CHECK (area_unit IS NULL OR area_unit IN ('sqm', 'sqft', 'acre', 'hectare', 'sangam'));

-- ---------------------------------------------------------------------------
-- 2. D-16: civic_institution_free = 12 notices / month, 8 live, 4 images each,
--    complimentary annual (365 d) term. Columns and the entitlements JSON agree.
-- ---------------------------------------------------------------------------
UPDATE public.subscription_plans
SET
  monthly_bulletin_posts = 12,
  max_monthly_posts      = 12,
  max_active_bulletins   = 8,
  max_images_per_post    = 4,
  duration_days          = 365,
  billing_cycle          = 'annual',
  entitlements = COALESCE(entitlements, '{}'::jsonb)
    || jsonb_build_object(
         'bulletins', jsonb_build_object(
           'enabled', true,
           'limit', 12,
           'monthly_limit', 12,
           'max_active', 8,
           'max_images_per_post', 4
         )
       )
WHERE slug = 'civic_institution_free';

-- ---------------------------------------------------------------------------
-- 3. Civic image cap also applies when a rep edits a live notice's images.
--    (enforce_bulletin_quota only runs on INSERT / activation.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_civic_bulletin_image_cap_v40p2()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_role text;
  v_is_hub_mgr boolean := false;
  v_is_civic_rep boolean := false;
  v_cap integer := 4;
BEGIN
  IF NEW.linked_listing_id IS NULL
     OR coalesce(array_length(NEW.image_urls, 1), 0) <= coalesce(array_length(OLD.image_urls, 1), 0) THEN
    RETURN NEW;
  END IF;

  SELECT lower(coalesce(role, 'visitor')) INTO v_role
  FROM public.profiles WHERE id = NEW.author_id;
  IF v_role IN ('admin', 'super_admin') THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.hub_managers hm
    WHERE hm.profile_id = NEW.author_id
      AND hm.is_active = true
      AND (NEW.hub_id IS NULL OR hm.hub_id = NEW.hub_id)
  ) INTO v_is_hub_mgr;
  IF v_is_hub_mgr THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.listing_civic_profiles lcp
    JOIN public.listings l ON l.id = lcp.listing_id
    WHERE lcp.listing_id = NEW.linked_listing_id
      AND (l.listing_vertical = 'public_civic' OR l.is_civic_record = true)
      AND NEW.author_id = ANY(COALESCE(lcp.authorized_publisher_ids, '{}'::uuid[]))
  ) INTO v_is_civic_rep;
  IF NOT v_is_civic_rep THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(sp.max_images_per_post, 4) INTO v_cap
  FROM public.subscription_plans sp
  WHERE sp.slug = 'civic_institution_free'
  LIMIT 1;
  v_cap := COALESCE(v_cap, 4);

  IF coalesce(array_length(NEW.image_urls, 1), 0) > v_cap THEN
    RAISE EXCEPTION 'Official institutional notices allow at most % images per post.', v_cap
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_civic_bulletin_image_cap_v40p2() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_civic_bulletin_image_cap_v40p2 ON public.bulletins;
CREATE TRIGGER trg_guard_civic_bulletin_image_cap_v40p2
  BEFORE UPDATE OF image_urls ON public.bulletins
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_civic_bulletin_image_cap_v40p2();

-- ---------------------------------------------------------------------------
-- 4. consume_bulletin_post_pass parity with D-01: a pay-per bulletin inserted
--    as pending_payment / draft reserves its pass in enforce_bulletin_quota()
--    only when it activates, so the pass must also be consumed on that UPDATE.
--    Insert-time rows that start pending never set app.bulletin_pass_id, and the
--    WHEN clause only matches the pending/draft -> live transition, so a pass is
--    never consumed twice. The function itself is unchanged and only marks an
--    'available' pass as used.
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_consume_bulletin_post_pass_on_activate ON public.bulletins;
CREATE TRIGGER trg_consume_bulletin_post_pass_on_activate
  AFTER UPDATE OF status ON public.bulletins
  FOR EACH ROW
  WHEN (
    OLD.status IN ('pending_payment', 'draft')
    AND NEW.status IN ('published', 'pending_review')
  )
  EXECUTE FUNCTION public.consume_bulletin_post_pass();

COMMIT;
