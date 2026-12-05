-- =============================================================================
-- Migration: 20261206_phase_i1_interactions_and_follow_alerts.sql
-- Purpose:
--   Phase I-1 — Interaction Consolidation:
--   1. Widen public.user_saved_items.item_type CHECK constraint to allow
--      ('listing', 'property', 'product', 'dish', 'bulletin', 'vehicle').
--   2. Safe follower-count helper RPCs (`get_listing_follower_count` and
--      `get_owner_follower_count`) for public listing headers & owner overview.
--   3. Idempotent follower bell-notification fan-out (`notify_followers_on_bulletin_publish`
--      + AFTER INSERT OR UPDATE OF status trigger on `public.bulletins`) when a
--      followed business or publisher publishes a new Bulletin / Offer / Event.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Widen user_saved_items.item_type CHECK constraint
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_con record;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'user_saved_items'
  ) THEN
    FOR v_con IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'user_saved_items'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%item_type%'
    LOOP
      EXECUTE format(
        'ALTER TABLE public.user_saved_items DROP CONSTRAINT IF EXISTS %I;',
        v_con.conname
      );
    END LOOP;

    ALTER TABLE public.user_saved_items
      ADD CONSTRAINT user_saved_items_item_type_check
      CHECK (
        item_type IN (
          'listing',
          'property',
          'product',
          'dish',
          'bulletin',
          'vehicle'
        )
      );
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Safe Follower Count Helper RPCs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_listing_follower_count(
  p_listing_id uuid
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  IF p_listing_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT COUNT(*)::integer
  INTO v_count
  FROM public.user_follows uf
  WHERE uf.target_type = 'shop_listing'
    AND uf.target_id = p_listing_id;

  RETURN COALESCE(v_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.get_listing_follower_count(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_listing_follower_count(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_owner_follower_count(
  p_owner_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_listing_followers integer := 0;
  v_author_followers integer := 0;
  v_unique_followers integer := 0;
BEGIN
  IF p_owner_id IS NULL THEN
    RETURN jsonb_build_object(
      'listing_followers', 0,
      'author_followers', 0,
      'unique_followers', 0
    );
  END IF;

  SELECT COUNT(*)::integer
  INTO v_listing_followers
  FROM public.user_follows uf
  JOIN public.listings l ON l.id = uf.target_id
  WHERE uf.target_type = 'shop_listing'
    AND l.owner_id = p_owner_id;

  SELECT COUNT(*)::integer
  INTO v_author_followers
  FROM public.user_follows uf
  WHERE uf.target_type = 'author'
    AND uf.target_id = p_owner_id;

  SELECT COUNT(DISTINCT uf.follower_id)::integer
  INTO v_unique_followers
  FROM public.user_follows uf
  LEFT JOIN public.listings l
    ON uf.target_type = 'shop_listing'
   AND l.id = uf.target_id
  WHERE (uf.target_type = 'author' AND uf.target_id = p_owner_id)
     OR (uf.target_type = 'shop_listing' AND l.owner_id = p_owner_id);

  RETURN jsonb_build_object(
    'listing_followers', COALESCE(v_listing_followers, 0),
    'author_followers', COALESCE(v_author_followers, 0),
    'unique_followers', COALESCE(v_unique_followers, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_follower_count(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_owner_follower_count(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Follower Bell-Notification Fan-Out on Bulletin / Offer / Event Publish
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_followers_on_bulletin_publish(
  p_bulletin_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_b record;
  v_publisher_label text;
  v_category_label text;
  v_deep_link text;
  v_inserted integer := 0;
BEGIN
  IF p_bulletin_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT
    b.id,
    b.author_id,
    b.linked_listing_id,
    b.title,
    b.category,
    b.status,
    l.title AS listing_title,
    p.full_name AS author_name
  INTO v_b
  FROM public.bulletins b
  LEFT JOIN public.listings l ON l.id = b.linked_listing_id
  LEFT JOIN public.profiles p ON p.id = b.author_id
  WHERE b.id = p_bulletin_id;

  IF NOT FOUND OR COALESCE(v_b.status, '') <> 'published' THEN
    RETURN 0;
  END IF;

  v_publisher_label := COALESCE(
    NULLIF(btrim(v_b.listing_title), ''),
    NULLIF(btrim(v_b.author_name), ''),
    'Followed Publisher'
  );

  v_category_label := CASE LOWER(COALESCE(v_b.category, 'announcement'))
    WHEN 'ad' THEN 'Offer'
    WHEN 'event' THEN 'Event'
    WHEN 'job' THEN 'Job Notice'
    ELSE 'Bulletin'
  END;

  v_deep_link := '/bulletin?post=' || v_b.id::text;

  INSERT INTO public.notifications (
    user_id,
    title,
    message,
    type,
    category,
    is_read,
    action_link,
    metadata
  )
  SELECT DISTINCT
    uf.follower_id,
    'New ' || v_category_label || ' from ' || v_publisher_label,
    COALESCE(v_b.title, 'Tap to view the new community post on DD oodle.'),
    'bulletin',
    'bulletins_moderation',
    false,
    v_deep_link,
    jsonb_build_object(
      'bulletin_id', v_b.id::text,
      'author_id', v_b.author_id::text,
      'linked_listing_id', COALESCE(v_b.linked_listing_id::text, ''),
      'action_link', v_deep_link,
      'source', 'follow_alert'
    )
  FROM public.user_follows uf
  LEFT JOIN public.profiles fp ON fp.id = uf.follower_id
  WHERE uf.follower_id <> v_b.author_id
    AND (
      (uf.target_type = 'author' AND uf.target_id = v_b.author_id)
      OR (
        v_b.linked_listing_id IS NOT NULL
        AND uf.target_type = 'shop_listing'
        AND uf.target_id = v_b.linked_listing_id
      )
      OR (
        uf.target_type = 'shop_listing'
        AND EXISTS (
          SELECT 1
          FROM public.listings ol
          WHERE ol.id = uf.target_id
            AND ol.owner_id = v_b.author_id
            AND ol.category <> 'real_estate'
            AND COALESCE(ol.listing_vertical, '') NOT IN ('real_estate', 'public_civic')
        )
      )
    )
    AND COALESCE(
      (fp.notification_preferences ->> 'bulletins_moderation')::boolean,
      true
    ) = true
    AND NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.user_id = uf.follower_id
        AND n.metadata ->> 'bulletin_id' = v_b.id::text
    );

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN COALESCE(v_inserted, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.notify_followers_on_bulletin_publish(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_followers_on_bulletin_publish(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_notify_followers_on_bulletin_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'published'
     AND (TG_OP = 'INSERT' OR COALESCE(OLD.status, '') <> 'published') THEN
    PERFORM public.notify_followers_on_bulletin_publish(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_followers_on_bulletin_publish ON public.bulletins;
CREATE TRIGGER trg_notify_followers_on_bulletin_publish
  AFTER INSERT OR UPDATE OF status ON public.bulletins
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_followers_on_bulletin_publish();

COMMIT;
