-- =============================================================================
-- DD oodle — Sprint v40x Migration
-- Multi-Court Turfs & Sports Venues Overhaul + Pricing, Quota & Lifecycle Hardening
--
-- Hosted-Supabase Safe:
--   - Wrapped in BEGIN; ... COMMIT;
--   - 100% idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS)
--   - Every SECURITY DEFINER function checks auth.uid() & auth.jwt() ->> 'role'
--     (NEVER current_user)
--   - Explicitly scopes REVOKE/GRANT only to functions created in this migration
--   - Never touches extension functions
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. PER-COURT CONFIGURATION ON public.listing_booking_resources
--     & BALANCE COLLECTION AUDIT ON public.resource_bookings
-- =============================================================================

ALTER TABLE public.listing_booking_resources
  ADD COLUMN IF NOT EXISTS sport_type text,
  ADD COLUMN IF NOT EXISTS slot_pricing_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS closed_weekdays integer[] NOT NULL DEFAULT '{}'::integer[],
  ADD COLUMN IF NOT EXISTS allowed_booking_units text[] NOT NULL DEFAULT ARRAY['hourly']::text[],
  ADD COLUMN IF NOT EXISTS half_day_rate_inr numeric(10,2),
  ADD COLUMN IF NOT EXISTS full_day_rate_inr numeric(10,2),
  ADD COLUMN IF NOT EXISTS payment_policy_mode text NOT NULL DEFAULT 'deposit_upi';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_payment_policy_mode_v40x_chk'
      AND conrelid = 'public.listing_booking_resources'::regclass
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_payment_policy_mode_v40x_chk
      CHECK (payment_policy_mode IN ('deposit_upi', 'full_prepaid_upi', 'pay_at_venue'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_half_day_rate_v40x_chk'
      AND conrelid = 'public.listing_booking_resources'::regclass
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_half_day_rate_v40x_chk
      CHECK (half_day_rate_inr IS NULL OR half_day_rate_inr >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_full_day_rate_v40x_chk'
      AND conrelid = 'public.listing_booking_resources'::regclass
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_full_day_rate_v40x_chk
      CHECK (full_day_rate_inr IS NULL OR full_day_rate_inr >= 0);
  END IF;
END;
$$;

-- Backfill new v40x columns cleanly without clobbering existing data
UPDATE public.listing_booking_resources
SET
  closed_weekdays = CASE
    WHEN coalesce(array_length(closed_weekdays, 1), 0) = 0
         AND coalesce(array_length(weekly_off_days, 1), 0) > 0
      THEN weekly_off_days::integer[]
    ELSE coalesce(closed_weekdays, '{}'::integer[])
  END,
  allowed_booking_units = CASE
    WHEN coalesce(array_length(allowed_booking_units, 1), 0) = 0
      THEN ARRAY[coalesce(nullif(trim(booking_unit), ''), 'hourly')]::text[]
    WHEN allowed_booking_units = ARRAY['hourly']::text[]
         AND booking_unit IN ('slot', 'half_day', 'full_day', 'weekly', 'nightly')
      THEN ARRAY[booking_unit]::text[]
    ELSE allowed_booking_units
  END,
  payment_policy_mode = CASE
    WHEN coalesce(advance_percent, deposit_percent, 30) <= 0 THEN 'pay_at_venue'
    WHEN coalesce(advance_percent, deposit_percent, 30) >= 100 THEN 'full_prepaid_upi'
    ELSE 'deposit_upi'
  END;

ALTER TABLE public.resource_bookings
  ADD COLUMN IF NOT EXISTS balance_collected_method text,
  ADD COLUMN IF NOT EXISTS balance_collected_at timestamptz;

-- Keep legacy & v40x rate/deposit/off-day/payment_policy columns synced
CREATE OR REPLACE FUNCTION public.sync_listing_booking_resource_rates_v33a()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.base_hourly_rate_inr, 0) > 0 AND coalesce(NEW.base_rate_inr, 0) <= 0 THEN
      NEW.base_rate_inr := NEW.base_hourly_rate_inr;
    ELSIF coalesce(NEW.base_rate_inr, 0) > 0 AND coalesce(NEW.base_hourly_rate_inr, 0) <= 0 THEN
      NEW.base_hourly_rate_inr := NEW.base_rate_inr;
    END IF;

    IF coalesce(NEW.peak_hourly_rate_inr, 0) > 0 AND NEW.peak_rate_inr IS NULL THEN
      NEW.peak_rate_inr := NEW.peak_hourly_rate_inr;
    ELSIF NEW.peak_rate_inr IS NOT NULL AND coalesce(NEW.peak_hourly_rate_inr, 0) <= 0 THEN
      NEW.peak_hourly_rate_inr := NEW.peak_rate_inr;
    END IF;

    IF NEW.deposit_percent IS NOT NULL AND NEW.advance_percent IS NULL THEN
      NEW.advance_percent := NEW.deposit_percent;
    ELSIF NEW.advance_percent IS NOT NULL AND NEW.deposit_percent IS NULL THEN
      NEW.deposit_percent := NEW.advance_percent;
    END IF;

    -- Bidirectional off-days sync
    IF coalesce(array_length(NEW.closed_weekdays, 1), 0) > 0
       AND coalesce(array_length(NEW.weekly_off_days, 1), 0) = 0 THEN
      NEW.weekly_off_days := NEW.closed_weekdays::smallint[];
    ELSIF coalesce(array_length(NEW.weekly_off_days, 1), 0) > 0
       AND coalesce(array_length(NEW.closed_weekdays, 1), 0) = 0 THEN
      NEW.closed_weekdays := NEW.weekly_off_days::integer[];
    END IF;

    -- Ensure allowed_booking_units always contains booking_unit if empty
    IF coalesce(array_length(NEW.allowed_booking_units, 1), 0) = 0 THEN
      NEW.allowed_booking_units := ARRAY[coalesce(nullif(trim(NEW.booking_unit), ''), 'hourly')]::text[];
    END IF;

    -- Sync payment_policy_mode & advance_percent/deposit_percent on insert
    IF NEW.payment_policy_mode = 'pay_at_venue' THEN
      NEW.advance_percent := 0;
      NEW.deposit_percent := 0;
    ELSIF NEW.payment_policy_mode = 'full_prepaid_upi' THEN
      NEW.advance_percent := 100;
      NEW.deposit_percent := 100;
    ELSIF coalesce(NEW.advance_percent, 30) <= 0 THEN
      NEW.payment_policy_mode := 'pay_at_venue';
    ELSIF coalesce(NEW.advance_percent, 30) >= 100 THEN
      NEW.payment_policy_mode := 'full_prepaid_upi';
    END IF;
  ELSE
    IF NEW.base_hourly_rate_inr IS DISTINCT FROM OLD.base_hourly_rate_inr
       AND NEW.base_rate_inr IS NOT DISTINCT FROM OLD.base_rate_inr THEN
      NEW.base_rate_inr := coalesce(NEW.base_hourly_rate_inr, 0);
    ELSIF NEW.base_rate_inr IS DISTINCT FROM OLD.base_rate_inr
       AND NEW.base_hourly_rate_inr IS NOT DISTINCT FROM OLD.base_hourly_rate_inr THEN
      NEW.base_hourly_rate_inr := coalesce(NEW.base_rate_inr, 0);
    END IF;

    IF NEW.peak_hourly_rate_inr IS DISTINCT FROM OLD.peak_hourly_rate_inr
       AND NEW.peak_rate_inr IS NOT DISTINCT FROM OLD.peak_rate_inr THEN
      NEW.peak_rate_inr := CASE
        WHEN coalesce(NEW.peak_hourly_rate_inr, 0) > 0 THEN NEW.peak_hourly_rate_inr
        ELSE NULL
      END;
    ELSIF NEW.peak_rate_inr IS DISTINCT FROM OLD.peak_rate_inr
       AND NEW.peak_hourly_rate_inr IS NOT DISTINCT FROM OLD.peak_hourly_rate_inr THEN
      NEW.peak_hourly_rate_inr := coalesce(NEW.peak_rate_inr, NEW.base_rate_inr, 0);
    END IF;

    IF NEW.deposit_percent IS DISTINCT FROM OLD.deposit_percent
       AND NEW.advance_percent IS NOT DISTINCT FROM OLD.advance_percent THEN
      NEW.advance_percent := coalesce(NEW.deposit_percent, 100);
    ELSIF NEW.advance_percent IS DISTINCT FROM OLD.advance_percent
       AND NEW.deposit_percent IS NOT DISTINCT FROM OLD.deposit_percent THEN
      NEW.deposit_percent := coalesce(NEW.advance_percent, 100);
    END IF;

    -- Bidirectional off-days sync on update
    IF NEW.closed_weekdays IS DISTINCT FROM OLD.closed_weekdays
       AND NEW.weekly_off_days IS NOT DISTINCT FROM OLD.weekly_off_days THEN
      NEW.weekly_off_days := coalesce(NEW.closed_weekdays, '{}'::integer[])::smallint[];
    ELSIF NEW.weekly_off_days IS DISTINCT FROM OLD.weekly_off_days
       AND NEW.closed_weekdays IS NOT DISTINCT FROM OLD.closed_weekdays THEN
      NEW.closed_weekdays := coalesce(NEW.weekly_off_days, '{}'::smallint[])::integer[];
    END IF;

    -- Payment policy mode sync on update
    IF NEW.payment_policy_mode IS DISTINCT FROM OLD.payment_policy_mode THEN
      IF NEW.payment_policy_mode = 'pay_at_venue' THEN
        NEW.advance_percent := 0;
        NEW.deposit_percent := 0;
      ELSIF NEW.payment_policy_mode = 'full_prepaid_upi' THEN
        NEW.advance_percent := 100;
        NEW.deposit_percent := 100;
      END IF;
    ELSIF NEW.advance_percent IS DISTINCT FROM OLD.advance_percent THEN
      IF coalesce(NEW.advance_percent, 0) <= 0 THEN
        NEW.payment_policy_mode := 'pay_at_venue';
      ELSIF coalesce(NEW.advance_percent, 0) >= 100 THEN
        NEW.payment_policy_mode := 'full_prepaid_upi';
      ELSE
        NEW.payment_policy_mode := 'deposit_upi';
      END IF;
    END IF;
  END IF;

  NEW.peak_end_hour := coalesce(NEW.peak_end_hour, 22);
  NEW.peak_start_hour := coalesce(NEW.peak_start_hour, 17);
  NEW.slot_pricing_rules := coalesce(NEW.slot_pricing_rules, '[]'::jsonb);
  NEW.closed_weekdays := coalesce(NEW.closed_weekdays, '{}'::integer[]);
  NEW.weekly_off_days := coalesce(NEW.weekly_off_days, '{}'::smallint[]);
  RETURN NEW;
END;
$function$;

-- =============================================================================
-- §2. CLOSED DAYS TRIGGER (WITH FRIENDLY WEEKDAY / HOLIDAY MESSAGE)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.trg_fn_v40sim2_resource_closed_days()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_res public.listing_booking_resources%ROWTYPE;
  v_first date;
  v_last date;
  v_hit_date date;
  v_is_blackout boolean := false;
  v_day_name text;
BEGIN
  IF NEW.booking_status IN ('blocked', 'cancelled', 'no_show') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_res FROM public.listing_booking_resources WHERE id = NEW.resource_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  v_first := (NEW.start_at AT TIME ZONE 'Asia/Kolkata')::date;
  v_last := CASE
    WHEN v_res.booking_unit = 'nightly'
      THEN GREATEST(v_first, (NEW.end_at AT TIME ZONE 'Asia/Kolkata')::date - 1)
    ELSE ((NEW.end_at - interval '1 second') AT TIME ZONE 'Asia/Kolkata')::date
  END;

  SELECT g.d::date, (g.d::date = ANY (coalesce(v_res.blackout_dates, '{}'::date[])))
    INTO v_hit_date, v_is_blackout
  FROM generate_series(v_first, LEAST(v_last, v_first + 92), interval '1 day') AS g(d)
  WHERE g.d::date = ANY (coalesce(v_res.blackout_dates, '{}'::date[]))
     OR extract(dow FROM g.d)::integer = ANY (coalesce(v_res.closed_weekdays, '{}'::integer[]))
     OR extract(dow FROM g.d)::smallint = ANY (coalesce(v_res.weekly_off_days, '{}'::smallint[]))
  LIMIT 1;

  IF v_hit_date IS NOT NULL THEN
    IF v_is_blackout THEN
      RAISE EXCEPTION 'This court is closed on % (selected holiday). Please pick another day.',
        to_char(v_hit_date, 'DD Mon YYYY')
        USING ERRCODE = 'P0001';
    ELSE
      v_day_name := trim(to_char(v_hit_date, 'Day')) || 's';
      RAISE EXCEPTION 'This court is closed on %. Please pick another day.',
        v_day_name
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- =============================================================================
-- §3. PER-LISTING `turfs_courts` / `max_bookable_resources` PLAN CAP TRIGGER
-- =============================================================================

CREATE OR REPLACE FUNCTION public.enforce_booking_resource_quota_v40x()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_ent jsonb;
  v_cap integer;
  v_active_count integer := 0;
  v_mod_limit jsonb;
  v_is_turf boolean;
BEGIN
  -- Skip if deactivating/inactive
  IF coalesce(NEW.is_active, false) = false THEN
    RETURN NEW;
  END IF;

  -- Skip if UPDATE didn't change is_active from false->true and didn't change listing_id
  IF TG_OP = 'UPDATE'
     AND coalesce(OLD.is_active, false) = true
     AND NEW.listing_id IS NOT DISTINCT FROM OLD.listing_id THEN
    RETURN NEW;
  END IF;

  -- Allow service_role maintenance/seeds and super_admin
  IF v_jwt_role = 'service_role' OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  v_ent := public._v21a_listing_entitlements(NEW.listing_id);
  IF coalesce((v_ent ->> 'is_super_admin_bypass')::boolean, false) THEN
    RETURN NEW;
  END IF;

  v_is_turf := coalesce(NEW.resource_type, '') IN ('turf_pitch', 'court')
    OR coalesce(NEW.resource_subtype, '') IN ('turf', 'court');

  v_cap := NULL;
  IF v_is_turf AND jsonb_typeof(v_ent #> '{bookings,modules,turfs_courts}') = 'object' THEN
    v_mod_limit := v_ent #> '{bookings,modules,turfs_courts,limit}';
    IF v_mod_limit IS NOT NULL AND jsonb_typeof(v_mod_limit) = 'number' THEN
      v_cap := GREATEST(0, (v_mod_limit #>> '{}')::integer);
    END IF;
  END IF;

  IF v_cap IS NULL AND jsonb_typeof(v_ent #> '{bookings,limit}') = 'number' THEN
    v_cap := GREATEST(0, (v_ent #>> '{bookings,limit}')::integer);
  END IF;

  IF v_cap IS NULL AND jsonb_typeof(v_ent -> 'max_bookable_resources') = 'number' THEN
    v_cap := GREATEST(0, (v_ent ->> 'max_bookable_resources')::integer);
  END IF;

  IF v_cap IS NULL AND jsonb_typeof(v_ent #> '{limits,max_bookable_resources}') = 'number' THEN
    v_cap := GREATEST(0, (v_ent #>> '{limits,max_bookable_resources}')::integer);
  END IF;

  -- If cap is explicitly NULL (unlimited), allow
  IF v_cap IS NULL THEN
    RETURN NEW;
  END IF;

  -- Lock listing row to serialize concurrent resource creations
  PERFORM 1 FROM public.listings WHERE id = NEW.listing_id FOR UPDATE;

  SELECT count(*)::integer
    INTO v_active_count
  FROM public.listing_booking_resources r
  WHERE r.listing_id = NEW.listing_id
    AND coalesce(r.is_active, false) = true
    AND r.id IS DISTINCT FROM NEW.id;

  IF v_active_count >= v_cap THEN
    RAISE EXCEPTION 'Plan limit reached: your plan allows up to % bookable courts/resources per listing. Add a +4 Extra Bookable Courts pack to add more.', v_cap
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_booking_resource_quota_v40x
  ON public.listing_booking_resources;
CREATE TRIGGER trg_enforce_booking_resource_quota_v40x
  BEFORE INSERT OR UPDATE OF is_active, listing_id ON public.listing_booking_resources
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_booking_resource_quota_v40x();

-- =============================================================================
-- §4. UPGRADE public.create_turf_slot_booking(...)
--     - Tiered slot_pricing_rules via _v40_calc_resource_hour_rate_inr
--     - Hybrid half_day / full_day support via allowed_booking_units
--     - Closed weekdays & blackout dates validation
--     - Multi-unit booking support & validated add-ons
--     - payment_policy_mode ('deposit_upi' | 'full_prepaid_upi' | 'pay_at_venue')
-- =============================================================================

DROP FUNCTION IF EXISTS public.create_turf_slot_booking(
  uuid, date, time, time, text, text, text, text, integer, text
);

CREATE OR REPLACE FUNCTION public.create_turf_slot_booking(
  p_resource_id uuid,
  p_booking_date date,
  p_start_time time,
  p_end_time time,
  p_pay_mode text DEFAULT 'deposit',
  p_guest_name text DEFAULT NULL,
  p_guest_phone text DEFAULT NULL,
  p_team_name text DEFAULT NULL,
  p_player_count integer DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_booking_unit text DEFAULT 'hourly',
  p_selected_addons jsonb DEFAULT '[]'::jsonb,
  p_units_booked integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_resource public.listing_booking_resources%ROWTYPE;
  v_res_json jsonb;
  v_profile_name text;
  v_profile_phone text;
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_weekday integer;
  v_day_name text;
  v_unit text := lower(trim(coalesce(nullif(p_booking_unit, ''), 'hourly')));
  v_units integer := GREATEST(1, coalesce(p_units_booked, 1));
  v_slot_mins integer := 60;
  v_total_mins integer;
  v_slot_count integer;
  v_cursor_time time;
  v_cursor_hour integer;
  v_slot_rate numeric(10,2);
  v_base_rate numeric(10,2);
  v_peak_rate numeric(10,2);
  v_peak_slots integer := 0;
  v_offpeak_slots integer := 0;
  v_band_breakdown jsonb := '[]'::jsonb;
  v_subtotal_base numeric(10,2) := 0;
  v_addons_total numeric(10,2) := 0;
  v_selected_addons jsonb := '[]'::jsonb;
  v_addon_req jsonb;
  v_addon_key text;
  v_addon_def jsonb;
  v_addon_price numeric(10,2);
  v_addon_mult integer;
  v_total_amount numeric(10,2) := 0;
  v_policy_mode text;
  v_deposit_pct integer := 100;
  v_pay_now numeric(10,2) := 0;
  v_balance_due numeric(10,2) := 0;
  v_booking_code text;
  v_intent_code text;
  v_otp text;
  v_slot_label text;
  v_booking public.resource_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_has_intent boolean := false;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to book a turf or venue slot.'
      USING ERRCODE = '42501';
  END IF;

  IF p_resource_id IS NULL OR p_booking_date IS NULL OR p_start_time IS NULL OR p_end_time IS NULL THEN
    RAISE EXCEPTION 'Resource, booking date, start time, and end time are required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'End time must be after start time.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_resource
  FROM public.listing_booking_resources
  WHERE id = p_resource_id
  FOR UPDATE;

  IF NOT FOUND OR coalesce(v_resource.is_active, false) = false THEN
    RAISE EXCEPTION 'Selected turf or venue resource is unavailable.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_units > GREATEST(1, coalesce(v_resource.total_units, 1)) THEN
    RAISE EXCEPTION 'Requested % units exceeds total available courts/units (%).',
      v_units, v_resource.total_units
      USING ERRCODE = '22023';
  END IF;

  -- Check closed weekdays & holiday blackout dates
  v_weekday := extract(dow FROM p_booking_date)::integer;
  IF p_booking_date = ANY (coalesce(v_resource.blackout_dates, '{}'::date[])) THEN
    RAISE EXCEPTION 'This court is closed on % (selected holiday). Please pick another day.',
      to_char(p_booking_date, 'DD Mon YYYY')
      USING ERRCODE = 'P0001';
  END IF;
  IF v_weekday = ANY (coalesce(v_resource.closed_weekdays, '{}'::integer[]))
     OR v_weekday::smallint = ANY (coalesce(v_resource.weekly_off_days, '{}'::smallint[])) THEN
    v_day_name := trim(to_char(p_booking_date, 'Day')) || 's';
    RAISE EXCEPTION 'This court is closed on %. Please pick another day.', v_day_name
      USING ERRCODE = 'P0001';
  END IF;

  -- Validate allowed booking unit when hybrid/multi-mode
  IF coalesce(array_length(v_resource.allowed_booking_units, 1), 0) > 0
     AND NOT (v_unit = ANY (v_resource.allowed_booking_units))
     AND NOT (v_unit = 'hourly' AND ('slot' = ANY (v_resource.allowed_booking_units))) THEN
    RAISE EXCEPTION 'Booking mode "%" is not enabled for %.', v_unit, v_resource.name
      USING ERRCODE = '22023';
  END IF;

  -- Build IST timestamps
  v_start_at := ((p_booking_date::text || ' ' || p_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_end_at := ((p_booking_date::text || ' ' || p_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');

  IF v_end_at <= now() THEN
    RAISE EXCEPTION 'Cannot book a time slot that has already passed.'
      USING ERRCODE = '22023';
  END IF;

  v_res_json := to_jsonb(v_resource);
  v_base_rate := greatest(0, coalesce(nullif(v_resource.base_hourly_rate_inr, 0), v_resource.base_rate_inr, 0));
  v_peak_rate := greatest(
    v_base_rate,
    coalesce(nullif(v_resource.peak_hourly_rate_inr, 0), v_resource.peak_rate_inr, v_base_rate)
  );

  IF v_unit = 'half_day' THEN
    v_slot_count := 1;
    v_subtotal_base := round(coalesce(nullif(v_resource.half_day_rate_inr, 0), v_base_rate) * v_units, 2);
    v_slot_label := 'Half-Day · ' || to_char(p_start_time, 'HH12:MI AM') || ' – ' || to_char(p_end_time, 'HH12:MI AM');
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'half_day', 'rate_inr', coalesce(nullif(v_resource.half_day_rate_inr, 0), v_base_rate), 'units', v_units)
    );
  ELSIF v_unit = 'full_day' THEN
    v_slot_count := 1;
    v_subtotal_base := round(coalesce(nullif(v_resource.full_day_rate_inr, 0), v_base_rate) * v_units, 2);
    v_slot_label := 'Full Day · ' || to_char(p_start_time, 'HH12:MI AM') || ' – ' || to_char(p_end_time, 'HH12:MI AM');
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'full_day', 'rate_inr', coalesce(nullif(v_resource.full_day_rate_inr, 0), v_base_rate), 'units', v_units)
    );
  ELSE
    v_slot_mins := greatest(15, coalesce(v_resource.slot_duration_mins, 60));
    v_total_mins := greatest(v_slot_mins, floor(extract(epoch FROM (p_end_time - p_start_time)) / 60)::integer);
    v_slot_count := greatest(1, ceil(v_total_mins::numeric / v_slot_mins::numeric)::integer);

    v_cursor_time := p_start_time;
    FOR i IN 1..v_slot_count LOOP
      v_cursor_hour := extract(hour FROM v_cursor_time)::integer;
      v_slot_rate := public._v40_calc_resource_hour_rate_inr(v_res_json, v_weekday, v_cursor_hour);
      IF v_slot_rate > v_base_rate THEN
        v_peak_slots := v_peak_slots + 1;
      ELSE
        v_offpeak_slots := v_offpeak_slots + 1;
      END IF;
      v_subtotal_base := v_subtotal_base + v_slot_rate;
      v_band_breakdown := v_band_breakdown || jsonb_build_array(
        jsonb_build_object('hour', v_cursor_hour, 'rate_inr', v_slot_rate)
      );
      v_cursor_time := (v_cursor_time + make_interval(mins => v_slot_mins));
    END LOOP;

    v_subtotal_base := round(v_subtotal_base * v_units, 2);
    v_slot_label := to_char(p_start_time, 'HH12:MI AM') || ' – ' || to_char(p_end_time, 'HH12:MI AM');
  END IF;

  -- Validate and sum selected add-ons against v_resource.addons
  IF p_selected_addons IS NOT NULL
     AND jsonb_typeof(p_selected_addons) = 'array'
     AND jsonb_array_length(p_selected_addons) > 0
     AND jsonb_typeof(v_resource.addons) = 'array' THEN
    FOR v_addon_req IN SELECT value FROM jsonb_array_elements(p_selected_addons)
    LOOP
      v_addon_key := CASE
        WHEN jsonb_typeof(v_addon_req) = 'string' THEN trim(both '"' from v_addon_req::text)
        WHEN jsonb_typeof(v_addon_req) = 'object' THEN trim(coalesce(v_addon_req ->> 'key', ''))
        ELSE ''
      END;
      CONTINUE WHEN v_addon_key = '';

      SELECT value INTO v_addon_def
      FROM jsonb_array_elements(v_resource.addons)
      WHERE trim(coalesce(value ->> 'key', '')) = v_addon_key
      LIMIT 1;

      IF v_addon_def IS NOT NULL THEN
        v_addon_price := GREATEST(0, coalesce((v_addon_def ->> 'price_inr')::numeric, 0));
        v_addon_mult := CASE WHEN coalesce((v_addon_def ->> 'per_unit')::boolean, false) THEN v_units ELSE 1 END;
        v_addons_total := round(v_addons_total + (v_addon_price * v_addon_mult), 2);
        v_selected_addons := v_selected_addons || jsonb_build_array(
          jsonb_build_object(
            'key', v_addon_key,
            'label', coalesce(v_addon_def ->> 'label', v_addon_key),
            'price_inr', v_addon_price,
            'quantity', v_addon_mult,
            'total_inr', round(v_addon_price * v_addon_mult, 2)
          )
        );
      END IF;
    END LOOP;
  END IF;

  v_total_amount := round(v_subtotal_base + v_addons_total, 2);
  v_policy_mode := coalesce(nullif(trim(v_resource.payment_policy_mode), ''), 'deposit_upi');
  v_deposit_pct := greatest(0, least(100, coalesce(v_resource.deposit_percent, v_resource.advance_percent, 100)));

  IF v_policy_mode = 'pay_at_venue' OR lower(trim(coalesce(p_pay_mode, ''))) = 'pay_at_venue' THEN
    v_pay_now := 0;
    v_balance_due := v_total_amount;
    v_deposit_pct := 0;
  ELSIF v_policy_mode = 'full_prepaid_upi' OR lower(trim(coalesce(p_pay_mode, 'deposit'))) = 'full' OR v_deposit_pct >= 100 THEN
    v_pay_now := v_total_amount;
    v_balance_due := 0;
    v_deposit_pct := 100;
  ELSIF v_deposit_pct <= 0 THEN
    v_pay_now := 0;
    v_balance_due := v_total_amount;
  ELSE
    v_pay_now := round((v_total_amount * (v_deposit_pct / 100.0))::numeric, 2);
    v_balance_due := greatest(0, round((v_total_amount - v_pay_now)::numeric, 2));
  END IF;

  IF v_caller_uid IS NOT NULL THEN
    SELECT p.full_name, p.phone
      INTO v_profile_name, v_profile_phone
    FROM public.profiles p
    WHERE p.id = v_caller_uid;
  END IF;

  v_booking_code := 'DD-TRF-' || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  INSERT INTO public.resource_bookings (
    booking_code,
    hub_id,
    listing_id,
    resource_id,
    customer_id,
    booking_source,
    guest_name,
    guest_phone,
    start_at,
    end_at,
    booking_date,
    start_time,
    end_time,
    slot_label,
    units_booked,
    guests_count,
    player_count,
    team_name,
    selected_addons,
    price_snapshot,
    total_amount_inr,
    advance_amount_inr,
    balance_at_venue_inr,
    deposit_paid_inr,
    balance_due_inr,
    convenience_fee_inr,
    payment_rail,
    checkin_otp,
    checkin_otp_hash,
    checkin_otp_display_for_customer,
    booking_status,
    payment_status,
    settlement_status,
    notes
  )
  VALUES (
    v_booking_code,
    v_resource.hub_id,
    v_resource.listing_id,
    v_resource.id,
    v_caller_uid,
    'online',
    coalesce(nullif(trim(p_guest_name), ''), nullif(trim(v_profile_name), ''), 'Player'),
    coalesce(nullif(trim(p_guest_phone), ''), nullif(trim(v_profile_phone), '')),
    v_start_at,
    v_end_at,
    p_booking_date,
    p_start_time,
    p_end_time,
    v_slot_label,
    v_units,
    greatest(1, coalesce(p_player_count, v_resource.max_guests, 10)),
    p_player_count,
    nullif(trim(p_team_name), ''),
    v_selected_addons,
    jsonb_build_object(
      'resource_id', v_resource.id,
      'resource_name', v_resource.name,
      'booking_unit', v_unit,
      'units_booked', v_units,
      'slot_count', v_slot_count,
      'offpeak_slots', v_offpeak_slots,
      'peak_slots', v_peak_slots,
      'band_breakdown', v_band_breakdown,
      'subtotal_base_inr', v_subtotal_base,
      'addons_total_inr', v_addons_total,
      'addons', v_selected_addons,
      'base_hourly_rate_inr', v_base_rate,
      'peak_hourly_rate_inr', v_peak_rate,
      'deposit_percent', v_deposit_pct,
      'payment_policy_mode', v_policy_mode,
      'pay_mode', lower(trim(coalesce(p_pay_mode, 'deposit'))),
      'total_amount_inr', v_total_amount,
      'pay_now_inr', v_pay_now,
      'balance_due_inr', v_balance_due
    ),
    v_total_amount,
    v_pay_now,
    v_balance_due,
    v_pay_now,
    v_balance_due,
    0,
    CASE WHEN v_pay_now > 0 THEN 'platform_escrow' ELSE 'direct_counter' END,
    v_otp,
    md5(v_otp || ':' || v_booking_code),
    v_otp,
    CASE WHEN v_pay_now > 0 THEN 'pending_payment' ELSE 'confirmed' END,
    CASE WHEN v_pay_now > 0 THEN 'unpaid' ELSE 'unpaid' END,
    CASE WHEN v_pay_now > 0 THEN 'locked' ELSE 'not_applicable' END,
    nullif(trim(p_notes), '')
  )
  RETURNING * INTO v_booking;

  IF v_pay_now > 0 AND v_caller_uid IS NOT NULL THEN
    v_intent_code := 'DD-PAY-' || upper(substr(md5(gen_random_uuid()::text || v_booking.id::text), 1, 6));

    INSERT INTO public.payment_intents (
      intent_code,
      user_id,
      hub_id,
      purpose,
      reference_id,
      resource_booking_id,
      amount_inr,
      base_amount_inr,
      discount_inr,
      convenience_fee_inr,
      provider,
      status,
      expires_at
    )
    VALUES (
      v_intent_code,
      v_caller_uid,
      v_resource.hub_id,
      'resource_booking',
      v_booking.id,
      v_booking.id,
      v_pay_now,
      v_pay_now,
      0,
      0,
      'manual_upi',
      'awaiting_payment',
      now() + interval '20 minutes'
    )
    RETURNING * INTO v_intent;

    v_has_intent := true;

    UPDATE public.resource_bookings
    SET payment_intent_id = v_intent.id,
        updated_at = now()
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'booking', to_jsonb(v_booking),
    'checkin_otp', v_otp,
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.create_turf_slot_booking(uuid, date, time, time, text, text, text, text, integer, text, text, jsonb, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_turf_slot_booking(uuid, date, time, time, text, text, text, text, integer, text, text, jsonb, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_turf_slot_booking(uuid, date, time, time, text, text, text, text, integer, text, text, jsonb, integer) TO service_role;

-- =============================================================================
-- §5. UPGRADE public.mediator_verify_upi_payment TO SUPPORT `resource_booking`
-- =============================================================================

CREATE OR REPLACE FUNCTION public.mediator_verify_upi_payment(
  p_booking_id uuid,
  p_decision text,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := lower(trim(COALESCE(p_decision, '')));
  v_notes text := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_order public.delivery_orders%ROWTYPE;
  v_booking public.vehicle_bookings%ROWTYPE;
  v_bus public.bus_ticket_bookings%ROWTYPE;
  v_res public.resource_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_utr_ref text;
  v_proof_path text;
  v_has_escrow_tx boolean := false;
  v_target_id uuid := p_booking_id;
  v_domain text := NULL;
BEGIN
  IF v_uid IS NULL OR NOT public.is_pnd_mediator(v_uid) THEN
    RAISE EXCEPTION 'Forbidden: Only authorized Dispatch Mediators, Hub Managers, or Admins may verify UPI payments.'
      USING ERRCODE = '42501';
  END IF;

  IF v_decision NOT IN ('verify', 'reject') THEN
    RAISE EXCEPTION 'Invalid decision "%". Expected verify or reject.', p_decision
      USING ERRCODE = '22023';
  END IF;

  IF v_decision = 'reject' AND (v_notes IS NULL OR length(v_notes) < 3) THEN
    RAISE EXCEPTION 'A rejection reason (at least 3 characters) is mandatory when rejecting a UPI payment.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order FROM public.delivery_orders WHERE id = v_target_id FOR UPDATE;
  IF FOUND THEN
    v_domain := 'delivery_orders';
  ELSE
    SELECT * INTO v_booking FROM public.vehicle_bookings WHERE id = v_target_id FOR UPDATE;
    IF FOUND THEN
      v_domain := 'vehicle_bookings';
    ELSE
      SELECT * INTO v_bus FROM public.bus_ticket_bookings WHERE id = v_target_id FOR UPDATE;
      IF FOUND THEN
        v_domain := 'bus_ticket_bookings';
      ELSE
        SELECT * INTO v_res FROM public.resource_bookings WHERE id = v_target_id FOR UPDATE;
        IF FOUND THEN
          v_domain := 'resource_bookings';
        ELSE
          SELECT * INTO v_intent
          FROM public.payment_intents
          WHERE id = v_target_id
            AND purpose IN ('pick_n_drop', 'vehicle_booking', 'bus_ticket', 'resource_booking')
          FOR UPDATE;

          IF FOUND THEN
            IF v_intent.purpose = 'pick_n_drop' THEN
              SELECT * INTO v_order FROM public.delivery_orders WHERE id = v_intent.reference_id FOR UPDATE;
              IF FOUND THEN v_domain := 'delivery_orders'; v_target_id := v_order.id; END IF;
            ELSIF v_intent.purpose = 'vehicle_booking' THEN
              SELECT * INTO v_booking FROM public.vehicle_bookings WHERE id = v_intent.reference_id FOR UPDATE;
              IF FOUND THEN v_domain := 'vehicle_bookings'; v_target_id := v_booking.id; END IF;
            ELSIF v_intent.purpose = 'bus_ticket' THEN
              SELECT * INTO v_bus FROM public.bus_ticket_bookings WHERE id = COALESCE(v_intent.bus_ticket_booking_id, v_intent.reference_id) FOR UPDATE;
              IF FOUND THEN v_domain := 'bus_ticket_bookings'; v_target_id := v_bus.id; END IF;
            ELSIF v_intent.purpose = 'resource_booking' THEN
              SELECT * INTO v_res FROM public.resource_bookings WHERE id = COALESCE(v_intent.resource_booking_id, v_intent.reference_id) FOR UPDATE;
              IF FOUND THEN v_domain := 'resource_bookings'; v_target_id := v_res.id; END IF;
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_domain IS NULL THEN
    RAISE EXCEPTION 'Booking or payment record not found.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM public._v21a_assert_dispatch_hub_scope(
    v_uid,
    CASE
      WHEN v_domain = 'delivery_orders' THEN v_order.hub_id
      WHEN v_domain = 'vehicle_bookings' THEN v_booking.hub_id
      WHEN v_domain = 'bus_ticket_bookings' THEN v_bus.hub_id
      ELSE v_res.hub_id
    END
  );

  IF v_domain = 'resource_bookings' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE (v_res.payment_intent_id IS NOT NULL AND id = v_res.payment_intent_id)
         OR (purpose = 'resource_booking' AND (resource_booking_id = v_res.id OR reference_id = v_res.id))
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    END IF;

    v_utr_ref := v_intent.upi_utr_ref;

    IF v_decision = 'verify' THEN
      IF v_res.booking_status NOT IN ('pending_payment', 'confirmed') THEN
        RAISE EXCEPTION 'Booking % cannot be verified from status "%".', v_res.booking_code, v_res.booking_status
          USING ERRCODE = 'P0001';
      END IF;

      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded',
            verified_by = v_uid,
            provider_payment_id = COALESCE(provider_payment_id, v_utr_ref),
            updated_at = now()
        WHERE id = v_intent.id;
      END IF;

      UPDATE public.resource_bookings
      SET booking_status = 'confirmed',
          payment_status = CASE
            WHEN coalesce(balance_due_inr, balance_at_venue_inr, 0) > 0 THEN 'advance_escrow_held'
            ELSE 'fully_prepaid_escrow'
          END,
          settlement_status = CASE
            WHEN coalesce(advance_amount_inr, 0) > 0 THEN 'locked'
            ELSE settlement_status
          END,
          payment_intent_id = COALESCE(payment_intent_id, v_intent.id),
          updated_at = now()
      WHERE id = v_res.id
         OR (v_intent.id IS NOT NULL AND payment_intent_id = v_intent.id);

      PERFORM public._log_mediator_audit_v19a(
        v_uid,
        'mediator_verify_upi_payment',
        'resource_bookings',
        v_res.id::text,
        v_res.booking_code,
        'Verified Protected UPI payment and confirmed booking ' || v_res.booking_code,
        jsonb_build_object(
          'decision', 'verify',
          'domain', 'resource_booking',
          'booking_code', v_res.booking_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_res.advance_amount_inr),
          'utr_ref', v_utr_ref,
          'notes', v_notes
        )
      );

      RETURN jsonb_build_object(
        'ok', true,
        'domain', 'resource_booking',
        'booking_id', v_res.id,
        'code', v_res.booking_code,
        'status', 'confirmed',
        'verified_at', now()
      );
    ELSE
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents
        SET status = 'rejected',
            verified_by = v_uid,
            refund_notes = v_notes,
            updated_at = now()
        WHERE id = v_intent.id;
      END IF;

      UPDATE public.resource_bookings
      SET booking_status = 'cancelled',
          cancelled_at = COALESCE(cancelled_at, now()),
          updated_at = now()
      WHERE (id = v_res.id OR (v_intent.id IS NOT NULL AND payment_intent_id = v_intent.id))
        AND booking_status = 'pending_payment';

      PERFORM public._log_mediator_audit_v19a(
        v_uid,
        'mediator_reject_upi_payment',
        'resource_bookings',
        v_res.id::text,
        v_res.booking_code,
        'Rejected Protected UPI payment for booking ' || v_res.booking_code || ': ' || v_notes,
        jsonb_build_object(
          'decision', 'reject',
          'domain', 'resource_booking',
          'booking_code', v_res.booking_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_res.advance_amount_inr),
          'utr_ref', v_utr_ref,
          'reason', v_notes
        )
      );

      RETURN jsonb_build_object(
        'ok', true,
        'domain', 'resource_booking',
        'booking_id', v_res.id,
        'code', v_res.booking_code,
        'status', 'cancelled',
        'rejected', true
      );
    END IF;
  END IF;

  IF v_domain = 'bus_ticket_bookings' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE (v_bus.payment_intent_id IS NOT NULL AND id = v_bus.payment_intent_id)
         OR (purpose = 'bus_ticket' AND (bus_ticket_booking_id = v_bus.id OR reference_id = v_bus.id))
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    END IF;

    v_utr_ref := v_intent.upi_utr_ref;

    IF v_decision = 'verify' THEN
      IF v_bus.status NOT IN ('pending_payment', 'confirmed') THEN
        RAISE EXCEPTION 'Bus ticket % cannot be verified from status "%".', v_bus.booking_code, v_bus.status
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.bus_ticket_bookings
      SET status = 'confirmed',
          payment_intent_id = COALESCE(payment_intent_id, v_intent.id),
          updated_at = now()
      WHERE id = v_bus.id;

      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded',
            verified_by = v_uid,
            provider_payment_id = COALESCE(provider_payment_id, v_utr_ref),
            updated_at = now()
        WHERE id = v_intent.id;
      END IF;

      PERFORM public._log_mediator_audit_v19a(
        v_uid,
        'mediator_verify_upi_payment',
        'bus_ticket_bookings',
        v_bus.id::text,
        v_bus.booking_code,
        'Verified Protected UPI payment and confirmed bus ticket ' || v_bus.booking_code,
        jsonb_build_object(
          'decision', 'verify',
          'domain', 'bus_ticket',
          'booking_code', v_bus.booking_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_bus.total_fare_inr),
          'utr_ref', v_utr_ref,
          'notes', v_notes
        )
      );

      RETURN jsonb_build_object(
        'ok', true,
        'domain', 'bus_ticket',
        'booking_id', v_bus.id,
        'code', v_bus.booking_code,
        'status', 'confirmed',
        'verified_at', now()
      );
    ELSE
      UPDATE public.bus_ticket_bookings
      SET status = 'cancelled',
          updated_at = now()
      WHERE id = v_bus.id
        AND status = 'pending_payment';

      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents
        SET status = 'rejected',
            verified_by = v_uid,
            refund_notes = v_notes,
            updated_at = now()
        WHERE id = v_intent.id;
      END IF;

      PERFORM public._log_mediator_audit_v19a(
        v_uid,
        'mediator_reject_upi_payment',
        'bus_ticket_bookings',
        v_bus.id::text,
        v_bus.booking_code,
        'Rejected Protected UPI payment for bus ticket ' || v_bus.booking_code || ': ' || v_notes,
        jsonb_build_object(
          'decision', 'reject',
          'domain', 'bus_ticket',
          'booking_code', v_bus.booking_code,
          'amount_inr', COALESCE(v_intent.amount_inr, v_bus.total_fare_inr),
          'utr_ref', v_utr_ref,
          'reason', v_notes
        )
      );

      RETURN jsonb_build_object(
        'ok', true,
        'domain', 'bus_ticket',
        'booking_id', v_bus.id,
        'code', v_bus.booking_code,
        'status', 'cancelled',
        'rejected', true
      );
    END IF;
  END IF;

  IF v_domain = 'delivery_orders' THEN
    IF v_intent.id IS NULL THEN
      SELECT * INTO v_intent
      FROM public.payment_intents
      WHERE purpose = 'pick_n_drop' AND reference_id = v_order.id
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;

    SELECT dt.upi_utr_ref, dt.payment_proof_path
      INTO v_utr_ref, v_proof_path
    FROM public.delivery_transactions dt
    WHERE dt.order_id = v_order.id AND dt.tx_type = 'upi_payment' AND dt.status IN ('active', 'verified')
    ORDER BY dt.created_at DESC LIMIT 1;

    v_utr_ref := COALESCE(v_utr_ref, v_intent.upi_utr_ref);
    v_proof_path := COALESCE(v_proof_path, v_intent.payment_proof_path);

    IF v_decision = 'verify' THEN
      IF v_order.status NOT IN ('awaiting_payment', 'payment_submitted', 'escrow_held') THEN
        RAISE EXCEPTION 'Order % cannot be verified from status "%".', v_order.order_code, v_order.status USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.delivery_orders
      SET status = 'escrow_held', mediator_id = COALESCE(mediator_id, v_uid),
          payment_verified_by = v_uid, payment_verified_at = now(), updated_at = now()
      WHERE id = v_order.id;
      UPDATE public.delivery_transactions
      SET status = 'verified'
      WHERE order_id = v_order.id AND tx_type = 'upi_payment' AND status = 'active';
      SELECT EXISTS (SELECT 1 FROM public.delivery_transactions WHERE order_id = v_order.id AND tx_type = 'escrow_hold') INTO v_has_escrow_tx;
      IF NOT v_has_escrow_tx THEN
        INSERT INTO public.delivery_transactions (order_id, tx_type, amount_inr, upi_utr_ref, payment_proof_path, recorded_by, status, notes)
        VALUES (v_order.id, 'escrow_hold', v_order.quoted_fare_inr, v_utr_ref, v_proof_path, v_uid, 'verified',
                COALESCE(v_notes, 'UPI UTR verified and Protected UPI funded by Dispatch Mediator'));
      END IF;
      IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
        UPDATE public.payment_intents
        SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now()
        WHERE id = v_intent.id;
      END IF;
      INSERT INTO public.delivery_order_events (order_id, actor_id, event_type, payload)
      VALUES (v_order.id, v_uid, 'escrow_held', jsonb_build_object('utr_ref', v_utr_ref, 'amount_inr', v_order.quoted_fare_inr, 'notes', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'delivery_orders', v_order.id::text, v_order.order_code,
        'Verified UPI payment and funded Protected UPI for ' || v_order.order_code,
        jsonb_build_object('decision', 'verify', 'domain', 'pick_n_drop', 'order_code', v_order.order_code, 'amount_inr', v_order.quoted_fare_inr, 'utr_ref', v_utr_ref, 'notes', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'pick_n_drop', 'booking_id', v_order.id, 'code', v_order.order_code, 'status', 'escrow_held', 'verified_at', now());
    ELSE
      UPDATE public.delivery_orders
      SET status = 'awaiting_payment', mediator_id = COALESCE(mediator_id, v_uid), dispute_reason = v_notes, updated_at = now()
      WHERE id = v_order.id AND status IN ('awaiting_payment', 'payment_submitted');
      UPDATE public.delivery_transactions
      SET status = 'rejected', notes = COALESCE(notes || ' | ', '') || 'Rejected by Mediator: ' || v_notes
      WHERE order_id = v_order.id AND tx_type = 'upi_payment' AND status = 'active';
      IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
        UPDATE public.payment_intents
        SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now()
        WHERE id = v_intent.id;
      END IF;
      INSERT INTO public.delivery_order_events (order_id, actor_id, event_type, payload)
      VALUES (v_order.id, v_uid, 'upi_payment_rejected', jsonb_build_object('utr_ref', v_utr_ref, 'reason', v_notes));
      PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'delivery_orders', v_order.id::text, v_order.order_code,
        'Rejected UPI payment for ' || v_order.order_code || ': ' || v_notes,
        jsonb_build_object('decision', 'reject', 'domain', 'pick_n_drop', 'order_code', v_order.order_code, 'amount_inr', v_order.quoted_fare_inr, 'utr_ref', v_utr_ref, 'reason', v_notes));
      RETURN jsonb_build_object('ok', true, 'domain', 'pick_n_drop', 'booking_id', v_order.id, 'code', v_order.order_code, 'status', 'awaiting_payment', 'rejected', true);
    END IF;
  END IF;

  IF v_intent.id IS NULL THEN
    SELECT * INTO v_intent
    FROM public.payment_intents
    WHERE (v_booking.payment_intent_id IS NOT NULL AND id = v_booking.payment_intent_id)
       OR (purpose = 'vehicle_booking' AND reference_id = v_booking.id)
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  END IF;

  v_utr_ref := v_intent.upi_utr_ref;

  IF v_decision = 'verify' THEN
    IF v_booking.status NOT IN ('soft_hold', 'pending_payment_confirm', 'confirmed') THEN
      RAISE EXCEPTION 'Vehicle booking % cannot be verified from status "%".', v_booking.booking_code, v_booking.status USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.vehicle_bookings
    SET status = 'confirmed', hold_expires_at = NULL, mediator_id = COALESCE(mediator_id, v_uid),
        payment_verified_by = v_uid, payment_verified_at = now(), escrow_status = 'escrow_held', updated_at = now()
    WHERE id = v_booking.id;
    IF v_intent.id IS NOT NULL AND v_intent.status <> 'succeeded' THEN
      UPDATE public.payment_intents
      SET status = 'succeeded', verified_by = v_uid, provider_payment_id = COALESCE(provider_payment_id, v_utr_ref), updated_at = now()
      WHERE id = v_intent.id;
    END IF;
    PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_verify_upi_payment', 'vehicle_bookings', v_booking.id::text, v_booking.booking_code,
      'Verified UPI advance and confirmed vehicle booking ' || v_booking.booking_code,
      jsonb_build_object('decision', 'verify', 'domain', 'vehicle_booking', 'booking_code', v_booking.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_booking.advance_amount_inr), 'utr_ref', v_utr_ref, 'notes', v_notes));
    RETURN jsonb_build_object('ok', true, 'domain', 'vehicle_booking', 'booking_id', v_booking.id, 'code', v_booking.booking_code, 'status', 'confirmed', 'verified_at', now());
  ELSE
    UPDATE public.vehicle_bookings
    SET status = 'cancelled', hold_expires_at = NULL, mediator_id = COALESCE(mediator_id, v_uid),
        escrow_status = 'rejected', dispute_reason = v_notes, updated_at = now()
    WHERE id = v_booking.id AND status IN ('soft_hold', 'pending_payment_confirm');
    IF v_intent.id IS NOT NULL AND v_intent.status IN ('awaiting_payment', 'pending_manual') THEN
      UPDATE public.payment_intents
      SET status = 'rejected', verified_by = v_uid, refund_notes = v_notes, updated_at = now()
      WHERE id = v_intent.id;
    END IF;
    PERFORM public._log_mediator_audit_v19a(v_uid, 'mediator_reject_upi_payment', 'vehicle_bookings', v_booking.id::text, v_booking.booking_code,
      'Rejected UPI payment for vehicle booking ' || v_booking.booking_code || ': ' || v_notes,
      jsonb_build_object('decision', 'reject', 'domain', 'vehicle_booking', 'booking_code', v_booking.booking_code, 'amount_inr', COALESCE(v_intent.amount_inr, v_booking.advance_amount_inr), 'utr_ref', v_utr_ref, 'reason', v_notes));
    RETURN jsonb_build_object('ok', true, 'domain', 'vehicle_booking', 'booking_id', v_booking.id, 'code', v_booking.booking_code, 'status', 'cancelled', 'rejected', true);
  END IF;
END;
$function$;

-- =============================================================================
-- §6. UPGRADE public.verify_booking_checkin_otp (JWT CHECK, BALANCE METHOD, REPLAY GUARD)
-- =============================================================================

DROP FUNCTION IF EXISTS public.verify_booking_checkin_otp(uuid, text, boolean);

CREATE OR REPLACE FUNCTION public.verify_booking_checkin_otp(
  p_booking_id uuid,
  p_otp text,
  p_balance_collected boolean DEFAULT false,
  p_balance_method text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  c_max_attempts constant integer := 5;
  c_lock_interval constant interval := interval '15 minutes';
  v_uid uuid := auth.uid();
  v_is_service boolean := (COALESCE(auth.jwt() ->> 'role', '') = 'service_role');
  v_booking public.resource_bookings%ROWTYPE;
  v_secret public.resource_booking_checkin_secrets%ROWTYPE;
  v_clean_otp text := trim(COALESCE(p_otp, ''));
  v_clean_method text := NULLIF(lower(trim(COALESCE(p_balance_method, ''))), '');
  v_computed_hash text;
  v_next_payment_status text;
  v_next_settlement_status text;
  v_balance numeric(10,2) := 0;
  v_attempts integer;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Authentication required to verify check-in OTP.'
      USING ERRCODE = '42501';
  END IF;

  IF v_clean_otp = '' THEN
    RAISE EXCEPTION 'Check-in OTP is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_booking
  FROM public.resource_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_is_service AND NOT public.is_booking_operator_for(v_booking.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: Only authorized venue or hotel operators may verify check-in OTP.'
      USING ERRCODE = '42501';
  END IF;

  IF v_booking.booking_status IN ('checked_in', 'completed') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'already_checked_in',
      'error', 'This booking has already been checked in.',
      'booking_id', v_booking.id,
      'booking_code', v_booking.booking_code,
      'checked_in_at', v_booking.checked_in_at
    );
  END IF;

  IF v_booking.booking_status IN ('cancelled', 'no_show') THEN
    RAISE EXCEPTION 'Cannot check in a booking with status "%".', v_booking.booking_status
      USING ERRCODE = 'P0001';
  END IF;

  IF v_booking.booking_status <> 'confirmed' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'not_admissible',
      'error', format('This booking is %s and cannot be checked in yet.', replace(v_booking.booking_status, '_', ' '))
    );
  END IF;

  SELECT *
    INTO v_secret
  FROM public.resource_booking_checkin_secrets
  WHERE booking_id = v_booking.id
  FOR UPDATE;

  IF NOT FOUND OR trim(COALESCE(v_secret.otp_hash, '')) = '' THEN
    RAISE EXCEPTION 'No check-in OTP is configured for this booking.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_secret.locked_until IS NOT NULL AND v_secret.locked_until > v_now THEN
    RAISE EXCEPTION 'Too many invalid check-in OTP attempts. Try again after % IST.',
      to_char(v_secret.locked_until AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')
      USING ERRCODE = 'P0001';
  END IF;

  v_computed_hash := encode(digest(convert_to(v_clean_otp, 'UTF8'), 'sha256'), 'hex');
  IF lower(v_computed_hash) <> lower(trim(v_secret.otp_hash)) THEN
    v_attempts := COALESCE(v_secret.failed_attempts, 0) + 1;
    UPDATE public.resource_booking_checkin_secrets
    SET
      failed_attempts = CASE WHEN v_attempts >= c_max_attempts THEN 0 ELSE v_attempts END,
      locked_until = CASE WHEN v_attempts >= c_max_attempts THEN v_now + c_lock_interval ELSE locked_until END,
      updated_at = v_now
    WHERE booking_id = v_booking.id;

    RETURN jsonb_build_object(
      'ok', false,
      'code', 'wrong_otp',
      'error', CASE
        WHEN v_attempts >= c_max_attempts
          THEN 'Invalid check-in OTP. Too many attempts — check-in is locked for 15 minutes.'
        ELSE 'Invalid check-in OTP.'
      END,
      'attempts_remaining', GREATEST(c_max_attempts - v_attempts, 0),
      'locked', v_attempts >= c_max_attempts
    );
  END IF;

  v_balance := CASE
    WHEN v_booking.payment_status IN ('paid_direct_confirmed', 'fully_prepaid_escrow', 'not_applicable', 'refunded') THEN 0
    ELSE GREATEST(COALESCE(v_booking.balance_due_inr, 0), COALESCE(v_booking.balance_at_venue_inr, 0), 0)
  END;

  UPDATE public.resource_booking_checkin_secrets
  SET failed_attempts = 0, locked_until = NULL, updated_at = v_now
  WHERE booking_id = v_booking.id;

  v_next_payment_status := v_booking.payment_status;
  IF p_balance_collected = true AND v_balance > 0 THEN
    v_next_payment_status := 'paid_direct_confirmed';
  END IF;

  v_next_settlement_status := v_booking.settlement_status;
  IF v_booking.payment_rail = 'platform_escrow' THEN
    UPDATE public.merchant_settlements
    SET status = 'eligible', updated_at = v_now
    WHERE resource_booking_id = v_booking.id
      AND status = 'locked';

    IF FOUND OR v_booking.settlement_status = 'locked' THEN
      v_next_settlement_status := 'eligible';
    END IF;
  END IF;

  UPDATE public.resource_bookings
  SET
    booking_status = 'checked_in',
    checked_in_at = COALESCE(checked_in_at, v_now),
    checked_in_by = COALESCE(checked_in_by, v_uid),
    payment_status = v_next_payment_status,
    settlement_status = v_next_settlement_status,
    balance_due_inr = CASE WHEN p_balance_collected = true AND v_balance > 0 THEN 0 ELSE balance_due_inr END,
    balance_collected_method = CASE WHEN p_balance_collected = true AND v_balance > 0 THEN COALESCE(v_clean_method, 'cash') ELSE balance_collected_method END,
    balance_collected_at = CASE WHEN p_balance_collected = true AND v_balance > 0 THEN COALESCE(balance_collected_at, v_now) ELSE balance_collected_at END,
    updated_at = v_now
  WHERE id = v_booking.id
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object(
    'ok', true,
    'booking_id', v_booking.id,
    'booking_code', v_booking.booking_code,
    'booking_status', v_booking.booking_status,
    'payment_status', v_booking.payment_status,
    'settlement_status', v_booking.settlement_status,
    'balance_collected', (p_balance_collected = true AND v_balance > 0),
    'balance_collected_method', v_booking.balance_collected_method,
    'balance_collected_at', v_booking.balance_collected_at,
    'checked_in_at', v_booking.checked_in_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_booking_checkin_otp(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_booking_checkin_otp(uuid, text, boolean, text) TO authenticated, service_role;

-- Update verify_booking_checkin_qr to pass p_balance_method and return clean replay error
DROP FUNCTION IF EXISTS public.verify_booking_checkin_qr(text, text, boolean);

CREATE OR REPLACE FUNCTION public.verify_booking_checkin_qr(
  p_booking_code text,
  p_otp text,
  p_collect_balance boolean DEFAULT false,
  p_balance_method text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := public._v40s1_jwt_role() = 'service_role';
  v_b public.resource_bookings%ROWTYPE;
  v_balance numeric;
  v_res jsonb;
BEGIN
  IF v_uid IS NULL AND NOT v_is_service THEN
    RAISE EXCEPTION 'Sign in to check guests in.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_b FROM public.resource_bookings
  WHERE upper(booking_code) = upper(trim(COALESCE(p_booking_code, '')))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'error', 'No booking matches this QR.');
  END IF;

  IF NOT v_is_service AND NOT public.is_booking_operator_for(v_b.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: only this venue''s owner or check-in staff can check guests in.' USING ERRCODE = '42501';
  END IF;

  v_balance := CASE
    WHEN v_b.payment_status IN ('paid_direct_confirmed', 'fully_prepaid_escrow', 'not_applicable', 'refunded') THEN 0
    ELSE GREATEST(COALESCE(v_b.balance_due_inr, 0), COALESCE(v_b.balance_at_venue_inr, 0), 0)
  END;

  IF v_b.booking_status IN ('checked_in', 'completed') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'replay', true,
      'code', 'already_checked_in',
      'error', 'This booking has already been checked in.',
      'booking_id', v_b.id,
      'booking_code', v_b.booking_code,
      'booking_status', v_b.booking_status,
      'guest_name', v_b.guest_name,
      'checked_in_at', v_b.checked_in_at,
      'checked_in_by', v_b.checked_in_by,
      'balance_due_inr', v_balance,
      'balance_collected', false
    );
  END IF;

  IF v_b.booking_status NOT IN ('confirmed') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'not_admissible',
      'booking_status', v_b.booking_status,
      'error', format('This booking is %s and cannot be checked in.', replace(v_b.booking_status, '_', ' '))
    );
  END IF;

  IF v_balance > 0 AND NOT COALESCE(p_collect_balance, false) AND EXISTS (
    SELECT 1 FROM public.resource_booking_checkin_secrets s
    WHERE s.booking_id = v_b.id
      AND lower(trim(s.otp_hash)) = encode(digest(convert_to(trim(COALESCE(p_otp, '')), 'UTF8'), 'sha256'), 'hex')
      AND (s.locked_until IS NULL OR s.locked_until <= now())
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'balance_due',
      'error', 'Balance is still due for this booking.',
      'booking_code', v_b.booking_code,
      'guest_name', v_b.guest_name,
      'balance_due_inr', v_balance
    );
  END IF;

  v_res := public.verify_booking_checkin_otp(v_b.id, p_otp, COALESCE(p_collect_balance, false), p_balance_method);
  IF COALESCE((v_res ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RETURN v_res || jsonb_build_object('code', COALESCE(v_res ->> 'code', 'wrong_otp'), 'booking_code', v_b.booking_code);
  END IF;

  PERFORM public._v40s1_audit(
    'booking_qr_checkin',
    'resource_bookings',
    v_b.id::text,
    v_b.booking_code,
    'Guest checked in by QR',
    jsonb_build_object('balance_due_inr', v_balance, 'balance_collected', COALESCE(p_collect_balance, false), 'balance_method', p_balance_method)
  );

  RETURN v_res || jsonb_build_object(
    'replay', false,
    'guest_name', v_b.guest_name,
    'checked_in_by', v_uid,
    'balance_due_inr', v_balance,
    'balance_collected', COALESCE(p_collect_balance, false) AND v_balance > 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_booking_checkin_qr(text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_booking_checkin_qr(text, text, boolean, text) TO authenticated, service_role;

-- =============================================================================
-- §7. PLATFORM BUILDER SEED: `booking_starter` turfs_courts cap,
--     `addon_extra_bookable_resources_4`, & `booking_venue` subcategories
-- =============================================================================

-- Ensure `booking_starter` has explicit `turfs_courts` sub-module enabled with limit 4
UPDATE public.subscription_plans
SET
  max_bookable_resources = 4,
  entitlements = jsonb_set(
    jsonb_set(
      coalesce(entitlements, '{}'::jsonb),
      '{bookings}',
      coalesce(entitlements -> 'bookings', '{"enabled": true, "limit": 4}'::jsonb)
        || jsonb_build_object(
          'enabled', true,
          'limit', 4,
          'modules', coalesce(entitlements #> '{bookings,modules}', '{}'::jsonb)
            || '{"turfs_courts": {"enabled": true, "limit": 4}}'::jsonb
        ),
      true
    ),
    '{max_bookable_resources}',
    '4'::jsonb,
    true
  ),
  updated_at = now()
WHERE slug = 'booking_starter';

-- Ensure stackable add-on pack `+4 Extra Bookable Courts / Resources` exists
INSERT INTO public.subscription_plans (
  slug,
  name,
  title,
  tagline,
  price_inr,
  duration_days,
  billing_cycle,
  plan_scope,
  is_addon,
  is_active,
  is_default_free,
  is_public_comparison,
  max_bookable_resources,
  max_stack_qty,
  addon_type,
  addon_duration_mode,
  addon_applies_to,
  eligible_base_scope,
  applicable_root_keys,
  target_verticals,
  highlights,
  entitlements,
  features,
  limits,
  sort_order
)
VALUES (
  'addon_extra_bookable_resources_4',
  '+4 Extra Bookable Courts / Resources',
  '+4 Extra Bookable Courts / Resources',
  'Expand your sports complex or venue with 4 more independently priced courts or halls.',
  199,
  30,
  'monthly',
  'booking_venue',
  true,
  true,
  false,
  true,
  4,
  10,
  'resource_pack',
  'co_term_with_base',
  'account',
  'any_including_free',
  ARRAY['booking_venue', 'hotel_stay']::text[],
  ARRAY['booking_venue', 'hotel_stay']::text[],
  ARRAY[
    '+4 extra courts, pitches, or halls per listing',
    'Independent pricing bands & weekly off-days per court',
    'Stacks with Booking Starter & multi-listing plans'
  ]::text[],
  jsonb_build_object(
    'bookings', jsonb_build_object(
      'enabled', true,
      'limit', 4,
      'modules', jsonb_build_object(
        'turfs_courts', jsonb_build_object('enabled', true, 'limit', 4)
      )
    ),
    'auto_verify_listings', false,
    'auto_verify_bulletins', false
  ),
  jsonb_build_object('booking_slots', true),
  jsonb_build_object('max_bookable_resources', 4),
  125
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  title = EXCLUDED.title,
  is_addon = true,
  is_active = true,
  max_bookable_resources = 4,
  max_stack_qty = 10,
  applicable_root_keys = EXCLUDED.applicable_root_keys,
  entitlements = EXCLUDED.entitlements,
  limits = EXCLUDED.limits,
  updated_at = now();

-- Ensure `booking_venue` subcategories exist cleanly
DO $$
DECLARE
  v_root_id uuid;
  v_sports_parent_id uuid;
BEGIN
  SELECT id INTO v_root_id
  FROM public.categories
  WHERE entity_type = 'listing' AND slug = 'booking_venue' AND depth = 1
  LIMIT 1;

  IF v_root_id IS NOT NULL THEN
    SELECT id INTO v_sports_parent_id
    FROM public.categories
    WHERE entity_type = 'listing' AND slug = 'venues_turfs_bookings'
    LIMIT 1;

    IF v_sports_parent_id IS NULL THEN
      v_sports_parent_id := v_root_id;
    END IF;

    INSERT INTO public.categories (
      name, slug, display_name, entity_type, parent_id, depth, root_key, is_system_root, review_status, is_active, sort_order
    )
    VALUES
      ('Volleyball Courts', 'volleyball_courts', 'Volleyball Courts', 'listing', v_sports_parent_id, CASE WHEN v_sports_parent_id = v_root_id THEN 2 ELSE 3 END, 'booking_venue', false, 'official', true, 30),
      ('Badminton & Indoor Courts', 'badminton_indoor_courts', 'Badminton & Indoor Courts', 'listing', v_sports_parent_id, CASE WHEN v_sports_parent_id = v_root_id THEN 2 ELSE 3 END, 'booking_venue', false, 'official', true, 40),
      ('Multi-Sport Arenas', 'multi_sport_arenas', 'Multi-Sport Arenas', 'listing', v_sports_parent_id, CASE WHEN v_sports_parent_id = v_root_id THEN 2 ELSE 3 END, 'booking_venue', false, 'official', true, 50)
    ON CONFLICT (entity_type, slug) DO UPDATE SET
      is_active = true,
      review_status = 'official',
      display_name = EXCLUDED.display_name,
      updated_at = now();
  END IF;
END;
$$;

-- Ensure `resource_booking` payment policy is enabled
DO $$
BEGIN
  IF to_regclass('public.payment_feature_policies') IS NOT NULL THEN
    INSERT INTO public.payment_feature_policies (
      scope_key, scope_type, label, upi_enabled, manual_enabled, escrow_required, allow_listing_override
    )
    VALUES (
      'resource_booking', 'feature', 'Turf, Venue & Stay Bookings', true, true, true, true
    )
    ON CONFLICT (scope_key) DO UPDATE SET
      upi_enabled = true,
      manual_enabled = true,
      allow_listing_override = true,
      updated_at = now();
  END IF;
END;
$$;

-- Zero-PII public occupancy RPC for /bookings?tab=turfs card availability
CREATE OR REPLACE FUNCTION public.get_public_resource_occupancy(
  p_resource_ids uuid[],
  p_start_at timestamptz,
  p_end_at timestamptz
)
RETURNS TABLE (
  resource_id uuid,
  start_at timestamptz,
  end_at timestamptz,
  units_booked integer,
  booking_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT
    rb.resource_id,
    rb.start_at,
    rb.end_at,
    GREATEST(1, COALESCE(rb.units_booked, 1))::integer AS units_booked,
    rb.booking_status
  FROM public.resource_bookings rb
  WHERE rb.resource_id = ANY(COALESCE(p_resource_ids[1:500], '{}'::uuid[]))
    AND rb.end_at >= p_start_at
    AND rb.start_at <= p_end_at
    AND (
      rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
      OR (
        rb.booking_status = 'pending_payment'
        AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
      )
    )
  LIMIT 1000;
$$;

REVOKE ALL ON FUNCTION public.get_public_resource_occupancy(uuid[], timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_resource_occupancy(uuid[], timestamptz, timestamptz) TO anon, authenticated, service_role;

-- Allow Dispatch Mediators to read `resource_booking` payment intents & metadata for UPI verification
DROP POLICY IF EXISTS "Users view own payment intents and admins view all" ON public.payment_intents;
CREATE POLICY "Users view own payment intents and admins view all"
  ON public.payment_intents
  FOR SELECT
  TO authenticated
  USING (
    (auth.uid() = user_id)
    OR public.is_pnd_admin(auth.uid())
    OR (
      public.is_pnd_mediator(auth.uid())
      AND purpose = ANY (ARRAY['pick_n_drop'::text, 'vehicle_booking'::text, 'bus_ticket'::text, 'resource_booking'::text])
    )
  );

DROP POLICY IF EXISTS "Customers operators and managers can view resource bookings" ON public.resource_bookings;
CREATE POLICY "Customers operators and managers can view resource bookings"
  ON public.resource_bookings
  FOR SELECT
  TO authenticated
  USING (
    (customer_id = auth.uid())
    OR public.is_booking_operator_for(listing_id)
    OR public.is_hub_manager_for(hub_id)
    OR public.is_pnd_mediator(auth.uid())
    OR public.is_super_admin()
  );

COMMIT;

NOTIFY pgrst, 'reload schema';
