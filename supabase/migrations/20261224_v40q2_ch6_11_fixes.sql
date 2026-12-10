-- v40-Q2: Ch 6-11 audit fixes (idempotent)
-- C10-01  profiles.area_unit column (useSettings PATCHed a nonexistent column)
-- C7-02/03 listing module flags (feature_config) were frozen at save time:
--          a plan or add-on that becomes active now re-enables the matching
--          module flags that were forced to false on the owner's listings.
BEGIN;

-- ── C10-01 ────────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS area_unit text NOT NULL DEFAULT 'sqm';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_area_unit_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_area_unit_check
      CHECK (area_unit IN ('sqm', 'sqft', 'acre', 'hectare'));
  END IF;
END $$;

-- ── C7-02 / C7-03 ─────────────────────────────────────────────────────────
-- Only flips flags that are explicitly false, only on listings of the plan
-- holder (or the subscription's own listing), and only for modules the plan
-- grants. Draft/archived listings are left alone.
CREATE OR REPLACE FUNCTION public.sync_listing_modules_for_subscription(
  p_subscription_id uuid
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub     public.user_subscriptions%ROWTYPE;
  v_feat    jsonb;
  v_pos     boolean;
  v_booking boolean;
  v_count   integer := 0;
  v_n       integer;
BEGIN
  SELECT * INTO v_sub FROM public.user_subscriptions WHERE id = p_subscription_id;
  IF NOT FOUND OR v_sub.status NOT IN ('active', 'trialing') THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(sp.features, '{}'::jsonb) INTO v_feat
  FROM public.subscription_plans sp WHERE sp.id = v_sub.plan_id;
  v_feat := COALESCE(v_feat, '{}'::jsonb);

  v_pos := COALESCE((v_feat ->> 'pos_counter')::boolean, false);
  v_booking := COALESCE((v_feat ->> 'booking_slots')::boolean, false)
            OR COALESCE((v_feat ->> 'hotel_multi_room')::boolean, false)
            OR COALESCE((v_feat ->> 'restaurant_table_booking')::boolean, false);

  IF v_pos THEN
    UPDATE public.listings l
       SET feature_config = jsonb_set(COALESCE(l.feature_config, '{}'::jsonb), '{pos_counter}', 'true'::jsonb)
     WHERE l.owner_id = v_sub.user_id
       AND (v_sub.listing_id IS NULL OR l.id = v_sub.listing_id)
       AND COALESCE(l.status, '') NOT IN ('draft', 'archived')
       AND l.feature_config ->> 'pos_counter' = 'false';
    GET DIAGNOSTICS v_n = ROW_COUNT; v_count := v_count + v_n;
  END IF;

  IF v_booking THEN
    UPDATE public.listings l
       SET feature_config = jsonb_set(COALESCE(l.feature_config, '{}'::jsonb), '{bookings}', 'true'::jsonb)
     WHERE l.owner_id = v_sub.user_id
       AND (v_sub.listing_id IS NULL OR l.id = v_sub.listing_id)
       AND COALESCE(l.status, '') NOT IN ('draft', 'archived')
       AND (l.booking_enabled IS TRUE OR COALESCE(l.booking_mode, 'none') <> 'none'
            OR l.root_key IN ('booking_venue', 'hotel_stay'))
       AND l.feature_config ->> 'bookings' = 'false';
    GET DIAGNOSTICS v_n = ROW_COUNT; v_count := v_count + v_n;
  END IF;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_listing_modules_for_subscription(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_listing_modules_for_subscription(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.trg_sync_listing_modules_on_subscription()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('active', 'trialing')
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    PERFORM public.sync_listing_modules_for_subscription(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_listing_modules_on_subscription ON public.user_subscriptions;
CREATE TRIGGER trg_sync_listing_modules_on_subscription
  AFTER INSERT OR UPDATE OF status ON public.user_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_listing_modules_on_subscription();

-- One-time backfill for subscriptions that are already live.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT id FROM public.user_subscriptions
    WHERE status IN ('active', 'trialing')
      AND (expires_at IS NULL OR expires_at > now())
  LOOP
    PERFORM public.sync_listing_modules_for_subscription(r.id);
  END LOOP;
END $$;

COMMIT;
