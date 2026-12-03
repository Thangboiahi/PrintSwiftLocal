-- =============================================================================
-- Migration #86 — Sprint v37d-part2d: resource_bookings operator write guard
-- =============================================================================
-- P1 (pre-existing): the RLS policy "Operators can update resource bookings"
-- lets a venue operator UPDATE any column of their listing's bookings straight
-- through PostgREST. An operator could therefore PATCH
--   booking_status = 'checked_in', payment_status, settlement_status, checked_in_at
-- and skip verify_booking_checkin_otp entirely, faking check-in state and the
-- customer's "Checked In" notification. (Escrow money itself stayed locked:
-- merchant_settlements has no operator write policy.)
--
-- Writer audit (v37d-part2d):
--   * app/api/bookings/create, app/api/bookings/[id]/owner-action,
--     app/api/bookings/walk-in-block, app/api/payments/create-intent,
--     app/api/payments/submit-utr            -> service_role admin client
--   * verify_booking_checkin_otp, create_turf_slot_booking,
--     fulfill_payment_intent, sync_booking_on_payment_intent_status_v33a
--                                            -> SECURITY DEFINER (owner postgres)
--   * OwnerBookingManager / HubBookingsGovernancePanel / hotel-stay desks
--                                            -> no direct resource_bookings writes
--                                               (all transitions go via the routes)
--   * PrintAndSettlementsTab (super_admin)   -> direct client write of
--                                               settlement_status = 'settled'
--
-- Fix: a SECURITY INVOKER BEFORE UPDATE trigger. It checks current_user (not the
-- JWT claim): PostgREST runs client requests as `authenticated` / `anon`, while
-- inside a SECURITY DEFINER RPC current_user is the function owner even though
-- the JWT still says `authenticated` (owner-action calls verify_booking_checkin_otp
-- with the user's token, so a JWT-claim check would break legitimate check-in).
-- For client roles only an allow-list of cosmetic columns may change; a
-- super_admin may additionally sync settlement_status. Everything else
-- (status, payment, settlement, amounts, rail, intent, times, parties) must go
-- through definer RPCs or the service role.
--
-- Hosted-Supabase safe: touches only functions this migration creates.
-- Idempotent: CREATE OR REPLACE + DROP TRIGGER IF EXISTS.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_resource_booking_client_update_v37d()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
DECLARE
  -- Columns a client role (venue operator / staff) may edit directly.
  -- OTP columns are excluded here because trg_vault_resource_booking_checkin_otp_v37d
  -- already refuses client-role OTP writes with its own error.
  v_client_editable text[] := ARRAY[
    'notes',
    'guest_name',
    'guest_phone',
    'team_name',
    'player_count',
    'slot_label',
    'updated_at',
    'checkin_otp',
    'checkin_otp_hash',
    'checkin_otp_display_for_customer'
  ];
  v_changed text[];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;  -- service_role, postgres, or a SECURITY DEFINER RPC
  END IF;

  IF public.is_super_admin() THEN
    v_client_editable := v_client_editable || ARRAY['settlement_status'];
  END IF;

  SELECT array_agg(n.key ORDER BY n.key)
  INTO v_changed
  FROM jsonb_each(to_jsonb(NEW)) AS n
  JOIN jsonb_each(to_jsonb(OLD)) AS o USING (key)
  WHERE n.value IS DISTINCT FROM o.value
    AND NOT (n.key = ANY (v_client_editable));

  IF v_changed IS NOT NULL THEN
    RAISE EXCEPTION
      'Forbidden: % on resource_bookings can only be changed through the booking actions (check-in OTP, complete, no-show, cancel).',
      array_to_string(v_changed, ', ')
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.guard_resource_booking_client_update_v37d() FROM PUBLIC, anon, authenticated;

-- Name sorts before the overlap / updated_at / vault triggers so a forbidden
-- client write is rejected before any other BEFORE trigger runs.
DROP TRIGGER IF EXISTS trg_resource_bookings_client_guard_v37d ON public.resource_bookings;
CREATE TRIGGER trg_resource_bookings_client_guard_v37d
  BEFORE UPDATE ON public.resource_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_resource_booking_client_update_v37d();

COMMENT ON FUNCTION public.guard_resource_booking_client_update_v37d() IS
  'v37d-part2d: client roles (authenticated/anon) may only edit cosmetic resource_bookings columns; status/payment/settlement/amount transitions go through SECURITY DEFINER RPCs or the service role. super_admin may also sync settlement_status.';

COMMIT;
