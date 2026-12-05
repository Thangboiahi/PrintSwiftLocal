-- =============================================================================
-- v39-A (2026-12-11): P0 SECURITY LOCKDOWN, LIVE SCHEMA PARITY,
--                     NOTIFICATION ACTION_URL REPAIRS & RLS TIMEOUT FIXES
-- =============================================================================
-- Hosted-Supabase safe & 100% idempotent (re-runnable without side effects).
-- Strictly complies with AGENTS.md §3.8: never touches extension-owned or
-- non-owned functions in pg_proc.
--
-- Covers:
--   1. Security REVOKE Lockdown (S-01, S-02, S-05, S-06)
--   2. `media` Storage Bucket Policy Rewrite & MIME/Size Hardening (S-03)
--   3. `notifications.action_link` -> `action_url` across all 11 functions (D-07a/b)
--   4. `partner_applications.applicant_id` fix in referral RPC & trigger (D-06)
--   5. Live schema drift (`vehicle_listings.paid_until`, `subscription_plans.addon_type`)
--      + `staff_delegations` Realtime publication enrollment (D-01, D-02)
--   6. RLS statement-timeout fixes on `bulletins` & `user_subscriptions` +
--      STABLE helpers & composite indexes (D-08)
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. LIVE SCHEMA COLUMN DRIFT & REALTIME ENROLLMENT (D-01, D-02, Realtime)
-- =============================================================================

DO $$
BEGIN
  IF to_regclass('public.vehicle_listings') IS NOT NULL THEN
    ALTER TABLE public.vehicle_listings
      ADD COLUMN IF NOT EXISTS paid_until timestamptz;

    CREATE INDEX IF NOT EXISTS idx_vehicle_listings_active_paid_until_v39a
      ON public.vehicle_listings (is_active, paid_until)
      WHERE is_active = true;
  END IF;

  IF to_regclass('public.subscription_plans') IS NOT NULL THEN
    ALTER TABLE public.subscription_plans
      ADD COLUMN IF NOT EXISTS addon_type text;
  END IF;

  IF to_regclass('public.staff_delegations') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'staff_delegations'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_delegations;
  END IF;
END;
$$;

-- =============================================================================
-- 2. `media` STORAGE BUCKET POLICY REWRITE & MIME/SIZE HARDENING (S-03)
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'media',
  'media',
  true,
  10485760, -- 10 MB ceiling (matches /api/media/upload MAX_PUBLIC_IMAGE_BYTES)
  ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = LEAST(COALESCE(storage.buckets.file_size_limit, 10485760), 10485760),
  allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png', 'image/gif'];

-- Drop overly permissive legacy policies on `storage.objects` for `media`
DROP POLICY IF EXISTS "media_public_insert" ON storage.objects;
DROP POLICY IF EXISTS "media_public_update" ON storage.objects;
DROP POLICY IF EXISTS "media_authenticated_delete" ON storage.objects;
DROP POLICY IF EXISTS "media_public_read_v39a" ON storage.objects;
DROP POLICY IF EXISTS "media_authenticated_owner_insert_v39a" ON storage.objects;
DROP POLICY IF EXISTS "media_authenticated_owner_update_v39a" ON storage.objects;
DROP POLICY IF EXISTS "media_authenticated_owner_delete_v39a" ON storage.objects;

-- Keep public SELECT on `media`
CREATE POLICY "media_public_read_v39a"
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'media');

-- Restrict INSERT strictly to authenticated owners (or uid-prefixed folder / admin)
CREATE POLICY "media_authenticated_owner_insert_v39a"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'media'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (
      owner = (SELECT auth.uid())
      OR (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_pnd_admin((SELECT auth.uid()))
    )
  );

-- Restrict UPDATE strictly to authenticated owners (or uid-prefixed folder / admin)
CREATE POLICY "media_authenticated_owner_update_v39a"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'media'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (
      owner = (SELECT auth.uid())
      OR (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_pnd_admin((SELECT auth.uid()))
    )
  )
  WITH CHECK (
    bucket_id = 'media'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (
      owner = (SELECT auth.uid())
      OR (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_pnd_admin((SELECT auth.uid()))
    )
  );

-- Restrict DELETE strictly to authenticated owners (or uid-prefixed folder / admin)
CREATE POLICY "media_authenticated_owner_delete_v39a"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'media'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (
      owner = (SELECT auth.uid())
      OR (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR public.is_pnd_admin((SELECT auth.uid()))
    )
  );

-- =============================================================================
-- 3. FIX `notifications.action_link` -> `action_url` ACROSS ALL 11 FUNCTIONS
--    (D-07a / D-07b)
-- =============================================================================

-- 3.1 notify_followers_on_bulletin_publish (D-07a: guarded so notification errors
--     can NEVER roll back publishing a bulletin)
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
    WHEN 'advertisement' THEN 'Offer'
    WHEN 'event' THEN 'Event'
    WHEN 'job' THEN 'Job Notice'
    ELSE 'Bulletin'
  END;

  v_deep_link := '/bulletin?post=' || v_b.id::text;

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
    SELECT DISTINCT
      uf.follower_id,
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
        'action_url', v_deep_link,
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
  EXCEPTION WHEN OTHERS THEN
    v_inserted := 0;
  END;

  RETURN COALESCE(v_inserted, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.notify_followers_on_bulletin_publish(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notify_followers_on_bulletin_publish(uuid) TO authenticated, service_role;

-- 3.2 respond_to_staff_delegation + canonical alias respond_staff_invite
CREATE OR REPLACE FUNCTION public.respond_to_staff_delegation(
  p_delegation_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_row public.staff_delegations%ROWTYPE;
  v_listing_title text := 'your business';
  v_owner_id uuid;
  v_staff_name text;
  v_new_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to respond to this invitation.'
      USING ERRCODE = '28000';
  END IF;

  IF v_action NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Invalid action "%". Use accept or decline.', p_action
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM public.staff_delegations
   WHERE id = p_delegation_id
   FOR UPDATE;

  IF NOT FOUND OR v_row.staff_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'This staff invitation was not found for your account.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_row.status, '') NOT IN ('pending', 'pending_acceptance') THEN
    RAISE EXCEPTION 'This invitation is no longer pending (current status: %).', COALESCE(v_row.status, 'unknown')
      USING ERRCODE = '22023';
  END IF;

  v_new_status := CASE WHEN v_action = 'accept' THEN 'active' ELSE 'declined' END;

  UPDATE public.staff_delegations
     SET status       = v_new_status,
         responded_at = now(),
         accepted_at  = CASE WHEN v_action = 'accept' THEN now() ELSE NULL END,
         updated_at   = now()
   WHERE id = p_delegation_id;

  SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id)
    INTO v_listing_title, v_owner_id
    FROM public.listings l
   WHERE l.id = v_row.listing_id;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'Your invited team member')
    INTO v_staff_name
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_owner_id IS NOT NULL THEN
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
        v_owner_id,
        v_owner_id,
        CASE
          WHEN v_action = 'accept' THEN 'Staff Invite Accepted: ' || v_listing_title
          ELSE 'Staff Invite Declined: ' || v_listing_title
        END,
        CASE
          WHEN v_action = 'accept' THEN COALESCE(v_staff_name, 'Your team member') || ' accepted your staff invitation and now has access to ' || v_listing_title || '.'
          ELSE COALESCE(v_staff_name, 'Your team member') || ' declined your staff invitation for ' || v_listing_title || '.'
        END,
        'team_staff',
        'team_staff',
        false,
        '/workspace/owner',
        jsonb_build_object(
          'table', 'staff_delegations',
          'entity_id', p_delegation_id::text,
          'listing_id', v_row.listing_id::text,
          'status', v_new_status,
          'kind', 'staff_invite_response'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      'staff',
      CASE WHEN v_action = 'accept' THEN 'accept_staff_invite' ELSE 'decline_staff_invite' END,
      'staff_delegations',
      p_delegation_id::text,
      jsonb_build_object(
        'workspace', 'staff',
        'target_name', v_listing_title,
        'details', 'Staff invitation ' || v_new_status || ' for ' || v_listing_title,
        'listing_id', v_row.listing_id::text,
        'owner_id', v_owner_id::text,
        'status', v_new_status
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'id', p_delegation_id,
    'status', v_new_status,
    'listing_id', v_row.listing_id,
    'listing_title', v_listing_title
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_staff_delegation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_to_staff_delegation(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.respond_staff_invite(
  p_delegation_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public.respond_to_staff_delegation(p_delegation_id, p_action);
END;
$$;

REVOKE ALL ON FUNCTION public.respond_staff_invite(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_staff_invite(uuid, text) TO authenticated, service_role;

-- 3.3 leave_staff_assignment
CREATE OR REPLACE FUNCTION public.leave_staff_assignment(
  p_delegation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.staff_delegations%ROWTYPE;
  v_listing_title text := 'your business';
  v_owner_id uuid;
  v_staff_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to leave this business.'
      USING ERRCODE = '28000';
  END IF;

  IF p_delegation_id IS NULL THEN
    RAISE EXCEPTION 'Delegation ID is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM public.staff_delegations
   WHERE id = p_delegation_id
   FOR UPDATE;

  IF NOT FOUND OR v_row.staff_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Staff assignment not found for your account.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_row.status, '') IN ('left_by_staff', 'revoked', 'declined') THEN
    RETURN jsonb_build_object(
      'id', p_delegation_id,
      'listing_id', v_row.listing_id,
      'status', v_row.status
    );
  END IF;

  UPDATE public.staff_delegations
     SET status       = 'left_by_staff',
         responded_at = now(),
         updated_at   = now()
   WHERE id = p_delegation_id;

  SELECT COALESCE(l.title, 'your business'), COALESCE(v_row.owner_id, l.owner_id)
    INTO v_listing_title, v_owner_id
    FROM public.listings l
   WHERE l.id = v_row.listing_id;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'A team member')
    INTO v_staff_name
    FROM public.profiles p
   WHERE p.id = v_uid;

  IF v_owner_id IS NOT NULL THEN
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
        v_owner_id,
        v_owner_id,
        'Staff Member Left: ' || v_listing_title,
        COALESCE(v_staff_name, 'A team member') || ' voluntarily left their delegated staff assignment for ' || v_listing_title || '.',
        'team_staff',
        'team_staff',
        false,
        '/workspace/owner',
        jsonb_build_object(
          'table', 'staff_delegations',
          'entity_id', p_delegation_id::text,
          'listing_id', v_row.listing_id::text,
          'status', 'left_by_staff',
          'kind', 'staff_left_business'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      'staff',
      'leave_staff_assignment',
      'staff_delegations',
      p_delegation_id::text,
      jsonb_build_object(
        'workspace', 'staff',
        'target_name', v_listing_title,
        'details', 'Staff member voluntarily left ' || v_listing_title,
        'listing_id', v_row.listing_id::text,
        'owner_id', v_owner_id::text,
        'status', 'left_by_staff'
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'id', p_delegation_id,
    'listing_id', v_row.listing_id,
    'listing_title', v_listing_title,
    'status', 'left_by_staff'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.leave_staff_assignment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_staff_assignment(uuid) TO authenticated, service_role;

-- 3.4 process_referral_auto_reward (action_url fix + S-05 trigger/service_role only)
CREATE OR REPLACE FUNCTION public.process_referral_auto_reward(
  p_referred_user_id uuid,
  p_trigger_reason text DEFAULT 'first_paid_order'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cfg jsonb := '{}'::jsonb;
  v_mode text := 'manual';
  v_promo_code text := '';
  v_bonus_days integer := 0;
  v_default_credit numeric := 50;
  v_ref record;
  v_note text;
  v_notif_title text;
  v_notif_body text;
  v_processed integer := 0;
BEGIN
  IF p_referred_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT value INTO v_cfg
  FROM public.platform_settings
  WHERE key = 'referral_reward_config'
  LIMIT 1;

  v_mode := lower(COALESCE(v_cfg->>'mode', 'manual'));
  v_promo_code := upper(trim(COALESCE(v_cfg->>'customer_reward_promo_code', '')));
  v_bonus_days := GREATEST(0, COALESCE((v_cfg->>'partner_bonus_days')::integer, 0));

  SELECT COALESCE((value->>'default_referral_credit_inr')::numeric, 50)
  INTO v_default_credit
  FROM public.platform_settings
  WHERE key = 'onboarding_and_referrals'
  LIMIT 1;

  FOR v_ref IN
    SELECT *
    FROM public.referrals
    WHERE referred_user_id = p_referred_user_id
      AND status IN ('pending', 'qualified')
    ORDER BY created_at ASC
  LOOP
    IF v_ref.status = 'pending' THEN
      UPDATE public.referrals
      SET
        status = 'qualified',
        qualified_at = COALESCE(qualified_at, now()),
        updated_at = now()
      WHERE id = v_ref.id;
    END IF;

    IF v_mode = 'auto' THEN
      IF p_trigger_reason = 'partner_kyc_approved' AND v_bonus_days > 0 THEN
        v_note := format('Auto-rewarded: +%s bonus plan days (Partner KYC approved)', v_bonus_days);
        v_notif_title := 'Referral Reward Unlocked!';
        v_notif_body := format('Your invited partner was verified! +%s bonus days have been credited to your referral rewards.', v_bonus_days);

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_subscriptions' AND column_name = 'expires_at'
        ) THEN
          UPDATE public.user_subscriptions
          SET
            expires_at = COALESCE(expires_at, now()) + make_interval(days => v_bonus_days),
            ends_at = CASE
              WHEN ends_at IS NOT NULL THEN ends_at + make_interval(days => v_bonus_days)
              ELSE COALESCE(expires_at, now()) + make_interval(days => v_bonus_days)
            END,
            updated_at = now()
          WHERE user_id = v_ref.referrer_id
            AND status = 'active'
            AND (expires_at IS NOT NULL OR ends_at IS NOT NULL);
        ELSIF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_subscriptions' AND column_name = 'ends_at'
        ) THEN
          UPDATE public.user_subscriptions
          SET
            ends_at = COALESCE(ends_at, now()) + make_interval(days => v_bonus_days),
            updated_at = now()
          WHERE user_id = v_ref.referrer_id
            AND status = 'active'
            AND ends_at IS NOT NULL;
        END IF;
      ELSIF v_promo_code <> '' THEN
        v_note := format('Auto-rewarded: Promo code %s (%s)', v_promo_code, p_trigger_reason);
        v_notif_title := 'Referral Reward Unlocked!';
        v_notif_body := format('Your invite completed a qualifying milestone! Use promo code %s on your next DD oodle order.', v_promo_code);
      ELSE
        v_note := format('Auto-rewarded: ₹%s referral credit (%s)', round(v_default_credit), p_trigger_reason);
        v_notif_title := 'Referral Reward Unlocked!';
        v_notif_body := format('Your invite completed a qualifying milestone! ₹%s referral reward has been logged to your account.', round(v_default_credit));
      END IF;

      UPDATE public.referrals
      SET
        status = 'rewarded',
        qualified_at = COALESCE(qualified_at, now()),
        rewarded_at = COALESCE(rewarded_at, now()),
        reward_credit_inr = CASE
          WHEN COALESCE(reward_credit_inr, 0) > 0 THEN reward_credit_inr
          ELSE COALESCE(v_default_credit, 0)
        END,
        reward_note = v_note,
        updated_at = now()
      WHERE id = v_ref.id;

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
          metadata,
          created_at
        )
        VALUES (
          v_ref.referrer_id,
          v_ref.referrer_id,
          v_notif_title,
          v_notif_body,
          'referral_reward',
          'referrals',
          false,
          '/profile#referrals',
          jsonb_build_object(
            'referral_id', v_ref.id,
            'trigger_reason', p_trigger_reason,
            'promo_code', NULLIF(v_promo_code, ''),
            'bonus_days', v_bonus_days
          ),
          now()
        );
      EXCEPTION WHEN others THEN
        NULL;
      END;
    END IF;

    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$$;

REVOKE ALL ON FUNCTION public.process_referral_auto_reward(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_referral_auto_reward(uuid, text) TO service_role;

-- 3.5 reply_to_review_i4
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
        jsonb_build_object('review_id', p_review_id, 'listing_id', v_rev.listing_id)
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_review_id, 'owner_reply', v_reply);
END;
$$;

REVOKE ALL ON FUNCTION public.reply_to_review_i4(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reply_to_review_i4(uuid, text) TO authenticated, service_role;

-- 3.6 trg_fn_notify_listing_issue_resolution_i4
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

-- 3.7 trg_fn_notify_civic_correction_resolution_i4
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
$$;

-- 3.8 trg_fn_notify_hub_locality_resolution_i4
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

-- 3.9 trg_fn_notify_locality_suggestion_resolution_i4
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

-- 3.10 review_listing_claim_request_c2
CREATE OR REPLACE FUNCTION public.review_listing_claim_request_c2(
  p_claim_id uuid,
  p_decision text,
  p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_note text := NULLIF(left(btrim(COALESCE(p_review_note, '')), 500), '');
  v_claim public.listing_claim_requests%ROWTYPE;
  v_listing record;
  v_is_allowed boolean := false;
  v_actor_role text := 'hub_manager';
  v_remaining_pending integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '28000';
  END IF;

  IF v_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Decision must be approve or reject.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_claim
    FROM public.listing_claim_requests
   WHERE id = p_claim_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business claim request not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_claim.status <> 'pending' THEN
    RAISE EXCEPTION 'This claim request has already been reviewed (%).', v_claim.status
      USING ERRCODE = '22023';
  END IF;

  IF public.is_super_admin() THEN
    v_is_allowed := true;
    v_actor_role := 'super_admin';
  ELSIF public.is_pnd_admin(v_uid) THEN
    v_is_allowed := true;
    v_actor_role := 'admin';
  ELSIF v_claim.hub_id IS NOT NULL AND public.is_hub_manager_for(v_claim.hub_id) THEN
    v_is_allowed := true;
    v_actor_role := 'hub_manager';
  END IF;

  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'You do not have permission to review claims for this hub.'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, title, owner_id, is_unclaimed, claim_status, lifecycle_status
    INTO v_listing
    FROM public.listings
   WHERE id = v_claim.listing_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced listing no longer exists.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_decision = 'approve' THEN
    UPDATE public.listing_claim_requests
       SET status = 'approved',
           reviewed_by = v_uid,
           reviewed_at = now(),
           review_note = v_note,
           updated_at = now()
     WHERE id = p_claim_id;

    UPDATE public.listing_claim_requests
       SET status = 'rejected',
           reviewed_by = v_uid,
           reviewed_at = now(),
           review_note = COALESCE(review_note, 'Another ownership claim for this business was verified and approved.'),
           updated_at = now()
     WHERE listing_id = v_claim.listing_id
       AND id <> p_claim_id
       AND status = 'pending';

    IF to_regclass('public.staff_delegations') IS NOT NULL THEN
      DELETE FROM public.staff_delegations
       WHERE listing_id = v_claim.listing_id
         AND staff_id = v_claim.claimant_id;
    END IF;

    UPDATE public.listings
       SET owner_id = v_claim.claimant_id,
           owner_name = COALESCE(NULLIF(v_claim.claimant_name, ''), owner_name),
           is_unclaimed = false,
           claim_status = 'claimed',
           lifecycle_status = CASE
             WHEN COALESCE(lifecycle_status, 'active') = 'custody_admin' THEN 'active'
             ELSE lifecycle_status
           END,
           updated_at = now()
     WHERE id = v_claim.listing_id;

    BEGIN
      UPDATE public.profiles
         SET role = 'owner',
             updated_at = now()
       WHERE id = v_claim.claimant_id
         AND COALESCE(role, 'visitor') = 'visitor';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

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
        v_claim.claimant_id,
        v_claim.claimant_id,
        'Business Claim Approved: ' || COALESCE(v_listing.title, 'Your Business'),
        'Ownership of ' || COALESCE(v_listing.title, 'your business') || ' has been verified and transferred to your account. Manage it anytime in your Owner Workspace.',
        'business_claim',
        'business_claim',
        false,
        '/workspace/owner',
        jsonb_build_object(
          'table', 'listing_claim_requests',
          'entity_id', p_claim_id::text,
          'listing_id', v_claim.listing_id::text,
          'decision', 'approved'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  ELSE
    UPDATE public.listing_claim_requests
       SET status = 'rejected',
           reviewed_by = v_uid,
           reviewed_at = now(),
           review_note = v_note,
           updated_at = now()
     WHERE id = p_claim_id;

    SELECT count(*)::integer
      INTO v_remaining_pending
      FROM public.listing_claim_requests
     WHERE listing_id = v_claim.listing_id
       AND status = 'pending';

    IF v_remaining_pending = 0 AND COALESCE(v_listing.is_unclaimed, false) THEN
      UPDATE public.listings
         SET claim_status = 'unclaimed',
             updated_at = now()
       WHERE id = v_claim.listing_id;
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
        v_claim.claimant_id,
        v_claim.claimant_id,
        'Business Claim Update: ' || COALESCE(v_listing.title, 'Business Listing'),
        'Your ownership claim for ' || COALESCE(v_listing.title, 'this business') || ' could not be verified.' ||
          CASE WHEN v_note IS NOT NULL THEN ' Note: ' || v_note ELSE '' END,
        'business_claim',
        'business_claim',
        false,
        '/listing/' || v_claim.listing_id::text,
        jsonb_build_object(
          'table', 'listing_claim_requests',
          'entity_id', p_claim_id::text,
          'listing_id', v_claim.listing_id::text,
          'decision', 'rejected'
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      v_actor_role,
      CASE WHEN v_decision = 'approve' THEN 'approve_listing_claim' ELSE 'reject_listing_claim' END,
      'listing_claim_requests',
      p_claim_id::text,
      jsonb_build_object(
        'workspace', CASE WHEN v_actor_role = 'hub_manager' THEN 'hub_manager' ELSE 'super_admin' END,
        'target_name', COALESCE(v_listing.title, 'Business Listing'),
        'listing_id', v_claim.listing_id::text,
        'claimant_id', v_claim.claimant_id::text,
        'decision', v_decision,
        'review_note', v_note
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', p_claim_id,
    'listing_id', v_claim.listing_id,
    'status', CASE WHEN v_decision = 'approve' THEN 'approved' ELSE 'rejected' END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_listing_claim_request_c2(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_listing_claim_request_c2(uuid, text, text) TO authenticated, service_role;

-- 3.11 transfer_listing_ownership_c2
CREATE OR REPLACE FUNCTION public.transfer_listing_ownership_c2(
  p_listing_id uuid,
  p_new_owner_id uuid,
  p_note text DEFAULT NULL,
  p_reanchor_staff boolean DEFAULT false,
  p_transfer_subscriptions boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_listing record;
  v_new_owner record;
  v_old_owner_id uuid;
  v_note text := NULLIF(left(btrim(COALESCE(p_note, '')), 500), '');
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only a verified Super-Admin can transfer business ownership.'
      USING ERRCODE = '42501';
  END IF;

  IF p_listing_id IS NULL OR p_new_owner_id IS NULL THEN
    RAISE EXCEPTION 'Listing ID and target owner ID are required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT id, title, owner_id, lifecycle_status
    INTO v_listing
    FROM public.listings
   WHERE id = p_listing_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT id, full_name, username, role, COALESCE(is_active, true) AS is_active
    INTO v_new_owner
    FROM public.profiles
   WHERE id = p_new_owner_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user account not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_new_owner.is_active THEN
    RAISE EXCEPTION 'Cannot transfer ownership to a deactivated account.'
      USING ERRCODE = '22023';
  END IF;

  v_old_owner_id := v_listing.owner_id;

  IF to_regclass('public.staff_delegations') IS NOT NULL THEN
    DELETE FROM public.staff_delegations
     WHERE listing_id = p_listing_id
       AND staff_id = p_new_owner_id;
  END IF;

  UPDATE public.listings
     SET owner_id = p_new_owner_id,
         owner_name = COALESCE(
           NULLIF(btrim(v_new_owner.full_name), ''),
           NULLIF(btrim(v_new_owner.username), ''),
           owner_name
         ),
         is_unclaimed = false,
         claim_status = 'claimed',
         lifecycle_status = CASE
           WHEN COALESCE(lifecycle_status, 'active') = 'custody_admin' THEN 'active'
           ELSE lifecycle_status
         END,
         updated_at = now()
   WHERE id = p_listing_id;

  IF COALESCE(v_new_owner.role, 'visitor') = 'visitor' THEN
    BEGIN
      UPDATE public.profiles
         SET role = 'owner',
             updated_at = now()
       WHERE id = p_new_owner_id
         AND COALESCE(role, 'visitor') = 'visitor';
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF to_regclass('public.staff_delegations') IS NOT NULL THEN
    IF p_reanchor_staff THEN
      UPDATE public.staff_delegations
         SET owner_id = p_new_owner_id,
             status = CASE
               WHEN status IN ('suspended_parent_closed', 'frozen_by_transfer') THEN 'active'
               ELSE status
             END,
             updated_at = now()
       WHERE listing_id = p_listing_id
         AND staff_id IS DISTINCT FROM p_new_owner_id
         AND status IN ('active', 'suspended_parent_closed', 'frozen_by_transfer');
    ELSE
      UPDATE public.staff_delegations
         SET status = 'frozen_by_transfer',
             updated_at = now()
       WHERE listing_id = p_listing_id
         AND staff_id IS DISTINCT FROM p_new_owner_id
         AND status = 'active';
    END IF;
  END IF;

  IF p_transfer_subscriptions AND to_regclass('public.user_subscriptions') IS NOT NULL THEN
    BEGIN
      UPDATE public.user_subscriptions
         SET user_id = p_new_owner_id,
             updated_at = now()
       WHERE listing_id = p_listing_id
         AND status = 'active';
    EXCEPTION WHEN OTHERS THEN
      NULL;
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
      p_new_owner_id,
      p_new_owner_id,
      'Business Ownership Transferred: ' || COALESCE(v_listing.title, 'Listing'),
      'You are now the verified owner of ' || COALESCE(v_listing.title, 'this business') || ' on DD oodle.' ||
        CASE WHEN v_note IS NOT NULL THEN ' Note: ' || v_note ELSE '' END,
      'ownership_transfer',
      'ownership_transfer',
      false,
      '/workspace/owner',
      jsonb_build_object(
        'table', 'listings',
        'entity_id', p_listing_id::text,
        'previous_owner_id', v_old_owner_id::text
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  IF v_old_owner_id IS NOT NULL AND v_old_owner_id IS DISTINCT FROM p_new_owner_id THEN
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
        v_old_owner_id,
        v_old_owner_id,
        'Ownership Transferred Out: ' || COALESCE(v_listing.title, 'Listing'),
        'Ownership of ' || COALESCE(v_listing.title, 'your listing') || ' has been transferred by a DD oodle Super-Admin.' ||
          CASE WHEN v_note IS NOT NULL THEN ' Note: ' || v_note ELSE '' END,
        'ownership_transfer',
        'ownership_transfer',
        false,
        '/workspace/owner',
        jsonb_build_object(
          'table', 'listings',
          'entity_id', p_listing_id::text,
          'new_owner_id', p_new_owner_id::text
        )
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  BEGIN
    PERFORM public.write_audit_log(
      v_uid,
      'super_admin',
      'transfer_listing_ownership',
      'listings',
      p_listing_id::text,
      jsonb_build_object(
        'workspace', 'super_admin',
        'target_name', COALESCE(v_listing.title, 'Listing'),
        'previous_owner_id', v_old_owner_id::text,
        'new_owner_id', p_new_owner_id::text,
        'reanchor_staff', p_reanchor_staff,
        'transfer_subscriptions', p_transfer_subscriptions,
        'note', v_note
      )
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'listing_id', p_listing_id,
    'previous_owner_id', v_old_owner_id,
    'new_owner_id', p_new_owner_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_listing_ownership_c2(uuid, uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_listing_ownership_c2(uuid, uuid, text, boolean, boolean) TO authenticated, service_role;

-- =============================================================================
-- 4. FIX `partner_applications.applicant_id` (D-06)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_my_referral_milestones()
RETURNS TABLE (
  id uuid,
  referral_type text,
  status text,
  reward_credit_inr numeric,
  reward_note text,
  invitee_label text,
  has_paid_order boolean,
  is_verified_partner boolean,
  created_at timestamptz,
  qualified_at timestamptz,
  rewarded_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.referral_type,
    r.status,
    COALESCE(r.reward_credit_inr, 0)::numeric AS reward_credit_inr,
    r.reward_note,
    CASE
      WHEN COALESCE(NULLIF(trim(p.full_name), ''), '') <> '' THEN
        split_part(trim(p.full_name), ' ', 1) ||
        CASE
          WHEN position(' ' IN trim(p.full_name)) > 0 THEN
            ' ' || left(split_part(trim(p.full_name), ' ', 2), 1) || '.'
          ELSE ''
        END
      ELSE 'DD oodle Member'
    END AS invitee_label,
    EXISTS (
      SELECT 1
      FROM public.payment_intents pi
      WHERE pi.user_id = r.referred_user_id
        AND pi.status IN ('verified', 'succeeded', 'paid')
    ) AS has_paid_order,
    (
      COALESCE(p.role, '') IN ('owner', 'driver', 'advertiser', 'staff')
      OR (
        to_regclass('public.partner_applications') IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.partner_applications pa
          WHERE pa.applicant_id = r.referred_user_id
            AND pa.status = 'approved'
        )
      )
    ) AS is_verified_partner,
    r.created_at,
    r.qualified_at,
    r.rewarded_at
  FROM public.referrals r
  LEFT JOIN public.profiles p ON p.id = r.referred_user_id
  WHERE r.referrer_id = v_uid
  ORDER BY r.created_at DESC
  LIMIT 30;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_milestones() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_referral_milestones() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.trg_fn_referral_on_partner_approved()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'approved'
     AND COALESCE(OLD.status, '') IS DISTINCT FROM 'approved'
     AND NEW.applicant_id IS NOT NULL THEN
    PERFORM public.process_referral_auto_reward(NEW.applicant_id, 'partner_kyc_approved');
  END IF;
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 5. FIX RLS STATEMENT TIMEOUTS / 500s (D-08)
--    STABLE helpers, (SELECT auth.uid()) initPlan wrapping & composite indexes
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_monetized_item_publicly_visible(
  p_paid_until timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT p_paid_until IS NULL OR p_paid_until > now();
$$;

REVOKE ALL ON FUNCTION public.is_monetized_item_publicly_visible(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_monetized_item_publicly_visible(timestamptz) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_active_listing_staff(
  p_listing_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_listing_id IS NULL OR p_user_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.staff_delegations sd
      JOIN public.listings l ON l.id = sd.listing_id
      WHERE sd.listing_id = p_listing_id
        AND sd.staff_id = p_user_id
        AND COALESCE(sd.status, 'active') = 'active'
        AND COALESCE(l.lifecycle_status, 'active') IN ('active', 'draining')
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_active_listing_staff(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_listing_staff(uuid, uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_pnd_admin(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_uid IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = p_uid
        AND (p.role IN ('admin', 'super_admin') OR COALESCE(p.is_super_admin, false) = true)
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_pnd_admin(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_pnd_admin(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND (p.role = 'super_admin' OR COALESCE(p.is_super_admin, false) = true)
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

-- Composite indexes for fast public bulletin queries & staff/owner joins
CREATE INDEX IF NOT EXISTS idx_bulletins_status_expires_v39a
  ON public.bulletins (status, expires_at);

CREATE INDEX IF NOT EXISTS idx_bulletins_linked_listing_v39a
  ON public.bulletins (linked_listing_id)
  WHERE linked_listing_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_subscriptions_user_status_v39a
  ON public.user_subscriptions (user_id, status);

-- Rewrite bulletins_public_or_owner_select_v20a with (SELECT auth.uid()) initPlan caching
DROP POLICY IF EXISTS bulletins_public_or_owner_select_v20a ON public.bulletins;
CREATE POLICY bulletins_public_or_owner_select_v20a
  ON public.bulletins
  FOR SELECT
  USING (
    (
      status = 'published'
      AND (expires_at IS NULL OR expires_at > now())
      AND public.is_monetized_item_publicly_visible(paid_until)
    )
    OR (
      (SELECT auth.uid()) IS NOT NULL
      AND (
        author_id = (SELECT auth.uid())
        OR (
          linked_listing_id IS NOT NULL
          AND public.is_active_listing_staff(linked_listing_id, (SELECT auth.uid()))
        )
        OR public.is_pnd_admin((SELECT auth.uid()))
      )
    )
  );

-- Rewrite user_subscriptions SELECT policies with (SELECT auth.uid())
DROP POLICY IF EXISTS user_subscriptions_select_own_or_superadmin ON public.user_subscriptions;
CREATE POLICY user_subscriptions_select_own_or_superadmin
  ON public.user_subscriptions
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_super_admin()
  );

DROP POLICY IF EXISTS user_subscriptions_select_delegated_staff_v37c ON public.user_subscriptions;
CREATE POLICY user_subscriptions_select_delegated_staff_v37c
  ON public.user_subscriptions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.staff_delegations sd
      JOIN public.listings l ON l.id = sd.listing_id
      WHERE sd.staff_id = (SELECT auth.uid())
        AND sd.status = 'active'
        AND l.owner_id = user_subscriptions.user_id
    )
  );

-- =============================================================================
-- 6. SECURITY REVOKE LOCKDOWN (S-01, S-02, S-05, S-06)
--    Hosted-Supabase safe DO $$ sweep strictly excluding extension-owned and
--    non-owned functions (AGENTS.md §3.8).
-- =============================================================================

DO $$
DECLARE
  r record;
BEGIN
  -- 6A. Strictly service_role-only internal / auth / referral / audit SECURITY DEFINER RPCs
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.proname = ANY (ARRAY[
        'reset_verified_password',
        'upsert_verified_profile',
        'create_verified_user_and_profile',
        'process_referral_auto_reward',
        '_log_driver_audit_v19b',
        '_log_mediator_audit_v19a',
        '_log_user_activity_v22a',
        '_dispatch_notification_v22a',
        '_notify_listing_operators_v22a',
        '_v21a_assert_dispatch_hub_scope',
        '_generate_pos_receipt_code_v34a',
        'write_audit_log',
        'upsert_email_otp',
        'verify_email_otp',
        'cleanup_temporary_media_assets',
        'purge_expired_delivery_pods',
        'purge_old_app_analytics_events',
        'vault_resource_booking_checkin_otp_v37d',
        'vault_bus_ticket_boarding_otp_v37d',
        'sync_owner_plan_downgrade',
        'restore_owner_plan_assets'
      ])
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
      AND pg_has_role(current_user, p.proowner, 'MEMBER')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;

  -- 6B. Authenticated-only mutating / admin / account SECURITY DEFINER RPCs
  --     (Revoke PUBLIC and anon; keep authenticated & service_role; preserve all public-read RPCs)
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.prosecdef = true
      AND p.proname = ANY (ARRAY[
        'refund_payment_intent',
        'superadmin_override_user_subscription',
        'superadmin_set_user_role',
        'superadmin_list_subscription_plans',
        'merge_locality_into_canonical',
        'promote_category_suggestion',
        'apply_referral_code',
        'ensure_user_referral_code',
        'get_my_referral_milestones',
        'get_driver_payout_summary',
        'mediator_resolve_escrow_payout',
        'submit_or_resolve_locality',
        'fulfill_payment_intent',
        'reject_payment_intent',
        'emit_notification',
        'reset_user_trial_eligibility',
        'start_plan_trial',
        'transfer_business_ownership',
        'archive_business_listing',
        'withdraw_featured_request',
        'swap_primary_free_listing',
        'review_pay_per_order',
        'submit_pay_per_order',
        'review_suggested_category',
        'merge_suggested_category',
        'suggest_leaf_category',
        'hub_triage_suggested_category',
        'request_account_deactivation',
        'notify_followers_on_bulletin_publish',
        'respond_to_staff_delegation',
        'respond_staff_invite',
        'leave_staff_assignment',
        'review_listing_claim_request_c2',
        'transfer_listing_ownership_c2',
        'submit_listing_claim_request_c2',
        'reply_to_review_i4',
        'upsert_my_listing_review_i4',
        'report_review_i4',
        'resolve_listing_issue_report_i4',
        'submit_listing_issue_report_i4',
        'rate_pnd_delivery_i4',
        'verify_bus_boarding_otp',
        'verify_delivery_otp',
        'verify_vehicle_booking_otp',
        'verify_booking_checkin_otp',
        'driver_verify_handover_otp',
        'driver_accept_job',
        'driver_update_trip_status',
        'driver_update_vehicle_status',
        'mediator_confirm_delivery',
        'mediator_dispatch_driver',
        'mediator_verify_upi_payment',
        'create_atomic_resource_booking',
        'create_turf_slot_booking',
        'create_bus_ticket_booking',
        'create_pos_counter_sale',
        'validate_and_apply_promo',
        'lookup_user_for_delegation',
        'get_vehicle_booking_contacts',
        'get_my_pending_staff_invites',
        'get_my_actionable_badges',
        'get_owner_workspace_summary',
        'get_advertiser_workspace_summary',
        'get_command_center_metrics',
        'get_assistant_channel_badges',
        'get_owner_follower_count',
        'get_listing_inventory_usage',
        'get_user_operational_hats',
        'mark_notifications_read',
        'mark_enquiry_read',
        'mark_contact_message_read',
        'mark_property_visit_read',
        'append_enquiry_reply',
        'reply_to_enquiry',
        'owner_respond_property_visit',
        'buyer_respond_property_visit',
        'customer_request_cancellation',
        'bind_media_assets',
        'flag_listing_review',
        'search_users_by_username'
      ])
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass
          AND d.objid = p.oid
          AND d.deptype = 'e'
      )
      AND pg_has_role(current_user, p.proowner, 'MEMBER')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END;
$$;

COMMIT;
