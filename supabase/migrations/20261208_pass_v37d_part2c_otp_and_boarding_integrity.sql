-- =============================================================================
-- Pass v37d-part2c — OTP & Boarding Integrity (Migration #85)
-- -----------------------------------------------------------------------------
-- P1-a  verify_bus_boarding_otp accepted `pending_payment` tickets, so a
--       passenger whose manual-UPI proof was never approved could board.
--       Boarding now requires status = 'confirmed' (payments desk approved).
--
-- P1-b  The venue operator could learn the customer's turf check-in OTP:
--         * plaintext in resource_bookings.checkin_otp (written by
--           /api/bookings/create and create_turf_slot_booking);
--         * resource_bookings.checkin_otp_hash = unsalted sha256 of a 4-digit
--           code, operator-readable under RLS → 9,000-guess offline brute force;
--         * verify_booking_checkin_otp had no attempt limit → online brute force.
--       Fix:
--         * new private table resource_booking_checkin_secrets (RLS on, no
--           policies, no grants) holds the verifier hash + attempt counter;
--         * BEFORE trigger trg_vault_resource_booking_checkin_otp_v37d moves any
--           plaintext (checkin_otp / checkin_otp_display_for_customer) into the
--           customer-only vault (vertical_order_customer_otps), derives the hash
--           from the plaintext (also repairs create_turf_slot_booking's md5 hash
--           the verifier could never match), stores it in the secrets table, and
--           NULLs all three columns on the operator-readable row; on UPDATE it
--           refuses OTP writes from client roles (operators hold an UPDATE
--           policy and could otherwise re-seed the secret with a known OTP);
--         * verify_booking_checkin_otp reads the secret and enforces a
--           5-attempt / 15-minute lockout. A wrong OTP RETURNS {ok:false} rather
--           than raising, so the attempt counter is not rolled back.
--         * legacy rows are backfilled.
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS.
-- =============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- P1-b (1): private verifier-secret table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.resource_booking_checkin_secrets (
  booking_id uuid PRIMARY KEY
    REFERENCES public.resource_bookings(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  otp_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.resource_booking_checkin_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.resource_booking_checkin_secrets FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.resource_booking_checkin_secrets IS
  'v37d-part2c: check-in OTP verifier hash + attempt lockout. No client access; read only by SECURITY DEFINER verify_booking_checkin_otp.';

-- ---------------------------------------------------------------------------
-- P1-b (2): vault trigger — no OTP material ever rests on resource_bookings
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vault_resource_booking_checkin_otp_v37d()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_otp text := COALESCE(
    NULLIF(trim(COALESCE(NEW.checkin_otp, '')), ''),
    NULLIF(trim(COALESCE(NEW.checkin_otp_display_for_customer, '')), '')
  );
  v_hash text := NULLIF(trim(COALESCE(NEW.checkin_otp_hash, '')), '');
  v_jwt_role text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
BEGIN
  -- Operators hold an UPDATE policy on resource_bookings. Without this guard an
  -- operator could write an OTP of their choosing, re-seed the verifier secret
  -- (resetting the lockout) and check in — unlocking escrow — without the
  -- customer. OTP material may only be (re)set on UPDATE by the platform
  -- (service role / direct DB session); client INSERT paths (customer
  -- create_turf_slot_booking, operator walk-ins) are unaffected.
  IF TG_OP = 'UPDATE' AND v_jwt_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Forbidden: the check-in OTP can only be set by the platform.'
      USING ERRCODE = '42501';
  END IF;

  IF v_otp IS NOT NULL THEN
    INSERT INTO public.vertical_order_customer_otps (order_table, order_id, customer_id, otp_display)
    VALUES ('resource_bookings', NEW.id, NEW.customer_id, v_otp)
    ON CONFLICT (order_table, order_id) DO UPDATE
    SET
      otp_display = EXCLUDED.otp_display,
      customer_id = COALESCE(EXCLUDED.customer_id, public.vertical_order_customer_otps.customer_id),
      updated_at = now();

    -- The plaintext is authoritative: derive the verifier hash from it so the
    -- customer-visible OTP and the verifier can never drift apart.
    v_hash := encode(digest(convert_to(v_otp, 'UTF8'), 'sha256'), 'hex');
  END IF;

  IF v_hash IS NOT NULL THEN
    INSERT INTO public.resource_booking_checkin_secrets (booking_id, otp_hash)
    VALUES (NEW.id, lower(v_hash))
    ON CONFLICT (booking_id) DO UPDATE
    SET
      otp_hash = EXCLUDED.otp_hash,
      failed_attempts = 0,
      locked_until = NULL,
      updated_at = now();
  END IF;

  NEW.checkin_otp := NULL;
  NEW.checkin_otp_display_for_customer := NULL;
  NEW.checkin_otp_hash := NULL;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.vault_resource_booking_checkin_otp_v37d() FROM PUBLIC, anon, authenticated;

-- Fires before trg_vault_resource_booking_otp_v21a (name order), which then
-- sees a NULL display column and no-ops.
DROP TRIGGER IF EXISTS trg_vault_resource_booking_checkin_otp_v37d ON public.resource_bookings;
CREATE TRIGGER trg_vault_resource_booking_checkin_otp_v37d
  BEFORE INSERT OR UPDATE OF checkin_otp, checkin_otp_hash, checkin_otp_display_for_customer
  ON public.resource_bookings
  FOR EACH ROW
  WHEN (
    NEW.checkin_otp IS NOT NULL
    OR NEW.checkin_otp_hash IS NOT NULL
    OR NEW.checkin_otp_display_for_customer IS NOT NULL
  )
  EXECUTE FUNCTION public.vault_resource_booking_checkin_otp_v37d();

-- Backfill: move legacy plaintext / hashes off the operator-readable rows.
UPDATE public.resource_bookings
SET checkin_otp_hash = checkin_otp_hash
WHERE checkin_otp IS NOT NULL
   OR checkin_otp_hash IS NOT NULL
   OR checkin_otp_display_for_customer IS NOT NULL;

-- ---------------------------------------------------------------------------
-- P1-b (3): verifier reads the private secret + 5-attempt / 15-min lockout
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_booking_checkin_otp(
  p_booking_id uuid,
  p_otp text,
  p_balance_collected boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  c_max_attempts constant integer := 5;
  c_lock_interval constant interval := interval '15 minutes';
  v_is_service boolean := (current_setting('role', true) = 'service_role');
  v_booking public.resource_bookings%ROWTYPE;
  v_secret public.resource_booking_checkin_secrets%ROWTYPE;
  v_clean_otp text := trim(COALESCE(p_otp, ''));
  v_computed_hash text;
  v_next_payment_status text;
  v_next_settlement_status text;
  v_attempts integer;
  v_now timestamptz := now();
BEGIN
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

  IF v_booking.booking_status IN ('cancelled', 'no_show', 'completed') THEN
    RAISE EXCEPTION 'Cannot check in a booking with status "%".', v_booking.booking_status
      USING ERRCODE = 'P0001';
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
    -- Persist the failed attempt: RETURN (not RAISE) so this UPDATE commits.
    v_attempts := COALESCE(v_secret.failed_attempts, 0) + 1;
    UPDATE public.resource_booking_checkin_secrets
    SET
      failed_attempts = CASE WHEN v_attempts >= c_max_attempts THEN 0 ELSE v_attempts END,
      locked_until = CASE WHEN v_attempts >= c_max_attempts THEN v_now + c_lock_interval ELSE locked_until END,
      updated_at = v_now
    WHERE booking_id = v_booking.id;

    RETURN jsonb_build_object(
      'ok', false,
      'error', CASE
        WHEN v_attempts >= c_max_attempts
          THEN 'Invalid check-in OTP. Too many attempts — check-in is locked for 15 minutes.'
        ELSE 'Invalid check-in OTP.'
      END,
      'attempts_remaining', GREATEST(c_max_attempts - v_attempts, 0),
      'locked', v_attempts >= c_max_attempts
    );
  END IF;

  UPDATE public.resource_booking_checkin_secrets
  SET failed_attempts = 0, locked_until = NULL, updated_at = v_now
  WHERE booking_id = v_booking.id;

  v_next_payment_status := v_booking.payment_status;
  IF p_balance_collected = true THEN
    IF v_booking.payment_rail IN ('direct_counter', 'direct_shop_upi') THEN
      v_next_payment_status := 'paid_direct_confirmed';
    ELSIF v_booking.payment_status = 'advance_escrow_held' THEN
      v_next_payment_status := 'paid_direct_confirmed';
    END IF;
  END IF;

  v_next_settlement_status := v_booking.settlement_status;
  IF v_booking.payment_rail = 'platform_escrow' THEN
    UPDATE public.merchant_settlements
    SET
      status = 'eligible',
      updated_at = v_now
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
    payment_status = v_next_payment_status,
    settlement_status = v_next_settlement_status,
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
    'checked_in_at', v_booking.checked_in_at
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- P1-a: only paid (confirmed) bus tickets may board
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_bus_boarding_otp(p_booking_id uuid, p_otp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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

  IF v_booking.status = 'pending_payment' THEN
    RAISE EXCEPTION 'Payment not yet confirmed for this ticket — it cannot board until the payment is approved.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_booking.status <> 'confirmed' THEN
    RAISE EXCEPTION 'Ticket cannot be boarded in current status (%).', v_booking.status
      USING ERRCODE = 'P0001';
  END IF;

  IF trim(coalesce(p_otp, '')) = '' OR trim(coalesce(p_otp, '')) <> trim(coalesce(v_booking.boarding_otp, '')) THEN
    RAISE EXCEPTION 'Invalid 4-digit boarding OTP.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.bus_ticket_bookings
  SET
    status = 'boarded',
    boarded_at = now(),
    updated_at = now()
  WHERE id = v_booking.id
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking) - 'boarding_otp');
END;
$function$;

COMMIT;
