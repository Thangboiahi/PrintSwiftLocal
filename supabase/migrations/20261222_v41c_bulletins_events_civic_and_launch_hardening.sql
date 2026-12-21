-- =============================================================================
-- Migration: v41c — Bulletins, Ticketed Events, Civic & Pre-Launch Hardening
-- =============================================================================
-- 1. Hardens public.cleanup_orphaned_media(): sets explicit search_path and
--    revokes EXECUTE from PUBLIC/anon/authenticated (service_role only).
-- 2. Updates public.guard_bulletin_youtube_entitlement_v21b() so authorized
--    civic institution reps inherit civic_institution_free.allow_youtube.
-- 3. Reconciles civic_institution_free limits & highlights metadata to match
--    the actual enforced caps (12 monthly / 8 active / 4 images).
-- 4. Points civic correction resolution notifications directly to
--    /explore?civic=<listing_id> (avoids redirect hop through /listing/<id>).
-- =============================================================================

BEGIN;

-- 1. Harden public.cleanup_orphaned_media() (SECURITY DEFINER search_path + grants)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'cleanup_orphaned_media'
      AND pg_get_function_identity_arguments(p.oid) = ''
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
      AND pg_has_role(current_user, p.proowner, 'MEMBER')
  ) THEN
    EXECUTE 'ALTER FUNCTION public.cleanup_orphaned_media() SET search_path = public, storage, pg_temp';
    EXECUTE 'REVOKE ALL ON FUNCTION public.cleanup_orphaned_media() FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.cleanup_orphaned_media() TO service_role';
  END IF;
END $$;

-- 2. Allow authorized civic reps to use YouTube embeds when civic_institution_free.allow_youtube = true
CREATE OR REPLACE FUNCTION public.guard_bulletin_youtube_entitlement_v21b()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := COALESCE(auth.uid(), NEW.author_id);
  v_ent jsonb;
  v_allow_yt boolean := false;
  v_has_paid_boost boolean := false;
  v_is_civic_rep boolean := false;
  v_civic_allow_yt boolean := false;
BEGIN
  IF NEW.youtube_video_id IS NULL OR trim(NEW.youtube_video_id) = '' THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.status, 'published') <> 'published' THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND (public.is_pnd_admin(auth.uid()) OR public.is_hub_manager_for(NEW.hub_id)) THEN
    RETURN NEW;
  END IF;

  -- 1. Authorized civic institution representative check
  IF NEW.linked_listing_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.listing_civic_profiles lcp
      JOIN public.listings l ON l.id = lcp.listing_id
      WHERE lcp.listing_id = NEW.linked_listing_id
        AND (l.listing_vertical = 'public_civic' OR l.is_civic_record = true)
        AND COALESCE(NEW.author_id, v_uid) = ANY(COALESCE(lcp.authorized_publisher_ids, '{}'::uuid[]))
    ) INTO v_is_civic_rep;

    IF v_is_civic_rep THEN
      SELECT COALESCE(sp.allow_youtube, true)
        INTO v_civic_allow_yt
      FROM public.subscription_plans sp
      WHERE sp.slug = 'civic_institution_free'
      LIMIT 1;
      IF COALESCE(v_civic_allow_yt, true) THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;

  -- 2. Active subscription entitlement (features.youtube_embed or plan.allow_youtube)
  v_ent := public.get_effective_entitlements(COALESCE(NEW.author_id, v_uid), NEW.linked_listing_id);
  v_allow_yt := COALESCE((v_ent->'features'->>'youtube_embed')::boolean, false);

  IF NOT v_allow_yt THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.user_subscriptions us
      JOIN public.subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = COALESCE(NEW.author_id, v_uid)
        AND us.status IN ('active', 'trialing')
        AND COALESCE(us.ends_at, us.expires_at) > now()
        AND sp.is_active = true
        AND COALESCE(sp.allow_youtube, false) = true
    ) INTO v_allow_yt;
  END IF;

  IF v_allow_yt THEN
    RETURN NEW;
  END IF;

  -- 3. Paid Pay-Per order containing 'youtube_boost' add-on
  SELECT EXISTS (
    SELECT 1
    FROM public.pay_per_orders ppo
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(ppo.quote_breakdown->'selected_addons') = 'array'
          THEN ppo.quote_breakdown->'selected_addons'
        ELSE '[]'::jsonb
      END
    ) AS addon
    WHERE ppo.target_table = 'bulletins'
      AND ppo.target_id = NEW.id
      AND ppo.status = 'paid'
      AND (addon->>'id') = 'youtube_boost'
  ) INTO v_has_paid_boost;

  IF v_has_paid_boost THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'YouTube video embeds require an eligible plan or the Pay-Per YouTube Video Embed Boost add-on.'
    USING ERRCODE = '42501';
END;
$function$;

-- 3. Reconcile civic_institution_free limits & highlights with enforced DB caps (12/8/4)
UPDATE public.subscription_plans
SET
  limits = jsonb_build_object(
    'max_listings', 0,
    'max_active_bulletins', 8,
    'max_monthly_bulletins', 12
  ),
  highlights = ARRAY[
    'Free community notices, programs & public circulars (₹0)',
    'Up to 12 monthly posts (8 simultaneously active)',
    'Up to 4 images + YouTube video embeds per notice',
    'Displays Official Verified Institution badge linked to map card'
  ]::text[],
  updated_at = now()
WHERE slug = 'civic_institution_free';

-- 4. Direct /explore?civic=<id> deep link for civic correction resolution notifications
CREATE OR REPLACE FUNCTION public.trg_fn_notify_civic_correction_resolution_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_listing_title text;
  v_title text;
  v_msg text;
  v_action text;
BEGIN
  IF NEW.reporter_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF lower(COALESCE(NEW.status, '')) NOT IN ('approved', 'resolved', 'rejected') THEN
    RETURN NEW;
  END IF;

  SELECT title INTO v_listing_title
  FROM public.listings
  WHERE id = NEW.listing_id;

  v_action := '/explore?civic=' || NEW.listing_id::text;

  IF lower(NEW.status) = 'rejected' THEN
    v_title := 'Update on your civic correction';
    v_msg := 'Your correction for "' || COALESCE(v_listing_title, 'this public record') || '" was reviewed.'
      || CASE WHEN NULLIF(trim(COALESCE(NEW.reviewer_note, '')), '') IS NOT NULL
              THEN ' Note: ' || left(trim(NEW.reviewer_note), 180)
              ELSE ' Thank you for contributing to public accuracy.'
         END;
  ELSE
    v_title := 'Civic correction approved — thank you!';
    v_msg := 'Your suggested update for "' || COALESCE(v_listing_title, 'this public record') || '" has been verified and applied.'
      || CASE WHEN NULLIF(trim(COALESCE(NEW.reviewer_note, '')), '') IS NOT NULL
              THEN ' Note: ' || left(trim(NEW.reviewer_note), 180)
              ELSE ''
         END;
  END IF;

  BEGIN
    INSERT INTO public.notifications (
      user_id,
      recipient_id,
      title,
      message,
      type,
      category,
      is_read,
      action_url,
      metadata
    )
    VALUES (
      NEW.reporter_id,
      NEW.reporter_id,
      v_title,
      v_msg,
      'moderation',
      'system',
      false,
      v_action,
      jsonb_build_object(
        'source', 'civic_correction_reports',
        'report_id', NEW.id,
        'listing_id', NEW.listing_id,
        'status', NEW.status
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
END;
$function$;

COMMIT;
