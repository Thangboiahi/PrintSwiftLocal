-- =============================================================================
-- Migration: 20270105_v40_recurring_slots_and_seats.sql
-- Purpose:
--   1. Extend public.listing_booking_resources with recurrence controls, pass/discount
--      rules, optional study-hall/desk seat_matrix_json, and resource_subtype.
--   2. Extend public.resource_bookings with recurrence_group_id, recurrence_rule,
--      and optional seat_label (with indexes for fast series/seat queries).
--   3. Upgrade multi-row hold, seat-exclusivity overlap guard, and multi-row
--      payment_intents confirmation/rejection sync + proportional settlements.
--   4. Add RPC public.preview_recurring_resource_slots(...) (anon/authenticated/service_role).
--   5. Add RPC public.create_recurring_resource_booking(...) (authenticated/service_role).
--
-- Security & Hosted-Supabase Guardrails:
--   - Zero occurrences of current_user inside SECURITY DEFINER functions.
--   - Every SECURITY DEFINER function sets search_path = public, pg_temp.
--   - Checks auth.uid() and coalesce(auth.jwt() ->> 'role', '').
--   - Touches only project-owned tables and functions (100% idempotent).
-- =============================================================================

BEGIN;

-- =============================================================================
-- §1. TABLE EXTENSIONS & INDEXES
-- =============================================================================

ALTER TABLE public.listing_booking_resources
  ADD COLUMN IF NOT EXISTS supports_recurrence boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS recurrence_pass_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS seat_matrix_json jsonb,
  ADD COLUMN IF NOT EXISTS resource_subtype text;

ALTER TABLE public.listing_booking_resources
  DROP CONSTRAINT IF EXISTS listing_booking_resources_resource_subtype_chk;

ALTER TABLE public.listing_booking_resources
  ADD CONSTRAINT listing_booking_resources_resource_subtype_chk
  CHECK (
    resource_subtype IS NULL
    OR resource_subtype IN ('turf', 'court', 'study_hall', 'hall', 'room', 'desk')
  );

ALTER TABLE public.resource_bookings
  ADD COLUMN IF NOT EXISTS recurrence_group_id uuid,
  ADD COLUMN IF NOT EXISTS recurrence_rule jsonb,
  ADD COLUMN IF NOT EXISTS seat_label text;

CREATE INDEX IF NOT EXISTS idx_resource_bookings_recurrence_group_id
  ON public.resource_bookings (recurrence_group_id)
  WHERE recurrence_group_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_resource_bookings_resource_date_seat
  ON public.resource_bookings (resource_id, booking_date, seat_label);

CREATE INDEX IF NOT EXISTS idx_resource_bookings_payment_intent_id
  ON public.resource_bookings (payment_intent_id)
  WHERE payment_intent_id IS NOT NULL;

-- =============================================================================
-- §2. MULTI-ROW PAYMENT HOLD, OVERLAP / SEAT GUARD & PAYMENT STATUS SYNC
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_booking_payment_hold_active_v37d(
  p_created_at timestamptz,
  p_resource_booking_id uuid DEFAULT NULL,
  p_bus_ticket_booking_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    COALESCE(p_created_at > now() - interval '15 minutes', false)
    OR EXISTS (
      SELECT 1
      FROM public.payment_intents pi
      WHERE pi.status = 'pending_manual'
        AND (
          (p_resource_booking_id IS NOT NULL AND pi.resource_booking_id = p_resource_booking_id)
          OR (p_bus_ticket_booking_id IS NOT NULL AND pi.bus_ticket_booking_id = p_bus_ticket_booking_id)
        )
    )
    OR (
      p_resource_booking_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.resource_bookings rb_hold
        JOIN public.payment_intents pi_grp
          ON pi_grp.id = rb_hold.payment_intent_id
        WHERE rb_hold.id = p_resource_booking_id
          AND pi_grp.status = 'pending_manual'
      )
    );
$$;

COMMENT ON FUNCTION public.is_booking_payment_hold_active_v37d(timestamptz, uuid, uuid) IS
  'v40: true while a pending_payment turf/bus/recurring booking is inside its 15-min checkout window or its manual UPI proof is pending review (including series siblings linked via payment_intent_id).';

REVOKE ALL ON FUNCTION public.is_booking_payment_hold_active_v37d(timestamptz, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_booking_payment_hold_active_v37d(timestamptz, uuid, uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.prevent_overlapping_resource_bookings_v33a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_units integer := 1;
  v_booked_units integer := 0;
  v_req_units integer := greatest(1, coalesce(NEW.units_booked, 1));
  v_start_at timestamptz := NEW.start_at;
  v_end_at timestamptz := NEW.end_at;
  v_seat_taken boolean := false;
BEGIN
  -- Normalize optional seat label
  NEW.seat_label := NULLIF(trim(COALESCE(NEW.seat_label, '')), '');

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

  -- Lock parent resource row to serialize concurrent bookings for the same pitch/court/hall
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
          AND lower(trim(COALESCE(rb.seat_label, ''))) = lower(NEW.seat_label)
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
          AND lower(trim(COALESCE(rb.seat_label, ''))) = lower(NEW.seat_label)
      )
      INTO v_seat_taken;
    END IF;
  END IF;

  IF v_seat_taken THEN
    RAISE EXCEPTION 'Seat "%" is already booked for the selected time slot.', NEW.seat_label
      USING ERRCODE = 'P0001';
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
  BEFORE INSERT OR UPDATE OF resource_id, start_at, end_at, booking_date, start_time, end_time, units_booked, booking_status, seat_label
  ON public.resource_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_overlapping_resource_bookings_v33a();

CREATE OR REPLACE FUNCTION public.sync_booking_on_payment_intent_status_v33a()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bus_booking_id uuid;
  v_res_booking_id uuid;
  v_rb record;
  v_listing_owner_id uuid;
  v_listing_hub_id uuid;
  v_gross_inr numeric(10,2);
  v_fee_inr numeric(10,2);
  v_net_inr numeric(10,2);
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
        booking_status = CASE WHEN booking_status IN ('pending_payment', 'confirmed') THEN 'confirmed' ELSE booking_status END,
        payment_status = CASE
          WHEN coalesce(balance_due_inr, balance_at_venue_inr, 0) > 0 THEN 'advance_escrow_held'
          ELSE 'fully_prepaid_escrow'
        END,
        settlement_status = CASE
          WHEN coalesce(advance_amount_inr, 0) > 0 THEN 'locked'
          ELSE settlement_status
        END,
        payment_intent_id = coalesce(payment_intent_id, NEW.id),
        updated_at = now()
      WHERE id = v_res_booking_id
         OR payment_intent_id = NEW.id;

      -- Ensure each individual row in a recurring series has a merchant_settlements ledger entry
      FOR v_rb IN
        SELECT rb.*
        FROM public.resource_bookings rb
        WHERE (rb.id = v_res_booking_id OR rb.payment_intent_id = NEW.id)
          AND coalesce(rb.advance_amount_inr, 0) > 0
      LOOP
        SELECT l.owner_id, l.hub_id
          INTO v_listing_owner_id, v_listing_hub_id
        FROM public.listings l
        WHERE l.id = v_rb.listing_id;

        IF v_listing_owner_id IS NOT NULL THEN
          v_gross_inr := coalesce(v_rb.advance_amount_inr, 0);
          v_fee_inr := coalesce(v_rb.convenience_fee_inr, 0);
          v_net_inr := greatest(0, round((v_gross_inr - v_fee_inr)::numeric, 2));

          INSERT INTO public.merchant_settlements (
            hub_id, listing_id, owner_id, resource_booking_id, settlement_source,
            gross_amount_inr, platform_fee_inr, net_payable_inr, status
          ) VALUES (
            coalesce(v_rb.hub_id, v_listing_hub_id, NEW.hub_id),
            v_rb.listing_id,
            v_listing_owner_id,
            v_rb.id,
            'resource_booking',
            v_gross_inr,
            v_fee_inr,
            v_net_inr,
            'locked'
          )
          ON CONFLICT (resource_booking_id) DO UPDATE
          SET
            gross_amount_inr = EXCLUDED.gross_amount_inr,
            platform_fee_inr = EXCLUDED.platform_fee_inr,
            net_payable_inr = EXCLUDED.net_payable_inr,
            status = CASE WHEN public.merchant_settlements.status = 'settled' THEN 'settled' ELSE 'locked' END,
            updated_at = now();
        END IF;
      END LOOP;
    END IF;
  ELSIF NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected' THEN
    IF NEW.purpose = 'resource_booking' THEN
      v_res_booking_id := coalesce(NEW.resource_booking_id, NEW.reference_id);
      UPDATE public.resource_bookings
      SET
        booking_status = 'cancelled',
        cancelled_at = coalesce(cancelled_at, now()),
        updated_at = now()
      WHERE (id = v_res_booking_id OR payment_intent_id = NEW.id)
        AND booking_status = 'pending_payment';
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

-- =============================================================================
-- §3. PRIVATE PRICING & RECURRENCE PASS HELPERS
-- =============================================================================

CREATE OR REPLACE FUNCTION public._v40_calc_resource_hour_rate_inr(
  p_res jsonb,
  p_weekday integer,
  p_hour integer
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_base numeric(10,2);
  v_peak numeric(10,2);
  v_peak_start integer;
  v_peak_end integer;
  v_rules jsonb;
  v_rule jsonb;
  v_rule_start integer;
  v_rule_end integer;
  v_rule_rate numeric(10,2);
  v_wd_match boolean;
  v_custom_rate numeric(10,2) := NULL;
BEGIN
  v_base := greatest(
    0,
    coalesce(
      NULLIF((p_res ->> 'base_hourly_rate_inr')::numeric, 0),
      (p_res ->> 'base_rate_inr')::numeric,
      0
    )
  );
  v_peak := greatest(
    v_base,
    coalesce(
      NULLIF((p_res ->> 'peak_hourly_rate_inr')::numeric, 0),
      (p_res ->> 'peak_rate_inr')::numeric,
      v_base
    )
  );
  v_peak_start := coalesce((p_res ->> 'peak_start_hour')::integer, 17);
  v_peak_end := coalesce((p_res ->> 'peak_end_hour')::integer, 22);

  v_rules := p_res -> 'slot_pricing_rules';
  IF v_rules IS NOT NULL THEN
    IF jsonb_typeof(v_rules) = 'array' THEN
      FOR v_rule IN SELECT value FROM jsonb_array_elements(v_rules)
      LOOP
        IF jsonb_typeof(v_rule) = 'object' THEN
          v_rule_start := CASE
            WHEN coalesce(v_rule ->> 'start_hour', '') ~ '^-?[0-9]+$' THEN (v_rule ->> 'start_hour')::integer
            WHEN coalesce(v_rule ->> 'hour', '') ~ '^-?[0-9]+$' THEN (v_rule ->> 'hour')::integer
            ELSE -1
          END;
          v_rule_end := CASE
            WHEN coalesce(v_rule ->> 'end_hour', '') ~ '^-?[0-9]+$' THEN (v_rule ->> 'end_hour')::integer
            ELSE v_rule_start + 1
          END;
          v_rule_rate := CASE
            WHEN coalesce(v_rule ->> 'rate_inr', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN (v_rule ->> 'rate_inr')::numeric
            WHEN coalesce(v_rule ->> 'price_inr', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN (v_rule ->> 'price_inr')::numeric
            ELSE NULL
          END;

          v_wd_match := true;
          IF jsonb_typeof(v_rule -> 'weekdays') = 'array' AND jsonb_array_length(v_rule -> 'weekdays') > 0 THEN
            SELECT EXISTS (
              SELECT 1
              FROM jsonb_array_elements_text(v_rule -> 'weekdays') w
              WHERE w ~ '^[0-6]$'
                AND w::integer = p_weekday
            ) INTO v_wd_match;
          END IF;

          IF v_wd_match AND v_rule_rate IS NOT NULL AND v_rule_rate >= 0
             AND p_hour >= v_rule_start AND p_hour < v_rule_end THEN
            v_custom_rate := round(v_rule_rate, 2);
            EXIT;
          END IF;
        END IF;
      END LOOP;
    ELSIF jsonb_typeof(v_rules) = 'object' THEN
      IF (v_rules ? (p_hour::text)) AND (v_rules ->> (p_hour::text)) ~ '^[0-9]+(\.[0-9]+)?$' THEN
        v_custom_rate := round((v_rules ->> (p_hour::text))::numeric, 2);
      END IF;
    END IF;
  END IF;

  IF v_custom_rate IS NOT NULL THEN
    RETURN v_custom_rate;
  END IF;

  IF v_peak > v_base AND p_hour >= v_peak_start AND p_hour < v_peak_end THEN
    RETURN round(v_peak, 2);
  END IF;

  RETURN round(v_base, 2);
END;
$$;

REVOKE ALL ON FUNCTION public._v40_calc_resource_hour_rate_inr(jsonb, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40_calc_resource_hour_rate_inr(jsonb, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public._v40_apply_recurrence_pass_rules(
  p_pass_rules jsonb,
  p_frequency text,
  p_available_count integer,
  p_hours_per_day integer,
  p_base_total_inr numeric
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rules jsonb := coalesce(p_pass_rules, '{}'::jsonb);
  v_freq text := lower(trim(coalesce(p_frequency, 'once')));
  v_base numeric(10,2) := greatest(0, round(coalesce(p_base_total_inr, 0), 2));
  v_weekly_pct numeric(10,2) := 0;
  v_monthly_pass numeric(10,2) := 0;
  v_shift_hours numeric(10,2) := 0;
  v_scaled_monthly numeric(10,2) := 0;
  v_discount numeric(10,2) := 0;
  v_final numeric(10,2) := v_base;
  v_mode text := 'standard';
BEGIN
  IF p_available_count <= 0 OR v_base <= 0 THEN
    RETURN jsonb_build_object(
      'pass_discount_inr', 0,
      'final_total_inr', v_base,
      'pricing_mode', 'standard'
    );
  END IF;

  IF (v_rules ->> 'weekly_discount_pct') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    v_weekly_pct := least(90, greatest(0, (v_rules ->> 'weekly_discount_pct')::numeric));
  END IF;

  IF (v_rules ->> 'monthly_pass_inr') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    v_monthly_pass := greatest(0, (v_rules ->> 'monthly_pass_inr')::numeric);
  END IF;

  IF (v_rules ->> 'monthly_shift_hours') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    v_shift_hours := greatest(0, (v_rules ->> 'monthly_shift_hours')::numeric);
  END IF;

  IF v_monthly_pass > 0 AND p_available_count >= 20 THEN
    IF v_shift_hours > 0 AND greatest(1, p_hours_per_day) > v_shift_hours THEN
      v_scaled_monthly := round((v_monthly_pass * (greatest(1, p_hours_per_day)::numeric / v_shift_hours))::numeric, 2);
    ELSE
      v_scaled_monthly := round(v_monthly_pass, 2);
    END IF;

    IF v_scaled_monthly < v_base THEN
      v_final := v_scaled_monthly;
      v_discount := greatest(0, round((v_base - v_final)::numeric, 2));
      v_mode := 'monthly_pass';
    END IF;
  END IF;

  IF v_mode = 'standard'
     AND v_weekly_pct > 0
     AND (p_available_count >= 4 OR (v_freq = 'weekly' AND p_available_count >= 2)) THEN
    v_discount := least(v_base, round((v_base * (v_weekly_pct / 100.0))::numeric, 2));
    v_final := greatest(0, round((v_base - v_discount)::numeric, 2));
    v_mode := 'weekly_discount';
  END IF;

  RETURN jsonb_build_object(
    'pass_discount_inr', v_discount,
    'final_total_inr', v_final,
    'pricing_mode', v_mode
  );
END;
$$;

REVOKE ALL ON FUNCTION public._v40_apply_recurrence_pass_rules(jsonb, text, integer, integer, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40_apply_recurrence_pass_rules(jsonb, text, integer, integer, numeric) TO service_role;

-- Helper: extract valid seat labels from seat_matrix_json (if configured)
CREATE OR REPLACE FUNCTION public._v40_extract_seat_matrix_labels(
  p_seat_matrix jsonb
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_labels text[] := '{}'::text[];
  v_arr jsonb := NULL;
  v_elem jsonb;
  v_sub jsonb;
  v_lbl text;
  v_is_disabled boolean;
  v_type text;
BEGIN
  IF p_seat_matrix IS NULL THEN
    RETURN '{}'::text[];
  END IF;

  IF jsonb_typeof(p_seat_matrix) = 'array' THEN
    v_arr := p_seat_matrix;
  ELSIF jsonb_typeof(p_seat_matrix) = 'object' THEN
    IF jsonb_typeof(p_seat_matrix -> 'seats') = 'array' THEN
      v_arr := p_seat_matrix -> 'seats';
    ELSIF jsonb_typeof(p_seat_matrix -> 'cells') = 'array' THEN
      v_arr := p_seat_matrix -> 'cells';
    END IF;
  END IF;

  IF v_arr IS NULL THEN
    RETURN '{}'::text[];
  END IF;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(v_arr)
  LOOP
    IF jsonb_typeof(v_elem) = 'string' THEN
      v_lbl := NULLIF(trim(v_elem #>> '{}'), '');
      IF v_lbl IS NOT NULL THEN
        v_labels := array_append(v_labels, v_lbl);
      END IF;
    ELSIF jsonb_typeof(v_elem) = 'array' THEN
      FOR v_sub IN SELECT value FROM jsonb_array_elements(v_elem)
      LOOP
        IF jsonb_typeof(v_sub) = 'string' THEN
          v_lbl := NULLIF(trim(v_sub #>> '{}'), '');
          IF v_lbl IS NOT NULL THEN
            v_labels := array_append(v_labels, v_lbl);
          END IF;
        ELSIF jsonb_typeof(v_sub) = 'object' THEN
          v_type := lower(coalesce(v_sub ->> 'type', 'seat'));
          v_is_disabled := lower(coalesce(v_sub ->> 'is_blocked', 'false')) = 'true'
            OR lower(coalesce(v_sub ->> 'disabled', 'false')) = 'true'
            OR v_type IN ('aisle', 'gap', 'empty', 'driver', 'walkway');
          v_lbl := NULLIF(trim(coalesce(v_sub ->> 'label', v_sub ->> 'seat_label', v_sub ->> 'code', v_sub ->> 'id', '')), '');
          IF v_lbl IS NOT NULL AND NOT v_is_disabled THEN
            v_labels := array_append(v_labels, v_lbl);
          END IF;
        END IF;
      END LOOP;
    ELSIF jsonb_typeof(v_elem) = 'object' THEN
      v_type := lower(coalesce(v_elem ->> 'type', 'seat'));
      v_is_disabled := lower(coalesce(v_elem ->> 'is_blocked', 'false')) = 'true'
        OR lower(coalesce(v_elem ->> 'disabled', 'false')) = 'true'
        OR v_type IN ('aisle', 'gap', 'empty', 'driver', 'walkway');
      v_lbl := NULLIF(trim(coalesce(v_elem ->> 'label', v_elem ->> 'seat_label', v_elem ->> 'code', v_elem ->> 'id', '')), '');
      IF v_lbl IS NOT NULL AND NOT v_is_disabled THEN
        v_labels := array_append(v_labels, v_lbl);
      END IF;
    END IF;
  END LOOP;

  SELECT coalesce(array_agg(DISTINCT l ORDER BY l), '{}'::text[])
    INTO v_labels
  FROM unnest(v_labels) AS l;

  RETURN v_labels;
END;
$$;

REVOKE ALL ON FUNCTION public._v40_extract_seat_matrix_labels(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._v40_extract_seat_matrix_labels(jsonb) TO service_role;

-- =============================================================================
-- §4. RPC 1 — public.preview_recurring_resource_slots(...)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.preview_recurring_resource_slots(
  p_resource_id uuid,
  p_start_date date,
  p_slot_hours integer[],
  p_frequency text DEFAULT 'once',
  p_weekdays integer[] DEFAULT NULL,
  p_occurrences integer DEFAULT 1,
  p_end_date date DEFAULT NULL,
  p_seat_label text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res public.listing_booking_resources%ROWTYPE;
  v_res_json jsonb;
  v_freq text := lower(NULLIF(trim(coalesce(p_frequency, 'once')), ''));
  v_hours integer[];
  v_bad_hour integer;
  v_open_hour integer;
  v_close_hour integer;
  v_weekdays integer[] := '{}'::integer[];
  v_bad_wd integer;
  v_seat_label text := NULLIF(trim(coalesce(p_seat_label, '')), '');
  v_matrix_labels text[];
  v_canonical_seat text;
  v_closed_weekdays integer[] := '{}'::integer[];
  v_total_units integer := 1;
  v_max_occ integer := 1;
  v_hard_end date;
  v_candidate_dates date[] := '{}'::date[];
  v_d date;
  v_offset integer;
  v_weekday integer;
  v_status text;
  v_reason text;
  v_occ_price numeric(10,2);
  v_h integer;
  v_slot_start timestamptz;
  v_slot_end timestamptz;
  v_hour_booked integer;
  v_hour_seat_taken boolean;
  v_units_rem integer;
  v_has_past boolean;
  v_has_unit_conflict boolean;
  v_has_seat_conflict boolean;
  v_occurrences jsonb := '[]'::jsonb;
  v_taken_seats text[] := '{}'::text[];
  v_day_taken text[];
  v_total_requested integer := 0;
  v_available_count integer := 0;
  v_conflict_count integer := 0;
  v_off_day_count integer := 0;
  v_base_total_inr numeric(10,2) := 0;
  v_pass_eval jsonb;
BEGIN
  IF p_resource_id IS NULL OR p_start_date IS NULL THEN
    RAISE EXCEPTION 'Resource ID and start date are required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_freq IS NULL OR v_freq NOT IN ('once', 'daily', 'weekly', 'monthly', 'custom') THEN
    RAISE EXCEPTION 'Invalid recurrence frequency "%". Expected once, daily, weekly, monthly, or custom.', coalesce(p_frequency, '')
      USING ERRCODE = '22023';
  END IF;

  IF p_end_date IS NOT NULL AND p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date.'
      USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT h ORDER BY h), '{}'::integer[])
    INTO v_hours
  FROM unnest(coalesce(p_slot_hours, '{}'::integer[])) AS h
  WHERE h IS NOT NULL;

  IF cardinality(v_hours) = 0 THEN
    RAISE EXCEPTION 'At least one slot hour is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT h INTO v_bad_hour FROM unnest(v_hours) AS h WHERE h < 0 OR h > 23 LIMIT 1;
  IF v_bad_hour IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid slot hour "%". Hours must be between 0 and 23.', v_bad_hour
      USING ERRCODE = '22023';
  END IF;

  IF p_weekdays IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT w ORDER BY w), '{}'::integer[])
      INTO v_weekdays
    FROM unnest(p_weekdays) AS w
    WHERE w IS NOT NULL;

    SELECT w INTO v_bad_wd FROM unnest(v_weekdays) AS w WHERE w < 0 OR w > 6 LIMIT 1;
    IF v_bad_wd IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid weekday "%". Expected 0 (Sunday) through 6 (Saturday).', v_bad_wd
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_freq = 'custom' AND cardinality(v_weekdays) = 0 THEN
    RAISE EXCEPTION 'Please provide at least one weekday (0=Sun..6=Sat) for custom recurrence.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_res
  FROM public.listing_booking_resources
  WHERE id = p_resource_id;

  IF NOT FOUND OR coalesce(v_res.is_active, false) = false THEN
    RAISE EXCEPTION 'Selected booking resource is unavailable.'
      USING ERRCODE = 'P0002';
  END IF;

  v_res_json := to_jsonb(v_res);
  v_total_units := greatest(1, coalesce(v_res.total_units, 1));
  v_open_hour := greatest(0, least(23, coalesce(v_res.open_hour, 0)));
  v_close_hour := greatest(v_open_hour + 1, least(24, coalesce(v_res.close_hour, 24)));

  SELECT h INTO v_bad_hour
  FROM unnest(v_hours) AS h
  WHERE h < v_open_hour OR (h + 1) > v_close_hour
  LIMIT 1;

  IF v_bad_hour IS NOT NULL THEN
    RAISE EXCEPTION 'Slot hour %:00 falls outside operating hours (%:00–%:00).',
      lpad(v_bad_hour::text, 2, '0'),
      lpad(v_open_hour::text, 2, '0'),
      lpad(v_close_hour::text, 2, '0')
      USING ERRCODE = '22023';
  END IF;

  IF v_seat_label IS NOT NULL THEN
    v_matrix_labels := public._v40_extract_seat_matrix_labels(v_res.seat_matrix_json);
    IF cardinality(v_matrix_labels) > 0 THEN
      SELECT ml INTO v_canonical_seat
      FROM unnest(v_matrix_labels) AS ml
      WHERE lower(ml) = lower(v_seat_label)
      LIMIT 1;

      IF v_canonical_seat IS NULL THEN
        RAISE EXCEPTION 'Seat "%" is not part of this resource''s active seat layout.', v_seat_label
          USING ERRCODE = '22023';
      END IF;
      v_seat_label := v_canonical_seat;
    END IF;
  END IF;

  -- Build combined weekly off-day set (weekly_off_days column + optional closed_weekdays JSON)
  SELECT coalesce(array_agg(DISTINCT wd), '{}'::integer[])
    INTO v_closed_weekdays
  FROM (
    SELECT w::integer AS wd
    FROM unnest(coalesce(v_res.weekly_off_days, '{}'::smallint[])) AS w
    UNION ALL
    SELECT j::integer AS wd
    FROM jsonb_array_elements_text(
      CASE
        WHEN jsonb_typeof(v_res_json -> 'closed_weekdays') = 'array' THEN v_res_json -> 'closed_weekdays'
        ELSE '[]'::jsonb
      END
    ) AS j
    WHERE j ~ '^[0-6]$'
  ) t;

  IF v_freq = 'once' THEN
    v_max_occ := 1;
  ELSIF p_end_date IS NOT NULL AND coalesce(p_occurrences, 1) <= 1 THEN
    v_max_occ := 60;
  ELSE
    v_max_occ := least(60, greatest(1, coalesce(p_occurrences, 1)));
  END IF;

  IF v_max_occ > 1 AND coalesce(v_res.supports_recurrence, true) = false THEN
    RAISE EXCEPTION 'Recurring bookings are disabled for this resource.'
      USING ERRCODE = 'P0001';
  END IF;

  v_hard_end := CASE
    WHEN p_end_date IS NOT NULL THEN least(p_end_date, (p_start_date + 90))
    ELSE (p_start_date + 90)
  END;

  -- Generate candidate dates (capped at max 60 occurrences / 90 days)
  IF v_freq = 'once' THEN
    v_candidate_dates := ARRAY[p_start_date];
  ELSIF v_freq = 'daily' THEN
    FOR v_offset IN 0..90 LOOP
      v_d := p_start_date + v_offset;
      EXIT WHEN v_d > v_hard_end OR cardinality(v_candidate_dates) >= v_max_occ;
      IF cardinality(v_weekdays) = 0 OR extract(dow FROM v_d)::integer = ANY (v_weekdays) THEN
        v_candidate_dates := array_append(v_candidate_dates, v_d);
      END IF;
    END LOOP;
  ELSIF v_freq = 'weekly' THEN
    IF cardinality(v_weekdays) > 0 THEN
      FOR v_offset IN 0..90 LOOP
        v_d := p_start_date + v_offset;
        EXIT WHEN v_d > v_hard_end OR cardinality(v_candidate_dates) >= v_max_occ;
        IF extract(dow FROM v_d)::integer = ANY (v_weekdays) THEN
          v_candidate_dates := array_append(v_candidate_dates, v_d);
        END IF;
      END LOOP;
    ELSE
      FOR v_offset IN 0..(v_max_occ - 1) LOOP
        v_d := p_start_date + (v_offset * 7);
        EXIT WHEN v_d > v_hard_end;
        v_candidate_dates := array_append(v_candidate_dates, v_d);
      END LOOP;
    END IF;
  ELSIF v_freq = 'monthly' THEN
    FOR v_offset IN 0..(v_max_occ - 1) LOOP
      v_d := (p_start_date + make_interval(months => v_offset))::date;
      EXIT WHEN v_d > v_hard_end;
      v_candidate_dates := array_append(v_candidate_dates, v_d);
    END LOOP;
  ELSIF v_freq = 'custom' THEN
    FOR v_offset IN 0..90 LOOP
      v_d := p_start_date + v_offset;
      EXIT WHEN v_d > v_hard_end OR cardinality(v_candidate_dates) >= v_max_occ;
      IF extract(dow FROM v_d)::integer = ANY (v_weekdays) THEN
        v_candidate_dates := array_append(v_candidate_dates, v_d);
      END IF;
    END LOOP;
  END IF;

  -- Evaluate each candidate date & collect taken_seats across requested slots
  FOREACH v_d IN ARRAY v_candidate_dates LOOP
    v_total_requested := v_total_requested + 1;
    v_weekday := extract(dow FROM v_d)::integer;
    v_occ_price := 0;
    FOREACH v_h IN ARRAY v_hours LOOP
      v_occ_price := v_occ_price + public._v40_calc_resource_hour_rate_inr(v_res_json, v_weekday, v_h);
    END LOOP;
    v_occ_price := round(v_occ_price, 2);

    IF v_d = ANY (coalesce(v_res.blackout_dates, '{}'::date[])) THEN
      v_status := 'blackout';
      v_reason := 'Blackout date (venue closed)';
      v_units_rem := 0;
      v_off_day_count := v_off_day_count + 1;
    ELSIF v_weekday = ANY (v_closed_weekdays) THEN
      v_status := 'off_day';
      v_reason := 'Weekly off-day';
      v_units_rem := 0;
      v_off_day_count := v_off_day_count + 1;
    ELSE
      v_units_rem := v_total_units;
      v_has_past := false;
      v_has_unit_conflict := false;
      v_has_seat_conflict := false;

      FOREACH v_h IN ARRAY v_hours LOOP
        v_slot_start := (v_d::timestamp + make_interval(hours => v_h)) AT TIME ZONE 'Asia/Kolkata';
        v_slot_end := (v_d::timestamp + make_interval(hours => v_h + 1)) AT TIME ZONE 'Asia/Kolkata';

        IF v_slot_end <= now() THEN
          v_has_past := true;
          v_units_rem := 0;
        END IF;

        SELECT
          coalesce(sum(greatest(1, coalesce(rb.units_booked, 1))), 0),
          coalesce(
            bool_or(
              v_seat_label IS NOT NULL
              AND lower(trim(coalesce(rb.seat_label, ''))) = lower(v_seat_label)
            ),
            false
          ),
          coalesce(
            array_agg(DISTINCT NULLIF(trim(coalesce(rb.seat_label, '')), ''))
              FILTER (WHERE NULLIF(trim(coalesce(rb.seat_label, '')), '') IS NOT NULL),
            '{}'::text[]
          )
          INTO v_hour_booked, v_hour_seat_taken, v_day_taken
        FROM public.resource_bookings rb
        WHERE rb.resource_id = p_resource_id
          AND (
            rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
            OR (
              rb.booking_status = 'pending_payment'
              AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
            )
          )
          AND rb.start_at < v_slot_end
          AND rb.end_at > v_slot_start;

        IF cardinality(v_day_taken) > 0 THEN
          v_taken_seats := v_taken_seats || v_day_taken;
        END IF;

        v_units_rem := least(v_units_rem, greatest(0, v_total_units - v_hour_booked));
        IF (v_total_units - v_hour_booked) <= 0 THEN
          v_has_unit_conflict := true;
        END IF;
        IF v_hour_seat_taken THEN
          v_has_seat_conflict := true;
          v_units_rem := 0;
        END IF;
      END LOOP;

      IF v_has_past THEN
        v_status := 'conflict';
        v_reason := 'Time slot has already passed';
        v_conflict_count := v_conflict_count + 1;
      ELSIF v_has_seat_conflict THEN
        v_status := 'conflict';
        v_reason := format('Seat "%s" is already booked', v_seat_label);
        v_conflict_count := v_conflict_count + 1;
      ELSIF v_has_unit_conflict THEN
        v_status := 'conflict';
        v_reason := 'All units booked for selected hour(s)';
        v_conflict_count := v_conflict_count + 1;
      ELSE
        v_status := 'available';
        v_reason := NULL;
        v_available_count := v_available_count + 1;
        v_base_total_inr := v_base_total_inr + v_occ_price;
      END IF;
    END IF;

    v_occurrences := v_occurrences || jsonb_build_array(
      jsonb_build_object(
        'date', v_d,
        'weekday', v_weekday,
        'status', v_status,
        'reason', v_reason,
        'hours', to_jsonb(v_hours),
        'price_inr', v_occ_price,
        'units_remaining', greatest(0, v_units_rem)
      )
    );
  END LOOP;

  SELECT coalesce(array_agg(DISTINCT s ORDER BY s), '{}'::text[])
    INTO v_taken_seats
  FROM unnest(coalesce(v_taken_seats, '{}'::text[])) AS s
  WHERE s IS NOT NULL AND s <> '';

  v_pass_eval := public._v40_apply_recurrence_pass_rules(
    v_res.recurrence_pass_rules,
    v_freq,
    v_available_count,
    cardinality(v_hours),
    round(v_base_total_inr, 2)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'occurrences', v_occurrences,
    'summary', jsonb_build_object(
      'total_requested', v_total_requested,
      'available_count', v_available_count,
      'conflict_count', v_conflict_count,
      'off_day_count', v_off_day_count,
      'base_total_inr', round(v_base_total_inr, 2),
      'pass_discount_inr', (v_pass_eval -> 'pass_discount_inr'),
      'final_total_inr', (v_pass_eval -> 'final_total_inr'),
      'pricing_mode', (v_pass_eval ->> 'pricing_mode')
    ),
    'taken_seats', to_jsonb(v_taken_seats)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.preview_recurring_resource_slots(uuid, date, integer[], text, integer[], integer, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_recurring_resource_slots(uuid, date, integer[], text, integer[], integer, date, text) TO anon, authenticated, service_role;

-- =============================================================================
-- §5. RPC 2 — public.create_recurring_resource_booking(...)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_recurring_resource_booking(
  p_resource_id uuid,
  p_dates date[],
  p_slot_hours integer[],
  p_recurrence_rule jsonb DEFAULT '{}'::jsonb,
  p_seat_label text DEFAULT NULL,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_promo_code text DEFAULT NULL,
  p_skip_conflicts boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_effective_customer_id uuid;
  v_res public.listing_booking_resources%ROWTYPE;
  v_res_json jsonb;
  v_listing record;
  v_hotel record;
  v_dates date[];
  v_hours integer[];
  v_bad_hour integer;
  v_open_hour integer;
  v_close_hour integer;
  v_seat_label text := NULLIF(trim(coalesce(p_seat_label, '')), '');
  v_matrix_labels text[];
  v_canonical_seat text;
  v_closed_weekdays integer[] := '{}'::integer[];
  v_total_units integer := 1;
  v_rule jsonb := coalesce(p_recurrence_rule, '{}'::jsonb);
  v_freq text := lower(coalesce(nullif(trim(v_rule ->> 'frequency'), ''), 'custom'));
  v_pay_mode text := lower(coalesce(nullif(trim(v_rule ->> 'pay_mode'), ''), 'deposit'));
  v_requested_rail text := lower(coalesce(nullif(trim(v_rule ->> 'payment_rail'), ''), ''));
  v_provider text := CASE WHEN lower(coalesce(v_rule ->> 'provider', '')) = 'razorpay' THEN 'razorpay' ELSE 'manual_upi' END;
  v_d date;
  v_weekday integer;
  v_h integer;
  v_slot_start timestamptz;
  v_slot_end timestamptz;
  v_hour_booked integer;
  v_hour_seat_taken boolean;
  v_date_conflict_reason text;
  v_open_dates date[] := '{}'::date[];
  v_skipped_dates date[] := '{}'::date[];
  v_block record;
  v_blocks jsonb := '[]'::jsonb;
  v_block_obj jsonb;
  v_block_base numeric(10,2);
  v_base_total_inr numeric(10,2) := 0;
  v_pass_eval jsonb;
  v_pass_discount_inr numeric(10,2) := 0;
  v_final_total_inr numeric(10,2) := 0;
  v_pricing_mode text := 'standard';
  v_deposit_pct integer := 100;
  v_requires_escrow boolean := true;
  v_pay_now numeric(10,2) := 0;
  v_balance_due numeric(10,2) := 0;
  v_group_id uuid := gen_random_uuid();
  v_otp text;
  v_profile_name text;
  v_profile_phone text;
  v_guest_name text;
  v_guest_phone text;
  v_clean_notes text := NULLIF(trim(coalesce(p_notes, '')), '');
  v_clean_promo text := NULLIF(trim(coalesce(p_promo_code, '')), '');
  v_block_count integer := 0;
  v_idx integer := 0;
  v_alloc_total_running numeric(10,2) := 0;
  v_alloc_adv_running numeric(10,2) := 0;
  v_row_total numeric(10,2);
  v_row_adv numeric(10,2);
  v_row_bal numeric(10,2);
  v_block_start_t time;
  v_block_end_t time;
  v_block_start_ts timestamptz;
  v_block_end_ts timestamptz;
  v_slot_label text;
  v_booking_code text;
  v_new_booking_id uuid;
  v_booking_ids uuid[] := '{}'::uuid[];
  v_intent_code text;
  v_intent public.payment_intents%ROWTYPE;
  v_has_intent boolean := false;
  v_promo_discount_inr numeric(10,2) := 0;
  v_post_promo_final numeric(10,2);
  v_bid uuid;
  v_orig_total numeric(10,2);
  v_orig_adv numeric(10,2);
  v_adj_adv numeric(10,2);
  v_adj_total numeric(10,2);
  v_adj_adv_sum numeric(10,2) := 0;
  v_adj_tot_sum numeric(10,2) := 0;
  v_rb_count integer;
  v_rb_i integer := 0;
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to book slots.'
      USING ERRCODE = '42501';
  END IF;

  v_effective_customer_id := coalesce(
    v_caller_uid,
    CASE
      WHEN v_jwt_role = 'service_role'
           AND (v_rule ->> 'customer_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_rule ->> 'customer_id')::uuid
      ELSE NULL
    END
  );

  IF p_resource_id IS NULL THEN
    RAISE EXCEPTION 'Resource ID is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT d ORDER BY d), '{}'::date[])
    INTO v_dates
  FROM unnest(coalesce(p_dates, '{}'::date[])) AS d
  WHERE d IS NOT NULL;

  IF cardinality(v_dates) = 0 THEN
    RAISE EXCEPTION 'At least one booking date is required.'
      USING ERRCODE = '22023';
  END IF;

  IF cardinality(v_dates) > 60 THEN
    RAISE EXCEPTION 'Maximum 60 booking dates allowed in a single recurring series.'
      USING ERRCODE = '22023';
  END IF;

  IF (v_dates[cardinality(v_dates)] - v_dates[1]) > 90 THEN
    RAISE EXCEPTION 'Recurring booking date range cannot exceed 90 days.'
      USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT h ORDER BY h), '{}'::integer[])
    INTO v_hours
  FROM unnest(coalesce(p_slot_hours, '{}'::integer[])) AS h
  WHERE h IS NOT NULL;

  IF cardinality(v_hours) = 0 THEN
    RAISE EXCEPTION 'At least one slot hour is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT h INTO v_bad_hour FROM unnest(v_hours) AS h WHERE h < 0 OR h > 23 LIMIT 1;
  IF v_bad_hour IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid slot hour "%". Hours must be between 0 and 23.', v_bad_hour
      USING ERRCODE = '22023';
  END IF;

  -- Lock parent resource row to guarantee conflict-free concurrency
  SELECT *
    INTO v_res
  FROM public.listing_booking_resources
  WHERE id = p_resource_id
  FOR UPDATE;

  IF NOT FOUND OR coalesce(v_res.is_active, false) = false THEN
    RAISE EXCEPTION 'Selected booking resource is unavailable.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Verify parent listing is not temporarily closed
  SELECT l.is_temporarily_closed, l.temporary_closed_until, l.temporary_closed_reason, l.status
    INTO v_listing
  FROM public.listings l
  WHERE l.id = v_res.listing_id;

  IF FOUND
     AND coalesce(v_listing.is_temporarily_closed, false) = true
     AND (v_listing.temporary_closed_until IS NULL OR v_listing.temporary_closed_until > now()) THEN
    RAISE EXCEPTION '%',
      coalesce(
        NULLIF(trim(v_listing.temporary_closed_reason), ''),
        'This business is temporarily closed and not accepting new bookings right now.'
      )
      USING ERRCODE = 'P0001';
  END IF;

  IF cardinality(v_dates) > 1 AND coalesce(v_res.supports_recurrence, true) = false THEN
    RAISE EXCEPTION 'Recurring bookings are disabled for this resource.'
      USING ERRCODE = 'P0001';
  END IF;

  v_res_json := to_jsonb(v_res);
  v_total_units := greatest(1, coalesce(v_res.total_units, 1));
  v_open_hour := greatest(0, least(23, coalesce(v_res.open_hour, 0)));
  v_close_hour := greatest(v_open_hour + 1, least(24, coalesce(v_res.close_hour, 24)));

  SELECT h INTO v_bad_hour
  FROM unnest(v_hours) AS h
  WHERE h < v_open_hour OR (h + 1) > v_close_hour
  LIMIT 1;

  IF v_bad_hour IS NOT NULL THEN
    RAISE EXCEPTION 'Slot hour %:00 falls outside operating hours (%:00–%:00).',
      lpad(v_bad_hour::text, 2, '0'),
      lpad(v_open_hour::text, 2, '0'),
      lpad(v_close_hour::text, 2, '0')
      USING ERRCODE = '22023';
  END IF;

  IF v_seat_label IS NOT NULL THEN
    v_matrix_labels := public._v40_extract_seat_matrix_labels(v_res.seat_matrix_json);
    IF cardinality(v_matrix_labels) > 0 THEN
      SELECT ml INTO v_canonical_seat
      FROM unnest(v_matrix_labels) AS ml
      WHERE lower(ml) = lower(v_seat_label)
      LIMIT 1;

      IF v_canonical_seat IS NULL THEN
        RAISE EXCEPTION 'Seat "%" is not part of this resource''s active seat layout.', v_seat_label
          USING ERRCODE = '22023';
      END IF;
      v_seat_label := v_canonical_seat;
    END IF;
  END IF;

  -- Check hotel stay acceptance & payment policy if vertical = hotel_stay
  IF v_res.resource_vertical = 'hotel_stay' THEN
    SELECT hp.is_accepting_bookings, hp.payment_policy
      INTO v_hotel
    FROM public.listing_hotel_profiles hp
    WHERE hp.listing_id = v_res.listing_id
    LIMIT 1;

    IF FOUND AND coalesce(v_hotel.is_accepting_bookings, true) = false THEN
      RAISE EXCEPTION 'This property is temporarily paused and not accepting new online bookings.'
        USING ERRCODE = 'P0001';
    END IF;

    IF FOUND
       AND v_pay_mode = 'full'
       AND (v_hotel.payment_policy ->> 'allow_full_prepay') = 'false' THEN
      v_pay_mode := 'deposit';
    END IF;
  END IF;

  -- Build combined weekly off-day set
  SELECT coalesce(array_agg(DISTINCT wd), '{}'::integer[])
    INTO v_closed_weekdays
  FROM (
    SELECT w::integer AS wd
    FROM unnest(coalesce(v_res.weekly_off_days, '{}'::smallint[])) AS w
    UNION ALL
    SELECT j::integer AS wd
    FROM jsonb_array_elements_text(
      CASE
        WHEN jsonb_typeof(v_res_json -> 'closed_weekdays') = 'array' THEN v_res_json -> 'closed_weekdays'
        ELSE '[]'::jsonb
      END
    ) AS j
    WHERE j ~ '^[0-6]$'
  ) t;

  -- Re-validate every requested (date, hour) under FOR UPDATE lock
  FOREACH v_d IN ARRAY v_dates LOOP
    v_weekday := extract(dow FROM v_d)::integer;
    v_date_conflict_reason := NULL;

    IF v_d = ANY (coalesce(v_res.blackout_dates, '{}'::date[])) THEN
      v_date_conflict_reason := format('%s is a blackout date (venue closed).', v_d);
    ELSIF v_weekday = ANY (v_closed_weekdays) THEN
      v_date_conflict_reason := format('%s falls on a weekly off-day.', v_d);
    ELSE
      FOREACH v_h IN ARRAY v_hours LOOP
        v_slot_start := (v_d::timestamp + make_interval(hours => v_h)) AT TIME ZONE 'Asia/Kolkata';
        v_slot_end := (v_d::timestamp + make_interval(hours => v_h + 1)) AT TIME ZONE 'Asia/Kolkata';

        IF v_slot_end <= now() THEN
          v_date_conflict_reason := format('%s %s:00 has already passed.', v_d, lpad(v_h::text, 2, '0'));
          EXIT;
        END IF;

        SELECT
          coalesce(sum(greatest(1, coalesce(rb.units_booked, 1))), 0),
          coalesce(
            bool_or(
              v_seat_label IS NOT NULL
              AND lower(trim(coalesce(rb.seat_label, ''))) = lower(v_seat_label)
            ),
            false
          )
          INTO v_hour_booked, v_hour_seat_taken
        FROM public.resource_bookings rb
        WHERE rb.resource_id = p_resource_id
          AND (
            rb.booking_status IN ('confirmed', 'checked_in', 'blocked')
            OR (
              rb.booking_status = 'pending_payment'
              AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)
            )
          )
          AND rb.start_at < v_slot_end
          AND rb.end_at > v_slot_start;

        IF v_hour_seat_taken THEN
          v_date_conflict_reason := format('Seat "%s" is already booked on %s at %s:00.', v_seat_label, v_d, lpad(v_h::text, 2, '0'));
          EXIT;
        END IF;

        IF (v_hour_booked + 1) > v_total_units THEN
          v_date_conflict_reason := format('All units on %s at %s:00 are already booked.', v_d, lpad(v_h::text, 2, '0'));
          EXIT;
        END IF;
      END LOOP;
    END IF;

    IF v_date_conflict_reason IS NOT NULL THEN
      IF NOT coalesce(p_skip_conflicts, false) THEN
        RAISE EXCEPTION '%', v_date_conflict_reason
          USING ERRCODE = 'P0001';
      END IF;
      v_skipped_dates := array_append(v_skipped_dates, v_d);
    ELSE
      v_open_dates := array_append(v_open_dates, v_d);
    END IF;
  END LOOP;

  IF cardinality(v_open_dates) = 0 THEN
    RAISE EXCEPTION 'No available dates remain in the requested series.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Build contiguous hour blocks per open date (e.g. [6,7,8,9] -> 1 block, [18,20] -> 2 blocks)
  FOREACH v_d IN ARRAY v_open_dates LOOP
    v_weekday := extract(dow FROM v_d)::integer;
    FOR v_block IN
      SELECT min(h) AS block_start, max(h) + 1 AS block_end
      FROM (
        SELECT h, h - (row_number() OVER (ORDER BY h))::integer AS grp
        FROM unnest(v_hours) AS h
      ) sub
      GROUP BY grp
      ORDER BY min(h)
    LOOP
      v_block_base := 0;
      FOR v_h IN v_block.block_start..(v_block.block_end - 1) LOOP
        v_block_base := v_block_base + public._v40_calc_resource_hour_rate_inr(v_res_json, v_weekday, v_h);
      END LOOP;
      v_block_base := round(v_block_base, 2);
      v_base_total_inr := v_base_total_inr + v_block_base;

      v_blocks := v_blocks || jsonb_build_array(
        jsonb_build_object(
          'date', v_d,
          'weekday', v_weekday,
          'block_start', v_block.block_start,
          'block_end', v_block.block_end,
          'raw_price_inr', v_block_base
        )
      );
    END LOOP;
  END LOOP;

  v_base_total_inr := round(v_base_total_inr, 2);
  v_block_count := jsonb_array_length(v_blocks);

  -- Apply recurrence pass / weekly discount rules
  v_pass_eval := public._v40_apply_recurrence_pass_rules(
    v_res.recurrence_pass_rules,
    v_freq,
    cardinality(v_open_dates),
    cardinality(v_hours),
    v_base_total_inr
  );
  v_pass_discount_inr := coalesce((v_pass_eval ->> 'pass_discount_inr')::numeric, 0);
  v_final_total_inr := coalesce((v_pass_eval ->> 'final_total_inr')::numeric, v_base_total_inr);
  v_pricing_mode := coalesce(v_pass_eval ->> 'pricing_mode', 'standard');

  -- Compute deposit / counter vs escrow split preserving existing rules
  v_deposit_pct := greatest(0, least(100, coalesce(v_res.deposit_percent, v_res.advance_percent, 100)));
  IF v_pay_mode = 'full' THEN
    v_deposit_pct := 100;
  ELSIF v_deposit_pct = 0 AND v_requested_rail = 'platform_escrow' THEN
    v_deposit_pct := 100;
  END IF;

  IF v_deposit_pct >= 100 THEN
    v_pay_now := v_final_total_inr;
    v_balance_due := 0;
  ELSIF v_deposit_pct <= 0 THEN
    v_pay_now := 0;
    v_balance_due := v_final_total_inr;
  ELSE
    v_pay_now := round((v_final_total_inr * (v_deposit_pct / 100.0))::numeric, 2);
    v_balance_due := greatest(0, round((v_final_total_inr - v_pay_now)::numeric, 2));
  END IF;

  v_requires_escrow := (v_pay_now > 0) AND (v_effective_customer_id IS NOT NULL);

  IF v_clean_promo IS NOT NULL AND NOT v_requires_escrow THEN
    RAISE EXCEPTION 'Promo codes require an online payable deposit or upfront total.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Resolve guest details from caller profile if omitted
  IF v_effective_customer_id IS NOT NULL THEN
    SELECT p.full_name, p.phone
      INTO v_profile_name, v_profile_phone
    FROM public.profiles p
    WHERE p.id = v_effective_customer_id;
  END IF;

  v_guest_name := coalesce(nullif(trim(p_customer_name), ''), nullif(trim(v_profile_name), ''), 'Guest');
  v_guest_phone := coalesce(nullif(trim(p_customer_phone), ''), nullif(trim(v_profile_phone), ''));

  -- Single shared 4-digit check-in OTP for the series (vaulted per row by BEFORE INSERT trigger)
  v_otp := lpad((floor(random() * 9000) + 1000)::integer::text, 4, '0');

  -- Insert all booking blocks under one recurrence_group_id
  FOR v_block_obj IN SELECT value FROM jsonb_array_elements(v_blocks)
  LOOP
    v_idx := v_idx + 1;
    v_d := (v_block_obj ->> 'date')::date;
    v_block_base := coalesce((v_block_obj ->> 'raw_price_inr')::numeric, 0);

    IF v_idx = v_block_count THEN
      v_row_total := greatest(0, round((v_final_total_inr - v_alloc_total_running)::numeric, 2));
      v_row_adv := CASE
        WHEN v_requires_escrow THEN greatest(0, round((v_pay_now - v_alloc_adv_running)::numeric, 2))
        ELSE 0
      END;
    ELSE
      IF v_base_total_inr > 0 THEN
        v_row_total := round((v_final_total_inr * (v_block_base / v_base_total_inr))::numeric, 2);
      ELSE
        v_row_total := 0;
      END IF;

      IF v_requires_escrow AND v_final_total_inr > 0 THEN
        v_row_adv := least(v_row_total, round((v_pay_now * (v_row_total / v_final_total_inr))::numeric, 2));
      ELSE
        v_row_adv := 0;
      END IF;
    END IF;

    v_alloc_total_running := v_alloc_total_running + v_row_total;
    v_alloc_adv_running := v_alloc_adv_running + v_row_adv;
    v_row_bal := greatest(0, round((v_row_total - v_row_adv)::numeric, 2));

    v_block_start_t := make_time((v_block_obj ->> 'block_start')::integer, 0, 0);
    IF (v_block_obj ->> 'block_end')::integer = 24 THEN
      v_block_end_t := '24:00:00'::time;
    ELSE
      v_block_end_t := make_time((v_block_obj ->> 'block_end')::integer, 0, 0);
    END IF;

    v_block_start_ts := (v_d::timestamp + make_interval(hours => (v_block_obj ->> 'block_start')::integer)) AT TIME ZONE 'Asia/Kolkata';
    v_block_end_ts := (v_d::timestamp + make_interval(hours => (v_block_obj ->> 'block_end')::integer)) AT TIME ZONE 'Asia/Kolkata';

    v_slot_label := to_char(v_block_start_t, 'HH12:MI AM') || ' – ' || to_char(v_block_end_t, 'HH12:MI AM');
    v_booking_code := 'DD-REC-' || upper(substr(md5(gen_random_uuid()::text || clock_timestamp()::text), 1, 6));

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
      seat_label,
      recurrence_group_id,
      recurrence_rule,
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
      checkin_otp_display_for_customer,
      booking_status,
      payment_status,
      settlement_status,
      notes
    )
    VALUES (
      v_booking_code,
      v_res.hub_id,
      v_res.listing_id,
      v_res.id,
      v_effective_customer_id,
      'online',
      v_guest_name,
      v_guest_phone,
      v_block_start_ts,
      v_block_end_ts,
      v_d,
      v_block_start_t,
      v_block_end_t,
      v_slot_label,
      1,
      1,
      v_seat_label,
      v_group_id,
      v_rule || jsonb_build_object('pricing_mode', v_pricing_mode, 'hours', to_jsonb(v_hours)),
      '[]'::jsonb,
      jsonb_build_object(
        'resource_id', v_res.id,
        'resource_name', v_res.name,
        'resource_subtype', v_res.resource_subtype,
        'recurrence_group_id', v_group_id,
        'pricing_mode', v_pricing_mode,
        'block_start_hour', (v_block_obj -> 'block_start'),
        'block_end_hour', (v_block_obj -> 'block_end'),
        'raw_block_price_inr', v_block_base,
        'series_base_total_inr', v_base_total_inr,
        'series_pass_discount_inr', v_pass_discount_inr,
        'series_final_total_inr', v_final_total_inr,
        'row_total_inr', v_row_total,
        'row_advance_inr', v_row_adv,
        'row_balance_inr', v_row_bal,
        'seat_label', v_seat_label
      ),
      v_row_total,
      v_row_adv,
      v_row_bal,
      v_row_adv,
      v_row_bal,
      0,
      CASE
        WHEN v_requires_escrow THEN 'platform_escrow'
        WHEN v_requested_rail = 'direct_shop_upi' THEN 'direct_shop_upi'
        ELSE 'direct_counter'
      END,
      v_otp,
      v_otp,
      CASE WHEN v_requires_escrow THEN 'pending_payment' ELSE 'confirmed' END,
      CASE
        WHEN v_requires_escrow THEN 'unpaid'
        WHEN v_row_total <= 0 THEN 'not_applicable'
        ELSE 'unpaid'
      END,
      CASE WHEN v_requires_escrow THEN 'locked' ELSE 'not_applicable' END,
      v_clean_notes
    )
    RETURNING id INTO v_new_booking_id;

    v_booking_ids := array_append(v_booking_ids, v_new_booking_id);
  END LOOP;

  -- Create ONE combined payment_intents row when escrow/online payment is required
  IF v_requires_escrow AND cardinality(v_booking_ids) > 0 THEN
    v_intent_code := 'DD-PAY-' || upper(substr(md5(gen_random_uuid()::text || v_group_id::text), 1, 6));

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
      v_effective_customer_id,
      v_res.hub_id,
      'resource_booking',
      v_booking_ids[1],
      v_booking_ids[1],
      v_pay_now,
      v_pay_now,
      0,
      0,
      v_provider,
      'awaiting_payment',
      now() + interval '20 minutes'
    )
    RETURNING * INTO v_intent;

    v_has_intent := true;

    UPDATE public.resource_bookings
    SET payment_intent_id = v_intent.id,
        updated_at = now()
    WHERE id = ANY (v_booking_ids);

    IF v_clean_promo IS NOT NULL THEN
      PERFORM public.validate_and_apply_promo(v_intent.id, v_clean_promo);

      SELECT *
        INTO v_intent
      FROM public.payment_intents
      WHERE id = v_intent.id;

      v_promo_discount_inr := coalesce(v_intent.discount_inr, 0);
      IF v_promo_discount_inr > 0 THEN
        v_pay_now := coalesce(v_intent.amount_inr, v_pay_now);
        v_post_promo_final := greatest(0, round((v_final_total_inr - v_promo_discount_inr)::numeric, 2));
        v_balance_due := greatest(0, round((v_post_promo_final - v_pay_now)::numeric, 2));
        v_rb_count := cardinality(v_booking_ids);
        v_rb_i := 0;

        FOREACH v_bid IN ARRAY v_booking_ids LOOP
          v_rb_i := v_rb_i + 1;
          SELECT total_amount_inr, advance_amount_inr
            INTO v_orig_total, v_orig_adv
          FROM public.resource_bookings
          WHERE id = v_bid;

          IF v_rb_i = v_rb_count THEN
            v_adj_total := greatest(0, round((v_post_promo_final - v_adj_tot_sum)::numeric, 2));
            v_adj_adv := least(v_adj_total, greatest(0, round((v_pay_now - v_adj_adv_sum)::numeric, 2)));
          ELSE
            v_adj_total := CASE
              WHEN v_final_total_inr > 0 THEN round((v_post_promo_final * (v_orig_total / v_final_total_inr))::numeric, 2)
              ELSE 0
            END;
            v_adj_adv := CASE
              WHEN coalesce(v_intent.base_amount_inr, 0) > 0 THEN least(v_adj_total, round((v_pay_now * (v_orig_adv / v_intent.base_amount_inr))::numeric, 2))
              ELSE 0
            END;
          END IF;

          v_adj_tot_sum := v_adj_tot_sum + v_adj_total;
          v_adj_adv_sum := v_adj_adv_sum + v_adj_adv;

          UPDATE public.resource_bookings
          SET
            total_amount_inr = v_adj_total,
            advance_amount_inr = v_adj_adv,
            deposit_paid_inr = v_adj_adv,
            balance_at_venue_inr = greatest(0, round((v_adj_total - v_adj_adv)::numeric, 2)),
            balance_due_inr = greatest(0, round((v_adj_total - v_adj_adv)::numeric, 2)),
            price_snapshot = coalesce(price_snapshot, '{}'::jsonb) || jsonb_build_object(
              'promo_code', v_clean_promo,
              'series_promo_discount_inr', v_promo_discount_inr,
              'row_total_inr', v_adj_total,
              'row_advance_inr', v_adj_adv
            ),
            updated_at = now()
          WHERE id = v_bid;
        END LOOP;

        v_final_total_inr := v_post_promo_final;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'recurrence_group_id', v_group_id,
    'booking_ids', to_jsonb(v_booking_ids),
    'booked_dates', to_jsonb(v_open_dates),
    'skipped_dates', to_jsonb(v_skipped_dates),
    'checkin_otp', v_otp,
    'payment_intent', CASE WHEN v_has_intent THEN to_jsonb(v_intent) ELSE NULL END,
    'pricing_summary', jsonb_build_object(
      'booked_dates_count', cardinality(v_open_dates),
      'skipped_dates_count', cardinality(v_skipped_dates),
      'bookings_created', cardinality(v_booking_ids),
      'pricing_mode', v_pricing_mode,
      'base_total_inr', v_base_total_inr,
      'pass_discount_inr', v_pass_discount_inr,
      'promo_discount_inr', v_promo_discount_inr,
      'final_total_inr', v_final_total_inr,
      'pay_now_inr', v_pay_now,
      'balance_due_inr', v_balance_due,
      'seat_label', v_seat_label
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_recurring_resource_booking(uuid, date[], integer[], jsonb, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_recurring_resource_booking(uuid, date[], integer[], jsonb, text, text, text, text, text, boolean) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
