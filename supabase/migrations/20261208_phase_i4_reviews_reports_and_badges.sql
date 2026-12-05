-- =============================================================================
-- DD oodle — Phase I-4: Reviews & Ratings Upgrade, Pick N Drop Driver Ratings,
-- 4-Reason Listing Issue Reports & Submitter Resolution Notifications
-- =============================================================================
-- 100% idempotent, hosted-Supabase safe (never touches extension-owned functions),
-- strict RLS + SECURITY DEFINER RPCs with SET search_path = public, pg_temp and
-- REVOKE ALL FROM PUBLIC.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. PUBLIC.REVIEWS — Verified Customer Badge, Real Estate Agency/Owner Binding,
--    1 Editable Review per User, Civic Block, Owner/Staff Reply & Flagging
-- =============================================================================

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewer_name text,
  ADD COLUMN IF NOT EXISTS author_name text,
  ADD COLUMN IF NOT EXISTS moderation_status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS owner_reply_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_flagged boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS flag_reason text,
  ADD COLUMN IF NOT EXISTS flagged_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS flagged_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_verified_customer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS target_owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Keep legacy author_name and canonical reviewer_name synchronized on existing rows
UPDATE public.reviews
SET
  reviewer_name = COALESCE(NULLIF(trim(reviewer_name), ''), NULLIF(trim(author_name), ''), 'DD oodle Member'),
  author_name = COALESCE(NULLIF(trim(author_name), ''), NULLIF(trim(reviewer_name), ''), 'DD oodle Member')
WHERE reviewer_name IS NULL
   OR author_name IS NULL
   OR reviewer_name IS DISTINCT FROM author_name;

-- Backfill target_owner_id from parent listings
UPDATE public.reviews r
SET target_owner_id = l.owner_id
FROM public.listings l
WHERE r.listing_id = l.id
  AND r.target_owner_id IS NULL
  AND l.owner_id IS NOT NULL;

-- Safely deduplicate any rare duplicate (listing_id, user_id) rows keeping the most recent
WITH ranked AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY listing_id, user_id
      ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
    ) AS rn
  FROM public.reviews
  WHERE user_id IS NOT NULL
)
DELETE FROM public.reviews
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_listing_user_i4
  ON public.reviews (listing_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_target_owner_created_i4
  ON public.reviews (target_owner_id, created_at DESC)
  WHERE target_owner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_verified_listing_i4
  ON public.reviews (listing_id, is_verified_customer, created_at DESC);

-- Helper: checks whether a user has a completed/verified transaction with a listing or owner
CREATE OR REPLACE FUNCTION public.check_is_verified_customer_i4(
  p_user_id uuid,
  p_listing_id uuid,
  p_owner_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id uuid := p_owner_id;
  v_found boolean := false;
BEGIN
  IF p_user_id IS NULL OR p_listing_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_owner_id IS NULL THEN
    SELECT l.owner_id INTO v_owner_id
    FROM public.listings l
    WHERE l.id = p_listing_id;
  END IF;

  -- 1. Completed Shop order
  IF to_regclass('public.shop_orders') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.shop_orders so
      WHERE so.customer_id = p_user_id
        AND so.listing_id = p_listing_id
        AND lower(COALESCE(so.order_status, '')) = 'completed'
    ) INTO v_found;
    IF v_found THEN RETURN true; END IF;
  END IF;

  -- 2. Completed Restaurant / Food order
  IF to_regclass('public.restaurant_orders') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.restaurant_orders ro
      WHERE ro.customer_id = p_user_id
        AND ro.listing_id = p_listing_id
        AND lower(COALESCE(ro.kitchen_status, '')) = 'completed'
    ) INTO v_found;
    IF v_found THEN RETURN true; END IF;
  END IF;

  -- 3. Completed / Collected Print order
  IF to_regclass('public.print_orders') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.print_orders po
      WHERE po.customer_id = p_user_id
        AND po.listing_id = p_listing_id
        AND lower(COALESCE(po.fulfillment_status, '')) IN ('collected', 'completed', 'delivered')
    ) INTO v_found;
    IF v_found THEN RETURN true; END IF;
  END IF;

  -- 4. Checked-in / Completed Resource / Stay / Venue booking
  IF to_regclass('public.resource_bookings') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.resource_bookings rb
      WHERE rb.customer_id = p_user_id
        AND rb.listing_id = p_listing_id
        AND lower(COALESCE(rb.booking_status, '')) IN ('checked_in', 'completed')
    ) INTO v_found;
    IF v_found THEN RETURN true; END IF;
  END IF;

  -- 5. Approved / Accepted / Completed Property Visit Request (for this listing or owner portfolio)
  IF to_regclass('public.property_visit_requests') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.property_visit_requests pvr
      JOIN public.listings l ON l.id = pvr.listing_id
      WHERE pvr.requester_id = p_user_id
        AND lower(COALESCE(pvr.status, '')) IN ('approved', 'accepted', 'completed')
        AND (
          pvr.listing_id = p_listing_id
          OR (v_owner_id IS NOT NULL AND l.owner_id = v_owner_id)
        )
    ) INTO v_found;
    IF v_found THEN RETURN true; END IF;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.check_is_verified_customer_i4(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_is_verified_customer_i4(uuid, uuid, uuid) TO authenticated;

-- BEFORE INSERT OR UPDATE trigger on public.reviews:
-- - Blocks civic/public listings
-- - Stamps target_owner_id & server-computed is_verified_customer
-- - Protects reviewer vs owner field boundaries on direct UPDATE
CREATE OR REPLACE FUNCTION public.trg_fn_reviews_guard_and_stamp_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_listing record;
  v_uid uuid := auth.uid();
  v_is_admin boolean := false;
BEGIN
  SELECT id, owner_id, listing_vertical, COALESCE(is_civic_record, false) AS is_civic_record
  INTO v_listing
  FROM public.listings
  WHERE id = NEW.listing_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_listing.listing_vertical = 'public_civic' OR v_listing.is_civic_record THEN
    RAISE EXCEPTION 'Reviews are disabled on public and civic listings.' USING ERRCODE = '42501';
  END IF;

  NEW.target_owner_id := v_listing.owner_id;
  NEW.updated_at := now();

  -- Keep reviewer_name and author_name mirrored on every insert/update
  IF COALESCE(NULLIF(trim(NEW.reviewer_name), ''), NULLIF(trim(NEW.author_name), '')) IS NOT NULL THEN
    NEW.reviewer_name := COALESCE(NULLIF(trim(NEW.reviewer_name), ''), NULLIF(trim(NEW.author_name), ''));
    NEW.author_name := NEW.reviewer_name;
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_admin := public.is_pnd_admin(v_uid);
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS NULL AND v_uid IS NOT NULL THEN
      NEW.user_id := v_uid;
    END IF;
    NEW.is_verified_customer := public.check_is_verified_customer_i4(
      NEW.user_id,
      NEW.listing_id,
      v_listing.owner_id
    );
    IF current_user IN ('authenticated', 'anon') AND NOT v_is_admin THEN
      NEW.owner_reply := NULL;
      NEW.moderation_status := 'approved';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  NEW.user_id := OLD.user_id;
  NEW.listing_id := OLD.listing_id;
  NEW.is_verified_customer := public.check_is_verified_customer_i4(
    OLD.user_id,
    OLD.listing_id,
    v_listing.owner_id
  );

  IF current_user IN ('authenticated', 'anon') AND v_uid IS NOT NULL AND NOT v_is_admin THEN
    IF OLD.user_id = v_uid THEN
      -- Reviewer editing own rating/comment cannot forge owner_reply or moderation fields
      NEW.owner_reply := OLD.owner_reply;
      NEW.owner_reply_updated_at := OLD.owner_reply_updated_at;
      NEW.moderation_status := OLD.moderation_status;
      NEW.is_flagged := OLD.is_flagged;
      NEW.flag_reason := OLD.flag_reason;
      NEW.flagged_by := OLD.flagged_by;
      NEW.flagged_at := OLD.flagged_at;
    ELSE
      -- Owner/staff updating reply cannot alter customer's rating/comment
      NEW.rating := OLD.rating;
      NEW.comment := OLD.comment;
      NEW.reviewer_name := OLD.reviewer_name;
      NEW.author_name := OLD.author_name;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Drop superseded v21a review-reply-only trigger so reviewer self-edits and I-4 updates pass cleanly
DROP TRIGGER IF EXISTS trg_guard_review_reply_only_v21a ON public.reviews;

DROP TRIGGER IF EXISTS trg_reviews_guard_and_stamp_i4 ON public.reviews;
CREATE TRIGGER trg_reviews_guard_and_stamp_i4
  BEFORE INSERT OR UPDATE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_reviews_guard_and_stamp_i4();

-- AFTER INSERT / UPDATE / DELETE trigger to keep parent listings.rating & review_count fresh
CREATE OR REPLACE FUNCTION public.trg_fn_reviews_sync_listing_rating_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_listing_id uuid := COALESCE(NEW.listing_id, OLD.listing_id);
  v_avg numeric;
  v_cnt integer;
BEGIN
  IF v_listing_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT
    COALESCE(round(avg(r.rating)::numeric, 1), 0),
    count(*)::integer
  INTO v_avg, v_cnt
  FROM public.reviews r
  WHERE r.listing_id = v_listing_id
    AND COALESCE(r.moderation_status, 'approved') = 'approved';

  BEGIN
    UPDATE public.listings
    SET
      rating = v_avg,
      review_count = v_cnt
    WHERE id = v_listing_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_reviews_sync_listing_rating_i4 ON public.reviews;
CREATE TRIGGER trg_reviews_sync_listing_rating_i4
  AFTER INSERT OR UPDATE OR DELETE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_reviews_sync_listing_rating_i4();

-- RLS policies for reviewer self-edit & self-delete (owners still cannot delete customer reviews)
DROP POLICY IF EXISTS reviews_authenticated_insert_v21a ON public.reviews;
CREATE POLICY reviews_authenticated_insert_v21a
  ON public.reviews
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND user_id = auth.uid()
    AND owner_reply IS NULL
    AND COALESCE(moderation_status, 'approved') = 'approved'
    AND NOT EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = public.reviews.listing_id
        AND (
          l.owner_id = auth.uid()
          OR l.listing_vertical = 'public_civic'
          OR COALESCE(l.is_civic_record, false) = true
        )
    )
  );

DROP POLICY IF EXISTS reviews_author_update_own_i4 ON public.reviews;
CREATE POLICY reviews_author_update_own_i4
  ON public.reviews
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS reviews_author_delete_own_i4 ON public.reviews;
CREATE POLICY reviews_author_delete_own_i4
  ON public.reviews
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid() OR public.is_pnd_admin(auth.uid()));

-- Clean 1-review-per-user upsert RPC (used by ReviewSection & Activity Passbook 1-tap rating)
CREATE OR REPLACE FUNCTION public.upsert_my_listing_review_i4(
  p_listing_id uuid,
  p_rating integer,
  p_comment text DEFAULT '',
  p_reviewer_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_listing record;
  v_name text;
  v_comment text := trim(COALESCE(p_comment, ''));
  v_row public.reviews%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to write a review.' USING ERRCODE = '42501';
  END IF;

  IF p_listing_id IS NULL THEN
    RAISE EXCEPTION 'Listing is required.' USING ERRCODE = '22023';
  END IF;

  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Star rating must be between 1 and 5.' USING ERRCODE = '22023';
  END IF;

  IF char_length(v_comment) > 1500 THEN
    RAISE EXCEPTION 'Review comment must be 1500 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT id, owner_id, title, listing_vertical, COALESCE(is_civic_record, false) AS is_civic_record
  INTO v_listing
  FROM public.listings
  WHERE id = p_listing_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_listing.listing_vertical = 'public_civic' OR v_listing.is_civic_record THEN
    RAISE EXCEPTION 'Reviews are disabled on public and civic listings.' USING ERRCODE = '42501';
  END IF;

  IF v_listing.owner_id IS NOT NULL AND v_listing.owner_id = v_uid THEN
    RAISE EXCEPTION 'Business owners cannot review their own listing.' USING ERRCODE = '42501';
  END IF;

  v_name := NULLIF(trim(COALESCE(p_reviewer_name, '')), '');
  IF v_name IS NULL THEN
    SELECT COALESCE(NULLIF(trim(full_name), ''), 'DD oodle Member')
    INTO v_name
    FROM public.profiles
    WHERE id = v_uid;
  END IF;
  v_name := COALESCE(v_name, 'DD oodle Member');

  INSERT INTO public.reviews (
    listing_id,
    user_id,
    reviewer_name,
    author_name,
    rating,
    comment,
    target_owner_id
  )
  VALUES (
    p_listing_id,
    v_uid,
    v_name,
    v_name,
    p_rating,
    NULLIF(v_comment, ''),
    v_listing.owner_id
  )
  ON CONFLICT (listing_id, user_id) WHERE (user_id IS NOT NULL)
  DO UPDATE SET
    reviewer_name = EXCLUDED.reviewer_name,
    author_name = EXCLUDED.author_name,
    rating = EXCLUDED.rating,
    comment = COALESCE(EXCLUDED.comment, public.reviews.comment),
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_my_listing_review_i4(uuid, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_my_listing_review_i4(uuid, integer, text, text) TO authenticated;

-- Owner / delegated staff (`can_reply_reviews`) public reply RPC
CREATE OR REPLACE FUNCTION public.reply_to_review_i4(
  p_review_id uuid,
  p_reply_text text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reply text := trim(COALESCE(p_reply_text, ''));
  v_rev record;
  v_listing record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_reply) < 3 OR char_length(v_reply) > 1000 THEN
    RAISE EXCEPTION 'Reply must be between 3 and 1000 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_rev
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT id, owner_id, title INTO v_listing
  FROM public.listings
  WHERE id = v_rev.listing_id;

  IF (v_listing.owner_id IS DISTINCT FROM v_uid)
     AND NOT public.staff_has_listing_grant(v_rev.listing_id, 'can_reply_reviews', NULL, v_uid)
     AND NOT public.is_pnd_admin(v_uid) THEN
    RAISE EXCEPTION 'Forbidden: you do not have permission to reply to reviews for this listing.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.reviews
  SET
    owner_reply = v_reply,
    owner_reply_updated_at = now(),
    updated_at = now()
  WHERE id = p_review_id;

  -- Notify reviewer if they have a user_id
  IF v_rev.user_id IS NOT NULL AND v_rev.user_id <> v_uid THEN
    BEGIN
      INSERT INTO public.notifications (
        user_id,
        recipient_id,
        title,
        message,
        type,
        category,
        is_read,
        action_link,
        action_url,
        metadata
      )
      VALUES (
        v_rev.user_id,
        v_rev.user_id,
        'Owner replied to your review',
        COALESCE(v_listing.title, 'A business') || ': ' || left(v_reply, 180),
        'review',
        'enquiries_reviews',
        false,
        '/listing/' || v_rev.listing_id::text || '#reviews',
        '/listing/' || v_rev.listing_id::text || '#reviews',
        jsonb_build_object('review_id', p_review_id, 'listing_id', v_rev.listing_id)
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_review_id, 'owner_reply', v_reply);
END;
$$;

REVOKE ALL ON FUNCTION public.reply_to_review_i4(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reply_to_review_i4(uuid, text) TO authenticated;

-- =============================================================================
-- 2. PUBLIC.REVIEW_REPORTS — Report Review Moderation Queue
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.review_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
  listing_id uuid REFERENCES public.listings(id) ON DELETE CASCADE,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  reporter_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('spam_fake', 'abusive_language', 'wrong_business')),
  details text CHECK (details IS NULL OR char_length(details) <= 500),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  reviewer_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_review_reports_review_reporter_i4
  ON public.review_reports (review_id, reporter_id);

CREATE INDEX IF NOT EXISTS idx_review_reports_status_created_i4
  ON public.review_reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_review_reports_hub_status_i4
  ON public.review_reports (hub_id, status, created_at DESC);

ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS review_reports_insert_auth_i4 ON public.review_reports;
CREATE POLICY review_reports_insert_auth_i4
  ON public.review_reports
  FOR INSERT
  TO authenticated
  WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS review_reports_select_scope_i4 ON public.review_reports;
CREATE POLICY review_reports_select_scope_i4
  ON public.review_reports
  FOR SELECT
  TO authenticated
  USING (
    reporter_id = auth.uid()
    OR public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

DROP POLICY IF EXISTS review_reports_update_moderators_i4 ON public.review_reports;
CREATE POLICY review_reports_update_moderators_i4
  ON public.review_reports
  FOR UPDATE
  TO authenticated
  USING (
    public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  )
  WITH CHECK (
    public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

CREATE OR REPLACE FUNCTION public.report_review_i4(
  p_review_id uuid,
  p_reason text,
  p_details text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := lower(trim(COALESCE(p_reason, '')));
  v_details text := NULLIF(trim(COALESCE(p_details, '')), '');
  v_rev record;
  v_hub_id uuid;
  v_report_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to report a review.' USING ERRCODE = '42501';
  END IF;

  IF v_reason NOT IN ('spam_fake', 'abusive_language', 'wrong_business') THEN
    RAISE EXCEPTION 'Please select a valid report reason.' USING ERRCODE = '22023';
  END IF;

  IF v_details IS NOT NULL AND char_length(v_details) > 500 THEN
    RAISE EXCEPTION 'Report note must be 500 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT r.id, r.listing_id, l.hub_id
  INTO v_rev
  FROM public.reviews r
  LEFT JOIN public.listings l ON l.id = r.listing_id
  WHERE r.id = p_review_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review not found.' USING ERRCODE = 'P0002';
  END IF;

  v_hub_id := v_rev.hub_id;

  INSERT INTO public.review_reports (
    review_id,
    listing_id,
    hub_id,
    reporter_id,
    reason,
    details,
    status
  )
  VALUES (
    p_review_id,
    v_rev.listing_id,
    v_hub_id,
    v_uid,
    v_reason,
    v_details,
    'pending'
  )
  ON CONFLICT (review_id, reporter_id)
  DO UPDATE SET
    reason = EXCLUDED.reason,
    details = COALESCE(EXCLUDED.details, public.review_reports.details),
    status = 'pending',
    updated_at = now()
  RETURNING id INTO v_report_id;

  -- Mark review flagged for moderation visibility (never auto-deletes honest reviews)
  UPDATE public.reviews
  SET
    is_flagged = true,
    flag_reason = v_reason,
    flagged_by = v_uid,
    flagged_at = now()
  WHERE id = p_review_id;

  RETURN jsonb_build_object('ok', true, 'report_id', v_report_id);
END;
$$;

REVOKE ALL ON FUNCTION public.report_review_i4(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_review_i4(uuid, text, text) TO authenticated;

-- =============================================================================
-- 3. PICK N DROP LIGHTWEIGHT DRIVER RATINGS (public.pnd_driver_ratings)
-- =============================================================================

ALTER TABLE public.drivers
  ADD COLUMN IF NOT EXISTS avg_rating numeric(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rating_count integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.pnd_driver_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_order_id uuid NOT NULL UNIQUE REFERENCES public.delivery_orders(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  customer_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  tags text[] NOT NULL DEFAULT '{}',
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pnd_driver_ratings_driver_created_i4
  ON public.pnd_driver_ratings (driver_id, created_at DESC)
  WHERE driver_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pnd_driver_ratings_customer_i4
  ON public.pnd_driver_ratings (customer_id, created_at DESC);

ALTER TABLE public.pnd_driver_ratings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pnd_driver_ratings_select_scope_i4 ON public.pnd_driver_ratings;
CREATE POLICY pnd_driver_ratings_select_scope_i4
  ON public.pnd_driver_ratings
  FOR SELECT
  TO authenticated
  USING (
    customer_id = auth.uid()
    OR public.is_pnd_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.drivers d
      WHERE d.id = public.pnd_driver_ratings.driver_id
        AND d.profile_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS pnd_driver_ratings_insert_customer_i4 ON public.pnd_driver_ratings;
CREATE POLICY pnd_driver_ratings_insert_customer_i4
  ON public.pnd_driver_ratings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    customer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.delivery_orders o
      WHERE o.id = public.pnd_driver_ratings.delivery_order_id
        AND o.customer_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS pnd_driver_ratings_update_customer_i4 ON public.pnd_driver_ratings;
CREATE POLICY pnd_driver_ratings_update_customer_i4
  ON public.pnd_driver_ratings
  FOR UPDATE
  TO authenticated
  USING (customer_id = auth.uid())
  WITH CHECK (customer_id = auth.uid());

-- Sync average rating & count onto public.drivers
CREATE OR REPLACE FUNCTION public.trg_fn_pnd_driver_ratings_sync_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_driver_id uuid := COALESCE(NEW.driver_id, OLD.driver_id);
  v_avg numeric(3,2);
  v_cnt integer;
BEGIN
  IF v_driver_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT
    COALESCE(round(avg(r.rating)::numeric, 2), 0),
    count(*)::integer
  INTO v_avg, v_cnt
  FROM public.pnd_driver_ratings r
  WHERE r.driver_id = v_driver_id;

  UPDATE public.drivers
  SET
    avg_rating = v_avg,
    rating_count = v_cnt
  WHERE id = v_driver_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_pnd_driver_ratings_sync_i4 ON public.pnd_driver_ratings;
CREATE TRIGGER trg_pnd_driver_ratings_sync_i4
  AFTER INSERT OR UPDATE OR DELETE ON public.pnd_driver_ratings
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_pnd_driver_ratings_sync_i4();

CREATE OR REPLACE FUNCTION public.rate_pnd_delivery_i4(
  p_delivery_order_id uuid,
  p_rating integer,
  p_tags text[] DEFAULT '{}',
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order record;
  v_clean_tags text[];
  v_note text := NULLIF(trim(COALESCE(p_note, '')), '');
  v_row public.pnd_driver_ratings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to rate your delivery.' USING ERRCODE = '42501';
  END IF;

  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Rating must be between 1 and 5 stars.' USING ERRCODE = '22023';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'Note must be 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT id, customer_id, driver_id, status
  INTO v_order
  FROM public.delivery_orders
  WHERE id = p_delivery_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Forbidden: you can only rate your own delivery orders.' USING ERRCODE = '42501';
  END IF;

  IF lower(COALESCE(v_order.status, '')) NOT IN (
    'delivered_confirmed',
    'completed',
    'delivered_pending_confirm'
  ) THEN
    RAISE EXCEPTION 'You can rate this delivery once it has been completed.' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT t), ARRAY[]::text[])
  INTO v_clean_tags
  FROM unnest(COALESCE(p_tags, ARRAY[]::text[])) AS t
  WHERE t IN ('Fast', 'Polite', 'Safe Packaging');

  INSERT INTO public.pnd_driver_ratings (
    delivery_order_id,
    driver_id,
    customer_id,
    rating,
    tags,
    note
  )
  VALUES (
    p_delivery_order_id,
    v_order.driver_id,
    v_uid,
    p_rating,
    v_clean_tags,
    v_note
  )
  ON CONFLICT (delivery_order_id)
  DO UPDATE SET
    rating = EXCLUDED.rating,
    tags = EXCLUDED.tags,
    note = EXCLUDED.note,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.rate_pnd_delivery_i4(uuid, integer, text[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rate_pnd_delivery_i4(uuid, integer, text[], text) TO authenticated;

-- =============================================================================
-- 4. 4-REASON LISTING ISSUE REPORTS (public.listing_issue_reports)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.listing_issue_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  reporter_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (
    reason IN (
      'wrong_map_pin_or_address',
      'permanently_closed_or_wrong_details',
      'suspected_fake_scam',
      'other'
    )
  ),
  note text CHECK (note IS NULL OR char_length(note) <= 600),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'resolved', 'rejected')
  ),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  reviewer_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listing_issue_reports_hub_status_i4
  ON public.listing_issue_reports (hub_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_issue_reports_listing_i4
  ON public.listing_issue_reports (listing_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_issue_reports_reporter_i4
  ON public.listing_issue_reports (reporter_id, created_at DESC);

ALTER TABLE public.listing_issue_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS listing_issue_reports_insert_auth_i4 ON public.listing_issue_reports;
CREATE POLICY listing_issue_reports_insert_auth_i4
  ON public.listing_issue_reports
  FOR INSERT
  TO authenticated
  WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS listing_issue_reports_select_scope_i4 ON public.listing_issue_reports;
CREATE POLICY listing_issue_reports_select_scope_i4
  ON public.listing_issue_reports
  FOR SELECT
  TO authenticated
  USING (
    reporter_id = auth.uid()
    OR public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

DROP POLICY IF EXISTS listing_issue_reports_update_moderators_i4 ON public.listing_issue_reports;
CREATE POLICY listing_issue_reports_update_moderators_i4
  ON public.listing_issue_reports
  FOR UPDATE
  TO authenticated
  USING (
    public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  )
  WITH CHECK (
    public.is_pnd_admin(auth.uid())
    OR (hub_id IS NOT NULL AND public.is_hub_manager_for(hub_id))
  );

CREATE OR REPLACE FUNCTION public.submit_listing_issue_report_i4(
  p_listing_id uuid,
  p_reason text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := lower(trim(COALESCE(p_reason, '')));
  v_note text := NULLIF(trim(COALESCE(p_note, '')), '');
  v_listing record;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to report an issue with a listing.' USING ERRCODE = '42501';
  END IF;

  IF v_reason NOT IN (
    'wrong_map_pin_or_address',
    'permanently_closed_or_wrong_details',
    'suspected_fake_scam',
    'other'
  ) THEN
    RAISE EXCEPTION 'Please select a valid issue reason.' USING ERRCODE = '22023';
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 600 THEN
    RAISE EXCEPTION 'Note must be 600 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  SELECT id, hub_id, title
  INTO v_listing
  FROM public.listings
  WHERE id = p_listing_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.listing_issue_reports (
    listing_id,
    hub_id,
    reporter_id,
    reason,
    note,
    status
  )
  VALUES (
    p_listing_id,
    v_listing.hub_id,
    v_uid,
    v_reason,
    v_note,
    'pending'
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_listing_issue_report_i4(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_listing_issue_report_i4(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.resolve_listing_issue_report_i4(
  p_report_id uuid,
  p_status text,
  p_reviewer_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_status text := lower(trim(COALESCE(p_status, '')));
  v_note text := NULLIF(trim(COALESCE(p_reviewer_note, '')), '');
  v_rep record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '42501';
  END IF;

  IF v_status NOT IN ('approved', 'resolved', 'rejected') THEN
    RAISE EXCEPTION 'Status must be approved, resolved, or rejected.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_rep
  FROM public.listing_issue_reports
  WHERE id = p_report_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_pnd_admin(v_uid)
     AND NOT (v_rep.hub_id IS NOT NULL AND public.is_hub_manager_for(v_rep.hub_id)) THEN
    RAISE EXCEPTION 'Forbidden: hub manager or admin role required.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.listing_issue_reports
  SET
    status = v_status,
    reviewed_by = v_uid,
    reviewed_at = now(),
    reviewer_note = COALESCE(v_note, reviewer_note),
    updated_at = now()
  WHERE id = p_report_id;

  RETURN jsonb_build_object('ok', true, 'id', p_report_id, 'status', v_status);
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_listing_issue_report_i4(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_listing_issue_report_i4(uuid, text, text) TO authenticated;

-- =============================================================================
-- 5. SUBMITTER RESOLUTION NOTIFICATIONS (Closing the Loop)
--    Uses exact live public.notifications columns:
--    user_id, recipient_id, title, message, type, category, is_read,
--    action_link, action_url, metadata
-- =============================================================================

-- 5A. Listing Issue Reports resolution notification
CREATE OR REPLACE FUNCTION public.trg_fn_notify_listing_issue_resolution_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

  v_action := '/listing/' || NEW.listing_id::text;

  IF lower(NEW.status) = 'rejected' THEN
    v_title := 'Update on your listing report';
    v_msg := 'Our hub team reviewed your report for "' || COALESCE(v_listing_title, 'this listing') || '"'
      || CASE WHEN NULLIF(trim(COALESCE(NEW.reviewer_note, '')), '') IS NOT NULL
              THEN ': ' || left(trim(NEW.reviewer_note), 180)
              ELSE ' and could not confirm an issue at this time. Thank you for helping keep DD oodle accurate.'
         END;
  ELSE
    v_title := 'Thank you — listing issue resolved';
    v_msg := 'Your report for "' || COALESCE(v_listing_title, 'this listing') || '" has been reviewed and resolved.'
      || CASE WHEN NULLIF(trim(COALESCE(NEW.reviewer_note, '')), '') IS NOT NULL
              THEN ' Note: ' || left(trim(NEW.reviewer_note), 180)
              ELSE ' Thank you for helping keep local info accurate!'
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
      action_link,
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
      v_action,
      jsonb_build_object(
        'source', 'listing_issue_reports',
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
$$;

DROP TRIGGER IF EXISTS trg_notify_listing_issue_resolution_i4 ON public.listing_issue_reports;
CREATE TRIGGER trg_notify_listing_issue_resolution_i4
  AFTER UPDATE OF status ON public.listing_issue_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_notify_listing_issue_resolution_i4();

-- 5B. Civic Correction Reports resolution notification
CREATE OR REPLACE FUNCTION public.trg_fn_notify_civic_correction_resolution_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

  v_action := '/listing/' || NEW.listing_id::text;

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
      action_link,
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
$$;

DO $$
BEGIN
  IF to_regclass('public.civic_correction_reports') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_notify_civic_correction_resolution_i4 ON public.civic_correction_reports;
    CREATE TRIGGER trg_notify_civic_correction_resolution_i4
      AFTER UPDATE OF status ON public.civic_correction_reports
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_notify_civic_correction_resolution_i4();
  END IF;
END $$;

-- 5C. User-submitted hub_localities resolution notification (schema-safe via to_jsonb)
CREATE OR REPLACE FUNCTION public.trg_fn_notify_hub_locality_resolution_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := to_jsonb(OLD);
  v_submitter_id uuid;
  v_old_status text := lower(COALESCE(v_old->>'status', ''));
  v_new_status text := lower(COALESCE(v_new->>'status', ''));
  v_display_name text := COALESCE(NULLIF(trim(v_new->>'display_name'), ''), NULLIF(trim(v_new->>'name'), ''), 'locality');
  v_title text;
  v_msg text;
BEGIN
  BEGIN
    v_submitter_id := NULLIF(COALESCE(v_new->>'submitted_by', v_new->>'created_by', ''), '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    v_submitter_id := NULL;
  END;

  IF v_submitter_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_old_status IS NOT DISTINCT FROM v_new_status THEN
    RETURN NEW;
  END IF;

  IF v_old_status <> 'pending' THEN
    RETURN NEW;
  END IF;

  IF v_new_status NOT IN ('verified', 'approved', 'merged', 'rejected') THEN
    RETURN NEW;
  END IF;

  IF v_new_status = 'rejected' THEN
    v_title := 'Update on your locality submission';
    v_msg := 'Your submitted area "' || v_display_name || '" could not be added right now. Thank you for helping map your hub!';
  ELSIF v_new_status = 'merged' THEN
    v_title := 'Locality submission merged — thank you!';
    v_msg := 'Your area "' || v_display_name || '" was matched and merged with an existing hub locality.';
  ELSE
    v_title := 'New locality approved — thank you!';
    v_msg := 'Your submitted locality "' || v_display_name || '" is now live on DD oodle!';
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
      action_link,
      action_url,
      metadata
    )
    VALUES (
      v_submitter_id,
      v_submitter_id,
      v_title,
      v_msg,
      'moderation',
      'system',
      false,
      '/explore',
      '/explore',
      jsonb_build_object(
        'source', 'hub_localities',
        'locality_id', v_new->>'id',
        'status', v_new->>'status'
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.hub_localities') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'hub_localities'
         AND column_name = 'status'
     ) THEN
    DROP TRIGGER IF EXISTS trg_notify_hub_locality_resolution_i4 ON public.hub_localities;
    CREATE TRIGGER trg_notify_hub_locality_resolution_i4
      AFTER UPDATE OF status ON public.hub_localities
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_notify_hub_locality_resolution_i4();
  END IF;
END $$;

-- 5D. Also close loop on locality_suggestions if present (schema-safe via to_jsonb)
CREATE OR REPLACE FUNCTION public.trg_fn_notify_locality_suggestion_resolution_i4()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := to_jsonb(OLD);
  v_suggester_id uuid;
  v_old_status text := lower(COALESCE(v_old->>'status', ''));
  v_new_status text := lower(COALESCE(v_new->>'status', ''));
  v_suggested_name text := COALESCE(NULLIF(trim(v_new->>'suggested_name'), ''), NULLIF(trim(v_new->>'name'), ''), 'locality');
  v_review_note text := NULLIF(trim(COALESCE(v_new->>'review_note', v_new->>'admin_note', '')), '');
  v_title text;
  v_msg text;
BEGIN
  BEGIN
    v_suggester_id := NULLIF(COALESCE(v_new->>'suggested_by', v_new->>'user_id', v_new->>'submitted_by', ''), '')::uuid;
  EXCEPTION WHEN OTHERS THEN
    v_suggester_id := NULL;
  END;

  IF v_suggester_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_old_status IS NOT DISTINCT FROM v_new_status THEN
    RETURN NEW;
  END IF;

  IF v_new_status NOT IN ('approved', 'rejected') THEN
    RETURN NEW;
  END IF;

  IF v_new_status = 'approved' THEN
    v_title := 'Suggested locality approved — thank you!';
    v_msg := 'Your suggested area "' || v_suggested_name || '" has been added to DD oodle.'
      || CASE WHEN v_review_note IS NOT NULL
              THEN ' Note: ' || left(v_review_note, 180)
              ELSE ''
         END;
  ELSE
    v_title := 'Update on your locality suggestion';
    v_msg := 'Your suggestion "' || v_suggested_name || '" was reviewed.'
      || CASE WHEN v_review_note IS NOT NULL
              THEN ' Note: ' || left(v_review_note, 180)
              ELSE ' Thank you for helping keep our map accurate!'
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
      action_link,
      action_url,
      metadata
    )
    VALUES (
      v_suggester_id,
      v_suggester_id,
      v_title,
      v_msg,
      'moderation',
      'system',
      false,
      '/explore',
      '/explore',
      jsonb_build_object(
        'source', 'locality_suggestions',
        'suggestion_id', v_new->>'id',
        'status', v_new->>'status'
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.locality_suggestions') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'locality_suggestions'
         AND column_name = 'status'
     ) THEN
    DROP TRIGGER IF EXISTS trg_notify_locality_suggestion_resolution_i4 ON public.locality_suggestions;
    CREATE TRIGGER trg_notify_locality_suggestion_resolution_i4
      AFTER UPDATE OF status ON public.locality_suggestions
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_notify_locality_suggestion_resolution_i4();
  END IF;
END $$;

-- =============================================================================
-- 6. REALTIME PUBLICATION ENROLLMENT (Idempotent)
-- =============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'listing_issue_reports'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.listing_issue_reports;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'review_reports'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.review_reports;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'pnd_driver_ratings'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.pnd_driver_ratings;
    END IF;
  END IF;
END $$;

COMMIT;
