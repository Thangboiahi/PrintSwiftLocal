-- ============================================================================
-- Migration #84 (Pass v37d-part2b): Payment-hold integrity for turf & bus bookings
-- ============================================================================
-- Bug (found live in v37d-part2): bus seat maps / seat counts / ticket creation and
-- create_atomic_resource_booking only held `pending_payment` rows for 15 minutes.
-- After the customer submits a manual-UPI UTR, the booking stays `pending_payment`
-- (intent `pending_manual`) until the payments desk approves or rejects it, so the
-- seat / slot silently re-opened 15 minutes after the customer paid → double booking.
-- Conversely, the v33a turf overlap trigger counted EVERY pending_payment row forever,
-- so an abandoned (never-paid) hold showed as free in the UI but failed on submit.
--
-- Fix: one shared predicate — a pending_payment booking holds inventory while it is
-- inside the 15-minute checkout window OR while its manual-UPI proof is under review
-- (payment_intents.status = 'pending_manual'). Approval confirms the booking (existing
-- trigger); rejection (reject_payment_intent → 'rejected') releases the hold.
--
-- The hold predicate inside the six live functions is patched in place via
-- pg_get_functiondef + replace() so their (long) bodies are not re-typed. Idempotent:
-- a function whose body no longer contains the old predicate is left untouched.
-- Only functions created by our own migrations are touched (extension members and
-- non-owned functions are excluded per the hosted-Supabase ownership rule).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.is_booking_payment_hold_active_v37d(
  p_created_at timestamptz,
  p_resource_booking_id uuid DEFAULT NULL,
  p_bus_ticket_booking_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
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
    );
$$;

COMMENT ON FUNCTION public.is_booking_payment_hold_active_v37d(timestamptz, uuid, uuid) IS
  'v37d-part2b: true while a pending_payment turf/bus booking is inside its 15-min checkout window or its manual UPI proof is pending review.';

REVOKE ALL ON FUNCTION public.is_booking_payment_hold_active_v37d(timestamptz, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_booking_payment_hold_active_v37d(timestamptz, uuid, uuid) TO anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_payment_intents_pending_manual_resource_booking_v37d
  ON public.payment_intents (resource_booking_id)
  WHERE status = 'pending_manual' AND resource_booking_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_intents_pending_manual_bus_ticket_v37d
  ON public.payment_intents (bus_ticket_booking_id)
  WHERE status = 'pending_manual' AND bus_ticket_booking_id IS NOT NULL;

DO $$
DECLARE
  r record;
  v_def text;
  v_new text;
  v_bus_old constant text := 'btb.created_at > now() - interval ''15 minutes''';
  v_bus_new constant text := 'public.is_booking_payment_hold_active_v37d(btb.created_at, NULL, btb.id)';
  v_rb_old constant text := 'rb.created_at > now() - interval ''15 minutes''';
  v_rb_new constant text := 'public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)';
  v_trg_old constant text := 'rb.booking_status IN (''pending_payment'', ''confirmed'', ''checked_in'', ''blocked'')';
  v_trg_new constant text := '(rb.booking_status IN (''confirmed'', ''checked_in'', ''blocked'') OR (rb.booking_status = ''pending_payment'' AND public.is_booking_payment_hold_active_v37d(rb.created_at, rb.id, NULL)))';
BEGIN
  FOR r IN
    SELECT p.oid, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'get_bus_schedule_seat_map',
        'get_bus_schedules_seat_counts',
        'create_bus_ticket_booking',
        'create_atomic_resource_booking',
        'prevent_overlapping_resource_bookings_v33a'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
      )
      AND pg_has_role(current_user, p.proowner, 'MEMBER')
  LOOP
    v_def := pg_get_functiondef(r.oid);
    v_new := v_def;
    IF r.proname IN ('get_bus_schedule_seat_map', 'get_bus_schedules_seat_counts', 'create_bus_ticket_booking') THEN
      v_new := replace(v_new, v_bus_old, v_bus_new);
    ELSIF r.proname = 'create_atomic_resource_booking' THEN
      v_new := replace(v_new, v_rb_old, v_rb_new);
    ELSIF r.proname = 'prevent_overlapping_resource_bookings_v33a' THEN
      v_new := replace(v_new, v_trg_old, v_trg_new);
    END IF;

    IF v_new IS DISTINCT FROM v_def THEN
      EXECUTE v_new;  -- pg_get_functiondef emits CREATE OR REPLACE FUNCTION; grants/ownership are preserved
      RAISE NOTICE 'v37d-part2b: patched payment-hold predicate in %', r.proname;
    END IF;
  END LOOP;
END;
$$;

COMMIT;
