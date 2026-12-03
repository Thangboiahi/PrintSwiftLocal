-- =============================================================================
-- Pass v37d-part2e — Bus Boarding OTP Vault (Migration #87)
-- -----------------------------------------------------------------------------
-- P1  The bus operator could board a passenger without them being present:
--       * bus_ticket_bookings.boarding_otp held the plaintext 4-digit OTP and
--         the operator can read it (bus_ticket_bookings_operator_manage_v33a /
--         _passenger_select_v33a);
--       * verify_bus_boarding_otp compared plaintext and had no attempt limit
--         → 9,000-guess online brute force.
--     Fix (mirrors the turf check-in fix in Migration #85):
--       * new private table bus_ticket_boarding_secrets (RLS on, no policies,
--         no grants) holds the sha256 verifier + attempt counter;
--       * vertical_order_customer_otps now accepts order_table =
--         'bus_ticket_bookings' (customer-only RLS vault);
--       * BEFORE trigger trg_vault_bus_ticket_boarding_otp_v37d moves the
--         plaintext into the vault (customer_id = user_id), stores the hash in
--         the secrets table and NULLs boarding_otp on the operator-readable row;
--         on UPDATE it refuses OTP writes from client roles (the operator holds
--         an ALL policy and could otherwise re-seed the secret with a known OTP
--         and reset the lockout);
--       * create_bus_ticket_booking still returns the OTP to its caller only
--         (the passenger online, or the counter clerk handing a walk-in ticket
--         to the passenger standing in front of them) by merging v_otp into
--         the response instead of reading it back from the row;
--       * verify_bus_boarding_otp reads the secret with a 5-attempt / 15-minute
--         lockout. A wrong OTP RETURNS {ok:false} rather than raising, so the
--         attempt counter is not rolled back. Boarding still requires
--         status = 'confirmed' (Migration #85).
--       * legacy rows are backfilled.
-- Only touches functions our own migrations create (create_bus_ticket_booking
-- patch loop excludes extension members and non-owned functions per AGENTS.md).
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS.
-- =============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- (1) Customer vault accepts bus tickets
-- ---------------------------------------------------------------------------
ALTER TABLE public.vertical_order_customer_otps
  DROP CONSTRAINT IF EXISTS vertical_order_customer_otps_order_table_check;
ALTER TABLE public.vertical_order_customer_otps
  ADD CONSTRAINT vertical_order_customer_otps_order_table_check
  CHECK (order_table = ANY (ARRAY[
    'print_orders'::text,
    'shop_orders'::text,
    'restaurant_orders'::text,
    'resource_bookings'::text,
    'bus_ticket_bookings'::text
  ]));

-- ---------------------------------------------------------------------------
-- (2) Private verifier-secret table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bus_ticket_boarding_secrets (
  booking_id uuid PRIMARY KEY
    REFERENCES public.bus_ticket_bookings(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  otp_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.bus_ticket_boarding_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bus_ticket_boarding_secrets FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.bus_ticket_boarding_secrets IS
  'v37d-part2e: bus boarding OTP verifier hash + attempt lockout. No client access; read only by SECURITY DEFINER verify_bus_boarding_otp.';

-- ---------------------------------------------------------------------------
-- (3) Vault trigger — no OTP material ever rests on bus_ticket_bookings
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vault_bus_ticket_boarding_otp_v37d()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_otp text := NULLIF(trim(COALESCE(NEW.boarding_otp, '')), '');
  v_jwt_role text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
BEGIN
  -- Operators hold an ALL policy on bus_ticket_bookings. Without this guard an
  -- operator could write an OTP of their choosing, re-seed the verifier secret
  -- (resetting the lockout) and board the ticket without the passenger.
  IF TG_OP = 'UPDATE' AND v_jwt_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Forbidden: the boarding OTP can only be set by the platform.'
      USING ERRCODE = '42501';
  END IF;

  IF v_otp IS NOT NULL THEN
    INSERT INTO public.vertical_order_customer_otps (order_table, order_id, customer_id, otp_display)
    VALUES ('bus_ticket_bookings', NEW.id, NEW.user_id, v_otp)
    ON CONFLICT (order_table, order_id) DO UPDATE
    SET
      otp_display = EXCLUDED.otp_display,
      customer_id = COALESCE(EXCLUDED.customer_id, public.vertical_order_customer_otps.customer_id),
      updated_at = now();

    INSERT INTO public.bus_ticket_boarding_secrets (booking_id, otp_hash)
    VALUES (NEW.id, encode(digest(convert_to(v_otp, 'UTF8'), 'sha256'), 'hex'))
    ON CONFLICT (booking_id) DO UPDATE
    SET
      otp_hash = EXCLUDED.otp_hash,
      failed_attempts = 0,
      locked_until = NULL,
      updated_at = now();
  END IF;

  NEW.boarding_otp := NULL;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.vault_bus_ticket_boarding_otp_v37d() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vault_bus_ticket_boarding_otp_v37d ON public.bus_ticket_bookings;
CREATE TRIGGER trg_vault_bus_ticket_boarding_otp_v37d
  BEFORE INSERT OR UPDATE OF boarding_otp
  ON public.bus_ticket_bookings
  FOR EACH ROW
  WHEN (NEW.boarding_otp IS NOT NULL)
  EXECUTE FUNCTION public.vault_bus_ticket_boarding_otp_v37d();

-- Backfill: move legacy plaintext off the operator-readable rows.
UPDATE public.bus_ticket_bookings
SET boarding_otp = boarding_otp
WHERE boarding_otp IS NOT NULL;

-- ---------------------------------------------------------------------------
-- (4) create_bus_ticket_booking: the row no longer carries the OTP after the
--     trigger, so hand v_otp back to the caller in the response.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_def text;
  c_old constant text := '''booking'', to_jsonb(v_booking),';
  c_new constant text := '''booking'', to_jsonb(v_booking) || jsonb_build_object(''boarding_otp'', v_otp),';
BEGIN
  FOR r IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'create_bus_ticket_booking'
      AND p.prokind = 'f'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
      )
      AND pg_has_role(current_user, p.proowner, 'MEMBER')
  LOOP
    v_def := pg_get_functiondef(r.oid);
    IF position(c_new IN v_def) = 0 AND position(c_old IN v_def) > 0 THEN
      EXECUTE replace(v_def, c_old, c_new);
    END IF;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- (5) Verifier reads the private secret + 5-attempt / 15-min lockout
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_bus_boarding_otp(p_booking_id uuid, p_otp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  c_max_attempts constant integer := 5;
  c_lock_interval constant interval := interval '15 minutes';
  v_caller_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_booking public.bus_ticket_bookings%ROWTYPE;
  v_secret public.bus_ticket_boarding_secrets%ROWTYPE;
  v_clean_otp text := trim(coalesce(p_otp, ''));
  v_attempts integer;
  v_now timestamptz := now();
BEGIN
  IF v_caller_uid IS NULL AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF v_clean_otp = '' THEN
    RAISE EXCEPTION 'Boarding OTP is required.' USING ERRCODE = '22023';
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

  SELECT *
    INTO v_secret
  FROM public.bus_ticket_boarding_secrets
  WHERE booking_id = v_booking.id
  FOR UPDATE;

  IF NOT FOUND OR trim(coalesce(v_secret.otp_hash, '')) = '' THEN
    RAISE EXCEPTION 'No boarding OTP is configured for this ticket.' USING ERRCODE = 'P0001';
  END IF;

  IF v_secret.locked_until IS NOT NULL AND v_secret.locked_until > v_now THEN
    RAISE EXCEPTION 'Too many invalid boarding OTP attempts. Try again after % IST.',
      to_char(v_secret.locked_until AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')
      USING ERRCODE = 'P0001';
  END IF;

  IF lower(encode(digest(convert_to(v_clean_otp, 'UTF8'), 'sha256'), 'hex')) <> lower(trim(v_secret.otp_hash)) THEN
    -- Persist the failed attempt: RETURN (not RAISE) so this UPDATE commits.
    v_attempts := coalesce(v_secret.failed_attempts, 0) + 1;
    UPDATE public.bus_ticket_boarding_secrets
    SET
      failed_attempts = CASE WHEN v_attempts >= c_max_attempts THEN 0 ELSE v_attempts END,
      locked_until = CASE WHEN v_attempts >= c_max_attempts THEN v_now + c_lock_interval ELSE locked_until END,
      updated_at = v_now
    WHERE booking_id = v_booking.id;

    RETURN jsonb_build_object(
      'ok', false,
      'error', CASE
        WHEN v_attempts >= c_max_attempts
          THEN 'Invalid boarding OTP. Too many attempts — boarding is locked for 15 minutes.'
        ELSE 'Invalid boarding OTP.'
      END,
      'attempts_remaining', greatest(c_max_attempts - v_attempts, 0),
      'locked', v_attempts >= c_max_attempts
    );
  END IF;

  UPDATE public.bus_ticket_boarding_secrets
  SET failed_attempts = 0, locked_until = NULL, updated_at = v_now
  WHERE booking_id = v_booking.id;

  UPDATE public.bus_ticket_bookings
  SET
    status = 'boarded',
    boarded_at = v_now,
    updated_at = v_now
  WHERE id = v_booking.id
  RETURNING * INTO v_booking;

  RETURN jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking) - 'boarding_otp');
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.verify_bus_boarding_otp(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_bus_boarding_otp(uuid, text) TO authenticated, service_role;

COMMIT;
