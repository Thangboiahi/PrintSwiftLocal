-- ============================================================================
-- Sprint v35a — Daywise Opening Hours, Timing Suggestions, Configurable
-- Listing Booking Modes & Subscription Plan Feature Gating
-- Migration: 20261204_pass_v35a_daywise_hours_and_booking_modes.sql
--
-- Hosted-Supabase-Safe Rules:
--   * Fully idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP IF EXISTS).
--   * Wrapped in a single atomic transaction (BEGIN; ... COMMIT;).
--   * Every SECURITY DEFINER function checks `auth.uid()` & `auth.jwt() ->> 'role'`,
--     NEVER `current_user`.
--   * Never alters/grants/revokes extension functions (`deptype = 'e'`).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Daywise Opening Hours (`public.listings` & `public.listing_hour_suggestions`)
-- ============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS daywise_hours jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.listing_hour_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  suggested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  proposed_hours jsonb NOT NULL,
  note text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listing_hour_suggestions_listing_status
  ON public.listing_hour_suggestions (listing_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_hour_suggestions_suggested_by
  ON public.listing_hour_suggestions (suggested_by)
  WHERE suggested_by IS NOT NULL;

CREATE OR REPLACE FUNCTION public.can_manage_listing_hours_v35a(p_listing_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := COALESCE(auth.jwt() ->> 'role', '');
  v_uid uuid := auth.uid();
BEGIN
  IF p_listing_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_jwt_role = 'service_role' THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_super_admin() THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.listings l
    WHERE l.id = p_listing_id
      AND l.owner_id = v_uid
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.staff_delegations sd
    WHERE sd.listing_id = p_listing_id
      AND sd.staff_id = v_uid
      AND sd.status = 'active'
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.can_manage_listing_hours_v35a(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_listing_hours_v35a(uuid) TO authenticated, service_role;

ALTER TABLE public.listing_hour_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS listing_hour_suggestions_insert_authenticated_v35a
  ON public.listing_hour_suggestions;
CREATE POLICY listing_hour_suggestions_insert_authenticated_v35a
  ON public.listing_hour_suggestions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND (suggested_by IS NULL OR suggested_by = auth.uid())
  );

DROP POLICY IF EXISTS listing_hour_suggestions_select_operators_or_self_v35a
  ON public.listing_hour_suggestions;
CREATE POLICY listing_hour_suggestions_select_operators_or_self_v35a
  ON public.listing_hour_suggestions
  FOR SELECT
  TO authenticated
  USING (
    suggested_by = auth.uid()
    OR public.can_manage_listing_hours_v35a(listing_id)
  );

DROP POLICY IF EXISTS listing_hour_suggestions_update_operators_v35a
  ON public.listing_hour_suggestions;
CREATE POLICY listing_hour_suggestions_update_operators_v35a
  ON public.listing_hour_suggestions
  FOR UPDATE
  TO authenticated
  USING (public.can_manage_listing_hours_v35a(listing_id))
  WITH CHECK (public.can_manage_listing_hours_v35a(listing_id));

DROP POLICY IF EXISTS listing_hour_suggestions_superadmin_all_v35a
  ON public.listing_hour_suggestions;
CREATE POLICY listing_hour_suggestions_superadmin_all_v35a
  ON public.listing_hour_suggestions
  FOR ALL
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

GRANT SELECT, INSERT, UPDATE ON public.listing_hour_suggestions TO authenticated;
GRANT ALL ON public.listing_hour_suggestions TO service_role;

-- ============================================================================
-- 2. Subscription Plan Feature Flags (`public.subscription_plans`)
-- ============================================================================

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS can_post_bulletin boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_accept_bookings boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_use_seat_builder boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_bookable_resources integer NOT NULL DEFAULT 2;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'subscription_plans_max_bookable_resources_check'
      AND conrelid = 'public.subscription_plans'::regclass
  ) THEN
    ALTER TABLE public.subscription_plans
      ADD CONSTRAINT subscription_plans_max_bookable_resources_check
      CHECK (max_bookable_resources >= 0);
  END IF;
END $$;

-- Backfill paid booking / transport / all-in-one tiers cleanly
UPDATE public.subscription_plans
SET
  can_post_bulletin = CASE
    WHEN is_default_free = true THEN COALESCE(monthly_bulletin_posts, 0) > 0
    ELSE true
  END,
  can_accept_bookings = true,
  can_use_seat_builder = CASE
    WHEN is_default_free = true THEN false
    WHEN price_inr > 0
      AND (
        lower(COALESCE(slug, '')) ~ '(transport|bus|fleet|travel|pro|growth|all|business|enterprise|premium)'
        OR lower(COALESCE(name, '')) ~ '(transport|bus|fleet|travel|pro|growth|all|business|enterprise|premium)'
        OR COALESCE(applicable_roles, ARRAY[]::text[]) && ARRAY['vehicle_owner', 'driver', 'owner']::text[]
      )
    THEN true
    ELSE can_use_seat_builder
  END,
  max_bookable_resources = CASE
    WHEN is_default_free = true THEN LEAST(GREATEST(max_bookable_resources, 1), 2)
    WHEN price_inr > 0 AND max_bookable_resources <= 2 THEN 10
    ELSE max_bookable_resources
  END;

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
-- 3. Listing-Level Configurable Booking Mode (`public.listings`)
-- ============================================================================

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS booking_mode text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS booking_enabled boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'listings_booking_mode_check_v35a'
      AND conrelid = 'public.listings'::regclass
  ) THEN
    ALTER TABLE public.listings
      ADD CONSTRAINT listings_booking_mode_check_v35a
      CHECK (
        booking_mode IN (
          'none',
          'slot_hourly',
          'day_hall',
          'nightly_stay',
          'per_seat_matrix',
          'per_person',
          'appointment_slot'
        )
      );
  END IF;
END $$;

-- Backfill booking_mode & booking_enabled for existing booking/hotel listings where unset
UPDATE public.listings
SET
  booking_mode = CASE
    WHEN listing_vertical = 'hotel_stay' THEN 'nightly_stay'
    WHEN listing_vertical = 'booking_venue' THEN 'slot_hourly'
    ELSE booking_mode
  END,
  booking_enabled = CASE
    WHEN listing_vertical IN ('hotel_stay', 'booking_venue') THEN true
    ELSE booking_enabled
  END
WHERE booking_mode = 'none'
  AND listing_vertical IN ('hotel_stay', 'booking_venue');

CREATE INDEX IF NOT EXISTS idx_listings_booking_mode_enabled
  ON public.listings (booking_mode, booking_enabled)
  WHERE booking_enabled = true;

-- ============================================================================
-- 4. Audit Log Entry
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
      'v35a_daywise_hours_and_booking_modes',
      'Applied Sprint v35a: daywise_hours & listing_hour_suggestions table/RLS, subscription_plans booking/bulletin/seat-builder feature flags, and listings booking_mode/booking_enabled.',
      'listings',
      jsonb_build_object(
        'sprint', 'v35a',
        'migration', '20261204_pass_v35a_daywise_hours_and_booking_modes.sql'
      )
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END $$;

COMMIT;
