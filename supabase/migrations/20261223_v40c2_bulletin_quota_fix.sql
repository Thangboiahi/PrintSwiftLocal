-- v40c2 — Ch 6 bulletin blockers
--  1. enforce_bulletin_quota(): hub_managers has no user_id column; match on profile_id
--     (AGENTS.md §3.2). The old predicate raised 42703 on every non-admin bulletin insert.
--  2. Tighten the civic_institution_free cap: 12 notices / month, 8 active, max 4 images
--     (~43% less free egress than 30/15/6). The civic-representative path now reads the
--     caps from the civic_institution_free plan row, with these values as fallbacks.
-- Idempotent: CREATE OR REPLACE + UPDATE by slug.
BEGIN;

UPDATE public.subscription_plans
   SET max_active_bulletins   = 8,
       monthly_bulletin_posts = 12,
       max_monthly_posts      = 12,
       max_images_per_post    = 4
 WHERE slug = 'civic_institution_free';

CREATE OR REPLACE FUNCTION public.enforce_bulletin_quota()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_author_role text;
  v_is_hub_mgr boolean := false;
  v_is_civic_rep boolean := false;
  v_plan record;
  v_pass record;
  v_active_count integer := 0;
  v_monthly_count integer := 0;
  v_image_count integer := 0;
  v_civic_monthly integer := 12;
  v_civic_active integer := 8;
  v_civic_images integer := 4;
BEGIN
  PERFORM set_config('app.bulletin_pass_id', '', true);

  -- Unpaid drafts consume no quota: the composer saves a pending_payment row first and then
  -- opens Pay-Per checkout. Activation is re-checked below (UPDATE path).
  IF TG_OP = 'INSERT' AND NEW.status IN ('pending_payment', 'draft') THEN
    RETURN NEW;
  END IF;

  -- Status activation by someone other than the author (pay-per approval, hub/admin
  -- moderation) is governed by those flows; only an author self-activating is quota-checked.
  IF TG_OP = 'UPDATE' AND auth.uid() IS DISTINCT FROM NEW.author_id THEN
    RETURN NEW;
  END IF;

  SELECT lower(coalesce(role, 'visitor'))
    INTO v_author_role
  FROM public.profiles
  WHERE id = NEW.author_id;

  -- 1. Admins & Superadmins bypass commercial quotas
  IF v_author_role IN ('admin', 'super_admin') THEN
    RETURN NEW;
  END IF;

  -- 1b. Active Hub Managers posting official notices for their assigned hub
  SELECT EXISTS (
    SELECT 1
    FROM public.hub_managers hm
    WHERE hm.profile_id = NEW.author_id
      AND hm.is_active = true
      AND (NEW.hub_id IS NULL OR hm.hub_id = NEW.hub_id)
  ) INTO v_is_hub_mgr;

  IF v_is_hub_mgr THEN
    RETURN NEW;
  END IF;

  -- 1c. Verified representative posting a bulletin linked to their civic listing
  IF NEW.linked_listing_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.listing_civic_profiles lcp
      JOIN public.listings l ON l.id = lcp.listing_id
      WHERE lcp.listing_id = NEW.linked_listing_id
        AND (l.listing_vertical = 'public_civic' OR l.is_civic_record = true)
        AND NEW.author_id = ANY(COALESCE(lcp.authorized_publisher_ids, '{}'::uuid[]))
    ) INTO v_is_civic_rep;

    IF v_is_civic_rep THEN
      SELECT COALESCE(sp.monthly_bulletin_posts, sp.max_monthly_posts, 12),
             COALESCE(sp.max_active_bulletins, 8),
             COALESCE(sp.max_images_per_post, 4)
        INTO v_civic_monthly, v_civic_active, v_civic_images
      FROM public.subscription_plans sp
      WHERE sp.slug = 'civic_institution_free'
      LIMIT 1;
      v_civic_monthly := COALESCE(v_civic_monthly, 12);
      v_civic_active  := COALESCE(v_civic_active, 8);
      v_civic_images  := COALESCE(v_civic_images, 4);

      SELECT count(*)
        INTO v_monthly_count
      FROM public.bulletins b
      WHERE b.author_id = NEW.author_id
        AND b.id <> NEW.id
        AND b.linked_listing_id = NEW.linked_listing_id
        AND b.created_at >= date_trunc('month', now());

      IF v_monthly_count >= v_civic_monthly THEN
        RAISE EXCEPTION 'Monthly official notice cap (%/month) reached for this institution.', v_civic_monthly
          USING ERRCODE = 'P0001';
      END IF;

      SELECT count(*)
        INTO v_active_count
      FROM public.bulletins b
      WHERE b.author_id = NEW.author_id
        AND b.id <> NEW.id
        AND b.linked_listing_id = NEW.linked_listing_id
        AND b.status IN ('published', 'pending_review')
        AND (b.expires_at IS NULL OR b.expires_at > now());

      IF v_active_count >= v_civic_active THEN
        RAISE EXCEPTION 'Active official notice cap (% live) reached for this institution. Archive an older notice first.', v_civic_active
          USING ERRCODE = 'P0001';
      END IF;

      v_image_count := coalesce(array_length(NEW.image_urls, 1), 0);
      IF v_image_count > v_civic_images THEN
        RAISE EXCEPTION 'Official institutional notices allow at most % images per post.', v_civic_images
          USING ERRCODE = 'P0001';
      END IF;

      RETURN NEW;
    END IF;
  END IF;

  -- 2. Active subscription with remaining quota
  SELECT
    sp.id,
    sp.name,
    sp.max_active_bulletins,
    COALESCE(sp.monthly_bulletin_posts, sp.max_monthly_posts, 0) AS max_monthly_posts,
    sp.max_images_per_post,
    sp.allow_youtube
  INTO v_plan
  FROM public.user_subscriptions us
  INNER JOIN public.subscription_plans sp ON sp.id = us.plan_id
  WHERE us.user_id = NEW.author_id
    AND us.status IN ('active', 'trialing')
    AND COALESCE(us.ends_at, us.expires_at) > now()
    AND sp.is_active = true
  ORDER BY COALESCE(us.ends_at, us.expires_at) DESC NULLS FIRST
  LIMIT 1;

  IF FOUND THEN
    SELECT count(*)
      INTO v_active_count
    FROM public.bulletins b
    WHERE b.author_id = NEW.author_id
        AND b.id <> NEW.id
      AND b.status = 'published'
      AND (b.expires_at IS NULL OR b.expires_at > now());

    SELECT count(*)
      INTO v_monthly_count
    FROM public.bulletins b
    WHERE b.author_id = NEW.author_id
        AND b.id <> NEW.id
      AND b.created_at >= date_trunc('month', now());

    IF v_active_count < v_plan.max_active_bulletins
       AND v_monthly_count < v_plan.max_monthly_posts THEN
      v_image_count := coalesce(array_length(NEW.image_urls, 1), 0);
      IF v_image_count > v_plan.max_images_per_post THEN
        RAISE EXCEPTION 'Image attachment limit exceeded: % plan allows at most % images per bulletin.',
          v_plan.name, v_plan.max_images_per_post
          USING ERRCODE = 'P0001';
      END IF;

      IF NEW.youtube_video_id IS NOT NULL AND coalesce(v_plan.allow_youtube, false) = false THEN
        RAISE EXCEPTION 'YouTube embeds are not included in your current % subscription plan.',
          v_plan.name
          USING ERRCODE = 'P0001';
      END IF;

      RETURN NEW;
    END IF;
  END IF;

  -- 3. Fallback: verified available Pay-Per-Post pass
  SELECT bp.id, bp.duration_days
    INTO v_pass
  FROM public.bulletin_post_passes bp
  WHERE bp.user_id = NEW.author_id
    AND bp.status = 'available'
    AND bp.used_bulletin_id IS NULL
  ORDER BY bp.created_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF FOUND THEN
    NEW.expires_at := coalesce(
      NEW.expires_at,
      now() + (v_pass.duration_days || ' days')::interval
    );
    PERFORM set_config('app.bulletin_pass_id', v_pass.id::text, true);
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Active subscription or verified Pay-Per-Post pass required.'
    USING ERRCODE = 'P0001';
END;
$function$;


-- 3. Authors cannot read who follows them (user_follows RLS = follower-only), and the
--    advertiser desk queried a nonexistent target_author_id column (HTTP 400).
--    Expose a narrow, self-scoped follower list: first name + timestamp only.
CREATE OR REPLACE FUNCTION public.get_my_author_followers(p_limit integer DEFAULT 20)
 RETURNS TABLE (follow_id uuid, follower_name text, created_at timestamptz, total_count bigint)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT uf.id,
         COALESCE(NULLIF(split_part(trim(p.full_name), ' ', 1), ''), 'Local Reader'),
         uf.created_at,
         count(*) OVER ()
    FROM public.user_follows uf
    LEFT JOIN public.profiles p ON p.id = uf.follower_id
   WHERE uf.target_type = 'author'
     AND uf.target_id = auth.uid()
   ORDER BY uf.created_at DESC
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
$function$;

REVOKE ALL ON FUNCTION public.get_my_author_followers(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_author_followers(integer) TO authenticated;

-- 4. Close the self-activation path: an author flipping their own pending_payment/draft
--    bulletin to published/pending_review is quota-checked exactly like an insert.
DROP TRIGGER IF EXISTS trg_enforce_bulletin_quota_on_activate ON public.bulletins;
CREATE TRIGGER trg_enforce_bulletin_quota_on_activate
  BEFORE UPDATE OF status ON public.bulletins
  FOR EACH ROW
  WHEN (OLD.status IN ('pending_payment', 'draft') AND NEW.status IN ('published', 'pending_review'))
  EXECUTE FUNCTION public.enforce_bulletin_quota();

COMMIT;
