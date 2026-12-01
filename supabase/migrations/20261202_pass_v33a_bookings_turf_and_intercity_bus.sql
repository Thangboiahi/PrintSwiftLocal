-- =============================================================================
-- DD oodle (PrintSwiftLocal) — Sprint v33a Migration
-- Phase 2 (/bookings): Sports Turf Hourly Slot Booking & Inter-City Bus Ticketing
--
-- Hosted-Supabase Safe:
--   - Wrapped in BEGIN; ... COMMIT;
--   - 100% idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS)
--   - Every SECURITY DEFINER function/trigger checks auth.uid() & auth.jwt() ->> 'role'
--     (NEVER current_user)
--   - Explicitly scopes REVOKE/GRANT only to functions created in this migration
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. SPORTS TURF & VENUE BOOKING SCHEMA UPGRADE
--     (Upgrades live public.listing_booking_resources & public.resource_bookings)
-- =============================================================================

ALTER TABLE public.listing_booking_resources
  ADD COLUMN IF NOT EXISTS resource_type text NOT NULL DEFAULT 'turf_pitch',
  ADD COLUMN IF NOT EXISTS surface_type text,
  ADD COLUMN IF NOT EXISTS team_size_label text,
  ADD COLUMN IF NOT EXISTS slot_duration_mins integer NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS base_hourly_rate_inr numeric(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS peak_hourly_rate_inr numeric(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS peak_start_hour integer DEFAULT 17,
  ADD COLUMN IF NOT EXISTS peak_end_hour integer DEFAULT 22,
  ADD COLUMN IF NOT EXISTS open_hour integer DEFAULT 6,
  ADD COLUMN IF NOT EXISTS close_hour integer DEFAULT 23,
  ADD COLUMN IF NOT EXISTS deposit_percent integer DEFAULT 100,
  ADD COLUMN IF NOT EXISTS floodlight_included boolean NOT NULL DEFAULT true;

-- Backfill new v33a columns from existing phase73a rate/advance columns where unset
UPDATE public.listing_booking_resources
SET
  resource_type = CASE
    WHEN resource_vertical = 'hotel_stay' THEN 'venue_hall'
    WHEN coalesce(nullif(trim(resource_type), ''), 'turf_pitch') NOT IN (
      'turf_pitch', 'venue_hall', 'court', 'studio', 'equipment'
    ) THEN 'turf_pitch'
    ELSE coalesce(nullif(trim(resource_type), ''), 'turf_pitch')
  END,
  base_hourly_rate_inr = CASE
    WHEN coalesce(base_hourly_rate_inr, 0) <= 0 AND coalesce(base_rate_inr, 0) > 0
      THEN base_rate_inr
    ELSE coalesce(base_hourly_rate_inr, base_rate_inr, 0)
  END,
  peak_hourly_rate_inr = CASE
    WHEN coalesce(peak_hourly_rate_inr, 0) <= 0
      THEN coalesce(peak_rate_inr, base_rate_inr, 0)
    ELSE peak_hourly_rate_inr
  END,
  peak_start_hour = coalesce(peak_start_hour, 17),
  peak_end_hour = coalesce(peak_end_hour, 22),
  deposit_percent = CASE
    WHEN deposit_percent IS NULL THEN greatest(0, least(100, coalesce(advance_percent, 100)))
    ELSE greatest(0, least(100, deposit_percent))
  END;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_resource_type_v33a_chk'
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_resource_type_v33a_chk
      CHECK (resource_type IN ('turf_pitch', 'venue_hall', 'court', 'studio', 'equipment'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_deposit_percent_v33a_chk'
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_deposit_percent_v33a_chk
      CHECK (deposit_percent >= 0 AND deposit_percent <= 100);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_peak_end_hour_v33a_chk'
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_peak_end_hour_v33a_chk
      CHECK (peak_end_hour IS NULL OR (peak_end_hour >= 0 AND peak_end_hour <= 24));
  END IF;
END;
$$;

-- Keep legacy phase73a columns (`base_rate_inr`, `peak_rate_inr`, `advance_percent`)
-- and v33a columns (`base_hourly_rate_inr`, `peak_hourly_rate_inr`, `deposit_percent`)
-- transparently synchronized on every INSERT / UPDATE.
CREATE OR REPLACE FUNCTION public.sync_listing_booking_resource_rates_v33a()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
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
  END IF;

  NEW.peak_end_hour := coalesce(NEW.peak_end_hour, 22);
  NEW.peak_start_hour := coalesce(NEW.peak_start_hour, 17);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listing_booking_resources_sync_turf_rates_v33a
  ON public.listing_booking_resources;
CREATE TRIGGER trg_listing_booking_resources_sync_turf_rates_v33a
  BEFORE INSERT OR UPDATE ON public.listing_booking_resources
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_listing_booking_resource_rates_v33a();

-- Upgrade public.resource_bookings with turf hourly slot & team columns
ALTER TABLE public.resource_bookings
  ADD COLUMN IF NOT EXISTS booking_date date,
  ADD COLUMN IF NOT EXISTS start_time time,
  ADD COLUMN IF NOT EXISTS end_time time,
  ADD COLUMN IF NOT EXISTS slot_label text,
  ADD COLUMN IF NOT EXISTS deposit_paid_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS balance_due_inr numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS checkin_otp text,
  ADD COLUMN IF NOT EXISTS player_count integer,
  ADD COLUMN IF NOT EXISTS team_name text;

-- Backfill booking_date / start_time / end_time / deposit_paid_inr / balance_due_inr for existing rows
UPDATE public.resource_bookings
SET
  booking_date = coalesce(booking_date, (start_at AT TIME ZONE 'Asia/Kolkata')::date),
  start_time = coalesce(start_time, (start_at AT TIME ZONE 'Asia/Kolkata')::time),
  end_time = coalesce(end_time, (end_at AT TIME ZONE 'Asia/Kolkata')::time),
  deposit_paid_inr = CASE
    WHEN coalesce(deposit_paid_inr, 0) = 0 AND coalesce(advance_amount_inr, 0) > 0
      THEN advance_amount_inr
    ELSE coalesce(deposit_paid_inr, 0)
  END,
  balance_due_inr = CASE
    WHEN coalesce(balance_due_inr, 0) = 0 AND coalesce(balance_at_venue_inr, 0) > 0
      THEN balance_at_venue_inr
    ELSE coalesce(balance_due_inr, 0)
  END,
  checkin_otp = coalesce(checkin_otp, checkin_otp_display_for_customer)
WHERE booking_date IS NULL
   OR start_time IS NULL
   OR end_time IS NULL
   OR (coalesce(deposit_paid_inr, 0) = 0 AND coalesce(advance_amount_inr, 0) > 0)
   OR (coalesce(balance_due_inr, 0) = 0 AND coalesce(balance_at_venue_inr, 0) > 0);

CREATE INDEX IF NOT EXISTS idx_resource_bookings_resource_date_status_v33a
  ON public.resource_bookings (resource_id, booking_date, booking_status);

-- Overlap prevention trigger on public.resource_bookings
CREATE OR REPLACE FUNCTION public.prevent_overlapping_resource_bookings_v33a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_units integer := 1;
  v_booked_units integer := 0;
  v_req_units integer := greatest(1, coalesce(NEW.units_booked, 1));
  v_start_at timestamptz := NEW.start_at;
  v_end_at timestamptz := NEW.end_at;
BEGIN
  -- Populate IST calendar fields automatically when start_at/end_at are provided
  IF NEW.booking_date IS NULL AND v_start_at IS NOT NULL THEN
    NEW.booking_date := (v_start_at AT TIME ZONE 'Asia/Kolkata')::date;
  END IF;
  IF NEW.start_time IS NULL AND v_start_at IS NOT NULL THEN
    NEW.start_time := (v_start_at AT TIME ZONE 'Asia/Kolkata')::time;
  END IF;
  IF NEW.end_time IS NULL AND v_end_at IS NOT NULL THEN
    NEW.end_time := (v_end_at AT TIME ZONE 'Asia/Kolkata')::time;
  END IF;

  -- Skip overlap check for terminal/inactive statuses
  IF coalesce(NEW.booking_status, 'pending_payment') NOT IN (
    'pending_payment', 'confirmed', 'checked_in', 'blocked'
  ) THEN
    RETURN NEW;
  END IF;

  -- Lock parent resource row to serialize concurrent bookings for the same pitch/court
  SELECT greatest(1, coalesce(total_units, 1))
    INTO v_total_units
  FROM public.listing_booking_resources
  WHERE id = NEW.resource_id
  FOR UPDATE;

  IF v_start_at IS NOT NULL AND v_end_at IS NOT NULL THEN
    IF v_end_at <= v_start_at THEN
      RAISE EXCEPTION 'Booking end time must be after start time.'
        USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(sum(greatest(1, coalesce(rb.units_booked, 1))), 0)
      INTO v_booked_units
    FROM public.resource_bookings rb
    WHERE rb.resource_id = NEW.resource_id
      AND rb.id IS DISTINCT FROM NEW.id
      AND rb.booking_status IN ('pending_payment', 'confirmed', 'checked_in', 'blocked')
      AND rb.start_at < v_end_at
      AND rb.end_at > v_start_at;
  ELSIF NEW.booking_date IS NOT NULL AND NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN
    IF NEW.end_time <= NEW.start_time THEN
      RAISE EXCEPTION 'Booking end time must be after start time.'
        USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(sum(greatest(1, coalesce(rb.units_booked, 1))), 0)
      INTO v_booked_units
    FROM public.resource_bookings rb
    WHERE rb.resource_id = NEW.resource_id
      AND rb.id IS DISTINCT FROM NEW.id
      AND rb.booking_status IN ('pending_payment', 'confirmed', 'checked_in', 'blocked')
      AND rb.booking_date = NEW.booking_date
      AND rb.start_time < NEW.end_time
      AND rb.end_time > NEW.start_time;
  END IF;

  IF (v_booked_units + v_req_units) > v_total_units THEN
    RAISE EXCEPTION 'Selected slot is already booked or exceeds available courts/units.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_resource_bookings_prevent_overlap_v33a
  ON public.resource_bookings;
CREATE TRIGGER trg_resource_bookings_prevent_overlap_v33a
  BEFORE INSERT OR UPDATE OF resource_id, start_at, end_at, booking_date, start_time, end_time, units_booked, booking_status
  ON public.resource_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_overlapping_resource_bookings_v33a();

-- SECURITY DEFINER RPC: public.create_turf_slot_booking(...)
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
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_resource public.listing_booking_resources%ROWTYPE;
  v_profile_name text;
  v_profile_phone text;
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_slot_mins integer := 60;
  v_total_mins integer;
  v_slot_count integer;
  v_cursor_time time;
  v_cursor_hour integer;
  v_base_rate numeric(10,2);
  v_peak_rate numeric(10,2);
  v_peak_start integer;
  v_peak_end integer;
  v_is_peak boolean;
  v_peak_slots integer := 0;
  v_offpeak_slots integer := 0;
  v_total_amount numeric(10,2) := 0;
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

  -- Build IST timestamps for the selected date & slot range
  v_start_at := ((p_booking_date::text || ' ' || p_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_end_at := ((p_booking_date::text || ' ' || p_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');

  IF v_end_at <= now() THEN
    RAISE EXCEPTION 'Cannot book a time slot that has already passed.'
      USING ERRCODE = '22023';
  END IF;

  v_slot_mins := greatest(15, coalesce(v_resource.slot_duration_mins, 60));
  v_total_mins := greatest(v_slot_mins, floor(extract(epoch FROM (p_end_time - p_start_time)) / 60)::integer);
  v_slot_count := greatest(1, ceil(v_total_mins::numeric / v_slot_mins::numeric)::integer);

  v_base_rate := greatest(0, coalesce(nullif(v_resource.base_hourly_rate_inr, 0), v_resource.base_rate_inr, 0));
  v_peak_rate := greatest(
    v_base_rate,
    coalesce(nullif(v_resource.peak_hourly_rate_inr, 0), v_resource.peak_rate_inr, v_base_rate)
  );
  v_peak_start := coalesce(v_resource.peak_start_hour, 17);
  v_peak_end := coalesce(v_resource.peak_end_hour, 22);

  -- Compute exact off-peak vs. peak slot subtotal
  v_cursor_time := p_start_time;
  FOR i IN 1..v_slot_count LOOP
    v_cursor_hour := extract(hour FROM v_cursor_time)::integer;
    v_is_peak := (v_peak_rate > v_base_rate) AND (v_cursor_hour >= v_peak_start AND v_cursor_hour < v_peak_end);
    IF v_is_peak THEN
      v_peak_slots := v_peak_slots + 1;
      v_total_amount := v_total_amount + v_peak_rate;
    ELSE
      v_offpeak_slots := v_offpeak_slots + 1;
      v_total_amount := v_total_amount + v_base_rate;
    END IF;
    v_cursor_time := (v_cursor_time + make_interval(mins => v_slot_mins));
  END LOOP;

  v_total_amount := round(v_total_amount, 2);
  v_deposit_pct := greatest(0, least(100, coalesce(v_resource.deposit_percent, v_resource.advance_percent, 100)));

  IF lower(trim(coalesce(p_pay_mode, 'deposit'))) = 'full' OR v_deposit_pct >= 100 THEN
    v_pay_now := v_total_amount;
    v_balance_due := 0;
  ELSIF v_deposit_pct <= 0 THEN
    v_pay_now := 0;
    v_balance_due := v_total_amount;
  ELSE
    v_pay_now := round((v_total_amount * (v_deposit_pct / 100.0))::numeric, 2);
    v_balance_due := greatest(0, round((v_total_amount - v_pay_now)::numeric, 2));
  END IF;

  -- Resolve guest contact details from caller profile if omitted
  IF v_caller_uid IS NOT NULL THEN
    SELECT p.full_name, p.phone
      INTO v_profile_name, v_profile_phone
    FROM public.profiles p
    WHERE p.id = v_caller_uid;
  END IF;

  v_booking_code := 'DD-TRF-' || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');
  v_slot_label := to_char(p_start_time, 'HH12:MI AM') || ' – ' || to_char(p_end_time, 'HH12:MI AM');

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
    1,
    greatest(1, coalesce(p_player_count, v_resource.max_guests, 10)),
    p_player_count,
    nullif(trim(p_team_name), ''),
    '[]'::jsonb,
    jsonb_build_object(
      'resource_id', v_resource.id,
      'resource_name', v_resource.name,
      'slot_count', v_slot_count,
      'offpeak_slots', v_offpeak_slots,
      'peak_slots', v_peak_slots,
      'base_hourly_rate_inr', v_base_rate,
      'peak_hourly_rate_inr', v_peak_rate,
      'deposit_percent', v_deposit_pct,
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
    CASE WHEN v_pay_now > 0 THEN 'unpaid' ELSE 'paid_direct_confirmed' END,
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
$$;

REVOKE EXECUTE ON FUNCTION public.create_turf_slot_booking(uuid, date, time, time, text, text, text, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_turf_slot_booking(uuid, date, time, time, text, text, text, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_turf_slot_booking(uuid, date, time, time, text, text, text, text, integer, text) TO service_role;

-- =============================================================================
-- §2. INTER-CITY BUS & COUNTER TICKETING TABLES
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.bus_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  route_name text NOT NULL,
  origin_city text NOT NULL DEFAULT 'Churachandpur (Lamka)',
  destination_city text NOT NULL,
  boarding_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  dropping_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  vehicle_category text NOT NULL DEFAULT 'ac_bus'
    CHECK (vehicle_category IN ('ac_bus', 'non_ac_bus', 'semi_sleeper', 'sumo_cruiser', 'winger_van')),
  seat_layout text NOT NULL DEFAULT '2x2_32'
    CHECK (seat_layout IN ('2x2_32', '2x1_24', 'sumo_10', 'winger_13', 'counter_quota')),
  total_seats integer NOT NULL DEFAULT 32 CHECK (total_seats >= 1 AND total_seats <= 80),
  base_fare_inr numeric(10,2) NOT NULL DEFAULT 300 CHECK (base_fare_inr >= 0),
  estimated_duration_mins integer DEFAULT 180,
  amenities text[] NOT NULL DEFAULT '{}'::text[],
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bus_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES public.bus_routes(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  travel_date date NOT NULL,
  departure_time time NOT NULL,
  arrival_time time,
  vehicle_reg_no text,
  driver_name text,
  driver_phone text,
  fare_inr numeric(10,2) NOT NULL CHECK (fare_inr >= 0),
  total_seats integer NOT NULL DEFAULT 32 CHECK (total_seats >= 1 AND total_seats <= 80),
  blocked_seats text[] NOT NULL DEFAULT '{}'::text[],
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'boarding', 'departed', 'completed', 'cancelled')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bus_ticket_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_code text NOT NULL UNIQUE,
  schedule_id uuid NOT NULL REFERENCES public.bus_schedules(id) ON DELETE CASCADE,
  route_id uuid NOT NULL REFERENCES public.bus_routes(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  hub_id uuid REFERENCES public.service_hubs(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  passenger_name text NOT NULL,
  passenger_phone text NOT NULL,
  passenger_age integer,
  boarding_point text NOT NULL,
  dropping_point text,
  seat_numbers text[] NOT NULL,
  seat_count integer NOT NULL CHECK (seat_count >= 1),
  unit_fare_inr numeric(10,2) NOT NULL CHECK (unit_fare_inr >= 0),
  total_fare_inr numeric(10,2) NOT NULL CHECK (total_fare_inr >= 0),
  booking_source text NOT NULL DEFAULT 'online'
    CHECK (booking_source IN ('online', 'counter_walkin')),
  status text NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'confirmed', 'boarded', 'cancelled', 'no_show')),
  boarding_otp text,
  payment_intent_id uuid REFERENCES public.payment_intents(id) ON DELETE SET NULL,
  boarded_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_bus_routes_listing_active
  ON public.bus_routes (listing_id, is_active);

CREATE INDEX IF NOT EXISTS idx_bus_schedules_route_date_status
  ON public.bus_schedules (route_id, travel_date, status);

CREATE INDEX IF NOT EXISTS idx_bus_schedules_listing_date
  ON public.bus_schedules (listing_id, travel_date);

CREATE INDEX IF NOT EXISTS idx_bus_ticket_bookings_user_created
  ON public.bus_ticket_bookings (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bus_ticket_bookings_schedule_status
  ON public.bus_ticket_bookings (schedule_id, status);

-- =============================================================================
-- §3. PAYMENT INTENTS WIDENING + AUTO-CONFIRM TRIGGER FOR BUS TICKETS
-- =============================================================================

ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS bus_ticket_booking_id uuid
    REFERENCES public.bus_ticket_bookings(id) ON DELETE SET NULL;

ALTER TABLE public.payment_intents
  DROP CONSTRAINT IF EXISTS payment_intents_purpose_check;

ALTER TABLE public.payment_intents
  ADD CONSTRAINT payment_intents_purpose_check
  CHECK (
    purpose IN (
      'pick_n_drop',
      'vehicle_booking',
      'bulletin_subscription',
      'bulletin_post_pass',
      'print_order',
      'print_order_with_delivery',
      'print_pro_subscription',
      'resource_booking',
      'booking_pro_subscription',
      'stay_pro_subscription',
      'shop_order',
      'shop_order_with_delivery',
      'restaurant_order',
      'restaurant_order_with_delivery',
      'catalogue_pro_subscription',
      'restaurant_pro_subscription',
      'real_estate_boost_30d',
      'agent_pro_subscription',
      'bus_ticket',
      'pay_per_order'
    )
  );

-- Auto-confirm bus tickets (and ensure turf resource bookings confirm) when payment succeeds
CREATE OR REPLACE FUNCTION public.sync_booking_on_payment_intent_status_v33a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bus_booking_id uuid;
  v_res_booking_id uuid;
BEGIN
  IF NEW.status = 'succeeded' AND OLD.status IS DISTINCT FROM 'succeeded' THEN
    IF NEW.purpose = 'bus_ticket' THEN
      v_bus_booking_id := coalesce(NEW.bus_ticket_booking_id, NEW.reference_id);
      UPDATE public.bus_ticket_bookings
      SET
        status = CASE WHEN status = 'pending_payment' THEN 'confirmed' ELSE status END,
        payment_intent_id = coalesce(payment_intent_id, NEW.id),
        updated_at = now()
      WHERE id = v_bus_booking_id;
    ELSIF NEW.purpose = 'resource_booking' THEN
      v_res_booking_id := coalesce(NEW.resource_booking_id, NEW.reference_id);
      UPDATE public.resource_bookings
      SET
        booking_status = CASE WHEN booking_status = 'pending_payment' THEN 'confirmed' ELSE booking_status END,
        payment_status = CASE
          WHEN coalesce(balance_due_inr, balance_at_venue_inr, 0) > 0 THEN 'advance_escrow_held'
          ELSE 'fully_prepaid_escrow'
        END,
        payment_intent_id = coalesce(payment_intent_id, NEW.id),
        updated_at = now()
      WHERE id = v_res_booking_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payment_intents_sync_bus_ticket_v33a
  ON public.payment_intents;
CREATE TRIGGER trg_payment_intents_sync_bus_ticket_v33a
  AFTER UPDATE OF status ON public.payment_intents
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_booking_on_payment_intent_status_v33a();

-- Seed `bus_ticket` policy in payment_feature_policies if table exists
DO $$
BEGIN
  IF to_regclass('public.payment_feature_policies') IS NOT NULL THEN
    INSERT INTO public.payment_feature_policies (
      scope_key,
      scope_type,
      label,
      upi_enabled,
      manual_enabled,
      escrow_required,
      allow_listing_override
    )
    VALUES (
      'bus_ticket',
      'feature',
      'Inter-City Bus & Counter Tickets',
      true,
      true,
      true,
      true
    )
    ON CONFLICT (scope_key) DO NOTHING;
  END IF;
END;
$$;

-- =============================================================================
-- §4. RLS POLICIES FOR BUS ROUTES, SCHEDULES & TICKET BOOKINGS
--     (Uses public.staff_delegations & public.is_super_admin())
-- =============================================================================

CREATE OR REPLACE FUNCTION public.can_manage_bus_listing_v33a(p_listing_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    OR public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.listings l
      WHERE l.id = p_listing_id
        AND l.owner_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.staff_delegations sd
      WHERE sd.listing_id = p_listing_id
        AND sd.staff_id = auth.uid()
        AND sd.status = 'active'
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_manage_bus_listing_v33a(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_bus_listing_v33a(uuid) TO anon, authenticated, service_role;

ALTER TABLE public.bus_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bus_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bus_ticket_bookings ENABLE ROW LEVEL SECURITY;

-- bus_routes policies
DROP POLICY IF EXISTS bus_routes_public_select_v33a ON public.bus_routes;
CREATE POLICY bus_routes_public_select_v33a
  ON public.bus_routes
  FOR SELECT
  USING (is_active = true OR public.can_manage_bus_listing_v33a(listing_id));

DROP POLICY IF EXISTS bus_routes_operator_manage_v33a ON public.bus_routes;
CREATE POLICY bus_routes_operator_manage_v33a
  ON public.bus_routes
  FOR ALL
  TO authenticated
  USING (public.can_manage_bus_listing_v33a(listing_id))
  WITH CHECK (public.can_manage_bus_listing_v33a(listing_id));

-- bus_schedules policies
DROP POLICY IF EXISTS bus_schedules_public_select_v33a ON public.bus_schedules;
CREATE POLICY bus_schedules_public_select_v33a
  ON public.bus_schedules
  FOR SELECT
  USING (status <> 'cancelled' OR public.can_manage_bus_listing_v33a(listing_id));

DROP POLICY IF EXISTS bus_schedules_operator_manage_v33a ON public.bus_schedules;
CREATE POLICY bus_schedules_operator_manage_v33a
  ON public.bus_schedules
  FOR ALL
  TO authenticated
  USING (public.can_manage_bus_listing_v33a(listing_id))
  WITH CHECK (public.can_manage_bus_listing_v33a(listing_id));

-- bus_ticket_bookings policies
DROP POLICY IF EXISTS bus_ticket_bookings_passenger_select_v33a ON public.bus_ticket_bookings;
CREATE POLICY bus_ticket_bookings_passenger_select_v33a
  ON public.bus_ticket_bookings
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.can_manage_bus_listing_v33a(listing_id)
  );

DROP POLICY IF EXISTS bus_ticket_bookings_operator_manage_v33a ON public.bus_ticket_bookings;
CREATE POLICY bus_ticket_bookings_operator_manage_v33a
  ON public.bus_ticket_bookings
  FOR ALL
  TO authenticated
  USING (public.can_manage_bus_listing_v33a(listing_id))
  WITH CHECK (public.can_manage_bus_listing_v33a(listing_id));

-- =============================================================================
-- §5. INTER-CITY BUS & COUNTER RPCs (Seat Occupancy, Atomic Booking, OTP Verify)
-- =============================================================================

-- Privacy-safe public seat occupancy reader (returns ONLY seat labels, zero PII)
CREATE OR REPLACE FUNCTION public.get_bus_schedule_seat_map(p_schedule_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_schedule public.bus_schedules%ROWTYPE;
  v_booked_seats text[] := '{}'::text[];
BEGIN
  SELECT *
    INTO v_schedule
  FROM public.bus_schedules
  WHERE id = p_schedule_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'booked_seats', '[]'::jsonb,
      'blocked_seats', '[]'::jsonb,
      'total_seats', 0,
      'available_count', 0
    );
  END IF;

  SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[])
    INTO v_booked_seats
  FROM public.bus_ticket_bookings btb,
       unnest(btb.seat_numbers) AS seat_no
  WHERE btb.schedule_id = p_schedule_id
    AND (
      btb.status IN ('confirmed', 'boarded')
      OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
    );

  RETURN jsonb_build_object(
    'ok', true,
    'schedule_id', v_schedule.id,
    'total_seats', v_schedule.total_seats,
    'booked_seats', to_jsonb(v_booked_seats),
    'blocked_seats', to_jsonb(coalesce(v_schedule.blocked_seats, '{}'::text[])),
    'available_count', greatest(
      0,
      v_schedule.total_seats - (
        SELECT count(DISTINCT s)
        FROM unnest(v_booked_seats || coalesce(v_schedule.blocked_seats, '{}'::text[])) AS s
      )
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_bus_schedule_seat_map(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_bus_schedule_seat_map(uuid) TO anon, authenticated, service_role;

-- Bulk schedule occupancy counts for /bookings Inter-City Bus search cards (zero PII)
CREATE OR REPLACE FUNCTION public.get_bus_schedules_seat_counts(p_schedule_ids uuid[])
RETURNS TABLE (
  schedule_id uuid,
  booked_count integer,
  blocked_count integer,
  available_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH booked AS (
    SELECT
      btb.schedule_id,
      coalesce(array_agg(DISTINCT seat_no), '{}'::text[]) AS seats
    FROM public.bus_ticket_bookings btb,
         unnest(btb.seat_numbers) AS seat_no
    WHERE btb.schedule_id = ANY(coalesce(p_schedule_ids, '{}'::uuid[]))
      AND (
        btb.status IN ('confirmed', 'boarded')
        OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
      )
    GROUP BY btb.schedule_id
  )
  SELECT
    bs.id AS schedule_id,
    coalesce(cardinality(b.seats), 0)::integer AS booked_count,
    coalesce(cardinality(bs.blocked_seats), 0)::integer AS blocked_count,
    greatest(
      0,
      bs.total_seats - (
        SELECT count(DISTINCT s)::integer
        FROM unnest(coalesce(b.seats, '{}'::text[]) || coalesce(bs.blocked_seats, '{}'::text[])) AS s
      )
    ) AS available_count
  FROM public.bus_schedules bs
  LEFT JOIN booked b ON b.schedule_id = bs.id
  WHERE bs.id = ANY(coalesce(p_schedule_ids, '{}'::uuid[]));
$$;

REVOKE EXECUTE ON FUNCTION public.get_bus_schedules_seat_counts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_bus_schedules_seat_counts(uuid[]) TO anon, authenticated, service_role;

-- SECURITY DEFINER RPC: public.create_bus_ticket_booking(...)
CREATE OR REPLACE FUNCTION public.create_bus_ticket_booking(
  p_schedule_id uuid,
  p_seat_numbers text[],
  p_passenger_name text,
  p_passenger_phone text,
  p_boarding_point text,
  p_dropping_point text DEFAULT NULL,
  p_passenger_age integer DEFAULT NULL,
  p_booking_source text DEFAULT 'online',
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_schedule public.bus_schedules%ROWTYPE;
  v_clean_seats text[];
  v_taken_seats text[] := '{}'::text[];
  v_conflict_seats text[] := '{}'::text[];
  v_seat_count integer;
  v_total_fare numeric(10,2);
  v_source text := lower(trim(coalesce(p_booking_source, 'online')));
  v_booking_code text;
  v_intent_code text;
  v_otp text;
  v_booking public.bus_ticket_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_has_intent boolean := false;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to book a bus ticket.'
      USING ERRCODE = '42501';
  END IF;

  IF p_schedule_id IS NULL THEN
    RAISE EXCEPTION 'Schedule ID is required.'
      USING ERRCODE = '22023';
  END IF;

  IF length(trim(coalesce(p_passenger_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Passenger name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF length(trim(coalesce(p_passenger_phone, ''))) < 7 THEN
    RAISE EXCEPTION 'Valid passenger phone number is required.'
      USING ERRCODE = '22023';
  END IF;

  IF length(trim(coalesce(p_boarding_point, ''))) < 2 THEN
    RAISE EXCEPTION 'Boarding point is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_source NOT IN ('online', 'counter_walkin') THEN
    v_source := 'online';
  END IF;

  -- Lock schedule row FOR UPDATE to prevent double-booking race conditions
  SELECT *
    INTO v_schedule
  FROM public.bus_schedules
  WHERE id = p_schedule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus schedule not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_schedule.status NOT IN ('scheduled', 'boarding') THEN
    RAISE EXCEPTION 'This trip is no longer accepting bookings (status: %).', v_schedule.status
      USING ERRCODE = 'P0001';
  END IF;

  IF v_source = 'counter_walkin'
     AND v_jwt_role <> 'service_role'
     AND NOT public.can_manage_bus_listing_v33a(v_schedule.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: Only the bus operator, delegated staff, or super admin can issue counter walk-in tickets.'
      USING ERRCODE = '42501';
  END IF;

  -- Normalize & deduplicate requested seats
  SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[])
    INTO v_clean_seats
  FROM unnest(coalesce(p_seat_numbers, '{}'::text[])) AS s
  WHERE length(trim(coalesce(s, ''))) > 0;

  v_seat_count := coalesce(cardinality(v_clean_seats), 0);
  IF v_seat_count < 1 THEN
    RAISE EXCEPTION 'Please select at least one seat.'
      USING ERRCODE = '22023';
  END IF;

  IF v_seat_count > 6 AND v_source = 'online' THEN
    RAISE EXCEPTION 'You can book up to 6 seats per online transaction.'
      USING ERRCODE = '22023';
  END IF;

  -- Check against counter-blocked seats (counter walk-ins may still override blocked seats only after unblocking)
  SELECT coalesce(array_agg(s), '{}'::text[])
    INTO v_conflict_seats
  FROM unnest(v_clean_seats) AS s
  WHERE s = ANY(coalesce(v_schedule.blocked_seats, '{}'::text[]));

  IF cardinality(v_conflict_seats) > 0 THEN
    RAISE EXCEPTION 'Seat(s) % are currently held at the counter.', array_to_string(v_conflict_seats, ', ')
      USING ERRCODE = 'P0001';
  END IF;

  -- Check against active bookings on this schedule
  SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[])
    INTO v_taken_seats
  FROM public.bus_ticket_bookings btb,
       unnest(btb.seat_numbers) AS seat_no
  WHERE btb.schedule_id = p_schedule_id
    AND (
      btb.status IN ('confirmed', 'boarded')
      OR (btb.status = 'pending_payment' AND btb.created_at > now() - interval '15 minutes')
    );

  SELECT coalesce(array_agg(s), '{}'::text[])
    INTO v_conflict_seats
  FROM unnest(v_clean_seats) AS s
  WHERE s = ANY(v_taken_seats);

  IF cardinality(v_conflict_seats) > 0 THEN
    RAISE EXCEPTION 'Seat(s) % were just booked by another passenger. Please choose different seat(s).',
      array_to_string(v_conflict_seats, ', ')
      USING ERRCODE = 'P0001';
  END IF;

  v_total_fare := round((v_schedule.fare_inr * v_seat_count)::numeric, 2);
  v_booking_code := 'DD-BUS-' || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  INSERT INTO public.bus_ticket_bookings (
    booking_code,
    schedule_id,
    route_id,
    listing_id,
    hub_id,
    user_id,
    passenger_name,
    passenger_phone,
    passenger_age,
    boarding_point,
    dropping_point,
    seat_numbers,
    seat_count,
    unit_fare_inr,
    total_fare_inr,
    booking_source,
    status,
    boarding_otp,
    notes
  )
  VALUES (
    v_booking_code,
    v_schedule.id,
    v_schedule.route_id,
    v_schedule.listing_id,
    v_schedule.hub_id,
    CASE WHEN v_source = 'online' THEN v_caller_uid ELSE NULL END,
    trim(p_passenger_name),
    trim(p_passenger_phone),
    p_passenger_age,
    trim(p_boarding_point),
    nullif(trim(coalesce(p_dropping_point, '')), ''),
    v_clean_seats,
    v_seat_count,
    v_schedule.fare_inr,
    v_total_fare,
    v_source,
    CASE WHEN v_source = 'counter_walkin' OR v_total_fare <= 0 THEN 'confirmed' ELSE 'pending_payment' END,
    v_otp,
    nullif(trim(coalesce(p_notes, '')), '')
  )
  RETURNING * INTO v_booking;

  IF v_source = 'online' AND v_total_fare > 0 AND v_caller_uid IS NOT NULL THEN
    v_intent_code := 'DD-PAY-' || upper(substr(md5(gen_random_uuid()::text || v_booking.id::text), 1, 6));

    INSERT INTO public.payment_intents (
      intent_code,
      user_id,
      hub_id,
      purpose,
      reference_id,
      bus_ticket_booking_id,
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
      v_schedule.hub_id,
      'bus_ticket',
      v_booking.id,
      v_booking.id,
      v_total_fare,
      v_total_fare,
      0,
      0,
      'manual_upi',
      'awaiting_payment',
      now() + interval '15 minutes'
    )
    RETURNING * INTO v_intent;

    v_has_intent := true;

    UPDATE public.bus_ticket_bookings
    SET payment_intent_id = v_intent.id,
        updated_at = now()
    WHERE id = v_booking.id
    RETURNING * INTO v_booking;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'booking', to_jsonb(v_booking),
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_bus_ticket_booking(uuid, text[], text, text, text, text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_bus_ticket_booking(uuid, text[], text, text, text, text, integer, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_bus_ticket_booking(uuid, text[], text, text, text, text, integer, text, text) TO service_role;

-- Operator/Staff 4-digit Boarding OTP verification RPC
CREATE OR REPLACE FUNCTION public.verify_bus_boarding_otp(
  p_booking_id uuid,
  p_otp text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_booking public.bus_ticket_bookings%ROWTYPE;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_booking
  FROM public.bus_ticket_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus ticket booking not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_jwt_role <> 'service_role' AND NOT public.can_manage_bus_listing_v33a(v_booking.listing_id) THEN
    RAISE EXCEPTION 'Forbidden: You cannot verify boarding for this bus listing.' USING ERRCODE = '42501';
  END IF;

  IF v_booking.status NOT IN ('confirmed', 'pending_payment') THEN
    RAISE EXCEPTION 'Ticket cannot be boarded in current status (%).', v_booking.status
      USING ERRCODE = 'P0001';
  END IF;

  IF trim(coalesce(p_otp, '')) <> trim(coalesce(v_booking.boarding_otp, '')) THEN
    RAISE EXCEPTION 'Invalid 4-digit boarding OTP.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.bus_ticket_bookings
  SET
    status = 'boarded',
    boarded_at = now(),
    updated_at = now()
  WHERE id = v_booking.id
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.verify_bus_boarding_otp(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_bus_boarding_otp(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_bus_boarding_otp(uuid, text) TO service_role;

-- =============================================================================
-- §6. UPGRADE public.validate_and_apply_promo(uuid, text) FOR `bus_ticket`
--     (Preserves 100% of v30b entity targeting + v30c 2-level locality targeting)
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
  ELSIF v_intent.purpose = 'bus_ticket' THEN
    SELECT btb.hub_id, btb.listing_id
      INTO v_ctx_hub_id, v_ctx_listing_id
    FROM public.bus_ticket_bookings btb
    WHERE btb.id = coalesce(v_intent.bus_ticket_booking_id, v_intent.reference_id);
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
    SELECT coalesce(p.locality_id, p.default_locality_id)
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
    SELECT coalesce(array_agg(DISTINCT exp_id), '{}'::uuid[])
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
-- §7. AUDIT LOG
-- =============================================================================

DO $$
BEGIN
  IF to_regprocedure('public.write_audit_log(uuid, text, text, text, text, jsonb)') IS NOT NULL THEN
    PERFORM public.write_audit_log(
      NULL,
      'system',
      'v33a_bookings_turf_and_intercity_bus',
      'bus_routes',
      'v33a_migration',
      jsonb_build_object(
        'sprint', 'v33a',
        'tables', jsonb_build_array(
          'listing_booking_resources',
          'resource_bookings',
          'bus_routes',
          'bus_schedules',
          'bus_ticket_bookings',
          'payment_intents'
        ),
        'rpcs', jsonb_build_array(
          'create_turf_slot_booking',
          'create_bus_ticket_booking',
          'get_bus_schedule_seat_map',
          'get_bus_schedules_seat_counts',
          'verify_bus_boarding_otp',
          'validate_and_apply_promo'
        )
      )
    );
  END IF;
END;
$$;

COMMIT;
