-- ============================================================================
-- Sprint v40y: Multi-Floor/Multi-Room Study Halls, Multi-Station Vehicles
-- (Ordered Waypoints & Both Endpoints), Event Halls & Hotels/PGs Overhaul
-- ============================================================================
-- Idempotent, atomic migration. All SECURITY DEFINER functions strictly check
-- auth.uid() / auth.jwt() ->> 'role' (never current_user) and never touch
-- extension-owned functions.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Multi-Floor / Multi-Room Study Halls on listing_booking_resources
-- ----------------------------------------------------------------------------
ALTER TABLE public.listing_booking_resources
  ADD COLUMN IF NOT EXISTS floor_label text,
  ADD COLUMN IF NOT EXISTS room_name text,
  ADD COLUMN IF NOT EXISTS desk_amenities text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS seat_pricing_mode text NOT NULL DEFAULT 'pool',
  ADD COLUMN IF NOT EXISTS seat_matrix_rows integer NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS seat_matrix_cols integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS daily_rate_inr numeric(10,2),
  ADD COLUMN IF NOT EXISTS weekly_rate_inr numeric(10,2),
  ADD COLUMN IF NOT EXISTS monthly_rate_inr numeric(10,2);

ALTER TABLE public.listing_booking_resources
  ALTER COLUMN seat_matrix_json SET DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_seat_pricing_mode_v40y_chk'
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_seat_pricing_mode_v40y_chk
      CHECK (seat_pricing_mode IN ('pool', 'per_desk'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_seat_matrix_dims_v40y_chk'
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_seat_matrix_dims_v40y_chk
      CHECK (seat_matrix_rows BETWEEN 1 AND 20 AND seat_matrix_cols BETWEEN 1 AND 12);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_booking_resources_period_rates_v40y_chk'
  ) THEN
    ALTER TABLE public.listing_booking_resources
      ADD CONSTRAINT listing_booking_resources_period_rates_v40y_chk
      CHECK (
        (daily_rate_inr IS NULL OR daily_rate_inr >= 0)
        AND (weekly_rate_inr IS NULL OR weekly_rate_inr >= 0)
        AND (monthly_rate_inr IS NULL OR monthly_rate_inr >= 0)
      );
  END IF;
END $$;

-- Extend booking_unit & resource_type checks cleanly for daily/monthly/study_desk/hotel_room
ALTER TABLE public.listing_booking_resources
  DROP CONSTRAINT IF EXISTS listing_booking_resources_booking_unit_check;
ALTER TABLE public.listing_booking_resources
  ADD CONSTRAINT listing_booking_resources_booking_unit_check
  CHECK (booking_unit = ANY (ARRAY['hourly'::text, 'slot'::text, 'daily'::text, 'half_day'::text, 'full_day'::text, 'weekly'::text, 'monthly'::text, 'nightly'::text]));

ALTER TABLE public.listing_booking_resources
  DROP CONSTRAINT IF EXISTS listing_booking_resources_resource_type_v33a_chk;
ALTER TABLE public.listing_booking_resources
  ADD CONSTRAINT listing_booking_resources_resource_type_v33a_chk
  CHECK (resource_type = ANY (ARRAY['turf_pitch'::text, 'venue_hall'::text, 'court'::text, 'studio'::text, 'equipment'::text, 'event_entry'::text, 'study_desk'::text, 'hotel_room'::text]));

-- Multi-desk array on resource_bookings
ALTER TABLE public.resource_bookings
  ADD COLUMN IF NOT EXISTS selected_seat_labels text[] NOT NULL DEFAULT '{}'::text[];

CREATE INDEX IF NOT EXISTS idx_resource_bookings_selected_seats_gin_v40y
  ON public.resource_bookings USING gin (selected_seat_labels);

-- ----------------------------------------------------------------------------
-- 2. Upgrade prevent_overlapping_resource_bookings_v33a() for per-desk maps
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_overlapping_resource_bookings_v33a()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_total_units integer := 1;
  v_seat_pricing_mode text := 'pool';
  v_booked_units integer := 0;
  v_req_units integer := greatest(1, coalesce(NEW.units_booked, 1));
  v_start_at timestamptz := NEW.start_at;
  v_end_at timestamptz := NEW.end_at;
  v_clean_labels text[] := '{}'::text[];
  v_conflicting_labels text[] := '{}'::text[];
  v_seat_taken boolean := false;
BEGIN
  -- Normalize seat_label <-> selected_seat_labels
  IF NEW.selected_seat_labels IS NOT NULL AND cardinality(NEW.selected_seat_labels) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[])
      INTO v_clean_labels
    FROM unnest(NEW.selected_seat_labels) AS s
    WHERE length(trim(coalesce(s, ''))) > 0;
  END IF;

  NEW.seat_label := NULLIF(upper(trim(COALESCE(NEW.seat_label, ''))), '');

  IF cardinality(v_clean_labels) = 0 AND NEW.seat_label IS NOT NULL THEN
    v_clean_labels := ARRAY[NEW.seat_label];
  ELSIF cardinality(v_clean_labels) > 0 AND NEW.seat_label IS NULL THEN
    NEW.seat_label := v_clean_labels[1];
  END IF;

  NEW.selected_seat_labels := v_clean_labels;

  -- Populate IST calendar fields automatically when start_at/end_at are provided
  IF NEW.booking_date IS NULL AND v_start_at IS NOT NULL THEN
    NEW.booking_date := (v_start_at AT TIME ZONE 'Asia/Kolkata')::date;
  END IF;
  IF NEW.start_time IS NULL AND v_start_at IS NOT NULL THEN
    NEW.start_time := (v_start_at AT TIME ZONE 'Asia/Kolkata')::time;
  END IF;
  IF NEW.end_time IS NULL AND v_end_at IS NOT NULL THEN
    IF (v_end_at AT TIME ZONE 'Asia/Kolkata')::time = '00:00:00'::time
       AND v_start_at IS NOT NULL
       AND (v_end_at AT TIME ZONE 'Asia/Kolkata')::date = ((v_start_at AT TIME ZONE 'Asia/Kolkata')::date + 1) THEN
      NEW.end_time := '24:00:00'::time;
    ELSE
      NEW.end_time := (v_end_at AT TIME ZONE 'Asia/Kolkata')::time;
    END IF;
  END IF;

  -- Skip overlap check for terminal/inactive statuses
  IF coalesce(NEW.booking_status, 'pending_payment') NOT IN (
    'pending_payment', 'confirmed', 'checked_in', 'blocked'
  ) THEN
    RETURN NEW;
  END IF;

  -- Lock parent resource row to serialize concurrent bookings for the same pitch/court/room
  SELECT greatest(1, coalesce(total_units, 1)),
         coalesce(nullif(trim(seat_pricing_mode), ''), 'pool')
    INTO v_total_units, v_seat_pricing_mode
  FROM public.listing_booking_resources
  WHERE id = NEW.resource_id
  FOR UPDATE;

  -- Per-desk study halls: allow different desks in the same room/floor concurrently,
  -- strictly rejecting ONLY overlapping requests for the same desk label(s).
  IF v_seat_pricing_mode = 'per_desk' AND cardinality(NEW.selected_seat_labels) > 0 THEN
    IF v_start_at IS NOT NULL AND v_end_at IS NOT NULL THEN
      IF v_end_at <= v_start_at THEN
        RAISE EXCEPTION 'Booking end time must be after start time.'
          USING ERRCODE = '22023';
      END IF;

      SELECT coalesce(array_agg(DISTINCT lbl ORDER BY lbl), '{}'::text[])
        INTO v_conflicting_labels
      FROM public.resource_bookings rb,
           unnest(
             CASE
               WHEN cardinality(coalesce(rb.selected_seat_labels, '{}'::text[])) > 0 THEN rb.selected_seat_labels
               WHEN nullif(trim(coalesce(rb.seat_label, '')), '') IS NOT NULL THEN ARRAY[upper(trim(rb.seat_label))]
               ELSE '{}'::text[]
             END
           ) AS lbl
      WHERE rb.resource_id = NEW.resource_id
        AND rb.id IS DISTINCT FROM NEW.id
        AND (
          rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
          OR (
            rb.booking_status = 'pending_payment'
            AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
          )
        )
        AND rb.start_at < v_end_at
        AND rb.end_at > v_start_at
        AND upper(trim(lbl)) = ANY(NEW.selected_seat_labels);
    ELSIF NEW.booking_date IS NOT NULL AND NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN
      IF NEW.end_time <= NEW.start_time THEN
        RAISE EXCEPTION 'Booking end time must be after start time.'
          USING ERRCODE = '22023';
      END IF;

      SELECT coalesce(array_agg(DISTINCT lbl ORDER BY lbl), '{}'::text[])
        INTO v_conflicting_labels
      FROM public.resource_bookings rb,
           unnest(
             CASE
               WHEN cardinality(coalesce(rb.selected_seat_labels, '{}'::text[])) > 0 THEN rb.selected_seat_labels
               WHEN nullif(trim(coalesce(rb.seat_label, '')), '') IS NOT NULL THEN ARRAY[upper(trim(rb.seat_label))]
               ELSE '{}'::text[]
             END
           ) AS lbl
      WHERE rb.resource_id = NEW.resource_id
        AND rb.id IS DISTINCT FROM NEW.id
        AND (
          rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
          OR (
            rb.booking_status = 'pending_payment'
            AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
          )
        )
        AND rb.booking_date = NEW.booking_date
        AND rb.start_time < NEW.end_time
        AND rb.end_time > NEW.start_time
        AND upper(trim(lbl)) = ANY(NEW.selected_seat_labels);
    END IF;

    IF cardinality(v_conflicting_labels) > 0 THEN
      RAISE EXCEPTION 'Desk(s) % are already booked for the selected time window.',
        array_to_string(v_conflicting_labels, ', ')
        USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
  END IF;

  -- Pool / multi-unit capacity mode (turfs, courts, halls, hotel rooms, group pods)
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
      AND (
        rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
        OR (
          rb.booking_status = 'pending_payment'
          AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
        )
      )
      AND rb.start_at < v_end_at
      AND rb.end_at > v_start_at;

    IF NEW.seat_label IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.resource_bookings rb
        WHERE rb.resource_id = NEW.resource_id
          AND rb.id IS DISTINCT FROM NEW.id
          AND (
            rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
            OR (
              rb.booking_status = 'pending_payment'
              AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
            )
          )
          AND rb.start_at < v_end_at
          AND rb.end_at > v_start_at
          AND (
            lower(trim(COALESCE(rb.seat_label, ''))) = lower(NEW.seat_label)
            OR NEW.seat_label = ANY(coalesce(rb.selected_seat_labels, '{}'::text[]))
          )
      )
      INTO v_seat_taken;
    END IF;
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
      AND (
        rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
        OR (
          rb.booking_status = 'pending_payment'
          AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
        )
      )
      AND rb.booking_date = NEW.booking_date
      AND rb.start_time < NEW.end_time
      AND rb.end_time > NEW.start_time;

    IF NEW.seat_label IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.resource_bookings rb
        WHERE rb.resource_id = NEW.resource_id
          AND rb.id IS DISTINCT FROM NEW.id
          AND (
            rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
            OR (
              rb.booking_status = 'pending_payment'
              AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
            )
          )
          AND rb.booking_date = NEW.booking_date
          AND rb.start_time < NEW.end_time
          AND rb.end_time > NEW.start_time
          AND (
            lower(trim(COALESCE(rb.seat_label, ''))) = lower(NEW.seat_label)
            OR NEW.seat_label = ANY(coalesce(rb.selected_seat_labels, '{}'::text[]))
          )
      )
      INTO v_seat_taken;
    END IF;
  END IF;

  IF v_seat_taken THEN
    RAISE EXCEPTION 'Seat/Desk "%" is already booked for the selected time slot.', NEW.seat_label
      USING ERRCODE = 'P0001';
  END IF;

  IF (v_booked_units + v_req_units) > v_total_units THEN
    RAISE EXCEPTION 'Selected slot is already booked or exceeds available courts/units.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

-- ----------------------------------------------------------------------------
-- 3. Upgrade create_turf_slot_booking(...) for Study Desks, Multi-Day & Stays
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_turf_slot_booking(
  uuid, date, time without time zone, time without time zone,
  text, text, text, text, integer, text, text, jsonb, integer
);

CREATE OR REPLACE FUNCTION public.create_turf_slot_booking(
  p_resource_id uuid,
  p_booking_date date,
  p_start_time time without time zone,
  p_end_time time without time zone,
  p_pay_mode text DEFAULT 'deposit'::text,
  p_guest_name text DEFAULT NULL::text,
  p_guest_phone text DEFAULT NULL::text,
  p_team_name text DEFAULT NULL::text,
  p_player_count integer DEFAULT NULL::integer,
  p_notes text DEFAULT NULL::text,
  p_booking_unit text DEFAULT 'hourly'::text,
  p_selected_addons jsonb DEFAULT '[]'::jsonb,
  p_units_booked integer DEFAULT 1,
  p_selected_seat_labels text[] DEFAULT '{}'::text[],
  p_end_date date DEFAULT NULL::date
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
  v_effective_end_date date;
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_weekday integer;
  v_day_name text;
  v_unit text := lower(trim(coalesce(nullif(p_booking_unit, ''), 'hourly')));
  v_units integer := GREATEST(1, coalesce(p_units_booked, 1));
  v_clean_desks text[] := '{}'::text[];
  v_is_per_desk boolean := false;
  v_desk_lbl text;
  v_matched_cell jsonb;
  v_cell_type text;
  v_cell_price numeric(10,2);
  v_matrix jsonb := '[]'::jsonb;
  v_desk_sum numeric(10,2) := 0;
  v_slot_mins integer := 60;
  v_total_mins integer;
  v_slot_count integer := 1;
  v_nights integer := 1;
  v_cursor_time time;
  v_cursor_hour integer;
  v_slot_rate numeric(10,2);
  v_base_rate numeric(10,2);
  v_peak_rate numeric(10,2);
  v_unit_rate numeric(10,2);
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
  v_code_prefix text := 'DD-TRF-';
  v_intent_code text;
  v_otp text;
  v_slot_label text;
  v_booking public.resource_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_has_intent boolean := false;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to book a slot, desk, hall, or stay.'
      USING ERRCODE = '42501';
  END IF;

  IF p_resource_id IS NULL OR p_booking_date IS NULL OR p_start_time IS NULL OR p_end_time IS NULL THEN
    RAISE EXCEPTION 'Resource, booking date, start time, and end time are required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_resource
  FROM public.listing_booking_resources
  WHERE id = p_resource_id
  FOR UPDATE;

  IF NOT FOUND OR coalesce(v_resource.is_active, false) = false THEN
    RAISE EXCEPTION 'Selected resource is unavailable.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Clean optional selected desk labels
  IF p_selected_seat_labels IS NOT NULL AND cardinality(p_selected_seat_labels) > 0 THEN
    SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[])
      INTO v_clean_desks
    FROM unnest(p_selected_seat_labels) AS s
    WHERE length(trim(coalesce(s, ''))) > 0;
  END IF;

  v_is_per_desk := (coalesce(v_resource.seat_pricing_mode, 'pool') = 'per_desk' AND cardinality(v_clean_desks) > 0);
  IF v_is_per_desk THEN
    v_units := cardinality(v_clean_desks);
  ELSIF v_units > GREATEST(1, coalesce(v_resource.total_units, 1)) THEN
    RAISE EXCEPTION 'Requested % units exceeds total available courts/rooms (%).',
      v_units, v_resource.total_units
      USING ERRCODE = '22023';
  END IF;

  -- Effective end date for multi-day / nightly / weekly / monthly bookings
  IF v_unit = 'nightly' THEN
    v_effective_end_date := CASE
      WHEN p_end_date IS NOT NULL AND p_end_date > p_booking_date THEN p_end_date
      ELSE (p_booking_date + 1)
    END;
    v_nights := GREATEST(1, (v_effective_end_date - p_booking_date));
  ELSIF v_unit = 'daily' THEN
    v_effective_end_date := CASE
      WHEN p_end_date IS NOT NULL AND p_end_date > p_booking_date THEN p_end_date
      ELSE p_booking_date
    END;
    v_nights := GREATEST(1, (v_effective_end_date - p_booking_date) + CASE WHEN p_end_date IS NOT NULL AND p_end_date > p_booking_date THEN 0 ELSE 1 END);
  ELSIF v_unit = 'weekly' THEN
    v_effective_end_date := CASE
      WHEN p_end_date IS NOT NULL AND p_end_date > p_booking_date THEN p_end_date
      ELSE (p_booking_date + 7)
    END;
  ELSIF v_unit = 'monthly' THEN
    v_effective_end_date := CASE
      WHEN p_end_date IS NOT NULL AND p_end_date > p_booking_date THEN p_end_date
      ELSE (p_booking_date + 30)
    END;
  ELSE
    v_effective_end_date := COALESCE(p_end_date, p_booking_date);
  END IF;

  IF v_effective_end_date = p_booking_date AND p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'End time must be after start time.'
      USING ERRCODE = '22023';
  END IF;

  v_weekday := extract(dow FROM p_booking_date)::integer;
  IF p_booking_date = ANY (coalesce(v_resource.blackout_dates, '{}'::date[])) THEN
    RAISE EXCEPTION 'This resource is closed on % (selected holiday). Please pick another day.',
      to_char(p_booking_date, 'DD Mon YYYY')
      USING ERRCODE = 'P0001';
  END IF;
  IF v_weekday = ANY (coalesce(v_resource.closed_weekdays, '{}'::integer[]))
     OR v_weekday::smallint = ANY (coalesce(v_resource.weekly_off_days, '{}'::smallint[])) THEN
    v_day_name := trim(to_char(p_booking_date, 'Day')) || 's';
    RAISE EXCEPTION 'This resource is closed on %. Please pick another day.', v_day_name
      USING ERRCODE = 'P0001';
  END IF;

  IF coalesce(array_length(v_resource.allowed_booking_units, 1), 0) > 0
     AND NOT (v_unit = ANY (v_resource.allowed_booking_units))
     AND NOT (v_unit = 'hourly' AND ('slot' = ANY (v_resource.allowed_booking_units)))
     AND NOT (v_unit = v_resource.booking_unit) THEN
    RAISE EXCEPTION 'Booking mode "%" is not enabled for %.', v_unit, v_resource.name
      USING ERRCODE = '22023';
  END IF;

  v_start_at := ((p_booking_date::text || ' ' || p_start_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_end_at := ((v_effective_end_date::text || ' ' || p_end_time::text)::timestamp AT TIME ZONE 'Asia/Kolkata');
  IF v_end_at <= v_start_at THEN
    v_end_at := v_start_at + interval '1 hour';
  END IF;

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
  v_matrix := CASE
    WHEN jsonb_typeof(v_resource.seat_matrix_json) = 'array' THEN v_resource.seat_matrix_json
    ELSE '[]'::jsonb
  END;

  -- Validate requested desks against seat_matrix_json when provided
  IF v_is_per_desk AND jsonb_array_length(v_matrix) > 0 THEN
    v_desk_sum := 0;
    FOREACH v_desk_lbl IN ARRAY v_clean_desks LOOP
      SELECT elem INTO v_matched_cell
      FROM jsonb_array_elements(v_matrix) AS elem
      WHERE upper(trim(coalesce(elem ->> 'seat_label', ''))) = v_desk_lbl
      LIMIT 1;

      IF v_matched_cell IS NOT NULL THEN
        v_cell_type := lower(trim(coalesce(v_matched_cell ->> 'cell_type', 'seat')));
        IF v_cell_type IN ('pathway', 'driver') THEN
          RAISE EXCEPTION 'Cell % is not a bookable desk.', v_desk_lbl
            USING ERRCODE = '22023';
        END IF;
        BEGIN
          v_cell_price := NULLIF(trim(coalesce(v_matched_cell ->> 'price_inr', '')), '')::numeric;
        EXCEPTION WHEN OTHERS THEN
          v_cell_price := NULL;
        END;
        v_desk_sum := v_desk_sum + coalesce(v_cell_price, v_base_rate);
      ELSE
        v_desk_sum := v_desk_sum + v_base_rate;
      END IF;
    END LOOP;
  END IF;

  -- Compute base subtotal by booking unit
  IF v_unit = 'half_day' THEN
    v_slot_count := 1;
    v_unit_rate := coalesce(nullif(v_resource.half_day_rate_inr, 0), v_base_rate);
    v_subtotal_base := round(v_unit_rate * v_units, 2);
    v_slot_label := 'Half-Day · ' || to_char(p_start_time, 'HH12:MI AM') || ' – ' || to_char(p_end_time, 'HH12:MI AM');
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'half_day', 'rate_inr', v_unit_rate, 'units', v_units)
    );
  ELSIF v_unit = 'full_day' THEN
    v_slot_count := 1;
    v_unit_rate := coalesce(nullif(v_resource.full_day_rate_inr, 0), v_base_rate);
    v_subtotal_base := round(v_unit_rate * v_units, 2);
    v_slot_label := 'Full Day · ' || to_char(p_start_time, 'HH12:MI AM') || ' – ' || to_char(p_end_time, 'HH12:MI AM');
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'full_day', 'rate_inr', v_unit_rate, 'units', v_units)
    );
  ELSIF v_unit = 'daily' THEN
    v_slot_count := 1;
    v_unit_rate := coalesce(nullif(v_resource.daily_rate_inr, 0), nullif(v_resource.full_day_rate_inr, 0), v_base_rate);
    v_subtotal_base := round(v_unit_rate * v_units * v_nights, 2);
    v_slot_label := CASE
      WHEN v_is_per_desk THEN 'Day Pass · Desk ' || array_to_string(v_clean_desks, ', ')
      ELSE 'Day Pass · ' || to_char(p_booking_date, 'DD Mon')
    END;
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'daily', 'rate_inr', v_unit_rate, 'units', v_units, 'days', v_nights)
    );
  ELSIF v_unit = 'weekly' THEN
    v_slot_count := 1;
    v_unit_rate := coalesce(nullif(v_resource.weekly_rate_inr, 0), v_base_rate);
    v_subtotal_base := round(v_unit_rate * v_units, 2);
    v_slot_label := CASE
      WHEN v_is_per_desk THEN 'Weekly Pass · Desk ' || array_to_string(v_clean_desks, ', ')
      ELSE 'Weekly Pass · ' || to_char(p_booking_date, 'DD Mon') || ' – ' || to_char(v_effective_end_date, 'DD Mon')
    END;
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'weekly', 'rate_inr', v_unit_rate, 'units', v_units)
    );
  ELSIF v_unit = 'monthly' THEN
    v_slot_count := 1;
    v_unit_rate := coalesce(nullif(v_resource.monthly_rate_inr, 0), v_base_rate);
    v_subtotal_base := round(v_unit_rate * v_units, 2);
    v_slot_label := CASE
      WHEN v_is_per_desk THEN 'Monthly Pass · Desk ' || array_to_string(v_clean_desks, ', ')
      ELSE 'Monthly Pass · ' || to_char(p_booking_date, 'DD Mon') || ' – ' || to_char(v_effective_end_date, 'DD Mon')
    END;
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'monthly', 'rate_inr', v_unit_rate, 'units', v_units)
    );
  ELSIF v_unit = 'nightly' THEN
    v_slot_count := v_nights;
    v_unit_rate := v_base_rate;
    v_subtotal_base := round(v_unit_rate * v_nights * v_units, 2);
    v_slot_label := v_nights::text || ' Night' || CASE WHEN v_nights = 1 THEN '' ELSE 's' END || ' · ' || to_char(p_booking_date, 'DD Mon') || ' → ' || to_char(v_effective_end_date, 'DD Mon');
    v_band_breakdown := jsonb_build_array(
      jsonb_build_object('unit', 'nightly', 'rate_inr', v_unit_rate, 'nights', v_nights, 'units', v_units)
    );
  ELSE
    v_slot_mins := greatest(15, coalesce(v_resource.slot_duration_mins, 60));
    v_total_mins := greatest(v_slot_mins, floor(extract(epoch FROM (p_end_time - p_start_time)) / 60)::integer);
    v_slot_count := greatest(1, ceil(v_total_mins::numeric / v_slot_mins::numeric)::integer);

    IF v_is_per_desk AND v_desk_sum > 0 THEN
      v_subtotal_base := round(v_desk_sum * v_slot_count, 2);
      v_band_breakdown := jsonb_build_array(
        jsonb_build_object('unit', 'hourly_per_desk', 'desks', v_clean_desks, 'desk_hourly_sum_inr', v_desk_sum, 'hours', v_slot_count)
      );
      v_slot_label := 'Desk ' || array_to_string(v_clean_desks, ', ') || ' · ' || to_char(p_start_time, 'HH12:MI AM') || ' – ' || to_char(p_end_time, 'HH12:MI AM');
    ELSE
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
  END IF;

  -- Selected add-ons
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

  v_code_prefix := CASE
    WHEN v_resource.resource_vertical = 'hotel_stay' THEN 'DD-STY-'
    WHEN v_resource.resource_type = 'study_desk' OR v_resource.resource_subtype IN ('study_hall', 'desk') THEN 'DD-STD-'
    WHEN v_resource.resource_type = 'venue_hall' OR v_resource.resource_subtype = 'hall' THEN 'DD-HAL-'
    ELSE 'DD-TRF-'
  END;
  v_booking_code := v_code_prefix || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  INSERT INTO public.resource_bookings (
    booking_code, hub_id, listing_id, resource_id, customer_id, booking_source,
    guest_name, guest_phone, start_at, end_at, booking_date, start_time, end_time,
    slot_label, units_booked, guests_count, player_count, team_name, selected_addons,
    seat_label, selected_seat_labels,
    price_snapshot, total_amount_inr, advance_amount_inr, balance_at_venue_inr,
    deposit_paid_inr, balance_due_inr, convenience_fee_inr, payment_rail,
    checkin_otp, checkin_otp_hash, checkin_otp_display_for_customer,
    booking_status, payment_status, settlement_status, notes
  )
  VALUES (
    v_booking_code, v_resource.hub_id, v_resource.listing_id, v_resource.id, v_caller_uid, 'online',
    coalesce(nullif(trim(p_guest_name), ''), nullif(trim(v_profile_name), ''), 'Guest'),
    coalesce(nullif(trim(p_guest_phone), ''), nullif(trim(v_profile_phone), '')),
    v_start_at, v_end_at, p_booking_date, p_start_time, p_end_time,
    v_slot_label, v_units, greatest(1, coalesce(p_player_count, v_resource.max_guests, 1)),
    p_player_count, nullif(trim(p_team_name), ''), v_selected_addons,
    CASE WHEN cardinality(v_clean_desks) > 0 THEN v_clean_desks[1] ELSE NULL END,
    v_clean_desks,
    jsonb_build_object(
      'resource_id', v_resource.id, 'resource_name', v_resource.name,
      'floor_label', v_resource.floor_label, 'room_name', v_resource.room_name,
      'selected_seat_labels', v_clean_desks,
      'booking_unit', v_unit, 'units_booked', v_units,
      'end_date', v_effective_end_date, 'nights', v_nights,
      'slot_count', v_slot_count, 'offpeak_slots', v_offpeak_slots, 'peak_slots', v_peak_slots,
      'band_breakdown', v_band_breakdown,
      'subtotal_base_inr', v_subtotal_base, 'addons_total_inr', v_addons_total, 'addons', v_selected_addons,
      'base_hourly_rate_inr', v_base_rate, 'peak_hourly_rate_inr', v_peak_rate,
      'deposit_percent', v_deposit_pct, 'payment_policy_mode', v_policy_mode,
      'pay_mode', lower(trim(coalesce(p_pay_mode, 'deposit'))),
      'total_amount_inr', v_total_amount, 'pay_now_inr', v_pay_now, 'balance_due_inr', v_balance_due
    ),
    v_total_amount, v_pay_now, v_balance_due, v_pay_now, v_balance_due, 0,
    CASE WHEN v_pay_now > 0 THEN 'platform_escrow' ELSE 'direct_counter' END,
    v_otp, md5(v_otp || ':' || v_booking_code), v_otp,
    CASE WHEN v_pay_now > 0 THEN 'pending_payment' ELSE 'confirmed' END,
    'unpaid',
    CASE WHEN v_pay_now > 0 THEN 'locked' ELSE 'not_applicable' END,
    nullif(trim(p_notes), '')
  )
  RETURNING * INTO v_booking;

  IF v_pay_now > 0 AND v_caller_uid IS NOT NULL THEN
    v_intent_code := 'DD-PAY-' || upper(substr(md5(gen_random_uuid()::text || v_booking.id::text), 1, 6));

    INSERT INTO public.payment_intents (
      intent_code, user_id, hub_id, purpose, reference_id, resource_booking_id,
      amount_inr, base_amount_inr, discount_inr, convenience_fee_inr,
      provider, status, expires_at
    )
    VALUES (
      v_intent_code, v_caller_uid, v_resource.hub_id, 'resource_booking', v_booking.id, v_booking.id,
      v_pay_now, v_pay_now, 0, 0, 'manual_upi', 'awaiting_payment', now() + interval '20 minutes'
    )
    RETURNING * INTO v_intent;

    v_has_intent := true;

    UPDATE public.resource_bookings
    SET payment_intent_id = v_intent.id, updated_at = now()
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

GRANT EXECUTE ON FUNCTION public.create_turf_slot_booking(
  uuid, date, time without time zone, time without time zone,
  text, text, text, text, integer, text, text, jsonb, integer, text[], date
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Upgrade get_public_resource_occupancy(...) (Zero-PII + booked_seat_labels)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_public_resource_occupancy(uuid[], timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.get_public_resource_occupancy(
  p_resource_ids uuid[],
  p_start_at timestamptz,
  p_end_at timestamptz
)
 RETURNS TABLE(
   resource_id uuid,
   start_at timestamptz,
   end_at timestamptz,
   units_booked integer,
   booking_status text,
   booked_seat_labels text[]
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    rb.resource_id,
    rb.start_at,
    rb.end_at,
    GREATEST(1, COALESCE(rb.units_booked, 1))::integer AS units_booked,
    rb.booking_status,
    CASE
      WHEN cardinality(coalesce(rb.selected_seat_labels, '{}'::text[])) > 0 THEN rb.selected_seat_labels
      WHEN nullif(trim(coalesce(rb.seat_label, '')), '') IS NOT NULL THEN ARRAY[upper(trim(rb.seat_label))]
      ELSE '{}'::text[]
    END AS booked_seat_labels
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
$function$;

GRANT EXECUTE ON FUNCTION public.get_public_resource_occupancy(uuid[], timestamptz, timestamptz)
  TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Interstation / Multi-Station Vehicles (Ordered Waypoints & Both Endpoints)
-- ----------------------------------------------------------------------------
ALTER TABLE public.bus_routes
  ADD COLUMN IF NOT EXISTS waypoints jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS corridor_stops text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS supports_reverse_leg boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS return_route_id uuid REFERENCES public.bus_routes(id) ON DELETE SET NULL;

ALTER TABLE public.vehicle_listings
  ADD COLUMN IF NOT EXISTS corridor_stops text[] NOT NULL DEFAULT '{}'::text[];

CREATE INDEX IF NOT EXISTS idx_bus_routes_corridor_stops_gin
  ON public.bus_routes USING gin (corridor_stops);

CREATE INDEX IF NOT EXISTS idx_vehicle_listings_corridor_stops_gin
  ON public.vehicle_listings USING gin (corridor_stops);

-- Helper: build normalized distinct corridor stop array for a bus_route row
CREATE OR REPLACE FUNCTION public._v40y_extract_route_corridor_stops(
  p_origin text,
  p_destination text,
  p_waypoints jsonb,
  p_boarding jsonb,
  p_dropping jsonb
) RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_stops text[] := '{}'::text[];
  v_item jsonb;
  v_val text;
BEGIN
  v_val := lower(trim(coalesce(p_origin, '')));
  IF v_val <> '' THEN
    v_stops := array_append(v_stops, v_val);
  END IF;

  IF p_waypoints IS NOT NULL AND jsonb_typeof(p_waypoints) = 'array' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_waypoints)
    LOOP
      v_val := lower(trim(coalesce(v_item ->> 'stop_name', v_item ->> 'name', v_item ->> 'label', '')));
      IF v_val <> '' AND NOT (v_val = ANY(v_stops)) THEN
        v_stops := array_append(v_stops, v_val);
      END IF;
      v_val := lower(trim(coalesce(v_item ->> 'locality', '')));
      IF v_val <> '' AND NOT (v_val = ANY(v_stops)) THEN
        v_stops := array_append(v_stops, v_val);
      END IF;
    END LOOP;
  END IF;

  IF p_boarding IS NOT NULL AND jsonb_typeof(p_boarding) = 'array' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_boarding)
    LOOP
      v_val := lower(trim(coalesce(v_item ->> 'label', v_item ->> 'stop_name', '')));
      IF v_val <> '' AND NOT (v_val = ANY(v_stops)) THEN
        v_stops := array_append(v_stops, v_val);
      END IF;
    END LOOP;
  END IF;

  IF p_dropping IS NOT NULL AND jsonb_typeof(p_dropping) = 'array' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_dropping)
    LOOP
      v_val := lower(trim(coalesce(v_item ->> 'label', v_item ->> 'stop_name', '')));
      IF v_val <> '' AND NOT (v_val = ANY(v_stops)) THEN
        v_stops := array_append(v_stops, v_val);
      END IF;
    END LOOP;
  END IF;

  v_val := lower(trim(coalesce(p_destination, '')));
  IF v_val <> '' AND NOT (v_val = ANY(v_stops)) THEN
    v_stops := array_append(v_stops, v_val);
  END IF;

  RETURN v_stops;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_bus_route_corridor_stops_v40y()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.corridor_stops := public._v40y_extract_route_corridor_stops(
    NEW.origin_city,
    NEW.destination_city,
    NEW.waypoints,
    NEW.boarding_points,
    NEW.dropping_points
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_bus_routes_corridor_stops_v40y ON public.bus_routes;
CREATE TRIGGER trg_bus_routes_corridor_stops_v40y
  BEFORE INSERT OR UPDATE OF origin_city, destination_city, waypoints, boarding_points, dropping_points
  ON public.bus_routes
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_bus_route_corridor_stops_v40y();

CREATE OR REPLACE FUNCTION public.sync_vehicle_corridor_stops_from_route_v40y()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vehicle_id uuid;
  v_merged text[] := '{}'::text[];
  v_fixed jsonb := '[]'::jsonb;
  v_fr jsonb;
  v_val text;
BEGIN
  v_vehicle_id := COALESCE(NEW.vehicle_listing_id, OLD.vehicle_listing_id);
  IF v_vehicle_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT coalesce(array_agg(DISTINCT s ORDER BY s), '{}'::text[])
    INTO v_merged
  FROM public.bus_routes br,
       unnest(coalesce(br.corridor_stops, '{}'::text[])) AS s
  WHERE br.vehicle_listing_id = v_vehicle_id
    AND coalesce(br.is_active, true) = true
    AND length(trim(s)) > 0;

  SELECT coalesce(fixed_routes, '[]'::jsonb)
    INTO v_fixed
  FROM public.vehicle_listings
  WHERE id = v_vehicle_id;

  IF jsonb_typeof(v_fixed) = 'array' THEN
    FOR v_fr IN SELECT value FROM jsonb_array_elements(v_fixed)
    LOOP
      FOREACH v_val IN ARRAY ARRAY[
        lower(trim(coalesce(v_fr ->> 'origin', v_fr ->> 'from', ''))),
        lower(trim(coalesce(v_fr ->> 'destination', v_fr ->> 'to', '')))
      ]
      LOOP
        IF v_val <> '' AND NOT (v_val = ANY(v_merged)) THEN
          v_merged := array_append(v_merged, v_val);
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  UPDATE public.vehicle_listings
  SET corridor_stops = coalesce(v_merged, '{}'::text[]),
      updated_at = now()
  WHERE id = v_vehicle_id;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS trg_sync_vehicle_corridor_stops_v40y ON public.bus_routes;
CREATE TRIGGER trg_sync_vehicle_corridor_stops_v40y
  AFTER INSERT OR UPDATE OR DELETE
  ON public.bus_routes
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_vehicle_corridor_stops_from_route_v40y();

-- Backfill existing bus_routes and vehicle_listings corridor_stops
UPDATE public.bus_routes
SET corridor_stops = public._v40y_extract_route_corridor_stops(
  origin_city, destination_city, waypoints, boarding_points, dropping_points
);

UPDATE public.vehicle_listings vl
SET corridor_stops = coalesce((
  SELECT array_agg(DISTINCT s ORDER BY s)
  FROM public.bus_routes br,
       unnest(coalesce(br.corridor_stops, '{}'::text[])) AS s
  WHERE br.vehicle_listing_id = vl.id
    AND coalesce(br.is_active, true) = true
    AND length(trim(s)) > 0
), '{}'::text[]);

-- Upgrade create_bus_ticket_booking(...) to validate waypoint order & optional segment fares
CREATE OR REPLACE FUNCTION public.create_bus_ticket_booking(
  p_schedule_id uuid,
  p_seat_numbers text[],
  p_passenger_name text,
  p_passenger_phone text,
  p_boarding_point text,
  p_dropping_point text DEFAULT NULL::text,
  p_passenger_age integer DEFAULT NULL::integer,
  p_booking_source text DEFAULT 'online'::text,
  p_notes text DEFAULT NULL::text,
  p_seat_count integer DEFAULT NULL::integer
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_schedule public.bus_schedules%ROWTYPE;
  v_route public.bus_routes%ROWTYPE;
  v_vehicle_listing_id uuid;
  v_hub_id uuid;
  v_pricing_mode text := 'per_seat';
  v_matrix jsonb := '[]'::jsonb;
  v_clean_seats text[] := '{}'::text[];
  v_taken_seats text[] := '{}'::text[];
  v_conflict_seats text[] := '{}'::text[];
  v_seat_count integer := 0;
  v_booked_count integer := 0;
  v_blocked_count integer := 0;
  v_remaining integer := 0;
  v_total_fare numeric(10,2) := 0;
  v_unit_fare numeric(10,2) := 0;
  v_effective_base_fare numeric(10,2) := 0;
  v_seat text;
  v_matched_cell jsonb;
  v_cell_type text;
  v_cell_price numeric(10,2);
  v_source text := lower(trim(coalesce(p_booking_source, 'online')));
  v_booking_code text;
  v_code_suffix text;
  v_intent_code text;
  v_otp text;
  v_booking public.bus_ticket_bookings%ROWTYPE;
  v_intent public.payment_intents%ROWTYPE;
  v_has_intent boolean := false;
  -- v40y waypoint validation & segment fare vars
  v_ordered_stops jsonb := '[]'::jsonb;
  v_wp jsonb;
  v_b_idx integer := -1;
  v_d_idx integer := -1;
  v_idx integer := 0;
  v_b_norm text := lower(trim(coalesce(p_boarding_point, '')));
  v_d_norm text := lower(trim(coalesce(p_dropping_point, '')));
  v_stop_name text;
  v_b_seg_fare numeric(10,2) := NULL;
  v_d_seg_fare numeric(10,2) := NULL;
  v_seg_fare numeric(10,2) := NULL;
  v_max_seg_fare numeric(10,2) := NULL;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to book a bus ticket.' USING ERRCODE = '42501';
  END IF;
  IF p_schedule_id IS NULL THEN
    RAISE EXCEPTION 'Schedule ID is required.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_passenger_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Passenger name is required.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_passenger_phone, ''))) < 7 THEN
    RAISE EXCEPTION 'Valid passenger phone number is required.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_boarding_point, ''))) < 2 THEN
    RAISE EXCEPTION 'Boarding point is required.' USING ERRCODE = '22023';
  END IF;
  IF v_source NOT IN ('online', 'counter_walkin') THEN
    v_source := 'online';
  END IF;

  SELECT * INTO v_schedule FROM public.bus_schedules WHERE id = p_schedule_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bus schedule not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_schedule.status NOT IN ('scheduled', 'boarding') THEN
    RAISE EXCEPTION 'This trip is no longer accepting bookings (status: %).', v_schedule.status USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_route FROM public.bus_routes WHERE id = v_schedule.route_id;
  v_vehicle_listing_id := COALESCE(v_schedule.vehicle_listing_id, v_route.vehicle_listing_id);

  IF v_source = 'counter_walkin'
     AND v_jwt_role <> 'service_role'
     AND NOT public.can_manage_vehicle_or_bus_route(COALESCE(v_schedule.listing_id, v_route.listing_id), v_vehicle_listing_id) THEN
    RAISE EXCEPTION 'Forbidden: Only the operator, delegated staff, Hub Manager, or super admin can issue counter walk-in tickets.'
      USING ERRCODE = '42501';
  END IF;

  -- Validate ordered waypoints and compute optional segment fare
  v_effective_base_fare := round(v_schedule.fare_inr::numeric, 2);
  IF v_route.waypoints IS NOT NULL AND jsonb_typeof(v_route.waypoints) = 'array' AND jsonb_array_length(v_route.waypoints) > 0 THEN
    v_ordered_stops := jsonb_build_array(
      jsonb_build_object('stop_name', v_route.origin_city, 'segment_fare_from_origin_inr', 0)
    );
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_route.waypoints)
    LOOP
      v_stop_name := trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', ''));
      CONTINUE WHEN v_stop_name = '';
      v_ordered_stops := v_ordered_stops || jsonb_build_array(v_wp);
    END LOOP;
    v_ordered_stops := v_ordered_stops || jsonb_build_array(
      jsonb_build_object('stop_name', v_route.destination_city, 'segment_fare_from_origin_inr', v_schedule.fare_inr)
    );

    v_idx := 0;
    FOR v_wp IN SELECT value FROM jsonb_array_elements(v_ordered_stops)
    LOOP
      v_stop_name := lower(trim(coalesce(v_wp ->> 'stop_name', v_wp ->> 'name', '')));
      BEGIN
        v_seg_fare := NULLIF(trim(coalesce(v_wp ->> 'segment_fare_from_origin_inr', '')), '')::numeric;
      EXCEPTION WHEN OTHERS THEN
        v_seg_fare := NULL;
      END;

      IF v_b_idx < 0 AND v_b_norm <> '' AND (v_stop_name = v_b_norm OR v_b_norm LIKE '%' || v_stop_name || '%' OR v_stop_name LIKE '%' || v_b_norm || '%') THEN
        v_b_idx := v_idx;
        v_b_seg_fare := v_seg_fare;
      END IF;
      IF v_d_idx < 0 AND v_d_norm <> '' AND (v_stop_name = v_d_norm OR v_d_norm LIKE '%' || v_stop_name || '%' OR v_stop_name LIKE '%' || v_d_norm || '%') THEN
        v_d_idx := v_idx;
        v_d_seg_fare := v_seg_fare;
      END IF;
      IF v_seg_fare IS NOT NULL AND (v_max_seg_fare IS NULL OR v_seg_fare > v_max_seg_fare) THEN
        v_max_seg_fare := v_seg_fare;
      END IF;
      v_idx := v_idx + 1;
    END LOOP;

    IF v_b_idx >= 0 AND v_d_idx >= 0 AND v_b_idx >= v_d_idx THEN
      RAISE EXCEPTION 'Dropping station must come after the boarding station along this route.'
        USING ERRCODE = '22023';
    END IF;

    IF v_b_idx >= 0 AND v_d_idx > v_b_idx AND v_d_seg_fare IS NOT NULL THEN
      v_seg_fare := GREATEST(0, v_d_seg_fare - coalesce(v_b_seg_fare, 0));
      IF v_seg_fare > 0 THEN
        v_effective_base_fare := round(v_seg_fare::numeric, 2);
      END IF;
    END IF;
  END IF;

  v_hub_id := COALESCE(v_schedule.hub_id, v_route.hub_id);
  IF v_hub_id IS NULL AND v_vehicle_listing_id IS NOT NULL THEN
    SELECT origin_hub_id INTO v_hub_id FROM public.vehicle_listings WHERE id = v_vehicle_listing_id;
  END IF;

  v_pricing_mode := COALESCE(NULLIF(trim(v_schedule.seat_pricing_mode), ''), NULLIF(trim(v_route.seat_pricing_mode), ''), 'per_seat');
  v_matrix := CASE
    WHEN jsonb_typeof(v_schedule.seat_matrix_snapshot) = 'array' AND jsonb_array_length(v_schedule.seat_matrix_snapshot) > 0
      THEN v_schedule.seat_matrix_snapshot
    WHEN jsonb_typeof(v_route.seat_matrix_json) = 'array' AND jsonb_array_length(v_route.seat_matrix_json) > 0
      THEN v_route.seat_matrix_json
    ELSE '[]'::jsonb
  END;

  v_code_suffix := upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));
  v_booking_code := 'DD-BUS-' || v_code_suffix;
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  IF v_pricing_mode = 'per_person' THEN
    v_seat_count := COALESCE(NULLIF(p_seat_count, 0), NULLIF(cardinality(COALESCE(p_seat_numbers, '{}'::text[])), 0), 1);
    IF v_seat_count < 1 THEN
      RAISE EXCEPTION 'Please select at least 1 passenger.' USING ERRCODE = '22023';
    END IF;
    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 passengers per online transaction.' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(sum(btb.seat_count), 0)::integer INTO v_booked_count
    FROM public.bus_ticket_bookings btb
    WHERE btb.schedule_id = p_schedule_id
      AND (btb.status IN ('confirmed', 'boarded') OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id)));
    v_blocked_count := coalesce(cardinality(v_schedule.blocked_seats), 0);
    v_remaining := greatest(0, v_schedule.total_seats - v_booked_count - v_blocked_count);
    IF v_seat_count > v_remaining THEN
      RAISE EXCEPTION 'Only % seat(s) remaining on this trip.', v_remaining USING ERRCODE = 'P0001';
    END IF;
    SELECT array_agg('PAX-' || v_code_suffix || '-' || g::text ORDER BY g) INTO v_clean_seats FROM generate_series(1, v_seat_count) AS g;
    v_unit_fare := v_effective_base_fare;
    v_total_fare := round((v_effective_base_fare * v_seat_count)::numeric, 2);
  ELSE
    SELECT coalesce(array_agg(DISTINCT upper(trim(s)) ORDER BY upper(trim(s))), '{}'::text[])
      INTO v_clean_seats FROM unnest(coalesce(p_seat_numbers, '{}'::text[])) AS s WHERE length(trim(coalesce(s, ''))) > 0;
    v_seat_count := coalesce(cardinality(v_clean_seats), 0);
    IF v_seat_count < 1 THEN
      RAISE EXCEPTION 'Please select at least one seat.' USING ERRCODE = '22023';
    END IF;
    IF v_seat_count > 6 AND v_source = 'online' THEN
      RAISE EXCEPTION 'You can book up to 6 seats per online transaction.' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(s), '{}'::text[]) INTO v_conflict_seats FROM unnest(v_clean_seats) AS s WHERE s = ANY(coalesce(v_schedule.blocked_seats, '{}'::text[]));
    IF cardinality(v_conflict_seats) > 0 THEN
      RAISE EXCEPTION 'Seat(s) % are currently held at the counter.', array_to_string(v_conflict_seats, ', ') USING ERRCODE = 'P0001';
    END IF;
    SELECT coalesce(array_agg(DISTINCT seat_no), '{}'::text[]) INTO v_taken_seats
    FROM public.bus_ticket_bookings btb, unnest(btb.seat_numbers) AS seat_no
    WHERE btb.schedule_id = p_schedule_id
      AND (btb.status IN ('confirmed', 'boarded') OR (btb.status = 'pending_payment' AND public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id)));
    SELECT coalesce(array_agg(s), '{}'::text[]) INTO v_conflict_seats FROM unnest(v_clean_seats) AS s WHERE s = ANY(v_taken_seats);
    IF cardinality(v_conflict_seats) > 0 THEN
      RAISE EXCEPTION 'Seat(s) % were just booked by another passenger. Please choose different seat(s).', array_to_string(v_conflict_seats, ', ') USING ERRCODE = 'P0001';
    END IF;

    -- Use segment fare when travelling a strict sub-segment; otherwise honour per-seat matrix prices
    IF v_effective_base_fare <> round(v_schedule.fare_inr::numeric, 2) THEN
      v_unit_fare := v_effective_base_fare;
      v_total_fare := round((v_effective_base_fare * v_seat_count)::numeric, 2);
    ELSIF jsonb_array_length(v_matrix) > 0 THEN
      v_total_fare := 0;
      FOREACH v_seat IN ARRAY v_clean_seats LOOP
        SELECT elem INTO v_matched_cell FROM jsonb_array_elements(v_matrix) AS elem WHERE upper(trim(coalesce(elem ->> 'seat_label', ''))) = v_seat LIMIT 1;
        IF v_matched_cell IS NOT NULL THEN
          v_cell_type := lower(trim(coalesce(v_matched_cell ->> 'cell_type', 'seat')));
          IF v_cell_type IN ('pathway', 'driver') THEN
            RAISE EXCEPTION 'Cell % is marked as % and cannot be booked.', v_seat, v_cell_type USING ERRCODE = '22023';
          END IF;
          BEGIN
            v_cell_price := NULLIF(trim(coalesce(v_matched_cell ->> 'price_inr', '')), '')::numeric;
          EXCEPTION WHEN OTHERS THEN
            v_cell_price := NULL;
          END;
          IF v_cell_price IS NOT NULL AND v_cell_price >= 0 THEN
            v_total_fare := v_total_fare + v_cell_price;
          ELSE
            v_total_fare := v_total_fare + v_effective_base_fare;
          END IF;
        ELSE
          v_total_fare := v_total_fare + v_effective_base_fare;
        END IF;
      END LOOP;
      v_total_fare := round(v_total_fare::numeric, 2);
      v_unit_fare := round((v_total_fare / greatest(1, v_seat_count))::numeric, 2);
    ELSE
      v_unit_fare := v_effective_base_fare;
      v_total_fare := round((v_effective_base_fare * v_seat_count)::numeric, 2);
    END IF;
  END IF;

  INSERT INTO public.bus_ticket_bookings (
    booking_code, schedule_id, route_id, listing_id, vehicle_listing_id, hub_id, user_id,
    passenger_name, passenger_phone, passenger_age, boarding_point, dropping_point,
    seat_numbers, seat_count, unit_fare_inr, total_fare_inr, booking_source, status, boarding_otp, notes
  ) VALUES (
    v_booking_code, v_schedule.id, v_schedule.route_id, COALESCE(v_schedule.listing_id, v_route.listing_id),
    v_vehicle_listing_id, v_hub_id, CASE WHEN v_source = 'online' THEN v_caller_uid ELSE NULL END,
    trim(p_passenger_name), trim(p_passenger_phone), p_passenger_age, trim(p_boarding_point),
    nullif(trim(coalesce(p_dropping_point, '')), ''), v_clean_seats, v_seat_count, v_unit_fare,
    v_total_fare, v_source,
    CASE WHEN v_source = 'counter_walkin' OR v_total_fare <= 0 THEN 'confirmed' ELSE 'pending_payment' END,
    v_otp, nullif(trim(coalesce(p_notes, '')), '')
  ) RETURNING * INTO v_booking;

  IF v_source = 'online' AND v_total_fare > 0 AND v_caller_uid IS NOT NULL THEN
    v_intent_code := 'DD-PAY-' || upper(substr(md5(gen_random_uuid()::text || v_booking.id::text), 1, 6));
    INSERT INTO public.payment_intents (
      intent_code, user_id, hub_id, purpose, reference_id, bus_ticket_booking_id,
      amount_inr, base_amount_inr, discount_inr, convenience_fee_inr, provider, status, expires_at
    ) VALUES (
      v_intent_code, v_caller_uid, v_hub_id, 'bus_ticket', v_booking.id, v_booking.id,
      v_total_fare, v_total_fare, 0, 0, 'manual_upi', 'awaiting_payment', now() + interval '15 minutes'
    ) RETURNING * INTO v_intent;
    v_has_intent := true;
    UPDATE public.bus_ticket_bookings SET payment_intent_id = v_intent.id, updated_at = now() WHERE id = v_booking.id RETURNING * INTO v_booking;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'seat_pricing_mode', v_pricing_mode,
    'booking', to_jsonb(v_booking) || jsonb_build_object('boarding_otp', v_otp),
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END
  );
END;
$function$;

-- ----------------------------------------------------------------------------
-- 6. Platform Builder Categories & Subscription Plan Entitlements Sync
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_booking_l2_id uuid;
  v_hotel_l1_id uuid;
  v_hotel_l2_id uuid;
BEGIN
  SELECT id INTO v_booking_l2_id
  FROM public.categories
  WHERE slug = 'venues_turfs_bookings' AND entity_type = 'listing'
  LIMIT 1;

  IF v_booking_l2_id IS NOT NULL THEN
    INSERT INTO public.categories (
      slug, name, display_name, root_key, parent_id, depth, entity_type, is_active, review_status, sort_order, icon_name
    )
    SELECT v.slug, v.name, v.display_name, 'booking_venue', v_booking_l2_id, 3, 'listing', true, 'official', v.sort_order, v.icon_name
    FROM (VALUES
      ('study_halls_reading_rooms', 'Study Halls & Reading Rooms', 'Study Halls & Reading Rooms', 40, 'BookOpen'),
      ('event_banquet_halls', 'Event & Banquet Halls', 'Event & Banquet Halls', 45, 'Building2'),
      ('conference_meeting_rooms', 'Conference & Meeting Rooms', 'Conference & Meeting Rooms', 50, 'Users')
    ) AS v(slug, name, display_name, sort_order, icon_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.categories c WHERE c.slug = v.slug AND c.entity_type = 'listing'
    );
    UPDATE public.categories
    SET is_active = true, review_status = 'official',
        name = COALESCE(NULLIF(name, ''), display_name)
    WHERE slug IN ('study_halls_reading_rooms', 'event_banquet_halls', 'conference_meeting_rooms')
      AND entity_type = 'listing';
  END IF;

  SELECT id INTO v_hotel_l1_id
  FROM public.categories
  WHERE slug = 'hotel_stay' AND entity_type = 'listing'
  LIMIT 1;

  SELECT id INTO v_hotel_l2_id
  FROM public.categories
  WHERE slug = 'hotels_homestays' AND entity_type = 'listing'
  LIMIT 1;

  IF v_hotel_l1_id IS NOT NULL THEN
    INSERT INTO public.categories (
      slug, name, display_name, root_key, parent_id, depth, entity_type, is_active, review_status, sort_order, icon_name
    )
    SELECT v.slug, v.name, v.display_name, 'hotel_stay',
           COALESCE(v_hotel_l2_id, v_hotel_l1_id),
           CASE WHEN v_hotel_l2_id IS NOT NULL THEN 3 ELSE 2 END,
           'listing', true, 'official', v.sort_order, v.icon_name
    FROM (VALUES
      ('hotels_lodges', 'Hotels & Lodges', 'Hotels & Lodges', 10, 'BedDouble'),
      ('pg_hostels', 'PGs & Hostels', 'PGs & Hostels', 30, 'Home')
    ) AS v(slug, name, display_name, sort_order, icon_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.categories c WHERE c.slug = v.slug AND c.entity_type = 'listing'
    );
    UPDATE public.categories
    SET is_active = true, review_status = 'official',
        name = COALESCE(NULLIF(name, ''), display_name)
    WHERE slug IN ('hotels_lodges', 'pg_hostels')
      AND entity_type = 'listing';
  END IF;
END $$;

-- Safely merge booking sub-module entitlements (never raw jsonb_set on missing parents)
UPDATE public.subscription_plans
SET can_use_seat_builder = true,
    max_bookable_resources = GREATEST(coalesce(max_bookable_resources, 0), 4),
    entitlements = jsonb_set(
      coalesce(entitlements, '{}'::jsonb),
      '{bookings}',
      coalesce(entitlements -> 'bookings', '{}'::jsonb) || jsonb_build_object(
        'enabled', true,
        'limit', 4,
        'modules', coalesce(entitlements #> '{bookings,modules}', '{}'::jsonb) || jsonb_build_object(
          'turfs_courts', jsonb_build_object('enabled', true, 'limit', 4),
          'study_desks', jsonb_build_object('enabled', true, 'limit', 4),
          'halls_venues', jsonb_build_object('enabled', true, 'limit', 4)
        )
      ),
      true
    )
WHERE slug = 'booking_starter';

UPDATE public.subscription_plans
SET max_bookable_resources = GREATEST(coalesce(max_bookable_resources, 0), 4),
    entitlements = jsonb_set(
      coalesce(entitlements, '{}'::jsonb),
      '{bookings}',
      coalesce(entitlements -> 'bookings', '{}'::jsonb) || jsonb_build_object(
        'enabled', true,
        'limit', 4,
        'modules', coalesce(entitlements #> '{bookings,modules}', '{}'::jsonb) || jsonb_build_object(
          'turfs_courts', jsonb_build_object('enabled', true, 'limit', 4),
          'study_desks', jsonb_build_object('enabled', true, 'limit', 4),
          'halls_venues', jsonb_build_object('enabled', true, 'limit', 4),
          'hotel_rooms', jsonb_build_object('enabled', true, 'limit', 4)
        )
      ),
      true
    )
WHERE slug = 'addon_extra_bookable_resources_4';

UPDATE public.subscription_plans
SET max_bookable_resources = GREATEST(coalesce(max_bookable_resources, 0), 8),
    entitlements = jsonb_set(
      coalesce(entitlements, '{}'::jsonb),
      '{bookings}',
      coalesce(entitlements -> 'bookings', '{}'::jsonb) || jsonb_build_object(
        'enabled', true,
        'limit', 8,
        'modules', coalesce(entitlements #> '{bookings,modules}', '{}'::jsonb) || jsonb_build_object(
          'hotel_rooms', jsonb_build_object('enabled', true, 'limit', 8)
        )
      ),
      true
    )
WHERE slug = 'hotel_stay_starter';

UPDATE public.subscription_plans
SET can_use_seat_builder = true,
    entitlements = coalesce(entitlements, '{}'::jsonb) || jsonb_build_object('max_vehicle_listings', 4)
WHERE slug = 'vehicle_booking_starter';

COMMIT;

NOTIFY pgrst, 'reload schema';
